import { isBlank } from "../saves/codec";
import { controlAudio } from "./audio";
import { createPadRouter, type PadEvent } from "./pad-router";
import type { BatterySave, BootOptions, Bytes, Emulator } from "./types";
import { readVolume, rememberVolume } from "./volume";

const DATA_PATH = "/emulatorjs/data/";
const SAVES_PATH = "/data/saves";
const SCREENSHOT_TIMEOUT_MS = 1500;

// The parts of EmulatorJS 4.1 we touch. It has no types and few promises, so
// everything that depends on its insides stays in this file.
type EmscriptenFS = {
  readFile(path: string): Uint8Array;
  writeFile(path: string, data: Uint8Array): void;
  unlink(path: string): void;
  mkdir(path: string): void;
  unmount(path: string): void;
  syncfs(populate: boolean, done: (error: unknown) => void): void;
};

type EJSInstance = {
  Module: { FS: EmscriptenFS };
  fileName: string;
  paused: boolean;
  volume: number;
  setVolume(volume: number): void;
  elements: { parent: HTMLElement };
  gamepad: { on(event: string, listener: (event: PadEvent) => void): void };
  gamepadEvent(event: PadEvent): void;
  downloadFiles(): void;
  startGame(): void;
  startGameError(message: string): void;
  on(event: string, listener: () => void): void;
  pause(): void;
  play(): void;
  gameManager: {
    getState(): Uint8Array;
    loadState(state: Uint8Array): void;
    restart(): void;
    screenshot(): Promise<Uint8Array>;
    quickSave(): void;
    quickLoad(): void;
    functions: {
      getSaveFilePath(): string;
      saveSaveFiles(): void;
      loadSaveFiles(): void;
    };
  };
};

/** Copies out of the emulator's memory, and out of its window's realm. */
let copy = (data: Uint8Array): Bytes => new Uint8Array(data);

/**
 * Start a game inside `frame` (an iframe showing /player.html).
 *
 * The save goes onto the emulator's disk before the game boots, so the core
 * picks it up exactly as a real cartridge would.
 */
