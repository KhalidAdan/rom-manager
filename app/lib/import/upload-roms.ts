import { randomId } from "@/lib/device";
import { systemOfFile } from "@/lib/systems";
import { withTries } from "@/lib/with-tries";
import { PIECE_BYTES } from "./limits";
import { isPspDisc } from "./psp-disc";

export type UploadProgress = {
  /** Files finished with, whether they went up or failed. */
  done: number;
  total: number;
  bytesSent: number;
  bytesTotal: number;
  fileName: string;
};

export type UploadResult = {
  uploaded: number;
  alreadyHere: number;
  failed: File[];
  /** Whether the server has ROMs to add now, from this upload or one cut short. */
  isWaiting: boolean;
};

/** The server doesn't want it. Sending it again won't change that. */
class RefusedError extends Error {
  constructor(status: number) {
    super(`The server said ${status}`);
  }
}

export type ServerRoms = { fileNames: string[]; isWaiting: boolean };

export interface RomApi {
  /** What the server has already, in the library or on its way there. */
  list(): Promise<ServerRoms>;
  send(
    file: File,
    onBytes: (sent: number) => void,
    signal: AbortSignal
  ): Promise<void>;
}

/** The ones we can play. A ROM folder is full of other things. */
export async function pickRoms(files: Iterable<File>) {
  let roms: File[] = [];
  for (let file of files) if (await isRom(file)) roms.push(file);
  return roms;
}

async function isRom(file: File) {
  let system = systemOfFile(file.name);
  if (!system?.isOnDisc) return system !== undefined;
  // Finding out only once it's on the server would be a long way to send it
  let readAt = async (offset: number, length: number) =>
    new Uint8Array(await file.slice(offset, offset + length).arrayBuffer());
  return await isPspDisc(file.name, readAt).catch(() => false);
}

/**
 * Sends ROMs one after the other, leaving out what the server has already. One
 * that fails doesn't stop the rest: it comes back in `failed`, to try again.
 */
export async function uploadRoms(
  files: File[],
  api: RomApi,
  onProgress: (progress: UploadProgress) => void,
  signal: AbortSignal = new AbortController().signal
): Promise<UploadResult> {
  let server = await api.list();
  let here = new Set(server.fileNames);
  let toSend = files.filter((file) => !here.has(file.name));
  let bytesTotal = toSend.reduce((sum, file) => sum + file.size, 0);
  let bytesBefore = 0;
  let failed: File[] = [];

  for (let [done, file] of toSend.entries()) {
    signal.throwIfAborted();
    let report = (sent: number) =>
      onProgress({
        done,
        total: toSend.length,
        // The form around a file is sent too, so this can run slightly over
        bytesSent: bytesBefore + Math.min(sent, file.size),
        bytesTotal,
        fileName: file.name,
      });
    report(0);
    try {
      await api.send(file, report, signal);
    } catch (error) {
      signal.throwIfAborted();
      console.error(`Couldn't upload ${file.name}:`, error);
      failed.push(file);
    }
    bytesBefore += file.size;
  }

  signal.throwIfAborted();
  let uploaded = toSend.length - failed.length;
  return {
    uploaded,
    alreadyHere: files.length - toSend.length,
    failed,
    isWaiting: server.isWaiting || uploaded > 0,
  };
}

export function createRomApi(): RomApi {
  return {
    async list() {
      let response = await fetch("/api/roms");
      if (!response.ok) throw new Error(`The server said ${response.status}`);
      return await response.json();
    },
    async send(file, onBytes, signal) {
      if (systemOfFile(file.name)?.isOnDisc) {
        return await sendInPieces(file, onBytes, signal);
      }
      let form = new FormData();
      form.append("rom", file);
      await post("/api/roms", form, onBytes, signal);
    },
  };
}

/** A disc is too long a wait for one request, and too much to start over. */
async function sendInPieces(
  file: File,
  onBytes: (sent: number) => void,
  signal: AbortSignal
) {
  let disc = { uploadId: randomId(), name: file.name, size: String(file.size) };
  for (let offset = 0; offset < file.size; offset += PIECE_BYTES) {
    let url = `/api/discs?${new URLSearchParams({ ...disc, offset: String(offset) })}`;
    let piece = file.slice(offset, offset + PIECE_BYTES);
    let status = await withTries(
      () => post(url, piece, (sent) => onBytes(offset + sent), signal),
      (error) => error instanceof RefusedError || signal.aborted
    );
    if (status === 200) return; // it has this game already
  }
}

/** XMLHttpRequest, because fetch can't say how much of an upload has gone. */
function post(
  url: string,
  body: XMLHttpRequestBodyInit,
  onBytes: (sent: number) => void,
  signal: AbortSignal
): Promise<number> {
  return new Promise((resolve, reject) => {
    let request = new XMLHttpRequest();
    let stop = () => request.abort();
    request.open("POST", url);
    request.upload.onprogress = ({ loaded }) => onBytes(loaded);
    request.onload = () => {
      let { status } = request;
      if (status < 300) resolve(status);
      else if (status < 500) reject(new RefusedError(status));
      else reject(new Error(`The server said ${status}`));
    };
    request.onerror = () => reject(new Error("Couldn't reach the server"));
    request.onabort = () => reject(new Error("Stopped"));
    request.onloadend = () => signal.removeEventListener("abort", stop);
    signal.addEventListener("abort", stop, { once: true });
    request.send(body);
  });
}
