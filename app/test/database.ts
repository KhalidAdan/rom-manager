// Import this FIRST in any spec that touches the database. It points prisma at
// a throwaway sqlite file built from the real migrations, so specs exercise
// the same schema and constraints production does.
import Database from "better-sqlite3";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll } from "vitest";

let directory = mkdtempSync(path.join(tmpdir(), "romstho-test-"));
let file = path.join(directory, "test.db");

let database = new Database(file);
let migrations = path.resolve("prisma/migrations");
for (let entry of readdirSync(migrations, { withFileTypes: true })) {
  if (!entry.isDirectory()) continue;
  database.exec(
    readFileSync(path.join(migrations, entry.name, "migration.sql"), "utf8")
  );
}
database.close();

process.env.DATABASE_URL = `file:${file.replaceAll("\\", "/")}`;
process.env.SESSION_SECRET = "test-session-secret";

afterAll(async () => {
  let { prisma } = await import("@/lib/prisma.server");
  await prisma.$disconnect();
  rmSync(directory, { recursive: true, force: true, maxRetries: 5 });
});
