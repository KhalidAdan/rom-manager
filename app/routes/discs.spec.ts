import "@/test/database";

import { getCouchShelves } from "@/queries/couch";
import { deleteGame } from "@/queries/details/delete-rom";
import { borrowGame } from "@/queries/details/borrow-game";
import { PIECE_BYTES } from "@/lib/import/limits";
import { importStatus, startImport } from "@/lib/jobs";
import { prisma } from "@/lib/prisma.server";
import { aPspDisc } from "@/test/a-psp-disc";
import {
  aGame,
  anAdmin,
  aRequestFrom,
  aUser,
  routeArgs,
} from "@/test/factories";
import { fakeIgdb } from "@/test/fake-igdb";
import { randomUUID } from "node:crypto";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import * as couchRoute from "./api.couch";
import * as discsRoute from "./api.discs";
import * as romRoute from "./api.games.$id.rom";
import * as romsRoute from "./api.roms";

let folder = mkdtempSync(path.join(tmpdir(), "romstho-discs-"));
process.env.DISCS_FOLDER = folder;
afterAll(() => rmSync(folder, { recursive: true, force: true }));

beforeEach(async () => {
  await prisma.game.deleteMany();
  await prisma.metadataJob.deleteMany();
  rmSync(folder, { recursive: true, force: true });
});
afterEach(() => void vi.unstubAllGlobals());

async function sendPiece(
  userId: number,
  {
    offset = 0,
    piece,
    ...disc
  }: {
    uploadId: string;
    name: string;
    size: number;
    offset?: number;
    piece: Uint8Array<ArrayBuffer>;
  },
) {
  let query = new URLSearchParams({
    uploadId: disc.uploadId,
    name: disc.name,
    size: String(disc.size),
    offset: String(offset),
  });
  let request = await aRequestFrom(userId, `/api/discs?${query}`, {
    method: "POST",
    body: piece,
    headers: { "Content-Length": String(piece.length) },
  });
  return await discsRoute
    .action(routeArgs(request, {}))
    .catch((thrown: Response) => thrown);
}

let discsHere = () =>
  readdirSync(folder).filter((name) => !name.startsWith("."));

async function addDisc(
  userId: number,
  name: string,
  content: Uint8Array<ArrayBuffer>,
) {
  fakeIgdb([]);
  await sendPiece(userId, {
    uploadId: randomUUID(),
    name,
    size: content.length,
    piece: content,
  });
  await startImport();
  await vi.waitFor(
    async () => expect((await importStatus())?.isRunning).toBe(false),
    { timeout: 5_000, interval: 20 },
  );
  return await prisma.game.findFirstOrThrow({ where: { fileName: name } });
}

async function downloadAs(userId: number, gameId: number, from?: number) {
  let headers: HeadersInit =
    from === undefined ? {} : { Range: `bytes=${from}-` };
  let request = await aRequestFrom(userId, `/api/games/${gameId}/rom`, {
    headers,
  });
  return await romRoute.loader(routeArgs(request, { id: String(gameId) }));
}

