/** Emulator core for each system, by the name EmulatorJS knows it by. */
export type Core = "mgba" | "gambatte" | "snes9x" | "ppsspp";

type SystemInfo = {
  title: string;
  extensions: string[];
  core: Core;
  /** Folder the core keeps battery saves in. Same layout RetroArch uses. */
  saveDirectory: string;
  /** Its games are discs: too big for the database, so kept as files. */
  isOnDisc?: true;
  /** The Apple TV app can play it. It can't open a shelf with a system it doesn't know. */
  isOnTv?: true;
};

// Order here is the order rows appear in on the explore and couch pages.
export const SYSTEMS: SystemInfo[] = [
  {
    title: "GBA",
    extensions: [".gba"],
    core: "mgba",
    saveDirectory: "mGBA",
    isOnTv: true,
  },
  {
    title: "SNES",
    extensions: [".sfc", ".smc"],
    core: "snes9x",
    saveDirectory: "Snes9x",
    isOnTv: true,
  },
  {
    title: "PSP",
    extensions: [".iso", ".cso"],
    core: "ppsspp",
    saveDirectory: "PPSSPP",
    isOnDisc: true,
  },
  {
    title: "GBC",
    extensions: [".gbc"],
    core: "gambatte",
    saveDirectory: "Gambatte",
    isOnTv: true,
  },
  {
    title: "GB",
    extensions: [".gb"],
    core: "gambatte",
    saveDirectory: "Gambatte",
    isOnTv: true,
  },
];

/** URLs carry the system in either case ("/play/gba/3"), so match loosely. */
export function findSystem(title: string) {
  return SYSTEMS.find(
    (system) => system.title.toLowerCase() === title.toLowerCase()
  );
}

/** The system a file is a game for, going by how its name ends. */
export function systemOfFile(fileName: string) {
  let name = fileName.toLowerCase();
  return SYSTEMS.find(({ extensions }) =>
    extensions.some((extension) => name.endsWith(extension))
  );
}
