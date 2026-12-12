import "@/test/database";

import { readRom } from "@/lib/fs.server";
import {
  hasWaitingRoms,
  importStatus,
  listRomFileNames,
  queueRom,
  retryImport,
  startImport,
} from "@/lib/jobs";
import { prisma } from "@/lib/prisma.server";
import { fakeIgdb } from "@/test/fake-igdb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const ADVANCE_WARS = {
  name: "Advance Wars",
  platform: "GBA",
  genres: ["Strategy", "Tactical"],
  rating: 92.06066187661521,
};

async function upload(...fileNames: string[]) {
  for (let fileName of fileNames) {
    let rom = await readRom(new File([`the ROM of ${fileName}`], fileName));
    await queueRom(rom!);
  }
}

async function importToFinish() {
  await vi.waitFor(
    async () => expect((await importStatus())?.isRunning).toBe(false),
    { timeout: 5_000, interval: 20 }
  );
  return (await importStatus())!;
}

let libraryTitles = async () =>
  (await prisma.game.findMany({ orderBy: { id: "asc" } })).map(
    ({ title }) => title
  );

beforeEach(async () => {
  await prisma.game.deleteMany();
  await prisma.metadataJob.deleteMany();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("adding uploaded ROMs to the library", () => {
  it("finds a game's art, genres and details", async () => {
    fakeIgdb([ADVANCE_WARS]);
    await upload("Advance Wars (USA).gba");

    await startImport();
    await importToFinish();

    let game = await prisma.game.findFirstOrThrow({
      include: { gameGenres: { include: { genre: true } } },
    });
    expect(game).toMatchObject({
      title: "Advance Wars",
      summary: "All about Advance Wars",
      releaseDate: 1000080000,
      rating: 92,
    });
    expect(game.coverArt?.byteLength).toBeGreaterThan(0);
    expect(game.gameGenres.map(({ genre }) => genre.name)).toEqual([
      "Strategy",
      "Tactical",
    ]);
  });

  it.each([
    ["Pokemon Red.gb", "33"],
    ["Wario Land 3.gbc", "GBC"],
    ["Earthbound.sfc", "SNES"],
  ])("looks %s up under its own system", async (fileName, platform) => {
    let name = fileName.split(".")[0];
    fakeIgdb([{ name, platform }]);
    await upload(fileName);

    await startImport();

    expect((await importToFinish()).withoutDetails).toEqual([]);
  });

  it("picks the game with the same name over a sequel IGDB puts first", async () => {
    fakeIgdb([
      { name: "Golden Sun: The Lost Age", platform: "GBA" },
      { name: "Golden Sun", platform: "GBA" },
    ]);
    await upload("Golden Sun (USA).gba");

    await startImport();
    await importToFinish();

    expect(await libraryTitles()).toEqual(["Golden Sun"]);
  });

  it("finds a fan-made game", async () => {
    fakeIgdb([{ name: "Elibean Nights", platform: "GBA", gameType: 5 }]);
    await upload("Fire Emblem - Elibean Nights.gba");

    await startImport();

    expect((await importToFinish()).withoutDetails).toEqual([]);
  });

  it("doesn't take a game for a fan-made version of it", async () => {
    fakeIgdb([
      {
        name: "Fire Emblem The Binding Blade - Project Ember",
        platform: "GBA",
        gameType: 5,
      },
    ]);
    await upload("Fire Emblem - The Binding Blade.gba");

    await startImport();

    expect((await importToFinish()).withoutDetails).toEqual([
      "Fire Emblem The Binding Blade",
    ]);
  });

  it("finds a game by another name, and calls it that", async () => {
    fakeIgdb([
      {
        name: "Fire Emblem: Fuuin no Tsurugi",
        alsoKnownAs: ["FE6", "Fire Emblem: The Binding Blade"],
        platform: "GBA",
      },
    ]);
    await upload("Fire Emblem - The Binding Blade.gba");

    await startImport();
    await importToFinish();

    expect(await libraryTitles()).toEqual(["Fire Emblem: The Binding Blade"]);
  });

  it.each(["artwork", "screenshots"] as const)(
    "takes a game's background from its %s",
    async (pictures) => {
      fakeIgdb([{ ...ADVANCE_WARS, pictures }]);
      await upload("Advance Wars.gba");

      await startImport();
      await importToFinish();

      let game = await prisma.game.findFirstOrThrow();
      expect(game.backgroundImage?.byteLength).toBeGreaterThan(0);
    }
  );

  it("keeps the whole name of a game with a full stop in it", async () => {
    fakeIgdb([]);
    await upload("Super Mario Bros. Deluxe (USA, Europe).gbc");

    await startImport();
    await importToFinish();

    expect(await libraryTitles()).toEqual(["Super Mario Bros. Deluxe"]);
  });

  it("adds a game nothing is known about, and says so", async () => {
    fakeIgdb([ADVANCE_WARS]);
    await upload("My Own Hack.gba");

    await startImport();
    let status = await importToFinish();

    expect(await libraryTitles()).toEqual(["My Own Hack"]);
    expect(status).toMatchObject({
      added: 1,
      failed: [],
      withoutDetails: ["My Own Hack"],
    });
  });

  it("adds each game once when asked to start twice", async () => {
    fakeIgdb([]);
    await upload("One.gba", "Two.gba");

    await Promise.all([startImport(), startImport()]);
    await startImport();
    await importToFinish();

    expect(await libraryTitles()).toEqual(["One", "Two"]);
  });

  it("starts by itself when nobody opens the status page", async () => {
    fakeIgdb([]);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    await upload("One.gba", "Two.gba");
    expect(await libraryTitles()).toEqual([]);

    vi.advanceTimersByTime(60_000);
    vi.useRealTimers();
    let status = await importToFinish();

    expect(await libraryTitles()).toEqual(["One", "Two"]);
    expect(status.added).toBe(2);
  });

  it("carries on with a game the server stopped in the middle of", async () => {
    fakeIgdb([]);
    await upload("One.gba");
    await prisma.metadataJob.updateMany({ data: { status: "PROCESSING" } });

    await startImport();
    await importToFinish();

    expect(await libraryTitles()).toEqual(["One"]);
  });

  it("keeps the ROM with the game, and no second copy", async () => {
    fakeIgdb([]);
    await upload("One.gba");

    await startImport();
    await importToFinish();

    let game = await prisma.game.findFirstOrThrow();
    let job = await prisma.metadataJob.findFirstOrThrow();
    expect(new TextDecoder().decode(game.file!)).toBe("the ROM of One.gba");
    expect(job.file.byteLength).toBe(0);
  });

  it("doesn't let one failure stop the others", async () => {
    let igdb = fakeIgdb([]);
    igdb.breaksOn.add("One");
    await upload("One.gba", "Two.gba");

    await startImport();
    let status = await importToFinish();

    expect(await libraryTitles()).toEqual(["Two"]);
    expect(status).toMatchObject({ total: 2, added: 1 });
    expect(status.failed.map(({ title }) => title)).toEqual(["One"]);
  });

  it("adds the ones that failed on another try", async () => {
    let igdb = fakeIgdb([]);
    igdb.breaksOn.add("Two");
    await upload("One.gba", "Two.gba");
    await startImport();
    await importToFinish();

    igdb.breaksOn.clear();
    await retryImport();
    let status = await importToFinish();

    expect(await libraryTitles()).toEqual(["One", "Two"]);
    expect(status).toMatchObject({ total: 2, added: 2, failed: [] });
  });

  it("keeps every ROM waiting when Twitch refuses the server", async () => {
    let igdb = fakeIgdb([]);
    igdb.refusesSignIn = true;
    await upload("One.gba", "Two.gba");

    await startImport();
    let status = await importToFinish();

    expect(status.problem).toContain("TWITCH_SECRET");
    expect(status).toMatchObject({ total: 2, added: 0, failed: [] });
    expect(await hasWaitingRoms()).toBe(true);
  });

  it("counts only the games of the latest import", async () => {
    fakeIgdb([]);
    await upload("One.gba", "Two.gba");
    await startImport();
    await importToFinish();

    await upload("Three.gba");
    await startImport();

    expect(await importToFinish()).toMatchObject({ total: 1, added: 1 });
  });
});

it("knows the files in the library and the ones on their way there", async () => {
  fakeIgdb([]);
  await upload("One.gba");
  await startImport();
  await importToFinish();
  await upload("Two.gba");

  expect((await listRomFileNames()).sort()).toEqual(["One.gba", "Two.gba"]);
});
