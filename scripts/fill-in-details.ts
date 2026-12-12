/**
 * Look up the games that have no art and no description again, for when the
 * lookup wasn't working as they were added:
 *
 *     npm run details              # what would be found, changing nothing
 *     npm run details -- --save    # save it
 *
 * Only fills in what's missing, so anything edited by hand is left alone. The
 * name changes to IGDB's, as it does for a game being added. Pages can show
 * the old details for 15 minutes, until the server's cache runs out.
 */
import "dotenv/config";
import { getIGDBAccessToken } from "@/lib/igdb.server";
import { detailsFrom, lookUp } from "@/lib/jobs";
import { prisma } from "@/lib/prisma.server";

let isSaving = process.argv.includes("--save");

let games = await prisma.game.findMany({
  where: { coverArt: null, OR: [{ summary: null }, { summary: "" }] },
  select: { id: true, title: true, system: { select: { title: true } } },
  orderBy: { id: "asc" },
});
let accessToken = await getIGDBAccessToken();
let found = 0;

for (let { id, title, system } of games) {
  let metadata = await lookUp(title, system.title, accessToken);
  if (metadata.id === undefined) {
    console.log(`  ${title}: nothing found`);
  } else {
    found += 1;
    let art = metadata.coverArt ? "with art" : "no art";
    console.log(`  ${title} -> ${metadata.title} (${art})`);
    if (isSaving) {
      await prisma.game.update({
        where: { id },
        data: {
          ...detailsFrom(metadata),
          title: metadata.title,
          updated_at: new Date(),
        },
      });
    }
  }
  await new Promise((done) => setTimeout(done, 250)); // IGDB's rate limit
}

console.log(
  `\n${found} of ${games.length} found. ${
    isSaving ? "Saved." : "Nothing changed: add --save to save them."
  }`
);
await prisma.$disconnect();
