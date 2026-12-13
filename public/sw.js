/*
 * Keeps the app openable when the server can't be reached.
 *
 * Deliberately small. Online, everything comes from the server as if this
 * weren't here. Offline there is one page, /offline, which plays the games
 * kept on this device. Saves and ROMs live in IndexedDB (app/lib/device-db.ts),
 * not here, so clearing these caches never costs anyone their progress.
 */
const SHELL = "romstho-shell"; // the /offline page and the code it runs
const FILES = "romstho-files"; // the emulator, also filled by game-files.ts
const PATIENCE_MS = 10_000;

// Sign-in and downloads are conversations with the server. Stay out of them.
const NEVER = /^\/(api|auth|sign-in|authenticate|deck)(\/|$)/;
const GAME_FILES = /^\/(emulatorjs(-psp)?\/|icons\/|player\.html$|art-placeholder\.svg$|favicon\.ico$)/;
const PERMANENT = /^\/(assets|fonts)\//;

self.addEventListener("install", (event) => {
  self.skipWaiting();
  event.waitUntil(refreshShell());
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

// Sent whenever the app opens, since a new build doesn't change this file.
self.addEventListener("message", (event) => {
  if (event.data?.type === "refresh-shell") {
    event.waitUntil(refreshShell().catch(() => {}));
  }
});

self.addEventListener("fetch", (event) => {
  let { request } = event;
  let url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin) return;
  if (NEVER.test(url.pathname)) return;

  if (PERMANENT.test(url.pathname)) {
    event.respondWith(cachedFirst(request));
  } else if (GAME_FILES.test(url.pathname)) {
    event.respondWith(serverFirst(request, url));
  } else if (request.mode === "navigate") {
    event.respondWith(openPage(request, url));
  }
});

async function refreshShell() {
  // signed out, so nobody's details end up in a page others may see
  let response = await fetch("/offline", {
    credentials: "omit",
    cache: "no-store",
  });
  if (!response.ok || response.redirected) {
    throw new Error(`/offline answered ${response.status}`);
  }
  let html = await response.clone().text();
  let cache = await caches.open(SHELL);
  let previous = await cache.match("/offline");
  if (previous && (await previous.text()) === html) return;

  let files = new Set(
    [...html.matchAll(/["'](\/(?:assets|fonts)\/[^"'\\]+)["']/g)].map(
      ([, path]) => path
    )
  );
  // all of it, or keep the version we have
  await cache.addAll(files);
  await cache.put("/offline", response);

  for (let request of await cache.keys()) {
    let { pathname } = new URL(request.url);
    if (pathname.startsWith("/assets/") && !files.has(pathname)) {
      await cache.delete(request);
    }
  }
}

async function cachedFirst(request) {
  return (await caches.match(request)) ?? (await fetch(request));
}

async function serverFirst(request, url) {
  let cached = await caches.match(url.pathname);
  let fromServer = fetch(request).then(async (response) => {
    if (!response.ok) throw new Error(`Answered ${response.status}`);
    let cache = await caches.open(FILES);
    await cache.put(url.pathname, response.clone());
    return response;
  });
  if (!cached) return await fromServer;
  return await Promise.race([
    fromServer.catch(() => cached),
    after(PATIENCE_MS, cached),
  ]);
}

async function openPage(request, url) {
  let shell = await caches.match("/offline");
  if (!shell) return await fetch(request);

  let isOfflinePage = url.pathname === "/offline";
  let fromServer = fetch(request).then((response) => {
    // what a proxy says when the server behind it is off
    if ([502, 503, 504].includes(response.status)) throw new Error("Down");
    return response;
  });
  let game = /^\/play\/[^/]+\/(\d+)/.exec(url.pathname);
  let fallBack = () =>
    isOfflinePage
      ? shell
      : Response.redirect(game ? `/offline?play=${game[1]}` : "/offline");

  return await Promise.race([
    fromServer.catch(fallBack),
    after(PATIENCE_MS).then(fallBack),
  ]);
}

function after(ms, value) {
  return new Promise((resolve) => setTimeout(() => resolve(value), ms));
}
