import "@/test/database";

import { fillInDetails } from "@/lib/fill-in-details";
import { prisma } from "@/lib/prisma.server";
import { fakeIgdb, type Entry } from "@/test/fake-igdb";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const GOLDEN_SUN: Entry = {
  name: "Golden Sun",
  platform: "GBA",
  genres: ["RPG"],
  rating: 88,
  pictures: "screenshots",
};

async function aGame(details: object) {
  return await prisma.game.create({
    data: {
      fileName: "Golden Sun.gba",
      file: new Uint8Array([1]),
      releaseDate: 0,
      system: {
        connectOrCreate: {
          where: { title: "GBA" },
          create: { title: "GBA", extension: ".gba" },
        },
      },
      title: "golden sun",
      ...details,
    },
  });
}

async function fillIn(isSaving: boolean) {
  let results = [];
  for await (let result of fillInDetails({ isSaving })) results.push(result);
  return results;
}
let theGame = () =>
  prisma.game.findFirstOrThrow({ include: { gameGenres: true } });

beforeEach(async () => void (await prisma.game.deleteMany()));
afterEach(() => void vi.unstubAllGlobals());

it("gives a bare game its name, art and details", async () => {
  fakeIgdb([GOLDEN_SUN]);
  await aGame({});

  await fillIn(true);

  let game = await theGame();
  expect(game).toMatchObject({
    title: "Golden Sun",
    summary: "All about Golden Sun",
    rating: 88,
  });
  expect(game.coverArt).not.toBeNull();
  expect(game.backgroundImage).not.toBeNull();
  expect(game.gameGenres).toHaveLength(1);
});

it("leaves what's there already alone", async () => {
  fakeIgdb([GOLDEN_SUN]);
  let mine = { title: "GOLDEN SUN", summary: "My favourite", rating: 100 };
  await aGame({ ...mine, coverArt: new Uint8Array([7]) });

  await fillIn(true);

  let game = await theGame();
  expect(game).toMatchObject(mine);
  expect([...game.coverArt!]).toEqual([7]);
  expect(game.backgroundImage).not.toBeNull();
});

it("only says what it would do until told to save", async () => {
  fakeIgdb([GOLDEN_SUN]);
  await aGame({});

  let results = await fillIn(false);

  expect(results[0]).toMatchObject({
    title: "golden sun",
    foundAs: "Golden Sun",
  });
  expect((await theGame()).summary).toBeNull();
});
