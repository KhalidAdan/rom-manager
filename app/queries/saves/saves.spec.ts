import "@/test/database";

import { gunzip } from "@/lib/saves/codec";
import { prisma } from "@/lib/prisma.server";
import { aGame, aPush, aUser, sram } from "@/test/factories";
import { beforeEach, describe, expect, it } from "vitest";
import {
  dismissConflict,
  getRevision,
  getSaveHistory,
  getSaveManifest,
  pushRevision,
  restoreRevision,
} from "./saves";

let userId: number;
let gameId: number;

beforeEach(async () => {
  userId = (await aUser()).id;
  gameId = (await aGame()).id;
});

let push = (overrides: Partial<Parameters<typeof aPush>[0]> = {}) =>
  pushRevision(aPush({ userId, gameId, ...overrides }));

async function storedText(revisionId: number) {
  let { data } = await getRevision(userId, revisionId);
  let bytes = await gunzip(data, 1024 * 1024);
  return new TextDecoder().decode(bytes.filter((byte) => byte !== 0xff));
}

async function sramLine() {
  let manifest = await getSaveManifest(userId, gameId);
  return manifest.lines[0];
}

describe("uploading a save", () => {
  it("makes the first upload the current save", async () => {
    let result = await push({ data: sram("chapter 1") });

    expect(result.outcome).toBe("committed");
    expect((await sramLine()).head?.id).toBe(result.head.id);
    expect(await storedText(result.head.id)).toBe("chapter 1");
  });

  it("advances the current save when the device was up to date", async () => {
    let first = await push({ data: sram("chapter 1") });
    let second = await push({
      data: sram("chapter 2"),
      baseId: first.head.id,
    });

    expect(second.outcome).toBe("committed");
    expect(await storedText((await sramLine()).head!.id)).toBe("chapter 2");
  });

  it("stores nothing new when the cloud already has the same save", async () => {
    let first = await push({ data: sram("chapter 1") });
    let again = await push({ data: sram("chapter 1"), writerId: "laptop" });

    expect(again.outcome).toBe("unchanged");
    expect(again.head.id).toBe(first.head.id);
    expect(await prisma.saveRevision.count({ where: { save: { gameId } } })).toBe(1);
  });

  it("keeps each save-state slot separate from the battery save", async () => {
    await push({ kind: "SRAM", slot: 0, data: sram("battery") });
    await push({ kind: "STATE", slot: 2, data: sram("slot two") });

    let { lines } = await getSaveManifest(userId, gameId);
    expect(lines.map(({ kind, slot }) => `${kind}${slot}`)).toEqual([
      "SRAM0",
      "STATE2",
    ]);
  });
});

describe("two devices that played apart", () => {
  async function divergedSaves() {
    let start = await push({ data: sram("chapter 1") });
    let laptop = await push({
      data: sram("laptop chapter 5"),
      baseId: start.head.id,
      writerId: "writer-laptop",
      deviceName: "Laptop",
    });
    let deck = await push({
      data: sram("deck chapter 3"),
      baseId: start.head.id,
      writerId: "writer-deck-2",
    });
    return { start, laptop, deck };
  }

  it("leaves the current save alone and keeps the other one whole", async () => {
    let { laptop, deck } = await divergedSaves();

    expect(deck.outcome).toBe("conflict");
    let line = await sramLine();
    expect(line.head?.id).toBe(laptop.head.id);
    expect(line.conflicts).toHaveLength(1);
    expect(await storedText(line.conflicts[0].id)).toBe("deck chapter 3");
  });

  it("treats a device that never had the cloud save as diverged", async () => {
    await push({ data: sram("chapter 1") });
    let offline = await push({
      data: sram("new file started offline"),
      baseId: null,
      writerId: "writer-offline",
    });

    expect(offline.outcome).toBe("conflict");
  });

  it("asks only once however long the player keeps going on the branch", async () => {
    let { deck } = await divergedSaves();
    let later = await push({
      data: sram("deck chapter 4"),
      baseId: deck.branch!.id,
      writerId: "writer-deck-2",
    });

    expect(later.outcome).toBe("conflict");
    let { conflicts } = await sramLine();
    expect(conflicts).toHaveLength(1);
    expect(await storedText(conflicts[0].id)).toBe("deck chapter 4");
  });

  it("does not create a second branch when the same upload is retried", async () => {
    let { start } = await divergedSaves();
    await push({
      data: sram("deck chapter 3"),
      baseId: start.head.id,
      writerId: "writer-deck-2",
    });

    expect((await sramLine()).conflicts).toHaveLength(1);
  });

  it("makes the branch current when the player picks it, keeping the loser in history", async () => {
    let { laptop, deck } = await divergedSaves();
    await restoreRevision(userId, deck.branch!.id, {
      deviceId: "deck",
      deviceName: "Steam Deck",
    });

    let line = await sramLine();
    expect(line.conflicts).toEqual([]);
    expect(await storedText(line.head!.id)).toBe("deck chapter 3");
    expect(await storedText(laptop.head.id)).toBe("laptop chapter 5");
  });

  it("keeps the dismissed branch in history when the player picks the cloud save", async () => {
    let { laptop, deck } = await divergedSaves();
    await dismissConflict(userId, deck.branch!.id);

    let line = await sramLine();
    expect(line.conflicts).toEqual([]);
    expect(line.head?.id).toBe(laptop.head.id);
    expect(await storedText(deck.branch!.id)).toBe("deck chapter 3");
  });
});

