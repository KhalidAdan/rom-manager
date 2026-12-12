import { randomId } from "../device";
import { OfflineError, RejectedError, type CloudApi } from "./cloud-api";
import { isBlank, sameBytes, sha256 } from "./codec";
import type { LocalSave, LocalSaveStore, SaveKey } from "./local-store";
import {
  AUTO_STATE_SLOT,
  saveLineOf,
  type RevisionSummary,
  type SaveKind,
  type SaveManifest,
} from "./types";

type Bytes = Uint8Array<ArrayBuffer>;

export type SyncStatus =
  | "synced"
  | "saving"
  /** Safe on this device, will upload when the server is reachable. */
  | "offline"
  /** Uploaded to its own branch; the player has to choose. */
  | "conflict"
  | "signed-out"
  | "error";

export type SaveConflict = {
  /** What every other device loads today. */
  cloud: RevisionSummary;
  /** What diverged from it. */
  branch: RevisionSummary;
};

export type StartPlan = {
  /** False when running on this device's copies alone. */
  online: boolean;
  sram: { data: Bytes; rtc: Bytes | null } | null;
  /** Snapshot to resume from, only if it matches the battery save exactly. */
  resume: LocalSave | null;
  conflict: SaveConflict | null;
  /** Newest save's device and time, for "continuing from your Steam Deck". */
  from: { deviceName: string; capturedAt: string } | null;
};

type Capture = { data: Bytes; rtc: Bytes | null; screenshot: Bytes | null };

/**
 * Keeps one player's saves for one game in step with the cloud.
 *
 * Every capture goes to this device's storage first and the network second, so
 * a dropped connection can delay a save but never lose one. Uploads run one at
 * a time, always sending whatever is newest by the time they start.
 */
export class SaveSync {
  private status: SyncStatus = "synced";
  private listeners = new Set<() => void>();
  private queue: Promise<unknown> = Promise.resolve();
  private writerId = randomId();

  constructor(
    private options: {
      userId: number;
      gameId: number;
      core: string;
      store: LocalSaveStore;
      cloud: CloudApi;
      now?: () => Date;
    }
  ) {}

  getStatus = () => this.status;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  private setStatus(status: SyncStatus) {
    if (this.status === status) return;
    this.status = status;
    for (let listener of this.listeners) listener();
  }

  private key(kind: SaveKind, slot: number): SaveKey {
    let { userId, gameId } = this.options;
    return { userId, gameId, kind, slot };
  }

  private capturedAt() {
    return (this.options.now?.() ?? new Date()).toISOString();
  }

  /** Work out what to boot with. Call again after resolving a conflict. */
  async prepare(): Promise<StartPlan> {
    // Anything left over from last time goes up first, so the cloud's answer
    // already accounts for it.
    await this.flush();

    let manifest = await this.fetchManifest();
    let line = saveLineOf(manifest, "SRAM", 0);
    if (line?.head && line.conflicts.length > 0) {
      this.setStatus("conflict");
      return {
        online: true,
        sram: null,
        resume: null,
        conflict: { cloud: line.head, branch: line.conflicts[0] },
        from: null,
      };
    }

    let sram = await this.pull("SRAM", 0, line?.head ?? null);
    let state = await this.pull(
      "STATE",
      AUTO_STATE_SLOT,
      saveLineOf(manifest, "STATE", AUTO_STATE_SLOT)?.head ?? null
    );
    // A snapshot carries its own copy of the battery save. Resuming one made
    // before the latest in-game save would quietly roll that save back.
    let canResume =
      state !== null &&
      state.core === this.options.core &&
      state.sramHash === (sram?.hash ?? null);

    return {
      online: manifest !== null,
      sram: sram && { data: sram.data, rtc: sram.rtc },
      resume: canResume ? state : null,
      conflict: null,
      from: line?.head
        ? {
            deviceName: line.head.deviceName,
            capturedAt: line.head.capturedAt,
          }
        : null,
    };
  }

  private async fetchManifest(): Promise<SaveManifest | null> {
    try {
      return await this.options.cloud.manifest(this.options.gameId);
    } catch (error) {
      this.noteFailure(error);
      return null;
    }
  }

  /** Bring this device's copy up to `head`, unless it holds unsent progress. */
  private async pull(
    kind: SaveKind,
    slot: number,
    head: RevisionSummary | null
  ): Promise<LocalSave | null> {
    let key = this.key(kind, slot);
    let local = await this.options.store.get(key);
    if (local?.dirty) {
      // keep adding to the same play-through until it has been uploaded
      this.writerId = local.writerId;
      return local;
    }
    if (!head) return local;
    if (local?.hash === head.hash) {
      return await this.options.store.update(
        key,
        (current) =>
          current && { ...current, baseId: head.id }
      );
    }

    let content;
    try {
      content = await this.options.cloud.download(head);
    } catch (error) {
      this.noteFailure(error);
      return local;
    }
    let save: LocalSave = {
      ...key,
      ...content,
      screenshot: null,
      hash: head.hash,
      core: head.core,
      sramHash: head.sramHash,
      capturedAt: head.capturedAt,
      baseId: head.id,
      writerId: this.writerId,
      dirty: false,
    };
    // unless the player saved here while that was downloading
    return await this.options.store.update(key, (current) =>
      current?.dirty ? null : save
    );
  }

