import "@/test/database";

import { importStatus } from "@/lib/jobs";
import { prisma } from "@/lib/prisma.server";
import { anAdmin, aRequestFrom, aUser, routeArgs } from "@/test/factories";
import { fakeIgdb } from "@/test/fake-igdb";
import { afterEach, expect, it, vi } from "vitest";
import * as roms from "./api.roms";
import * as processing from "./processing-status";

async function send(userId: number, file: File) {
  let body = new FormData();
  body.append("rom", file);
  let request = await aRequestFrom(userId, "/api/roms", {
    method: "POST",
    body,
  });
  return await roms
    .action(routeArgs(request, {}))
    .catch((thrown: Response) => thrown);
}

async function openStatusPage(userId: number) {
  let request = await aRequestFrom(userId, "/processing-status");
  return await processing
    .loader(routeArgs(request, {}))
    .catch((thrown: Response) => thrown);
}

afterEach(() => void vi.unstubAllGlobals());

it("sends someone with nothing to import back to the library", async () => {
  let answer = (await openStatusPage((await anAdmin()).id)) as Response;

  expect(answer.headers.get("Location")).toBe("/explore");
});

it("lets only admins add games", async () => {
  let member = await aUser();

  let answer = await send(member.id, new File(["a ROM"], "Sneaky.gba"));

  expect(answer.status).toBe(403);
  expect(await prisma.metadataJob.count()).toBe(0);
});

it("turns away a file that isn't a game", async () => {
  let admin = await anAdmin();

  let answer = await send(admin.id, new File(["notes"], "readme.txt"));

  expect(answer.status).toBe(400);
});

it("knows a game by its own name, wherever it was in the folder", async () => {
  let admin = await anAdmin();

  // How browsers name a file that came from a chosen folder
  await send(admin.id, new File(["a ROM"], "My ROMs/GBA/Metroid Fusion.gba"));

  let job = await prisma.metadataJob.findFirstOrThrow({
    where: { title: "Metroid Fusion" },
  });
  expect(job.fileName).toBe("Metroid Fusion.gba");
  await prisma.metadataJob.deleteMany();
});

it("imports what was uploaded once the status page is opened", async () => {
  fakeIgdb([]);
  let admin = await anAdmin();
  await send(admin.id, new File(["a ROM"], "Golden Sun.gba"));
  await send(admin.id, new File(["a ROM"], "Golden Sun.gba"));

  let shown = await openStatusPage(admin.id);

  expect(shown).toMatchObject({ isRunning: true, total: 1, added: 0 });
  await vi.waitFor(
    async () =>
      expect(await importStatus()).toMatchObject({ isRunning: false, added: 1 }),
    { timeout: 5_000 }
  );
  expect(await prisma.game.count()).toBe(1);
});
