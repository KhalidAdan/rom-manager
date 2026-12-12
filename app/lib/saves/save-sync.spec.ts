import "@/test/database";

import { aDevice } from "@/test/devices";
import { aGame, aUser, sram } from "@/test/factories";
import { describe, expect, it } from "vitest";
import { flushOutbox, type SaveSync, type StartPlan } from "./save-sync";
import { AUTO_STATE_SLOT } from "./types";

async function aHousehold() {
  let user = await aUser();
  let game = await aGame();
  return {
    user,
    game,
    deck: aDevice(user.id, "Steam Deck"),
    laptop: aDevice(user.id, "Laptop"),
  };
}

let battery = (progress: string) => ({
  data: sram(progress),
  rtc: null,
  screenshot: null,
});

function progressOf(plan: StartPlan) {
  if (!plan.sram) return null;
  return new TextDecoder().decode(plan.sram.data).replace(/\ufffd+$/, "");
}

/** Play until the game saves, and wait for the upload to settle. */
async function saveInGame(sync: SaveSync, progress: string) {
  await sync.recordSram(battery(progress));
  await sync.flush();
}

describe("moving between devices", () => {
  it("starts with no save the first time anyone plays", async () => {
    let { deck, game } = await aHousehold();

    let plan = await deck.launch(game.id).prepare();

    expect(plan).toMatchObject({ online: true, sram: null, resume: null });
  });

  it("continues on the laptop from what was saved on the deck", async () => {
    let { deck, laptop, game } = await aHousehold();
    await saveInGame(deck.launch(game.id), "gym 3");

    let plan = await laptop.launch(game.id).prepare();

    expect(progressOf(plan)).toBe("gym 3");
    expect(plan.from?.deviceName).toBe("Steam Deck");
  });

  it("goes back and forth without ever asking which save to use", async () => {
    let { deck, laptop, game } = await aHousehold();
    await saveInGame(deck.launch(game.id), "gym 1");

    let onLaptop = laptop.launch(game.id);
    await onLaptop.prepare();
    await saveInGame(onLaptop, "gym 2");
    let onDeck = deck.launch(game.id);
    let deckPlan = await onDeck.prepare();
    await saveInGame(onDeck, "gym 3");

    expect(progressOf(deckPlan)).toBe("gym 2");
    expect(progressOf(await laptop.launch(game.id).prepare())).toBe("gym 3");
  });

  it("carries the cartridge clock along with the save", async () => {
    let { deck, laptop, game } = await aHousehold();
    let clock = Uint8Array.from([9, 8, 7]);
    let onDeck = deck.launch(game.id);
    await onDeck.recordSram({ ...battery("gold version"), rtc: clock });
    await onDeck.flush();

    let plan = await laptop.launch(game.id).prepare();

    expect(plan.sram?.rtc).toEqual(clock);
  });

  it("keeps two people's saves apart on a shared browser", async () => {
    let { deck, game } = await aHousehold();
    let sibling = await aUser();
    await saveInGame(deck.launch(game.id), "mine");

    let shared = aDevice(sibling.id, "Steam Deck");
    Object.assign(shared.store, deck.store);

    expect((await shared.launch(game.id).prepare()).sram).toBeNull();
  });
});

describe("playing without a connection", () => {
  it("uses the save already on the device", async () => {
    let { laptop, game } = await aHousehold();
    await saveInGame(laptop.launch(game.id), "gym 1");
    laptop.network.online = false;

    let plan = await laptop.launch(game.id).prepare();

    expect(plan.online).toBe(false);
    expect(progressOf(plan)).toBe("gym 1");
  });

  it("uploads offline progress the next time the game is opened", async () => {
    let { deck, laptop, game } = await aHousehold();
    laptop.network.online = false;
    await saveInGame(laptop.launch(game.id), "on the train");
    laptop.network.online = true;

    await laptop.launch(game.id).prepare();

    expect(progressOf(await deck.launch(game.id).prepare())).toBe(
      "on the train"
    );
  });

  it("uploads offline progress without the game being opened", async () => {
    let { user, deck, laptop, game } = await aHousehold();
    laptop.network.online = false;
    await saveInGame(laptop.launch(game.id), "on the train");
    laptop.network.online = true;

    let result = await flushOutbox({ userId: user.id, ...laptop });

    expect(result).toEqual({ uploaded: 1, remaining: 0 });
    expect(progressOf(await deck.launch(game.id).prepare())).toBe(
      "on the train"
    );
  });

  it("says the save is only on this device until it is uploaded", async () => {
    let { laptop, game } = await aHousehold();
    let sync = laptop.launch(game.id);
    laptop.network.online = false;
    await saveInGame(sync, "on the train");
    let whileOffline = sync.getStatus();

    laptop.network.online = true;
    await sync.flush();

    expect([whileOffline, sync.getStatus()]).toEqual(["offline", "synced"]);
  });

  it("doesn't mistake its own upload for someone else's when the reply is lost", async () => {
    let { laptop, game } = await aHousehold();
    let sync = laptop.launch(game.id);
    laptop.network.losesReplies = true;
    await saveInGame(sync, "gym 1");
    laptop.network.losesReplies = false;

    await saveInGame(sync, "gym 2");

    expect(sync.getStatus()).toBe("synced");
  });
});