export async function bootEmulator(
  frame: HTMLIFrameElement,
  options: BootOptions
): Promise<Emulator> {
  let { game, rom, save } = options;
  let page = frame.contentWindow!;
  let romUrl = URL.createObjectURL(rom);
  let adoptedLegacySave = false;
  let audio = controlAudio(page, readVolume());

  Object.assign(page, {
    EJS_player: "#game",
    EJS_core: game.core,
    EJS_gameName: game.fileName,
    EJS_gameUrl: romUrl,
    EJS_pathtodata: DATA_PATH,
    EJS_startOnLoaded: true,
    EJS_backgroundColor: "#000",
    EJS_volume: readVolume(),
    // its own copies are keyed by file name alone; the browser's cache does it
    EJS_disableDatabases: true,
    EJS_Buttons: {
      // ours do these, with the cloud behind them
      playPause: false,
      saveState: false,
      loadState: false,
      saveSavFiles: false,
      loadSavFiles: false,
      quickSave: false,
      quickLoad: false,
      // would fullscreen the game without our menu
      fullscreen: false,
      exitEmulation: false,
      cacheManager: false,
      rightClick: false,
      contextMenuButton: false,
      netplay: false,
      screenRecord: false,
    },
  });

  let pads = createPadRouter({ onMenu: options.onMenu });

  let emulator = await new Promise<EJSInstance>((resolve, reject) => {
    let instance: EJSInstance;
    // loader.js assigns this the moment the emulator exists, which is the only
    // chance to get in ahead of the boot.
    Object.defineProperty(page, "EJS_emulator", {
      configurable: true,
      get: () => instance,
      set(created: EJSInstance) {
        instance = created;
        prepare(created);
      },
    });

    function prepare(ejs: EJSInstance) {
      let { downloadFiles, startGame, startGameError } = ejs;
      let legacySavesLoaded = Promise.resolve();

      ejs.downloadFiles = () => {
        let { FS } = ejs.Module;
        let syncfs = FS.syncfs;
        FS.syncfs = (populate, done) => {
          legacySavesLoaded = new Promise((loaded) => {
            syncfs.call(FS, populate, (error) => {
              done(error);
              loaded();
            });
          });
        };
        downloadFiles.call(ejs);
      };

      ejs.startGame = () => {
        void legacySavesLoaded.then(() => {
          adoptedLegacySave = installSave(ejs.Module.FS);
          startGame.call(ejs);
        });
      };

      ejs.startGameError = (message) => {
        startGameError.call(ejs, message);
        reject(new Error(message));
      };

      ejs.on("start", () => {
        takeOverVolume(ejs);
        resolve(ejs);
      });

      for (let event of ["buttondown", "buttonup", "axischanged"]) {
        ejs.gamepad.on(event, (pad) => {
          let routed = pads.route(pad);
          if (routed) ejs.gamepadEvent(routed);
        });
      }
    }

    /** Its slider and mute button, wired to something that works. */
    function takeOverVolume(ejs: EJSInstance) {
      let { setVolume } = ejs;
      // It remembers volume per game, so every new game would start over.
      let volume = readVolume();
      if (volume > 0) ejs.volume = volume;
      setVolume.call(ejs, volume);
      ejs.setVolume = (changed) => {
        setVolume.call(ejs, changed); // moves the slider
        audio.setVolume(changed);
        rememberVolume(changed);
      };
    }

    function installSave(FS: EmscriptenFS) {
      let name = game.fileName;
      // same clean-up EmulatorJS does when it names the file
      let baseName = (instance.fileName ?? name).replace(/\.[^.]+$/, "");
      let directory = `${SAVES_PATH}/${game.saveDirectory}`;
      let path = `${directory}/${baseName}`;

      let legacy = readSaveAt(FS, `${path}.srm`);
      // This store is one per browser and keyed by file name. Cut it loose, or
      // one person's save would leak into the next person's game.
      FS.unmount(SAVES_PATH);

      let install = save;
      let isAdopting =
        !save &&
        legacy !== null &&
        !isBlank(legacy.data) &&
        claimLegacySave(game.id);
      if (isAdopting) install = legacy;

      if (install) {
        try {
          FS.mkdir(directory);
        } catch {
          // already there
        }
        FS.writeFile(`${path}.srm`, install.data);
        if (install.rtc) FS.writeFile(`${path}.rtc`, install.rtc);
        save = install;
      }
      return isAdopting;
    }

    let script = page.document.createElement("script");
    script.src = `${DATA_PATH}loader.js`;
    script.onerror = () => reject(new Error("The emulator didn't load"));
    page.document.body.append(script);
  }).finally(() => URL.revokeObjectURL(romUrl));

  let { FS } = emulator.Module;
  let { gameManager } = emulator;
  let savePath = gameManager.functions.getSaveFilePath();

  // The core decides where its saves live. If that isn't where we put this one,
  // move it there and boot again rather than let the game start from nothing.
  if (save && savePath && !readSaveAt(FS, savePath, save.data)) {
    FS.writeFile(savePath, save.data);
    if (save.rtc) FS.writeFile(rtcPathOf(savePath), save.rtc);
    gameManager.functions.loadSaveFiles();
    gameManager.restart();
  }

  // Its own quick saves live in memory and die with the page.
  gameManager.quickSave = options.onQuickSave;
  gameManager.quickLoad = options.onQuickLoad;

  page.addEventListener(
    "keydown",
    (event) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopImmediatePropagation();
      options.onMenu();
    },
    { capture: true }
  );

  async function takeScreenshot() {
    try {
      // it never clears the last one, and would hand it back as new
      FS.unlink("/screenshot.png");
    } catch {
      // first one
    }
    let timeout = new Promise<null>((resolve) =>
      setTimeout(() => resolve(null), SCREENSHOT_TIMEOUT_MS)
    );
    let image = await Promise.race([gameManager.screenshot(), timeout]);
    return image && copy(image);
  }
  // Taking a picture needs a frame to be drawn, and a paused game draws none.
  // So pausing takes one on the way in, good until the game moves again.
  let pausedPicture: Promise<Bytes | null> | null = null;

  return {
    adoptedLegacySave,
    readSave() {
      if (!savePath) return null;
      gameManager.functions.saveSaveFiles();
      return readSaveAt(FS, savePath);
    },
    captureState: () => copy(gameManager.getState()),
    loadState: (state) => gameManager.loadState(state),
    screenshot: () => pausedPicture ?? takeScreenshot(),
    pause() {
      pads.block();
      audio.pause();
      pausedPicture ??= takeScreenshot();
      emulator.pause();
    },
    resume({ quietly = false } = {}) {
      pausedPicture = null;
      audio.resume();
      emulator.play();
      if (quietly) return;
      emulator.elements.parent.focus();
      pads.unblock();
    },
    restart: () => gameManager.restart(),
  };
}

let rtcPathOf = (path: string) => path.replace(/\.[^.]+$/, ".rtc");

function readSaveAt(
  FS: EmscriptenFS,
  path: string,
  expected?: Bytes
): BatterySave | null {
  let data: Bytes;
  try {
    data = copy(FS.readFile(path));
  } catch {
    return null;
  }
  if (expected && data.length < expected.length) return null;
  try {
    return { data, rtc: copy(FS.readFile(rtcPathOf(path))) };
  } catch {
    return { data, rtc: null };
  }
}

/** Old saves belong to whoever opens the game first; after that they're spent. */
function claimLegacySave(gameId: number) {
  let key = `romstho-legacy-save-claimed:${gameId}`;
  try {
    if (localStorage.getItem(key)) return false;
    localStorage.setItem(key, new Date().toISOString());
    return true;
  } catch {
    return false;
  }
}
