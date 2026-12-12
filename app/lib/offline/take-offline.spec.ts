import "@/test/database";

import { prisma } from "@/lib/prisma.server";
import { returnGame } from "@/queries/details/return-game";
import { aDevice } from "@/test/devices";
import { aGame, aUser, sram } from "@/test/factories";
import { describe, expect, it } from "vitest";
import { keyOf, type OfflineShelf, type ShelvedGame } from "./shelf";
import { checkIn, takeOffline } from "./take-offline";

const DAY_MS = 24 * 60 * 60 * 1000;

function inMemoryShelf(): OfflineShelf {
  let entries = new Map<string, { entry: ShelvedGame; rom: Blob }>();
  return {
    list: async (userId) =>
      [...entries.values()]
        .map(({ entry }) => entry)
        .filter((entry) => entry.userId === userId),
    get: async (userId, gameId) =>
      entries.get(keyOf(userId, gameId))?.entry ?? null,
    rom: async (userId, gameId) =>
      entries.get(keyOf(userId, gameId))?.rom ?? null,
    add: async (entry, rom) => {
      entries.set(keyOf(entry.userId, entry.game.id), { entry, rom });
    },
    extend: async (userId, gameId, expiresAt) => {
      let found = entries.get(keyOf(userId, gameId));
      if (found) found.entry = { ...found.entry, expiresAt };
    },
    remove: async (userId, gameId) => {
      entries.delete(keyOf(userId, gameId));
    },
  };
}

async function aLaptopGoingAway() {
  let user = await aUser();
  let game = await aGame({ title: "Golden Sun" });
  let laptop = { ...aDevice(user.id, "Laptop"), shelf: inMemoryShelf() };
  let deps = { userId: user.id, ...laptop };
  let playable = {
    id: game.id,
    title: game.title,
    fileName: game.fileName,
    system: "GBA",
    core: "mgba",
    saveDirectory: "mGBA",
  };
  return {
    user,
    game,
    laptop,
    deck: aDevice(user.id, "Steam Deck"),
    pack: () =>
      takeOffline(playable, {
        ...deps,
        loadRom: async () => new Blob(["rom"]),
        loadCover: async () => null,
        keepEmulator: async () => {},
      }),
    comeHome: () => checkIn(deps),
  };
}

let battery = (progress: string) => ({
  data: sram(progress),
  rtc: null,
  screenshot: null,
});

let daysLeft = (entry: ShelvedGame | null) =>
  Math.round((Date.parse(entry!.expiresAt) - Date.now()) / DAY_MS);

describe("taking a game offline", () => {
  it("brings the save made on another device along", async () => {
    let { deck, laptop, game, pack } = await aLaptopGoingAway();
    let onDeck = deck.launch(game.id);
    await onDeck.recordSram(battery("gym 3"));
    await onDeck.flush();

    await pack();
    laptop.network.online = false;

    let plan = await laptop.launch(game.id).prepare();
    expect(new TextDecoder().decode(plan.sram!.data)).toContain("gym 3");
  });

  it("holds the loan long enough for a visit", async () => {
    let { user, game, laptop, pack } = await aLaptopGoingAway();

    await pack();

    expect(daysLeft(await laptop.shelf.get(user.id, game.id))).toBe(30);
  });

  it("keeps nothing when someone else has the game", async () => {
    let { user, game, laptop, pack } = await aLaptopGoingAway();
    let sibling = await aUser();
    await aDevice(sibling.id, "Phone").cloud.startSession(game.id);

    await expect(pack()).rejects.toThrow();

    expect(await laptop.shelf.list(user.id)).toEqual([]);
  });
});

describe("coming back online", () => {
  it("uploads what was played while away", async () => {
    let { deck, laptop, game, pack, comeHome } = await aLaptopGoingAway();
    await pack();
    laptop.network.online = false;
    let away = laptop.launch(game.id);
    await away.prepare();
    await away.recordSram(battery("beat the game on the train"));
    laptop.network.online = true;

    expect(await comeHome()).toEqual({ uploaded: 1, remaining: 0 });

    let plan = await deck.launch(game.id).prepare();
    expect(new TextDecoder().decode(plan.sram!.data)).toContain("on the train");
  });

  it("renews a loan that is running down", async () => {
    let { user, game, laptop, pack, comeHome } = await aLaptopGoingAway();
    await pack();
    await prisma.borrowVoucher.update({
      where: { gameId: game.id },
      data: { expiresAt: new Date(Date.now() + 3 * DAY_MS) },
    });

    await comeHome();

    expect(daysLeft(await laptop.shelf.get(user.id, game.id))).toBe(30);
  });

  it("puts back a game that was returned from another device", async () => {
    let { user, game, laptop, pack, comeHome } = await aLaptopGoingAway();
    await pack();
    await returnGame(game.id, user.id);

    await comeHome();

    expect(await laptop.shelf.get(user.id, game.id)).toBeNull();
  });

  it("leaves everything in place while the server can't be reached", async () => {
    let { user, game, laptop, pack, comeHome } = await aLaptopGoingAway();
    await pack();
    laptop.network.online = false;

    await comeHome();

    expect(await laptop.shelf.get(user.id, game.id)).not.toBeNull();
  });
});
