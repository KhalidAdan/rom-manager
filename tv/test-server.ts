import { prisma } from "@/lib/prisma.server";
import { signIn } from "@/lib/auth/session.server";
import { aUser } from "@/test/factories";
import { readFileSync } from "node:fs";

// Fills an empty database for tv/test.sh: players who each have a game of
// their own, since only one person can have a game out at a time. Says who they
// are on its last line.
const PLAYERS = 12;

await prisma.settings.create({ data: { onboardingComplete: new Date() } });
let system = await prisma.system.create({
  data: { title: "GBA", extension: ".gba" },
});
let file = new Uint8Array(
  readFileSync(
    new URL("./RomsthoTests/Cartridge/cartridge.gba", import.meta.url),
  ),
);

let seats = [];
for (let number = 1; number <= PLAYERS; number += 1) {
  let { id: player } = await aUser();
  let { id: game } = await prisma.game.create({
    data: {
      title: `Test Cartridge ${number}`,
      fileName: `Test Cartridge ${number}.gba`,
      releaseDate: 0,
      file,
      system: { connect: { id: system.id } },
    },
  });
  let cookie = await signIn(new Request("http://localhost"), player);
  seats.push({ player, game, cookie: cookie.split(";")[0] });
}
console.log(JSON.stringify(seats));
process.exit(0);
