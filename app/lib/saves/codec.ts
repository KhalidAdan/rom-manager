// Web-standard APIs only, so the same code runs in the browser and in Node.

type Bytes = Uint8Array<ArrayBuffer>;

export async function sha256(data: Bytes): Promise<string> {
  let digest = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0")
  ).join("");
}

export async function gzip(data: Bytes): Promise<Bytes> {
  let stream = new Blob([data])
    .stream()
    .pipeThrough(new CompressionStream("gzip"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

export class TooLargeError extends Error {}

/** Decompress, giving up as soon as the output passes `maxBytes`. */
export async function gunzip(data: Bytes, maxBytes: number): Promise<Bytes> {
  let reader = new Blob([data])
    .stream()
    .pipeThrough(new DecompressionStream("gzip"))
    .getReader();
  let chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    let { done, value } = await reader.read();
    if (done || !value) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      throw new TooLargeError(`Save is larger than ${maxBytes} bytes`);
    }
    chunks.push(value);
  }
  let result = new Uint8Array(total);
  let offset = 0;
  for (let chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return result;
}

/**
 * Fresh cartridge memory is one repeated byte (0xFF or 0x00). A core that
 * failed to pick up its save looks exactly like this, so a blank must never
 * replace real progress.
 */
export function isBlank(data: Uint8Array): boolean {
  let first = data[0];
  if (first !== 0xff && first !== 0x00) return data.length === 0;
  return data.every((byte) => byte === first);
}

export function sameBytes(a: Uint8Array | null, b: Uint8Array | null) {
  if (a === b) return true;
  if (!a || !b || a.length !== b.length) return false;
  // Not every(): a PSP snapshot is 42 MB, and it would freeze the game for a
  // quarter of a second where this takes 35 ms.
  for (let index = 0; index < a.length; index += 1) {
    if (a[index] !== b[index]) return false;
  }
  return true;
}
