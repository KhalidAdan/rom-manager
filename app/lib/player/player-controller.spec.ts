import "@/test/database";

import { borrowGame } from "@/queries/details/borrow-game";
import { prisma } from "@/lib/prisma.server";
import { aDevice } from "@/test/devices";
import { eventually } from "@/test/eventually";
import { aGame, aUser } from "@/test/factories";
import { FakeEmulator } from "@/test/fake-emulator";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PlayerController } from "./player-controller";

beforeEach(() => {
  vi.useFakeTimers({
    toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"],
  });
});
afterEach(() => {
  vi.useRealTimers();
});

async function aHousehold() {
  let user = await aUser();
  let game = await aGame({ title: "Golden Sun" });
  return {
    user,
    game,
    deck: aDevice(user.id, "Steam Deck"),
    laptop: aDevice(user.id, "Laptop"),
  };
}

type Household = Awaited<ReturnType<typeof aHousehold>>;

/** Open the game on a device and wait until it needs the player. */
async function play(
  { user, game }: Household,
  { store, cloud }: ReturnType<typeof aDevice>
) {
  let booted: FakeEmulator[] = [];
  let controller = new PlayerController({
    userId: user.id,
    store,
    cloud,
    game: {
      id: game.id,
      title: game.title,
      fileName: game.fileName,
      system: "GBA",
      core: "mgba",
      saveDirectory: "mGBA",
    },
    loadRom: async () => new Blob(["rom"]),
    boot: async (options) => {
      let emulator = new FakeEmulator(options);
      booted.push(emulator);
      return emulator;
    },
  });
  let opened = controller.open();
  return {
    controller,
    opened,
    phase: () => controller.getState().phase,
    emulator: () => booted[0],
    /** Wait for the game to be on screen. */
    async started() {
      await eventually(() =>
        expect(controller.getState().phase).toBe("playing")
      );
      return booted[0];
    },
  };
}

async function cloudHasSave({ laptop, game }: Household) {
  let { lines } = await laptop.cloud.manifest(game.id);
  expect(lines.map((line) => line.kind)).toContain("SRAM");
}

function savedText(emulator: FakeEmulator) {
  return new TextDecoder()
    .decode(emulator.battery?.data)
    .replace(/�+$/, "");
}

describe("saving", () => {
  it("uploads an in-game save within seconds, without being asked", async () => {
    let household = await aHousehold();
    let emulator = await (await play(household, household.deck)).started();

    emulator.saveInGame("after the colosseum");
    await vi.advanceTimersByTimeAsync(5_000);

    await eventually(() => cloudHasSave(household));
  });

  it("waits for the game to finish writing before keeping a save", async () => {
    let household = await aHousehold();
    let sitting = await play(household, household.deck);
    let emulator = await sitting.started();
    emulator.saveInGame("whole save");
    await vi.advanceTimersByTimeAsync(5_000);

    emulator.saveInGame("half writ");
    await vi.advanceTimersByTimeAsync(2_000);

    let kept = await sitting.controller.sync.read("SRAM", 0);
    expect(new TextDecoder().decode(kept!.data)).toContain("whole save");
  });

  it("lets a save in progress finish when the player quits", async () => {
    let household = await aHousehold();
    let first = await play(household, household.deck);
    let emulator = await first.started();

    emulator.saveInGame("saved, then quit at once");
    await Promise.all([
      first.controller.exit(),
      vi.advanceTimersByTimeAsync(5_000),
    ]);

    let next = await (await play(household, household.laptop)).started();
    expect(savedText(next)).toBe("saved, then quit at once");
  });

  it("keeps the last moment when the page just disappears", async () => {
    let household = await aHousehold();
    let first = await play(household, household.deck);
    let emulator = await first.started();
    emulator.saveInGame("in town");
    await vi.advanceTimersByTimeAsync(5_000);
    emulator.position = "halfway down the dungeon";

    await first.controller.close();

    let next = await (await play(household, household.laptop)).started();
    expect(next.position).toBe("halfway down the dungeon");
  });
});

describe("picking up on another device", () => {
  it("moves the running game over, to the exact spot", async () => {
    let household = await aHousehold();
    let onDeck = await play(household, household.deck);
    let deckEmulator = await onDeck.started();
    deckEmulator.saveInGame("in town");
    await vi.advanceTimersByTimeAsync(5_000);
    deckEmulator.position = "mid-boss";

    let onLaptop = await play(household, household.laptop);
    let laptopEmulator = await onLaptop.started();

    expect(laptopEmulator.position).toBe("mid-boss");
    expect(onDeck.controller.getState()).toEqual({
      phase: "away",
      reason: "moved",
      deviceName: "Laptop",
    });
    expect(deckEmulator.isPaused).toBe(true);
  });

  it("doesn't wait forever for a device that went to sleep", async () => {
    let household = await aHousehold();
    let onDeck = await play(household, household.deck);
    await onDeck.started();
    household.deck.network.online = false;

    let onLaptop = await play(household, household.laptop);

    expect(await onLaptop.started()).toBeDefined();
  });
});

describe("when the connection is gone", () => {
  it("plays on, and uploads once it's back", async () => {
    let household = await aHousehold();
    let sitting = await play(household, household.laptop);
    let emulator = await sitting.started();
    household.laptop.network.online = false;
    emulator.saveInGame("in the tunnel");
    await vi.advanceTimersByTimeAsync(5_000);
    household.laptop.network.online = true;

    await Promise.all([
      sitting.controller.exit(),
      vi.advanceTimersByTimeAsync(5_000),
    ]);

    let next = await (await play(household, household.deck)).started();
    expect(savedText(next)).toBe("in the tunnel");
  });
});

describe("who may play", () => {
  it("won't start a game someone else has borrowed", async () => {
    let household = await aHousehold();
    let sibling = await aUser();
    await borrowGame(household.game.id, sibling.id);

    let sitting = await play(household, household.deck);
    await sitting.opened;

    expect(sitting.phase()).toBe("failed");
    expect(sitting.emulator()).toBeUndefined();
  });

  it("stops, with progress kept, when an admin takes the game back", async () => {
    let household = await aHousehold();
    let sitting = await play(household, household.deck);
    let emulator = await sitting.started();
    emulator.saveInGame("so close");
    await vi.advanceTimersByTimeAsync(5_000);

    await prisma.borrowVoucher.updateMany({
      where: { gameId: household.game.id },
      data: { returnedAt: new Date() },
    });

    await eventually(() =>
      expect(sitting.controller.getState()).toMatchObject({
        phase: "away",
        reason: "revoked",
      })
    );
    await eventually(() => cloudHasSave(household));
  });
});
