import { CantPlayHereError, type PlayableGame } from "./types";

/**
 * Two versions of EmulatorJS, side by side.
 *
 * The PSP core needs the newer one, and it runs on several threads, which
 * browsers allow only on pages sent with the headers in isolation.ts. The
 * other systems stay on the older one: people's snapshots were made by its
 * cores, and so were the Apple TV's.
 */
export type Engine = {
  path: string;
  isThreaded: boolean;
  /** Everything it fetches to run a core, besides its own page. */
  files: (core: string) => string[];
};

const CARTRIDGES: Engine = {
  path: "/emulatorjs/data",
  isThreaded: false,
  files: (core) => [
    "loader.js",
    "emulator.min.js",
    "emulator.min.css",
    "compression/extract7z.js",
    `cores/reports/${core}.json`,
    // It picks one by what the graphics driver supports, so have both.
    `cores/${core}-wasm.data`,
    `cores/${core}-legacy-wasm.data`,
  ],
};

const PSP: Engine = {
  path: "/emulatorjs-psp/data",
  isThreaded: true,
  files: (core) => [
    "loader.js",
    "emulator.min.js",
    "emulator.min.css",
    "compression/extract7z.js",
    "compression/extractzip.js",
    `cores/reports/${core}.json`,
    `cores/${core}-thread-wasm.data`,
    // the fonts and pictures a PSP has built in
    `cores/${core}-assets.zip`,
  ],
};

export let engineFor = (core: string) => (core === "ppsspp" ? PSP : CARTRIDGES);

/** Worth knowing before fetching a whole disc, so this comes first. */
export function checkCanPlay({ core, system }: PlayableGame) {
  if (!engineFor(core).isThreaded || window.crossOriginIsolated) return;
  throw new CantPlayHereError(
    window.isSecureContext
      ? `${system} games don't play in this browser. Chrome and Edge can.`
      : `${system} games need the https address of this server.`,
  );
}
