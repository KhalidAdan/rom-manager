import { engineFor } from "../player/engine";

// Same name as in public/sw.js, which serves these when the server can't.
const FILES_CACHE = "romstho-files";

/** Everything the player fetches to run this core, besides the app itself. */
export function emulatorFiles(core: string) {
  let { path, files } = engineFor(core);
  return ["/player.html", ...files(core).map((file) => `${path}/${file}`)];
}

export async function keepEmulatorFiles(core: string) {
  let cache = await caches.open(FILES_CACHE);
  await cache.addAll(emulatorFiles(core));
}

/** Browsers only offer any of this on https (or localhost). */
export function offlineProblem(): string | null {
  if (typeof window === "undefined") return null;
  if (!window.isSecureContext) {
    return "Offline play needs the https address of this server.";
  }
  if (!("serviceWorker" in navigator)) {
    return "This browser can't keep games for offline play.";
  }
  return null;
}
