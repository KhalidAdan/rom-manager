import { read, readAll, transact } from "../device-db";
import type { SaveKind } from "./types";

export type SaveKey = {
  userId: number;
  gameId: number;
  kind: SaveKind;
  slot: number;
};

/** A save as this device holds it: content plus how it relates to the cloud. */
export type LocalSave = SaveKey & {
  data: Uint8Array<ArrayBuffer>;
  rtc: Uint8Array<ArrayBuffer> | null;
  screenshot: Uint8Array<ArrayBuffer> | null;
  hash: string;
  core: string;
  sramHash: string | null;
  capturedAt: string;
  /** Cloud revision this was made from. */
  baseId: number | null;
  writerId: string;
  /** Not in the cloud yet. */
  dirty: boolean;
};

export interface LocalSaveStore {
  get(key: SaveKey): Promise<LocalSave | null>;
  /**
   * Replace a save based on what's there at that instant, and answer what is
   * there afterwards. The only way to write: an upload finishing while the
   * game saves must not put the older of the two back. Return null to leave
   * things as they are.
   */
  update(
    key: SaveKey,
    change: (current: LocalSave | null) => LocalSave | null
  ): Promise<LocalSave | null>;
  /** Everything of this user's still waiting to be uploaded. */
  dirty(userId: number): Promise<LocalSave[]>;
}

// The user is part of the key: a shared laptop must never hand one person's
// save to another.
export let saveKeyOf = ({ userId, gameId, kind, slot }: SaveKey) =>
  `${userId}:${gameId}:${kind}:${slot}`;

export function createIndexedDbSaveStore(): LocalSaveStore {
  return {
    get: (key) => read<LocalSave>("saves", saveKeyOf(key)),
    update: (key, change) =>
      transact<LocalSave | null>("saves", "readwrite", (store, done) => {
        let request = store.get(saveKeyOf(key));
        request.onsuccess = () => {
          let current: LocalSave | null = request.result ?? null;
          let changed = change(current);
          if (changed) store.put(changed, saveKeyOf(key));
          done(changed ?? current);
        };
      }),
    dirty: async (userId) => {
      let saves = await readAll<LocalSave>("saves");
      return saves.filter((save) => save.userId === userId && save.dirty);
    },
  };
}
