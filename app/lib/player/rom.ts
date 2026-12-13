import { OfflineError, RejectedError } from "../saves/cloud-api";
import { findSystem } from "../systems";
import { withTries } from "../with-tries";
import type { OnProgress, PlayableGame } from "./types";

/** Discs this browser has had before, so the next sitting starts at once. */
const DISCS_CACHE = "romstho-discs";
/** They're a gigabyte or so each, so only the last few. */
const DISCS_KEPT = 3;

export async function downloadRom(
  game: PlayableGame,
  onProgress: OnProgress = () => {},
): Promise<Blob> {
  let url = `/api/games/${game.id}/rom`;
  if (findSystem(game.system)?.isOnDisc) {
    return await downloadDisc(url, onProgress);
  }
  return await (await ask(url)).blob();
}

async function ask(url: string, options: RequestInit = {}) {
  let response: Response;
  try {
    response = await fetch(url, options);
  } catch (error) {
    throw new OfflineError(String(error));
  }
  if (response.ok || response.status === 304) return response;
  if (response.status >= 500) {
    throw new OfflineError(`Server answered ${response.status}`);
  }
  throw new RejectedError(response.status, "Couldn't fetch this game.");
}

async function downloadDisc(url: string, onProgress: OnProgress) {
  let cache = await caches.open(DISCS_CACHE);
  let kept = await cache.match(url);
  let eTag = kept?.headers.get("ETag");
  // Asked even when it's here: the server decides who may play
  let first = await askForPiece(url, 0, eTag ? { "If-None-Match": eTag } : {});
  if (kept && first.status === 304) return await kept.blob();

  try {
    await cache.delete(url);
    await makeRoom(cache);
    // Straight to disk, so it's never all in memory
    await cache.put(url, joinPieces(url, first, onProgress));
    let fresh = await cache.match(url);
    if (fresh) return await fresh.blob();
  } catch (error) {
    // No room, or no connection, and the second will show itself just below
    console.warn("[player] couldn't keep this disc:", error);
    await cache.delete(url);
  }
  return await joinPieces(url, await askForPiece(url, 0), onProgress).blob();
}

let askForPiece = (url: string, offset: number, headers: HeadersInit = {}) =>
  ask(url, {
    headers: { ...headers, Range: `bytes=${offset}-` },
    cache: "no-store", // or the browser files every piece a second time
  });

/** One whole disc out of the pieces the server hands over, one at a time. */
function joinPieces(url: string, first: Response, onProgress: OnProgress) {
  let size = Number(first.headers.get("Content-Range")?.split("/")[1]);
  let bytes = 0;
  let inHand: Response | null = first;
  let next = async () => {
    let response = inHand ?? (await askForPiece(url, bytes));
    inHand = null;
    return new Uint8Array(await response.arrayBuffer());
  };
  let disc = new ReadableStream<Uint8Array>({
    async pull(controller) {
      let piece = await withTries(next, (e) => e instanceof RejectedError);
      bytes += piece.byteLength;
      onProgress(bytes, size);
      controller.enqueue(piece);
      if (bytes >= size) controller.close();
    },
  });
  return new Response(disc, {
    headers: {
      ETag: first.headers.get("ETag") ?? "",
      "Content-Length": String(size),
    },
  });
}

/** The oldest come first, and one more is on its way. */
async function makeRoom(cache: Cache) {
  let here = await cache.keys();
  let extra = here.slice(0, Math.max(0, here.length - DISCS_KEPT + 1));
  await Promise.all(extra.map((request) => cache.delete(request)));
}