describe("when both devices made progress", () => {
  async function diverged() {
    let household = await aHousehold();
    let { deck, laptop, game } = household;
    await saveInGame(deck.launch(game.id), "shared start");
    let onLaptop = laptop.launch(game.id);
    await onLaptop.prepare();
    laptop.network.online = false;
    await saveInGame(onLaptop, "laptop progress");
    await saveInGame(deck.launch(game.id), "deck progress");
    laptop.network.online = true;
    return household;
  }

  it("asks instead of picking one", async () => {
    let { laptop, game } = await diverged();

    let plan = await laptop.launch(game.id).prepare();

    expect(plan.conflict).toMatchObject({
      cloud: { deviceName: "Steam Deck" },
      branch: { deviceName: "Laptop" },
    });
  });

  it("asks on whichever device is opened next", async () => {
    let { deck, laptop, game } = await diverged();
    await laptop.launch(game.id).prepare();

    let plan = await deck.launch(game.id).prepare();

    expect(plan.conflict?.branch.deviceName).toBe("Laptop");
  });

  it.each([
    { choice: "keepBranch", expected: "laptop progress" },
    { choice: "keepCloud", expected: "deck progress" },
  ] as const)(
    "$choice puts every device on $expected",
    async ({ choice, expected }) => {
      let { deck, laptop, game } = await diverged();
      let sync = laptop.launch(game.id);
      let { conflict } = await sync.prepare();

      await sync[choice](conflict!);

      expect(progressOf(await sync.prepare())).toBe(expected);
      expect(progressOf(await deck.launch(game.id).prepare())).toBe(expected);
    }
  );

  it("won't let a save made from an old copy replace newer progress", async () => {
    let { deck, laptop, game } = await aHousehold();
    let onLaptop = laptop.launch(game.id);
    await saveInGame(onLaptop, "first");
    await saveInGame(onLaptop, "second");
    let onDeck = deck.launch(game.id);
    await onDeck.prepare();
    await saveInGame(onLaptop, "third");

    // the deck's game rewinds to a save the cloud has already moved past...
    await saveInGame(onDeck, "first");
    // ...and then goes its own way from there
    await saveInGame(onDeck, "a different path");

    expect(progressOf(await aFreshLook(laptop, game.id))).toBe("third");
    expect(onDeck.getStatus()).toBe("conflict");
  });

  // Resolve nothing, just see what the cloud serves as current
  async function aFreshLook(
    device: ReturnType<typeof aDevice>,
    gameId: number
  ): Promise<StartPlan> {
    let manifest = await device.cloud.manifest(gameId);
    let head = manifest.lines[0].head!;
    let { data, rtc } = await device.cloud.download(head);
    return {
      online: true,
      sram: { data, rtc },
      resume: null,
      conflict: null,
      from: null,
    };
  }
});

describe("protecting progress from a misbehaving core", () => {
  it("ignores blank cartridge memory", async () => {
    let { laptop, game } = await aHousehold();
    let sync = laptop.launch(game.id);
    await saveInGame(sync, "gym 1");

    await sync.recordSram({
      data: new Uint8Array(256).fill(0xff),
      rtc: null,
      screenshot: null,
    });
    await sync.flush();

    expect(progressOf(await laptop.launch(game.id).prepare())).toBe("gym 1");
  });
});

describe("saving while an earlier save is still uploading", () => {
  it("keeps the newer one, and uploads it next", async () => {
    let { deck, laptop, game } = await aHousehold();
    let sync = deck.launch(game.id);
    await sync.recordSram(battery("gym 1"));
    deck.network.beforeReply = () => {
      deck.network.beforeReply = null;
      return sync.recordSram(battery("gym 2"));
    };

    await sync.flush();
    await sync.flush();

    expect(progressOf(await laptop.launch(game.id).prepare())).toBe("gym 2");
  });
});

describe("resuming mid-level", () => {
  let snapshot = {
    data: Uint8Array.from([1, 2, 3]),
    rtc: null,
    screenshot: null,
  };

  async function snapshotOnDeck(core = "mgba") {
    let household = await aHousehold();
    let onDeck = household.deck.launch(household.game.id, core);
    let hash = await onDeck.recordSram(battery("gym 1"));
    await onDeck.recordState(AUTO_STATE_SLOT, snapshot, hash);
    await onDeck.flush();
    return { ...household, onDeck };
  }

  it("picks up on another device exactly where this one stopped", async () => {
    let { laptop, game } = await snapshotOnDeck();

    let plan = await laptop.launch(game.id).prepare();

    expect(plan.resume?.data).toEqual(snapshot.data);
  });

  it("won't resume a snapshot older than the latest in-game save", async () => {
    let { laptop, game, onDeck } = await snapshotOnDeck();
    await saveInGame(onDeck, "gym 2");

    let plan = await laptop.launch(game.id).prepare();

    expect(plan.resume).toBeNull();
    expect(progressOf(plan)).toBe("gym 2");
  });

  it("won't resume a snapshot made by a different emulator core", async () => {
    let { laptop, game } = await snapshotOnDeck("vba_next");

    expect((await laptop.launch(game.id, "mgba").prepare()).resume).toBeNull();
  });
});
