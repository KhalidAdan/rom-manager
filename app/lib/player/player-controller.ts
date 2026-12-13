import { OfflineError, RejectedError, type CloudApi } from "../saves/cloud-api";
import { sameBytes } from "../saves/codec";
import type { LocalSave, LocalSaveStore } from "../saves/local-store";
import { SaveSync, type SaveConflict, type StartPlan } from "../saves/save-sync";
import { AUTO_STATE_SLOT, saveLineOf } from "../saves/types";
import {
  CantPlayHereError,
  type BatterySave,
  type BootOptions,
  type Bytes,
  type Emulator,
  type OnProgress,
  type PlayableGame,
} from "./types";

const SAMPLE_MS = 2_000;
const SNAPSHOT_MS = 60_000;
const HEARTBEAT_MS = 10_000;
/** In-game saves upload right away, but a game that saves nonstop can wait. */
const UPLOAD_GAP_MS = 20_000;
const LOADING_THE_GAME = "Loading the game";
/** Samples a save may keep changing for before we stop waiting for it to rest. */
const RESTLESS_SAMPLES = 15;
/** How long another device gets to notice it lost the game and hand it over. */
const HANDOVER_MS = 15_000;
const HANDOVER_POLL_MS = 1_000;
const SETTLE_MS = 400;
const SETTLE_TRIES = 8;

export type PlayerState =
  | { phase: "loading"; message: string; detail?: string; canSkip?: boolean }
  | { phase: "conflict"; conflict: SaveConflict }
  | { phase: "playing" }
  | { phase: "menu" }
  /** Continued on another device, or taken off you by an admin. */
  | { phase: "away"; reason: "moved" | "revoked"; deviceName: string | null }
  | { phase: "leaving" }
  | { phase: "failed"; message: string };

export type Notice = { id: number; text: string };

type Deps = {
  userId: number;
  game: PlayableGame;
  store: LocalSaveStore;
  cloud: CloudApi;
  loadRom: (onProgress: OnProgress) => Promise<Blob>;
  boot: (options: BootOptions) => Promise<Emulator>;
};

/**
 * One sitting with one game, from finding the right save to handing it back.
 *
 * Knows nothing about React or EmulatorJS. The UI renders `getState()`; the
 * emulator is whatever `boot` returns.
 */
export class PlayerController {
  readonly sync: SaveSync;

  private state: PlayerState = {
    phase: "loading",
    message: "Finding your save",
  };
  private notice: Notice | null = null;
  private listeners = new Set<() => void>();

  private emulator: Emulator | null = null;
  private sessionId: string | null = null;
  private timers: ReturnType<typeof setInterval>[] = [];
  private isClosed = false;
  private skipWaiting: () => void = () => {};
  private decide: (choice: "branch" | "cloud") => void = () => {};

  private lastSample: BatterySave | null = null;
  /** The save changed and hasn't held still since; it may be half written. */
  private isSaveMoving = true;
  private movingSamples = 0;
  private lastUploadAt = -Infinity;
  private uploadTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(private deps: Deps) {
    this.sync = new SaveSync({
      userId: deps.userId,
      gameId: deps.game.id,
      core: deps.game.core,
      store: deps.store,
      cloud: deps.cloud,
    });
  }

  getState = () => this.state;
  getNotice = () => this.notice;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  private set(state: PlayerState) {
    this.state = state;
    this.emit();
  }

  private say(text: string) {
    this.notice = { id: (this.notice?.id ?? 0) + 1, text };
    this.emit();
  }

  private emit() {
    for (let listener of this.listeners) listener();
  }