  /**
   * The game wrote to its battery save. Returns the hash now stored, or null
   * when there was nothing worth keeping.
   */
  async recordSram(capture: Capture): Promise<string | null> {
    return await this.record("SRAM", 0, capture, null);
  }

  async recordState(slot: number, capture: Capture, sramHash: string | null) {
    return await this.record("STATE", slot, capture, sramHash);
  }

  private async record(
    kind: SaveKind,
    slot: number,
    capture: Capture,
    sramHash: string | null
  ): Promise<string | null> {
    let key = this.key(kind, slot);
    let local = await this.options.store.get(key);

    if (kind === "SRAM" && isBlank(capture.data)) return local?.hash ?? null;
    if (local && sameBytes(local.data, capture.data)) return local.hash;

    let hash = await sha256(capture.data);
    let capturedAt = this.capturedAt();
    await this.options.store.update(key, (current) => ({
      ...key,
      ...capture,
      hash,
      core: this.options.core,
      sramHash,
      capturedAt,
      baseId: current?.baseId ?? null,
      writerId: this.writerId,
      dirty: true,
    }));
    return hash;
  }

  async read(kind: SaveKind, slot: number) {
    return await this.options.store.get(this.key(kind, slot));
  }

  /** Saved slots, whether they're on this device yet or only in the cloud. */
  async listStates(slots: readonly number[]) {
    let manifest = await this.fetchManifest();
    return await Promise.all(
      slots.map(async (slot) => ({
        slot,
        local: await this.read("STATE", slot),
        head: saveLineOf(manifest, "STATE", slot)?.head ?? null,
      }))
    );
  }

  /** The newest snapshot in a slot, downloading it if another device made it. */
  async loadState(slot: number): Promise<LocalSave | null> {
    let manifest = await this.fetchManifest();
    let state = await this.pull(
      "STATE",
      slot,
      saveLineOf(manifest, "STATE", slot)?.head ?? null
    );
    return state?.core === this.options.core ? state : null;
  }

  /**
   * Upload whatever this game has waiting. Answers whether there was anything.
   * Never throws; see getStatus.
   */
  flush(options: { closing?: boolean } = {}): Promise<boolean> {
    let flushed = this.queue.then(() => this.flushNow(options));
    this.queue = flushed;
    return flushed;
  }

  private async flushNow({ closing }: { closing?: boolean }) {
    let { store, userId, gameId } = this.options;
    let waiting = (await store.dirty(userId))
      .filter((save) => save.gameId === gameId)
      // battery saves first: they're what matters if the connection drops
      .sort((a, b) => a.kind.localeCompare(b.kind));
    if (waiting.length === 0) return false;

    this.setStatus("saving");
    let sawConflict = false;
    for (let save of waiting) {
      try {
        let outcome = await uploadSave(save, this.options, { closing });
        sawConflict ||= outcome === "conflict";
      } catch (error) {
        this.noteFailure(error);
        return true;
      }
    }
    this.setStatus(sawConflict ? "conflict" : "synced");
    return true;
  }

  private noteFailure(error: unknown) {
    if (error instanceof OfflineError) this.setStatus("offline");
    else if (error instanceof RejectedError && error.status === 401)
      this.setStatus("signed-out");
    else {
      console.error("[saves] sync failed:", error);
      this.setStatus("error");
    }
  }

  /** Make the diverged save the one every device uses. */
  async keepBranch(conflict: SaveConflict) {
    await this.options.cloud.restore(conflict.branch.id);
  }

  /** Stay with the cloud's save. The other one remains in history. */
  async keepCloud(conflict: SaveConflict) {
    await this.options.cloud.dismiss(conflict.branch.id);
  }
}

/**
 * Upload one save and record the cloud's answer, allowing for the player
 * having saved again while the upload was in flight.
 */
export async function uploadSave(
  save: LocalSave,
  { store, cloud }: { store: LocalSaveStore; cloud: CloudApi },
  options: { closing?: boolean } = {}
) {
  let result = await cloud.push(save, options);

  await store.update(save, (latest) => {
    let current = latest ?? save;
    return {
      ...current,
      // Later uploads build on wherever this one landed. "behind" landed
      // nowhere: the game is still running the old save, and claiming it came
      // from the newer head would let its next save replace that head unasked.
      baseId:
        result.outcome === "behind"
          ? current.baseId
          : (result.branch ?? result.head).id,
      dirty: current.hash !== save.hash,
    };
  });
  return result.outcome;
}

/** Upload everything waiting on this device, for every game. */
export async function flushOutbox({
  userId,
  store,
  cloud,
}: {
  userId: number;
  store: LocalSaveStore;
  cloud: CloudApi;
}) {
  let waiting = await store.dirty(userId);
  let uploaded = 0;
  for (let save of waiting) {
    try {
      await uploadSave(save, { store, cloud });
      uploaded += 1;
    } catch (error) {
      if (error instanceof OfflineError) break;
      if (!(error instanceof RejectedError)) throw error;
      // one bad save must not hold up the rest
      console.error("[saves] upload rejected:", error.message);
    }
  }
  return { uploaded, remaining: waiting.length - uploaded };
}
