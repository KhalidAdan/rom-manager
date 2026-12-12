import "@/test/database";

import { pushRevision, getSaveManifest } from "@/queries/saves/saves";
import { borrowGame } from "@/queries/details/borrow-game";
import { getCouchShelves } from "@/queries/couch";
import { startPlaySession } from "@/queries/sessions/play-session";
import { gunzip } from "@/lib/saves/codec";
import { prisma } from "@/lib/prisma.server";
import {
  aGame,
  aPush,
  aRequestFrom,
  aUser,
  formPost,
  routeArgs,
  sram,
} from "@/test/factories";
import { describe, expect, it } from "vitest";
import { action as changeSaves, loader as savePage } from "./saves.$id";
import { loader as savesPage } from "./saves._index";

async function aPlayer() {
  let user = await aUser();
  let game = await aGame();
  let ids = { userId: user.id, gameId: game.id };
  return {
    ...ids,
    push: (overrides: Parameters<typeof aPush>[0] | object = {}) =>
      pushRevision(aPush({ ...ids, ...overrides })),
    submit: async (init: RequestInit) =>
      await changeSaves(
        routeArgs(await aRequestFrom(user.id, `/saves/${game.id}`, init), {
          id: String(game.id),
        })
      ),
    async current() {
      let { lines } = await getSaveManifest(user.id, game.id);
      let row = await prisma.saveRevision.findUniqueOrThrow({
        where: { id: lines[0].head!.id },
      });
      return new TextDecoder()
        .decode(await gunzip(row.data, 1024))
        .replace(/\ufffd+$/, "");
    },
  };
}

function aFile(contents: Uint8Array<ArrayBuffer>): RequestInit {
  let body = new FormData();
  body.set("intent", "import");
  body.set("file", new File([contents], "game.srm"));
  return { method: "POST", body };
}

async function twoVersions() {
  let player = await aPlayer();
  await player.push({ data: sram("from the deck") });
  let { branch } = await player.push({
    data: sram("from the laptop"),
    writerId: "writer-laptop",
    deviceName: "Laptop",
  });
  return { ...player, branchId: String(branch!.id) };
}

describe("the save history page", () => {
  it("goes back to an older save", async () => {
    let player = await aPlayer();
    let first = await player.push({ data: sram("gym 1") });
    await player.push({ data: sram("gym 2"), baseId: first.head.id });

    await player.submit(
      formPost({ intent: "restore", revisionId: String(first.head.id) })
    );

    expect(await player.current()).toBe("gym 1");
  });

  it("switches to the other version when two devices disagree", async () => {
    let player = await twoVersions();

    await player.submit(
      formPost({ intent: "restore", revisionId: player.branchId })
    );

    expect(await player.current()).toBe("from the laptop");
  });

  it("can keep the version that's already current", async () => {
    let player = await twoVersions();

    await player.submit(
      formPost({ intent: "keep-current", revisionId: player.branchId })
    );

    let { lines } = await getSaveManifest(player.userId, player.gameId);
    expect(await player.current()).toBe("from the deck");
    expect(lines[0].conflicts).toEqual([]);
  });

  it("won't touch another person's saves", async () => {
    let owner = await aPlayer();
    let { head } = await owner.push({ data: sram("mine") });
    let someoneElse = await aPlayer();

    let result = await someoneElse.submit(
      formPost({ intent: "restore", revisionId: String(head.id) })
    );

    expect(result).toMatchObject({ init: { status: 404 } });
    expect(await owner.current()).toBe("mine");
  });
});

describe("bringing in a save from elsewhere", () => {
  it("makes it current and keeps the one it replaced", async () => {
    let player = await aPlayer();
    await player.push({ data: sram("played here") });

    await player.submit(aFile(sram("from RetroArch")));

    let page = await savePage(
      routeArgs(await aRequestFrom(player.userId, "/saves"), {
        id: String(player.gameId),
      })
    );
    expect(await player.current()).toBe("from RetroArch");
    expect(page.lines[0].revisions).toHaveLength(2);
  });

  it.each([
    ["empty", new Uint8Array(0)],
    ["blank", new Uint8Array(512).fill(0xff)],
  ])("refuses a file that is %s", async (_, contents) => {
    let player = await aPlayer();

    let result = await player.submit(aFile(contents));

    expect(result).toMatchObject({ init: { status: 400 } });
  });

  it("refuses a file too big to be a battery save", async () => {
    let player = await aPlayer();

    let result = await player.submit(
      aFile(new Uint8Array(1024 * 1024 + 1).fill(7))
    );

    expect(result).toMatchObject({ init: { status: 413 } });
  });
});

describe("the list of saved games", () => {
  it("points out games waiting for a decision", async () => {
    let { userId, gameId } = await twoVersions();

    let { games } = await savesPage(
      routeArgs(await aRequestFrom(userId, "/saves"), {})
    );

    expect(games).toMatchObject([{ id: gameId, needsDecision: true }]);
  });

  it("shows only your own", async () => {
    await twoVersions();
    let newcomer = await aUser();

    let { games } = await savesPage(
      routeArgs(await aRequestFrom(newcomer.id, "/saves"), {})
    );

    expect(games).toEqual([]);
  });
});

describe("the couch shelves", () => {
  it("start with what you played last", async () => {
    let { userId, gameId } = await aPlayer();
    await startPlaySession({
      userId,
      gameId,
      deviceId: "deck",
      deviceName: "Steam Deck",
    });

    let [first] = await getCouchShelves(userId);

    expect(first.title).toBe("Keep playing");
    expect(first.games[0].id).toBe(gameId);
  });

  it("mark games someone else has out", async () => {
    let { userId, gameId } = await aPlayer();
    let sibling = await aUser();
    await borrowGame(gameId, sibling.id);

    let shelves = await getCouchShelves(userId);

    let game = shelves.flatMap((shelf) => shelf.games).find((g) => g.id === gameId);
    expect(game?.isOut).toBe(true);
  });
});
