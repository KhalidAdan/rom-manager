import { SUPPORTED_SYSTEMS_WITH_EXTENSIONS } from "@/lib/const";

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
export function pickRoms(files: Iterable<File>) {
  return [...files].filter((file) =>
    SUPPORTED_SYSTEMS_WITH_EXTENSIONS.some(({ extension }) =>
      file.name.toLowerCase().endsWith(extension)
    )
  );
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
    // XMLHttpRequest, because fetch can't say how much of an upload has gone
    send(file, onBytes, signal) {
      return new Promise((resolve, reject) => {
        let request = new XMLHttpRequest();
        request.open("POST", "/api/roms");
        request.upload.onprogress = ({ loaded }) => onBytes(loaded);
        request.onload = () =>
          request.status < 300
            ? resolve()
            : reject(new Error(`The server said ${request.status}`));
        request.onerror = () => reject(new Error("Couldn't reach the server"));
        request.onabort = () => reject(new Error("Stopped"));
        signal.addEventListener("abort", () => request.abort(), { once: true });
        let form = new FormData();
        form.append("rom", file);
        request.send(form);
      });
    },
  };
}
