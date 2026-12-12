import "@/test/database";

import { prisma } from "@/lib/prisma.server";
import {
  aGame,
  anUnapprovedUser,
  aRequestFrom,
  aUser,
  routeArgs,
} from "@/test/factories";
import { describe, expect, it } from "vitest";
import { loader, type CouchLibrary } from "./api.couch";

async function shelvesOf(userId: number): Promise<CouchLibrary> {
  let request = await aRequestFrom(userId, "/api/couch");
  return await (await loader(routeArgs(request, {}))).json();
}

async function aLoan(game: { id: number }, userId: number) {
  let now = Date.now();
  await prisma.borrowVoucher.create({
    data: {
      gameId: game.id,
      userId,
      expiresAt: new Date(now + 60_000),
    },
  });
}

describe("the library for the TV app", () => {
  it("says who is signed in, and what they can play", async () => {
    let player = await aUser();
    let game = await aGame({ title: "Moss Cartographer" });

    let library = await shelvesOf(player.id);

    expect(library.player).toEqual({ id: player.id, name: player.email });
    expect(library.shelves).toMatchObject([
      {
        title: "GBA",
        games: [
          {
            id: game.id,
            title: "Moss Cartographer",
            system: "GBA",
            isOut: false,
            minutesPlayed: 0,
          },
        ],
      },
    ]);
  });

  it("marks a game someone else has out, but not your own", async () => {
    let [player, other] = [await aUser(), await aUser()];
    await aLoan(await aGame({ title: "Mine" }), player.id);
    await aLoan(await aGame({ title: "Theirs" }), other.id);

    let { shelves } = await shelvesOf(player.id);

    let isOut = Object.fromEntries(
      shelves[0].games.map((game) => [game.title, game.isOut]),
    );
    expect(isOut).toMatchObject({ Mine: false, Theirs: true });
  });

  it("is only for people who have been let in", async () => {
    let stranger = await anUnapprovedUser();

    await expect(
      loader(routeArgs(new Request("http://romstho.test/api/couch"), {})),
    ).rejects.toMatchObject({ status: 401 });
    await expect(shelvesOf(stranger.id)).rejects.toMatchObject({ status: 403 });
  });
});
