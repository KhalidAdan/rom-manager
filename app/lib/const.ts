import { SYSTEMS } from "./systems";

export const SUPPORTED_SYSTEMS_WITH_EXTENSIONS = SYSTEMS.flatMap((system) =>
  system.extensions.map((extension) => ({ extension, title: system.title }))
);

export const MAX_UPLOAD_SIZE = 1024 * 1024 * 5;
export const ROM_MAX_SIZE = 1024 * 1024 * 24;

// IGDB's numbers for what kind of thing an entry is
export const GAME_TYPE_MAIN_GAME = 0;
export const GAME_TYPE_BUNDLE = 3;
export const GAME_TYPE_MOD = 5;
export const GAME_TYPE_REMAKE = 8;
export const GAME_TYPE_EXPANDED_GAME = 10;
export const GAME_TYPE_PORT = 11;

export const CACHE_TTL = 900_000;
export const CLIENT_CACHE_TTL = 300_000;
export const CACHE_SWR = 150_000;

export const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

// Per user: the page leads with that person's last played game.
export const EXPLORE_CACHE_KEY = (userId: number) => `explore-${userId}`;
// The browser's copy is wiped on sign in and out instead, see Login.
export const EXPLORE_CLIENT_CACHE_KEY = "explore";
export const GENRE_CACHE_KEY = (genreId: string, userId?: number) =>
  userId === undefined ? `genre-${genreId}` : `genre-${genreId}-${userId}`;
export const DETAILS_CACHE_KEY = (gameId: number) => `game-${gameId}`;

export const BORROW_LIMIT = 5;
export const POLLING_INTERVAL = 2000;

// Long enough for a long visit somewhere without the loan lapsing halfway.
export const OFFLINE_LOAN_MS = 30 * 24 * 60 * 60 * 1000;