describe("a game on disc", () => {
  it("comes back byte for byte after arriving in pieces", async () => {
    let admin = await anAdmin();
    let content = aPspDisc();
    let disc = {
      uploadId: randomUUID(),
      name: "Lumines (USA).iso",
      size: content.length,
    };
    fakeIgdb([]);

    let first = await sendPiece(admin.id, {
      ...disc,
      piece: content.slice(0, 25_000),
    });
    // the answer got lost, so the browser sends that one again
    await sendPiece(admin.id, { ...disc, piece: content.slice(0, 25_000) });
    let last = await sendPiece(admin.id, {
      ...disc,
      offset: 25_000,
      piece: content.slice(25_000),
    });
    expect([first.status, last.status]).toEqual([202, 201]);

    await startImport();
    await vi.waitFor(async () => expect(await prisma.game.count()).toBe(1));
    let game = await prisma.game.findFirstOrThrow({
      include: { system: true },
    });
    expect(game).toMatchObject({
      title: "Lumines",
      file: null,
      system: { title: "PSP" },
    });

    await borrowGame(game.id, admin.id);
    let answer = await downloadAs(admin.id, game.id, 0);
    expect(answer.status).toBe(206);
    expect(new Uint8Array(await answer.arrayBuffer())).toEqual(content);
  });

  it("goes out a piece at a time, never whole", async () => {
    let admin = await anAdmin();
    let content = aPspDisc({ size: PIECE_BYTES + 40_000 });
    let game = await addDisc(admin.id, "Lumines.iso", content);
    await borrowGame(game.id, admin.id);

    let whole = await downloadAs(admin.id, game.id);
    expect(whole.status).toBe(416);

    let first = await downloadAs(admin.id, game.id, 0);
    expect(first.headers.get("Content-Length")).toBe(String(PIECE_BYTES));
    expect(first.headers.get("Content-Range")).toBe(
      `bytes 0-${PIECE_BYTES - 1}/${content.length}`,
    );
    let last = await downloadAs(admin.id, game.id, PIECE_BYTES);
    let rest = new Uint8Array(await last.arrayBuffer());
    expect(rest.length).toBe(40_000);
    expect(rest).toEqual(content.slice(PIECE_BYTES));

    let beyond = await downloadAs(admin.id, game.id, content.length);
    expect(beyond.status).toBe(416);
  });

  it("isn't added without its middle", async () => {
    let admin = await anAdmin();
    let content = aPspDisc();

    let answer = await sendPiece(admin.id, {
      uploadId: randomUUID(),
      name: "Lumines.iso",
      size: content.length,
      offset: 25_000,
      piece: content.slice(25_000),
    });

    expect(answer.status).toBe(409);
    expect(await prisma.metadataJob.count()).toBe(0);
  });

  it("has to be a PSP's: plenty of other things are called .iso", async () => {
    let admin = await anAdmin();
    let content = aPspDisc({ folder: "SYSTEM.CNF" }); // a PlayStation 2's

    let answer = await sendPiece(admin.id, {
      uploadId: randomUUID(),
      name: "Ico.iso",
      size: content.length,
      piece: content,
    });

    expect(answer.status).toBe(400);
    expect(discsHere()).toEqual([]);
  });

  it("isn't sent twice", async () => {
    let admin = await anAdmin();
    await addDisc(admin.id, "Lumines.iso", aPspDisc());

    let answer = await sendPiece(admin.id, {
      uploadId: randomUUID(),
      name: "Lumines.iso",
      size: aPspDisc().length,
      piece: aPspDisc(),
    });

    expect(answer.status).toBe(200);
    expect(discsHere()).toHaveLength(1);
  });

  it("can only be added by an admin", async () => {
    let member = await aUser();

    let answer = await sendPiece(member.id, {
      uploadId: randomUUID(),
      name: "Sneaky.iso",
      size: aPspDisc().length,
      piece: aPspDisc(),
    });

    expect(answer.status).toBe(403);
  });

  it("never goes into the database as a ROM", async () => {
    let admin = await anAdmin();
    let body = new FormData();
    body.append("rom", new File([aPspDisc()], "Lumines.iso"));
    let request = await aRequestFrom(admin.id, "/api/roms", {
      method: "POST",
      body,
    });

    let answer = await romsRoute.action(routeArgs(request, {}));

    expect(answer.status).toBe(400);
  });

  it("takes its file with it when it's deleted", async () => {
    let admin = await anAdmin();
    let game = await addDisc(admin.id, "Lumines.iso", aPspDisc());
    expect(discsHere()).toHaveLength(1);

    await deleteGame(game.id);

    expect(discsHere()).toEqual([]);
  });

  it("is only sent to a TV whose app says it can play one", async () => {
    let admin = await anAdmin();
    await addDisc(admin.id, "Lumines.iso", aPspDisc());
    await aGame({ title: "Metroid Fusion" });
    let shelvesFor = async (path: string) => {
      let request = await aRequestFrom(admin.id, path);
      let tv = await (await couchRoute.loader(routeArgs(request, {}))).json();
      return tv.shelves.map(({ title }: { title: string }) => title);
    };

    expect(await shelvesFor("/api/couch")).toEqual(["GBA"]);
    expect(await shelvesFor("/api/couch?plays=GBA,PSP")).toEqual([
      "GBA",
      "PSP",
    ]);
  });
});
