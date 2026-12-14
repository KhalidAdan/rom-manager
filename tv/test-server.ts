import { signIn } from "@/lib/auth/session.server";
import { prisma } from "@/lib/prisma.server";
import { aUser } from "@/test/factories";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

// Fills an empty database for tv/test.sh: players who each have a game of
// their own, since only one person can have a game out at a time. Says who they
// are on its last line.
const PLAYERS = 14;

// As many games as a real household's, because getting about long shelves is
// where the TV app once went wrong. The last player has been playing some.
const SHELVES = [
  { title: "GBA", extension: ".gba", games: 50 },
  { title: "SNES", extension: ".sfc", games: 12 },
  { title: "GBC", extension: ".gb", games: 11 },
];
const DISCS = 3;
const RECENT = 12;

async function stock({ title, extension, games }: (typeof SHELVES)[number]) {
  let file = new Uint8Array(cartridge(`cartridge${extension}`));
  let system = await prisma.system.create({ data: { title, extension } });
  let ids = [];
  for (let number = 1; number <= games; number += 1) {
    let name = `Test Cartridge ${String(number).padStart(2, "0")}`;
    let game = await prisma.game.create({
      data: {
        title: name,
        fileName: `${name}${extension}`,
        releaseDate: 0,
        file,
        system: { connect: { id: system.id } },
      },
    });
    ids.push(game.id);
  }
  return ids;
}

let cartridge = (name: string) =>
  readFileSync(new URL(`./RomsthoTests/Cartridge/${name}`, import.meta.url));

/**
 * The PSP's games, all on the one disc. It's our own little one, followed by
 * copies of itself until it's as long as a disc that comes in two pieces.
 */
async function stockDiscs() {
  let folder = process.env.DISCS_FOLDER!;
  mkdirSync(folder, { recursive: true });
  let disc = Buffer.concat(Array(300).fill(cartridge("disc.iso")));
  writeFileSync(path.join(folder, "test.iso"), disc);
  let system = await prisma.system.create({
    data: { title: "PSP", extension: ".iso" },
  });
  for (let number = 1; number <= DISCS; number += 1) {
    await prisma.game.create({
      data: {
        title: `Test Disc ${number}`,
        fileName: `Test Disc ${number}.iso`,
        releaseDate: 0,
        disc: "test.iso",
        system: { connect: { id: system.id } },
      },
    });
  }
}

await prisma.settings.create({ data: { onboardingComplete: new Date() } });
let [gba, snes, gbc] = [
  await stock(SHELVES[0]),
  await stock(SHELVES[1]),
  await stock(SHELVES[2]),
];
await stockDiscs();

let seats = [];
for (let game of gba.slice(0, PLAYERS)) {
  let { id: player } = await aUser();
  let cookie = await signIn(new Request("http://localhost"), player);
  seats.push({ player, game, cookie: cookie.split(";")[0] });
}

await prisma.gameStats.createMany({
  data: [...snes, ...gbc].slice(0, RECENT).map((gameId, hoursAgo) => ({
    userId: seats[PLAYERS - 1].player,
    gameId,
    totalPlayTime: 600,
    lastPlayedAt: new Date(Date.now() - hoursAgo * 3_600_000),
  })),
});
console.log(JSON.stringify(seats));
process.exit(0);