describe("save states from two devices", () => {
  it("takes the newest without asking, keeping the older one in history", async () => {
    let state = { kind: "STATE" as const, slot: 1 };
    let deck = await push({ ...state, data: sram("deck state") });
    let laptop = await push({
      ...state,
      data: sram("laptop state"),
      writerId: "writer-laptop",
    });

    expect(laptop.outcome).toBe("committed");
    expect(await storedText(deck.head.id)).toBe("deck state");
  });
});

describe("a device whose upload succeeded but never heard back", () => {
  it("carries on from its own work instead of reporting a conflict", async () => {
    let start = await push({ data: sram("chapter 1") });
    await push({ data: sram("chapter 2"), baseId: start.head.id });
    await push({ data: sram("chapter 3"), baseId: start.head.id });
    let result = await push({
      data: sram("chapter 4"),
      baseId: start.head.id,
    });

    expect(result.outcome).toBe("committed");
    expect((await sramLine()).conflicts).toEqual([]);
  });

  it("still reports a conflict when another device wrote in between", async () => {
    let start = await push({ data: sram("chapter 1") });
    let mine = await push({ data: sram("chapter 2"), baseId: start.head.id });
    await push({
      data: sram("laptop chapter 3"),
      baseId: mine.head.id,
      writerId: "writer-laptop",
    });
    let result = await push({
      data: sram("chapter 2b"),
      baseId: start.head.id,
    });

    expect(result.outcome).toBe("conflict");
  });

  it("is told to load the newer save when its own is already in the past", async () => {
    let start = await push({ data: sram("chapter 1") });
    await push({
      data: sram("chapter 2"),
      baseId: start.head.id,
      writerId: "writer-laptop",
    });
    let result = await push({
      data: sram("chapter 1"),
      baseId: null,
      writerId: "writer-old-tablet",
    });

    expect(result.outcome).toBe("behind");
    expect((await sramLine()).conflicts).toEqual([]);
  });
});

describe("restoring an older save", () => {
  it("makes it current without erasing the save it replaced", async () => {
    let first = await push({ data: sram("before the boss") });
    let second = await push({
      data: sram("after the boss"),
      baseId: first.head.id,
    });

    await restoreRevision(userId, first.head.id, {
      deviceId: "laptop",
      deviceName: "Laptop",
    });

    expect(await storedText((await sramLine()).head!.id)).toBe("before the boss");
    let [line] = await getSaveHistory(userId, gameId);
    expect(line.revisions.map((revision) => revision.id)).toContain(
      second.head.id
    );
  });

  it("diverges a device that was still playing the replaced save", async () => {
    let first = await push({ data: sram("before the boss") });
    let second = await push({
      data: sram("after the boss"),
      baseId: first.head.id,
    });
    await restoreRevision(userId, first.head.id, {
      deviceId: "laptop",
      deviceName: "Laptop",
    });

    let stillPlaying = await push({
      data: sram("after the boss, next town"),
      baseId: second.head.id,
    });
    expect(stillPlaying.outcome).toBe("conflict");
  });
});

describe("privacy between household members", () => {
  it("hides one player's save from another", async () => {
    let { head } = await push();
    let sibling = await aUser();

    await expect(getRevision(sibling.id, head.id)).rejects.toMatchObject({
      status: 404,
    });
    expect((await getSaveManifest(sibling.id, gameId)).lines).toEqual([]);
  });

  it("stops one player restoring over another's save", async () => {
    let { head } = await push();
    let sibling = await aUser();

    await expect(
      restoreRevision(sibling.id, head.id, {
        deviceId: "x",
        deviceName: "x",
      })
    ).rejects.toMatchObject({ status: 404 });
  });
});
