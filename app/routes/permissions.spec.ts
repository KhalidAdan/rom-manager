import "@/test/database";

import { prisma } from "@/lib/prisma.server";
import { pushRevision } from "@/queries/saves/saves";
import {
  aGame,
  anAdmin,
  anUnapprovedUser,
  aPush,
  aRequestFrom,
  aUser,
  formPost,
  routeArgs,
} from "@/test/factories";
import { describe, expect, it } from "vitest";
import * as home from "./_index";
import * as rom from "./api.games.$id.rom";
import * as details from "./details.$system.$id";
import * as processing from "./processing-status";
import * as settings from "./settings";

/** Whatever a guard does (throw or return), the status the client would see. */
async function statusOf(run: () => Promise<unknown>) {
  let outcome = await run().catch((thrown: unknown) => thrown);
  if (outcome instanceof Response) return outcome.status;
  return (outcome as { init?: { status?: number } | null }).init?.status ?? 200;
}

describe("people who signed up but were never approved", () => {
  it("cannot approve themselves", async () => {
    let stranger = await anUnapprovedUser();
    let request = await aRequestFrom(
      stranger.id,
      "/settings",
      formPost({ intent: "allow-signup", userId: String(stranger.id) })
    );

    expect(await statusOf(() => settings.action(routeArgs(request, {})))).toBe(
      403
    );
    let after = await prisma.user.findUniqueOrThrow({
      where: { id: stranger.id },
    });
    expect(after.signupVerifiedAt).toBeNull();
  });

  it("cannot delete other accounts", async () => {
    let stranger = await anUnapprovedUser();
    let victim = await aUser();
    let request = await aRequestFrom(
      stranger.id,
      "/settings",
      formPost({ intent: "disallow-signup", userId: String(victim.id) })
    );

    expect(await statusOf(() => settings.action(routeArgs(request, {})))).toBe(
      403
    );
    expect(
      await prisma.user.findUnique({ where: { id: victim.id } })
    ).not.toBeNull();
  });

  it("cannot download ROMs", async () => {
    let stranger = await anUnapprovedUser();
    let game = await aGame();
    let request = await aRequestFrom(stranger.id, `/api/games/${game.id}/rom`);

    expect(
      await statusOf(() =>
        rom.loader(routeArgs(request, { id: String(game.id) }))
      )
    ).toBe(403);
  });

  it("cannot look at the import queue", async () => {
    let stranger = await anUnapprovedUser();
    let request = await aRequestFrom(stranger.id, "/processing-status");

    expect(
      await statusOf(() => processing.loader(routeArgs(request, {})))
    ).toBe(403);
  });
});

describe("approved members who are not admins", () => {
  it("cannot delete games", async () => {
    let member = await aUser();
    let game = await aGame();
    let params = { system: "GBA", id: String(game.id) };
    let request = await aRequestFrom(
      member.id,
      `/details/GBA/${game.id}`,
      formPost({ intent: "delete-rom", id: String(game.id) })
    );

    expect(
      await statusOf(() => details.action(routeArgs(request, params)))
    ).toBe(403);
    expect(
      await prisma.game.findUnique({ where: { id: game.id } })
    ).not.toBeNull();
  });

  it("cannot download a ROM they have not borrowed", async () => {
    let member = await aUser();
    let game = await aGame();
    let request = await aRequestFrom(member.id, `/api/games/${game.id}/rom`);

    expect(
      await statusOf(() =>
        rom.loader(routeArgs(request, { id: String(game.id) }))
      )
    ).toBe(403);
  });
});

describe("admins", () => {
  it("can approve a signup", async () => {
    let admin = await anAdmin();
    let stranger = await anUnapprovedUser();
    let request = await aRequestFrom(
      admin.id,
      "/settings",
      formPost({ intent: "allow-signup", userId: String(stranger.id) })
    );
    await settings.action(routeArgs(request, {}));

    let after = await prisma.user.findUniqueOrThrow({
      where: { id: stranger.id },
    });
    expect(after.signupVerifiedAt).not.toBeNull();
  });

  it("cannot delete a game by accident while people have saves for it", async () => {
    let admin = await anAdmin();
    let player = await aUser();
    let game = await aGame();
    await pushRevision(aPush({ userId: player.id, gameId: game.id }));
    let params = { system: "GBA", id: String(game.id) };
    let request = await aRequestFrom(
      admin.id,
      `/details/GBA/${game.id}`,
      formPost({ intent: "delete-rom", id: String(game.id) })
    );

    expect(
      await statusOf(() => details.action(routeArgs(request, params)))
    ).toBe(409);
    expect(await prisma.save.count({ where: { gameId: game.id } })).toBe(1);
  });
});

describe("password hashes", () => {
  it("are not sent to the settings page", async () => {
    let admin = await anAdmin();
    await aUser();
    await prisma.settings.create({ data: {} });
    let request = await aRequestFrom(admin.id, "/settings");

    let page = await settings.loader(routeArgs(request, {}));
    expect(JSON.stringify(page)).not.toContain("not-a-real-hash");
  });

  it("are not sent to the landing page", async () => {
    let member = await aUser();
    let request = await aRequestFrom(member.id, "/");

    let page = await home.loader(routeArgs(request, {}));
    expect(page).toEqual({ isSignedIn: true });
  });
});
