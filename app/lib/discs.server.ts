import { randomUUID } from "node:crypto";
import { createWriteStream } from "node:fs";
import {
  mkdir,
  open,
  readdir,
  rename,
  rm,
  stat,
  statfs,
} from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream as NodeReadableStream } from "node:stream/web";
import { isPspDisc } from "./import/psp-disc";

/**
 * Games that came on a disc. One can be 1.8 GB, more than a row in the
 * database should hold, so each is a file of its own in DISCS_FOLDER and the
 * database keeps its name. Back that folder up along with the database.
 *
 * A disc arrives in pieces, in order, into `.arriving`, and moves in beside
 * the others once it's whole.
 */
let folder = () => path.resolve(process.env.DISCS_FOLDER ?? "./prisma/discs");
let arriving = () => path.join(folder(), ".arriving");

/** Left free after a disc, for whatever else uses that disk. */
const SPARE_BYTES = 500 * 1000 * 1000;
/** An upload nobody has added to for this long was given up on. */
const ABANDONED_MS = 24 * 60 * 60 * 1000;

export class DiscError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

/** Only ever a name we made up ourselves, so it can't lead out of the folder. */
let pathOf = (disc: string) => path.join(folder(), path.basename(disc));
let arrivingPathOf = (uploadId: string) =>
  path.join(arriving(), path.basename(uploadId));

/** Make way for a disc, or say that there's no room. */
export async function expectDisc(size: number) {
  await mkdir(arriving(), { recursive: true });
  for (let name of await readdir(arriving())) {
    let file = path.join(arriving(), name);
    let { mtimeMs } = await stat(file);
    if (Date.now() - mtimeMs > ABANDONED_MS) await rm(file, { force: true });
  }
  let disk = await statfs(folder());
  if (disk.bavail * disk.bsize < size + SPARE_BYTES) {
    throw new DiscError(507, "There isn't room for this game on the server");
  }
}

/**
 * Put one piece where it belongs. The same piece can come twice, when the
 * answer to the first got lost, and lands in the same place.
 */
export async function receivePiece(
  uploadId: string,
  offset: number,
  piece: ReadableStream<Uint8Array>,
) {
  let file = arrivingPathOf(uploadId);
  let here = await stat(file).catch(() => null);
  if (offset > (here?.size ?? 0)) {
    throw new DiscError(409, "Part of this game is missing, send it again");
  }
  await pipeline(
    Readable.fromWeb(piece as NodeReadableStream),
    createWriteStream(file, { flags: here ? "r+" : "w", start: offset }),
  );
}

/** Every piece is here. Returns the name the disc is kept under. */
export async function finishDisc(
  uploadId: string,
  { size, extension }: { size: number; extension: string },
) {
  let file = arrivingPathOf(uploadId);
  if ((await stat(file)).size !== size || !(await isGame(file, extension))) {
    await rm(file, { force: true });
    throw new DiscError(400, "That isn't a PSP game");
  }
  let disc = `${randomUUID()}${extension}`;
  await rename(file, pathOf(disc));
  return disc;
}

async function isGame(file: string, extension: string) {
  let handle = await open(file);
  try {
    return await isPspDisc(extension, async (offset, length) => {
      let part = new Uint8Array(length);
      let { bytesRead } = await handle.read(part, 0, length, offset);
      return part.subarray(0, bytesRead);
    });
  } finally {
    await handle.close();
  }
}

/** Null when the file is gone, or the folder isn't there. */
export async function sizeOfDisc(disc: string) {
  return (await stat(pathOf(disc)).catch(() => null))?.size ?? null;
}

/** A piece of a disc, shorter than asked for if that's where it ends. */
export async function readDisc(disc: string, offset: number, length: number) {
  let handle = await open(pathOf(disc));
  try {
    let piece = new Uint8Array(length);
    let { bytesRead } = await handle.read(piece, 0, length, offset);
    return piece.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }
}

export async function throwAwayDisc(disc: string) {
  await rm(pathOf(disc), { force: true });
}
