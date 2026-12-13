import type { Bytes } from "./types";

/**
 * A PSP game saves files to a memory stick, where a cartridge has one block of
 * memory. Everything else here, from the history to carrying on from another
 * device, works on one block. So the files travel as one: a plain zip, which
 * you can also open yourself after downloading a save.
 *
 * The same files always make the same zip, because that's how a save is
 * recognised as unchanged.
 */
export type StickFile = { path: string; data: Bytes; changedAt: Date };

export class NotAMemoryStickError extends Error {}

const FILE_MARK = 0x04034b50;
const LISTING_MARK = 0x02014b50;
const END_MARK = 0x06054b50;
const FILE_HEADER = 30;
const LISTING_HEADER = 46;
const END_HEADER = 22;
const NAMES_ARE_UTF8 = 0x0800;

export function packStick(files: StickFile[]): Bytes {
  let entries = [...files]
    .sort((a, b) => (a.path < b.path ? -1 : 1))
    .map((file) => ({
      ...file,
      name: new TextEncoder().encode(file.path),
      checksum: crc32(file.data),
      time: toZipTime(file.changedAt),
    }));
  let size = entries.reduce(
    (sum, { name, data }) =>
      sum + FILE_HEADER + LISTING_HEADER + 2 * name.length + data.length,
    END_HEADER,
  );
  let zip = new Uint8Array(size);
  let view = new DataView(zip.buffer);
  let at = 0;

  /** The fields a file's own header and its line in the listing share. */
  let describe = (start: number, { name, data, checksum, time }: Entry) => {
    view.setUint16(start, 20, true); // any unzip since 1993 will do
    view.setUint16(start + 2, NAMES_ARE_UTF8, true);
    view.setUint32(start + 6, time, true);
    view.setUint32(start + 10, checksum, true);
    view.setUint32(start + 14, data.length, true);
    view.setUint32(start + 18, data.length, true);
    view.setUint16(start + 22, name.length, true);
  };
  type Entry = (typeof entries)[number];

  let starts = entries.map((entry) => {
    let start = at;
    view.setUint32(at, FILE_MARK, true);
    describe(at + 4, entry);
    zip.set(entry.name, at + FILE_HEADER);
    zip.set(entry.data, at + FILE_HEADER + entry.name.length);
    at += FILE_HEADER + entry.name.length + entry.data.length;
    return start;
  });

  let listing = at;
  for (let [index, entry] of entries.entries()) {
    view.setUint32(at, LISTING_MARK, true);
    view.setUint16(at + 4, 20, true);
    describe(at + 6, entry);
    view.setUint32(at + 42, starts[index], true);
    zip.set(entry.name, at + LISTING_HEADER);
    at += LISTING_HEADER + entry.name.length;
  }

  view.setUint32(at, END_MARK, true);
  view.setUint16(at + 8, entries.length, true);
  view.setUint16(at + 10, entries.length, true);
  view.setUint32(at + 12, at - listing, true);
  view.setUint32(at + 16, listing, true);
  return zip;
}

/** Only reads what `packStick` made: a zip from elsewhere may be compressed. */
export function unpackStick(zip: Bytes): StickFile[] {
  let view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  let files: StickFile[] = [];
  let at = 0;
  try {
    while (view.getUint32(at, true) === FILE_MARK) {
      let isCompressed = view.getUint16(at + 8, true) !== 0;
      let time = view.getUint32(at + 10, true);
      let checksum = view.getUint32(at + 14, true);
      let size = view.getUint32(at + 18, true);
      let nameEnd = at + FILE_HEADER + view.getUint16(at + 26, true);
      let start = nameEnd + view.getUint16(at + 28, true);
      let path = new TextDecoder().decode(
        zip.subarray(at + FILE_HEADER, nameEnd),
      );
      let data = zip.slice(start, start + size);
      let isWhole = data.length === size && crc32(data) === checksum;
      if (isCompressed || !isWhole || !staysOnTheStick(path)) {
        throw new NotAMemoryStickError();
      }
      files.push({ path, data, changedAt: fromZipTime(time) });
      at = start + size;
    }
    if (files.length === 0 || view.getUint32(at, true) !== LISTING_MARK) {
      throw new NotAMemoryStickError();
    }
  } catch {
    // reading past the end lands here too
    throw new NotAMemoryStickError("That isn't a PSP save from here");
  }
  return files;
}

/** Someone can upload one of these, so its names could say anything. */
function staysOnTheStick(path: string) {
  return (
    !path.includes("\\") &&
    path
      .split("/")
      .every((part) => part !== "" && part !== "." && part !== "..")
  );
}

// Zips count in two-second steps from 1980. UTC, so a save means the same
// moment wherever it's unpacked.
function toZipTime(date: Date) {
  let years = Math.max(0, date.getUTCFullYear() - 1980);
  let day = (years << 9) | ((date.getUTCMonth() + 1) << 5) | date.getUTCDate();
  let time =
    (date.getUTCHours() << 11) |
    (date.getUTCMinutes() << 5) |
    (date.getUTCSeconds() >> 1);
  return ((day << 16) | time) >>> 0;
}

function fromZipTime(stamp: number) {
  let day = stamp >>> 16;
  return new Date(
    Date.UTC(
      (day >> 9) + 1980,
      ((day >> 5) & 15) - 1,
      day & 31,
      (stamp >> 11) & 31,
      (stamp >> 5) & 63,
      (stamp & 31) * 2,
    ),
  );
}

const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, byte) => {
  for (let bit = 0; bit < 8; bit += 1) {
    byte = byte & 1 ? (byte >>> 1) ^ 0xedb88320 : byte >>> 1;
  }
  return byte;
});

function crc32(data: Uint8Array) {
  let crc = 0xffffffff;
  for (let byte of data) crc = CRC_TABLE[(crc ^ byte) & 255] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}
