/**
 * Look up the games that are missing their art or description again:
 *
 *     npm run details              # what would be filled in, changing nothing
 *     npm run details -- --save    # fill it in
 *
 * Pages can show the old details for 15 minutes, until the server's cache runs
 * out.
 */
import "dotenv/config";
import { fillInDetails } from "@/lib/fill-in-details";
import { prisma } from "@/lib/prisma.server";

let isSaving = process.argv.includes("--save");

for await (let { title, foundAs, filledIn } of fillInDetails({ isSaving })) {
  if (foundAs === null) console.log(`  ${title}: nothing found`);
  else if (filledIn.length === 0) console.log(`  ${title}: nothing more to add`);
  else console.log(`  ${title} -> ${foundAs}: ${filledIn.join(", ")}`);
}

console.log(isSaving ? "\nSaved." : "\nNothing changed: add --save to save.");
await prisma.$disconnect();
