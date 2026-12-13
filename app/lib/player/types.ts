export type Bytes = Uint8Array<ArrayBuffer>;

/** Everything needed to play a game, whether it came from the server or disk. */
export type PlayableGame = {
  id: number;
  title: string;
  fileName: string;
  system: string;
  core: string;
  /** Where the core keeps its battery saves, as RetroArch names it. */
  saveDirectory: string;
};

export type BatterySave = { data: Bytes; rtc: Bytes | null };

/** How much of a game has arrived, for the ones that take a while. */
export type OnProgress = (bytes: number, total: number) => void;

/** This browser is missing something the game needs. Trying again won't help. */
export class CantPlayHereError extends Error {}

/** A running game. Everything the rest of the app may know about emulation. */
export interface Emulator {
  readSave(): BatterySave | null;
  captureState(): Bytes;
  loadState(state: Bytes): void;
  /** A PNG of the current frame, or null if none could be had. */
  screenshot(): Promise<Bytes | null>;
  pause(): void;
  /** `quietly` runs the game on without listening to the controller. */
  resume(options?: { quietly?: boolean }): void;
  restart(): void;
  /** True when it booted from a save made here before cloud saves existed. */
  adoptedLegacySave: boolean;
}

export type BootOptions = {
  game: PlayableGame;
  rom: Blob;
  save: BatterySave | null;
  /** The player asked for the menu, from inside the game. */
  onMenu: () => void;
  onQuickSave: () => void;
  onQuickLoad: () => void;
};