  /** Find the save, boot the game, and keep it safe from then on. */
  async open() {
    try {
      let takenOverFrom = await this.takeGame();
      if (this.isClosed) return;
      // The big download, so it runs while the saves are sorted out.
      let romLoading = this.deps.loadRom((bytes, total) =>
        this.showProgress(bytes, total)
      );
      romLoading.catch(() => {}); // reported below, if we get that far

      if (takenOverFrom) await this.waitForHandover(takenOverFrom);
      if (this.isClosed) return;

      let plan = await this.chooseSave();
      if (this.isClosed) return;

      this.set({ phase: "loading", message: LOADING_THE_GAME });
      let rom = await romLoading;
      if (this.isClosed) return;
      this.set({ phase: "loading", message: LOADING_THE_GAME });

      let emulator = await this.deps.boot({
        game: this.deps.game,
        rom,
        save: plan.sram,
        onMenu: () => this.openMenu(),
        onQuickSave: () => void this.saveState(1),
        onQuickLoad: () => void this.loadState(1),
      });
      if (this.isClosed) return;
      this.emulator = emulator;
      this.lastSample = plan.sram;

      if (plan.resume) emulator.loadState(plan.resume.data);
      this.welcomeBack(plan, emulator);
      this.startTimers();
      this.set({ phase: "playing" });
    } catch (error) {
      if (this.isClosed) return;
      console.error("[player] couldn't start:", error);
      this.set({ phase: "failed", message: explain(error) });
    }
  }

  /** Only a disc takes long enough to wonder about. */
  private showProgress(bytes: number, total: number) {
    let { state } = this;
    if (state.phase !== "loading" || state.message !== LOADING_THE_GAME) return;
    let megabytes = (count: number) => Math.round(count / 1e6);
    let detail = `${megabytes(bytes)} of ${megabytes(total)} MB`;
    if (state.detail !== detail) this.set({ ...state, detail });
  }

  /** Tell the server we're playing. Returns the device we took it from. */
  private async takeGame() {
    try {
      let session = await this.deps.cloud.startSession(this.deps.game.id);
      this.sessionId = session.sessionId;
      return session.takenOverFrom;
    } catch (error) {
      // No server, no problem, as long as the game is on this device
      if (error instanceof OfflineError) return null;
      throw error;
    }
  }

  /**
   * The other device has just been playing. It finds out within a heartbeat
   * and uploads exactly where it was, so give it a moment to do that.
   */
  private async waitForHandover(deviceName: string) {
    this.set({
      phase: "loading",
      message: `Picking up from ${deviceName}`,
      canSkip: true,
    });
    let isSkipped = false;
    let skipped = new Promise<void>((resolve) => {
      this.skipWaiting = () => {
        isSkipped = true;
        resolve();
      };
    });
    let latest = async () => {
      let manifest = await this.deps.cloud.manifest(this.deps.game.id);
      return saveLineOf(manifest, "STATE", AUTO_STATE_SLOT)?.head?.id ?? null;
    };
    try {
      let before = await latest();
      for (
        let waited = 0;
        waited < HANDOVER_MS && !isSkipped && !this.isClosed;
        waited += HANDOVER_POLL_MS
      ) {
        await Promise.race([delay(HANDOVER_POLL_MS), skipped]);
        if ((await latest()) !== before) return;
      }
    } catch {
      // lost the connection: carry on with whatever we have
    }
  }

  skipHandover() {
    this.skipWaiting();
  }

  private async chooseSave(): Promise<StartPlan> {
    for (;;) {
      this.set({ phase: "loading", message: "Finding your save" });
      let plan = await this.sync.prepare();
      if (!plan.conflict || this.isClosed) return plan;

      let { conflict } = plan;
      let choice = await new Promise<"branch" | "cloud">((resolve) => {
        this.decide = resolve;
        this.set({ phase: "conflict", conflict });
      });
      if (choice === "branch") await this.sync.keepBranch(conflict);
      else await this.sync.keepCloud(conflict);
    }
  }

  resolveConflict(choice: "branch" | "cloud") {
    this.decide(choice);
  }

