/**
 * Say who's who before a server changes from its own accounts to Pocket ID, so
 * everyone keeps their saves:
 *
 *     npm run link                             # everyone here, and who's expected
 *     npm run link -- ann@example.com ann      # this account will sign in as "ann"
 *
 * The first time "ann" signs in with Pocket ID they are ann@example.com, saves
 * and all. From then on Pocket ID's own id for them is what finds them. It only
 * writes down who to expect, so it's safe to run while the server is up.
 */
import "dotenv/config";
import { POCKET_ID } from "@/lib/auth/pocket-id.server";
import { prisma } from "@/lib/prisma.server";
import { expectIdentity, listIdentities } from "@/queries/auth/people";

let [email, username] = process.argv.slice(2);

if (email && !username) {
  console.error("Say both: the email here, then their username at Pocket ID.");
  process.exitCode = 1;
} else if (email && username) {
  if (await expectIdentity(email, POCKET_ID, username)) {
    console.log(`${email} is expected at Pocket ID as ${username}.`);
  } else {
    console.error(`Nobody here has the email ${email}.`);
    process.exitCode = 1;
  }
}

console.log("\nOn this server:");
for (let user of await listIdentities(POCKET_ID)) {
  let state = user.isLinked
    ? "signs in with Pocket ID"
    : user.expectedAs.length > 0
      ? `expected at Pocket ID as ${user.expectedAs.join(" or ")}`
      : "not linked";
  console.log(`  ${user.email}${user.isAdmin ? " (admin)" : ""}: ${state}`);
}
await prisma.$disconnect();
