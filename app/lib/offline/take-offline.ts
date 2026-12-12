import type { PlayableGame } from "../player/types";
import { OfflineError, RejectedError, type CloudApi } from "../saves/cloud-api";
import type { LocalSaveStore } from "../saves/local-store";
import { flushOutbox, SaveSync } from "../saves/save-sync";
import { MANUAL_STATE_SLOTS } from "../saves/types";
import type { OfflineShelf } from "./shelf";

/** Renew when a loan gets this close to running out. */
const RENEW_WITHIN_MS = 21 * 24 * 60 * 60 * 1000;

type Deps = {
  userId: number;
  cloud: CloudApi;
  store: LocalSaveStore;
  shelf: OfflineShelf;
};

/**
 * Put a game on this device along with everything it needs to be picked up
 * mid-flight: the ROM, the emulator, the save and the save states.
 */
export async function takeOffline(
  game: PlayableGame,
  {
    userId,
    cloud,
    store,
    shelf,
    loadRom,
    loadCover,
    keepEmulator,
  }: Deps & {
    loadRom: () => Promise<Blob>;
    loadCover: () => Promise<Blob | null>;
    keepEmulator: (core: string) => Promise<void>;
  }
) {
  let { expiresAt } = await cloud.takeOffline(game.id);
  let sync = new SaveSync({
    userId,
    gameId: game.id,
    core: game.core,
    store,
    cloud,
  });

  let [rom, cover] = await Promise.all([
    loadRom(),
    loadCover().catch(() => null),
    keepEmulator(game.core),
    sync.prepare(),
    ...MANUAL_STATE_SLOTS.map((slot) => sync.loadState(slot)),
  ]);
  await shelf.add({ userId, game, expiresAt, size: rom.size, cover }, rom);
  return { expiresAt };
}

/**
 * What a device does whenever it can reach the server: hand in saves made
 * without it, renew loans, and put back games that are no longer on loan.
 */
export async function checkIn({ userId, cloud, store, shelf }: Deps) {
  let { uploaded, remaining } = await flushOutbox({ userId, store, cloud });

  try {
    let shelved = await shelf.list(userId);
    if (shelved.length === 0) return { uploaded, remaining };

    let loans = await cloud.loans();
    for (let { game, expiresAt } of shelved) {
      let loan = loans.find(({ gameId }) => gameId === game.id);
      if (!loan) {
        // returned from another device, or an admin took it back
        await shelf.remove(userId, game.id);
        continue;
      }
      let timeLeft = Date.parse(loan.expiresAt) - Date.now();
      let current =
        timeLeft < RENEW_WITHIN_MS ? await cloud.takeOffline(game.id) : loan;
      if (current.expiresAt !== expiresAt) {
        await shelf.extend(userId, game.id, current.expiresAt);
      }
    }
  } catch (error) {
    // gone again, or signed out: what's here stays playable until it runs out
    let isExpected =
      error instanceof OfflineError || error instanceof RejectedError;
    if (!isExpected) throw error;
  }
  return { uploaded, remaining };
}