  private welcomeBack(plan: StartPlan, emulator: Emulator) {
    if (emulator.adoptedLegacySave) {
      this.say("Found your old save in this browser. It's in the cloud now.");
    } else if (!plan.online) {
      this.say("Offline. Your progress uploads when you're back.");
    } else if (plan.resume && plan.from) {
      this.say(`Right where you left off on ${plan.from.deviceName}`);
    } else if (plan.resume) {
      this.say("Right where you left off");
    } else if (plan.from) {
      this.say(`Loaded your save from ${plan.from.deviceName}`);
    }
  }

  private startTimers() {
    this.timers = [
      setInterval(() => void this.sample(), SAMPLE_MS),
      setInterval(() => void this.snapshot(), SNAPSHOT_MS),
      setInterval(() => void this.beat(), HEARTBEAT_MS),
    ];
  }

  private isRunning() {
    return this.state.phase === "playing" && !isPageHidden();
  }

  /** Notice the game writing to its battery save, once it has finished. */
  private async sample() {
    if (!this.emulator || !this.isRunning()) return;
    let save = this.emulator.readSave();
    if (!save) {
      this.isSaveMoving = false; // not a game that saves
      return;
    }

    if (!sameBytes(save.data, this.lastSample?.data ?? null)) {
      this.lastSample = save;
      this.isSaveMoving = true;
      this.movingSamples += 1;
      if (this.movingSamples < RESTLESS_SAMPLES) return;
      // Some games tick a clock in there and never hold still.
    } else if (!this.isSaveMoving) {
      return;
    } else {
      this.isSaveMoving = false;
    }
    this.movingSamples = 0;
    await this.keepSave(save, await this.emulator.screenshot());
    this.uploadSoon();
  }

  private async keepSave(save: BatterySave, screenshot: Bytes | null) {
    return await this.sync.recordSram({ ...save, screenshot });
  }

  private uploadSoon() {
    if (this.uploadTimer) return;
    let wait = Math.max(0, this.lastUploadAt + UPLOAD_GAP_MS - Date.now());
    this.uploadTimer = setTimeout(async () => {
      this.uploadTimer = null;
      // finding nothing to send shouldn't hold up the next real save
      if (await this.sync.flush()) this.lastUploadAt = Date.now();
    }, wait);
  }

  /**
   * Freeze this exact moment so any device can carry on from it. The save and
   * the state are read back to back, with no frame in between, so they match.
   */
  private async snapshot(options: { withScreenshot?: boolean } = {}) {
    let moment = this.captureMoment();
    if (!moment) return;
    let screenshot =
      options.withScreenshot === false
        ? null
        : await this.emulator!.screenshot();
    await this.keepMoment(moment, screenshot);
    await this.sync.flush();
  }

  private captureMoment() {
    // Mid-save, a snapshot would pin a half-written save in place.
    if (!this.emulator || this.isSaveMoving) return null;
    let save = this.emulator.readSave();
    if (save && !sameBytes(save.data, this.lastSample?.data ?? null)) {
      return null;
    }
    return { save, state: this.emulator.captureState() };
  }

  private async keepMoment(
    { save, state }: { save: BatterySave | null; state: Bytes },
    screenshot: Bytes | null
  ) {
    let sramHash = save ? await this.keepSave(save, screenshot) : null;
    await this.sync.recordState(
      AUTO_STATE_SLOT,
      { data: state, rtc: null, screenshot },
      sramHash
    );
  }

  private async beat() {
    if (!this.sessionId) {
      // Started offline. Claim the game once there's a server to tell.
      await this.takeGame().catch(() => null);
      return;
    }
    let result;
    try {
      result = await this.deps.cloud.heartbeat(
        this.deps.game.id,
        this.sessionId,
        this.isRunning()
      );
    } catch {
      return; // a missed beat is fine, and the server allows for several
    }
    if (result.active || this.isClosed) return;

    this.stopTimers();
    this.emulator?.pause();
    this.sessionId = null;
    this.set({
      phase: "away",
      reason: result.reason,
      deviceName: result.reason === "moved" ? result.deviceName : null,
    });
    // Whoever has it now is waiting for exactly this.
    await this.snapshot();
  }

