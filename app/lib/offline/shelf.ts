import { erase, read, readAll, transact, write } from "../device-db";
import type { PlayableGame } from "../player/types";

/** A game kept on this device, minus the ROM, which is too big to list. */
export type ShelvedGame = {
  userId: number;
  game: PlayableGame;
  /** When the loan runs out. After that it needs the server to agree again. */
  expiresAt: string;
  size: number;
  cover: Blob | null;
};

export interface OfflineShelf {
  list(userId: number): Promise<ShelvedGame[]>;
  get(userId: number, gameId: number): Promise<ShelvedGame | null>;
  rom(userId: number, gameId: number): Promise<Blob | null>;
  add(entry: ShelvedGame, rom: Blob): Promise<void>;
  extend(userId: number, gameId: number, expiresAt: string): Promise<void>;
  remove(userId: number, gameId: number): Promise<void>;
}

export let keyOf = (userId: number, gameId: number) => `${userId}:${gameId}`;

export function createOfflineShelf(): OfflineShelf {
  return {
    async list(userId) {
      let entries = await readAll<ShelvedGame>("shelf");
      return entries
        .filter((entry) => entry.userId === userId)
        .sort((a, b) => a.game.title.localeCompare(b.game.title));
    },
    get: (userId, gameId) => read<ShelvedGame>("shelf", keyOf(userId, gameId)),
    rom: (userId, gameId) => read<Blob>("roms", keyOf(userId, gameId)),
    async add(entry, rom) {
      let key = keyOf(entry.userId, entry.game.id);
      // in this order, so whatever is listed can really be played
      await write("roms", key, rom);
      await write("shelf", key, entry);
    },
    extend: (userId, gameId, expiresAt) =>
      transact<void>("shelf", "readwrite", (store) => {
        let key = keyOf(userId, gameId);
        let request = store.get(key);
        request.onsuccess = () => {
          if (request.result) store.put({ ...request.result, expiresAt }, key);
        };
      }),
    async remove(userId, gameId) {
      let key = keyOf(userId, gameId);
      await erase("shelf", key);
      await erase("roms", key);
    },
  };
}

let hasRunOut = (entry: ShelvedGame, now = Date.now()) =>
  Date.parse(entry.expiresAt) <= now;

export function canPlayOffline(entry: ShelvedGame, now = Date.now()) {
  return !hasRunOut(entry, now);
}
