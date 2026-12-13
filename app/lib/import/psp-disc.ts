/** Some of a file, from a browser's File or the server's disk alike. */
type ReadAt = (offset: number, length: number) => Promise<Uint8Array>;

const SECTOR = 2048;
/** Where a disc describes itself. Everything before it is left blank. */
const DESCRIPTION = 16 * SECTOR;

/**
 * Whether this is a PSP game, and not a disc for something else: a folder of
 * old games may well have GameCube or PlayStation 2 ones in it, and they're
 * called .iso too. Only a PSP's has a PSP_GAME folder on it.
 */
export async function isPspDisc(fileName: string, readAt: ReadAt) {
  if (fileName.toLowerCase().endsWith(".cso")) {
    // The same thing squeezed, which hides what's on it. Little else comes
    // this way, so take its word for it.
    return textOf(await readAt(0, 4)) === "CISO";
  }
  let description = await readAt(DESCRIPTION, SECTOR);
  if (description.length < SECTOR) return false;
  if (textOf(description.subarray(1, 6)) !== "CD001") return false;

  // Where to find the list of what's in its outermost folder, and how long
  // that list is
  let numbers = new DataView(description.buffer, description.byteOffset);
  let start = numbers.getUint32(158, true) * SECTOR;
  let length = Math.min(numbers.getUint32(166, true), 32 * SECTOR);
  return textOf(await readAt(start, length)).includes("PSP_GAME");
}

let textOf = (bytes: Uint8Array) => new TextDecoder("latin1").decode(bytes);