  openMenu() {
    if (this.state.phase !== "playing") return;
    this.emulator?.pause();
    this.set({ phase: "menu" });
    void this.snapshot();
  }

  closeMenu() {
    if (this.state.phase !== "menu") return;
    this.set({ phase: "playing" });
    this.emulator?.resume();
  }

  restart() {
    this.emulator?.restart();
    this.closeMenu();
  }

  async saveState(slot: number) {
    if (!this.emulator) return;
    let save = this.emulator.readSave();
    let state = this.emulator.captureState();
    let screenshot = await this.emulator.screenshot();
    // unsettled saves aren't recorded, only matched against later
    let sramHash =
      save && !this.isSaveMoving ? await this.keepSave(save, screenshot) : null;
    await this.sync.recordState(
      slot,
      { data: state, rtc: null, screenshot },
      sramHash
    );
    this.say(`Saved to slot ${slot}`);
    await this.sync.flush();
  }

  async loadState(slot: number) {
    let state: LocalSave | null = await this.sync.loadState(slot);
    if (!state || !this.emulator) {
      this.say(`Nothing in slot ${slot} yet`);
      return;
    }
    this.emulator.loadState(state.data);
    this.closeMenu();
    this.say(`Loaded slot ${slot}`);
  }

  /** The tab went to the background, or the laptop lid came down. */
  async onHidden() {
    let moment = this.captureMoment();
    if (moment) await this.keepMoment(moment, null);
    await this.sync.flush({ closing: true });
  }

  /** Leave properly: let the game finish saving, then make sure it's uploaded. */
  async exit() {
    if (this.isClosed || this.state.phase === "leaving") return;
    this.set({ phase: "leaving" });
    this.stopTimers();
    await this.letSaveSettle();
    this.emulator?.pause();
    await this.snapshot();
    await this.close();
  }

  private async letSaveSettle() {
    let { emulator } = this;
    if (!emulator) return;
    for (let tries = 0; tries < SETTLE_TRIES; tries += 1) {
      let save = emulator.readSave();
      if (sameBytes(save?.data ?? null, this.lastSample?.data ?? null)) {
        if (!this.isSaveMoving || tries > 0) {
          this.isSaveMoving = false;
          return;
        }
      }
      this.lastSample = save;
      this.isSaveMoving = true;
      emulator.resume({ quietly: true });
      await delay(SETTLE_MS);
    }
    // Never rests. Better a save that might be mid-tick than none at all.
    this.lastSample = emulator.readSave();
    this.isSaveMoving = false;
  }

  /**
   * Stop now, keeping what can be kept without waiting. The emulator may be
   * gone the moment this returns, so everything is read from it up front.
   */
  async close() {
    if (this.isClosed) return;
    let moment = this.captureMoment();
    this.isClosed = true;
    this.stopTimers();
    this.skipWaiting();
    this.emulator = null;

    if (moment) await this.keepMoment(moment, null);
    await this.sync.flush({ closing: true });
    if (this.sessionId) {
      await this.deps.cloud
        .endSession(this.deps.game.id, this.sessionId)
        .catch(() => {
          // the server notices the missing heartbeats soon enough
        });
    }
  }

  private stopTimers() {
    for (let timer of this.timers) clearInterval(timer);
    this.timers = [];
    if (this.uploadTimer) clearTimeout(this.uploadTimer);
    this.uploadTimer = null;
  }
}

let delay = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

let isPageHidden = () => typeof document !== "undefined" && document.hidden;

function explain(error: unknown) {
  if (error instanceof CantPlayHereError) return error.message;
  if (error instanceof OfflineError) {
    return "This game isn't on this device, and the server can't be reached.";
  }
  if (error instanceof RejectedError) {
    return error.status === 401 ? "You've been signed out." : error.message;
  }
  return "The game didn't start. Try again.";
}
