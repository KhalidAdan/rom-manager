/**
 * Asks the browser to keep this page apart from every other site. In return it
 * allows memory shared between threads, which the PSP core can't do without.
 *
 * The page the player sits in needs them as much as the player's own. Moving
 * around the app doesn't load a new page, so any of them could be that one,
 * and they're all sent this way. It means nothing from another site can be
 * shown unless that site agrees; everything here comes from our own server.
 */
export const ISOLATION_HEADERS = {
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Embedder-Policy": "require-corp",
};
