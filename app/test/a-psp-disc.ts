const SECTOR = 2048;

/**
 * The smallest thing that passes for a disc, with one folder on it. The first
 * part is random, so that pieces put back in the wrong order show.
 */
export function aPspDisc({ size = 40 * SECTOR, folder = "PSP_GAME" } = {}) {
  let disc = new Uint8Array(size);
  for (let byte = 0; byte < 16 * SECTOR; byte += 1) {
    disc[byte] = Math.floor(Math.random() * 256);
  }
  let text = new TextEncoder();
  disc.set(text.encode("CD001"), 16 * SECTOR + 1);
  let numbers = new DataView(disc.buffer);
  numbers.setUint32(16 * SECTOR + 158, 20, true); // its contents: sector 20
  numbers.setUint32(16 * SECTOR + 166, SECTOR, true);
  disc.set(text.encode(folder), 20 * SECTOR + 33);
  return disc;
}
