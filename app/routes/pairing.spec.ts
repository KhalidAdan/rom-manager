import "@/test/database";

import { getUser } from "@/lib/auth/auth.server";
import { readPairingCode, showPairingCode } from "@/lib/auth/pairing-code";
import { prisma } from "@/lib/prisma.server";
import {
  anUnapprovedUser,
  aRequestFrom,
  aUser,
  formPost,
  routeArgs,
} from "@/test/factories";
import { describe, expect, it } from "vitest";
import { action as pair } from "./api.pair";
import { action as link, loader as linkPage } from "./link";

async function post(fields: Record<string, string>) {
  return await pair(
    routeArgs(
      new Request("http://romstho.test/api/pair", formPost(fields)),
      {}
    )
  );
}

/** A Steam Deck showing a code on its screen. */
async function aWaitingDeck() {
  let response = await post({ intent: "start", deviceName: "Steam Deck" });
  let { code, secret } = await response.json();
  return {
    onScreen: showPairingCode(code),
    ask: () => post({ intent: "claim", secret }),
  };
}

async function approve(userId: number, code: string) {
  return await link(
    routeArgs(
      await aRequestFrom(
        userId,
        "/link",
        formPost({ intent: "approve", code })
      ),
      {}
    )
  );
}

async function whoIs(response: Response) {
  let cookie = response.headers.get("Set-Cookie")!.split(";")[0];
  let { user } = await getUser(
    new Request("http://romstho.test", { headers: { Cookie: cookie } })
  );
  return user;
}

describe("signing in a device with a code", () => {
  it("signs the device in as whoever approved it", async () => {
    let owner = await aUser();
    let deck = await aWaitingDeck();

    await approve(owner.id, deck.onScreen);

    expect((await whoIs(await deck.ask()))?.id).toBe(owner.id);
  });

  it("gives it nothing before that", async () => {
    let deck = await aWaitingDeck();

    let response = await deck.ask();

    expect(await response.json()).toEqual({ status: "waiting" });
    expect(response.headers.get("Set-Cookie")).toBeNull();
  });

  it("works once", async () => {
    let deck = await aWaitingDeck();
    await approve((await aUser()).id, deck.onScreen);
    await deck.ask();

    expect(await (await deck.ask()).json()).toEqual({ status: "expired" });
  });

  it("stops working after ten minutes", async () => {
    let owner = await aUser();
    let deck = await aWaitingDeck();
    await prisma.devicePairing.updateMany({
      data: { expiresAt: new Date(Date.now() - 1) },
    });

    expect(await approve(owner.id, deck.onScreen)).toMatchObject({
      approved: false,
    });
    expect(await (await deck.ask()).json()).toEqual({ status: "expired" });
  });

  it("can't be taken over once someone has approved it", async () => {
    let owner = await aUser();
    let sibling = await aUser();
    let deck = await aWaitingDeck();
    await approve(owner.id, deck.onScreen);

    await approve(sibling.id, deck.onScreen);

    expect((await whoIs(await deck.ask()))?.id).toBe(owner.id);
  });

  it("can't be approved by someone who isn't allowed in", async () => {
    let stranger = await anUnapprovedUser();
    let deck = await aWaitingDeck();

    await expect(approve(stranger.id, deck.onScreen)).rejects.toBeInstanceOf(
      Response
    );

    expect(await (await deck.ask()).json()).toEqual({ status: "waiting" });
  });

  it("says which device is asking before anyone says yes", async () => {
    let owner = await aUser();
    let deck = await aWaitingDeck();

    let page = await linkPage(
      routeArgs(
        await aRequestFrom(owner.id, `/link?code=${deck.onScreen}`),
        {}
      )
    );

    expect(page.waiting?.deviceName).toBe("Steam Deck");
    expect(await (await deck.ask()).json()).toEqual({ status: "waiting" });
  });

  it("can be signed out again from any other device", async () => {
    let owner = await aUser();
    let deck = await aWaitingDeck();
    await approve(owner.id, deck.onScreen);
    let signedIn = await deck.ask();
    let { devices } = await linkPage(
      routeArgs(await aRequestFrom(owner.id, "/link"), {})
    );

    await link(
      routeArgs(
        await aRequestFrom(
          owner.id,
          "/link",
          formPost({ intent: "sign-out", sessionId: String(devices[0].id) })
        ),
        {}
      )
    );

    expect(await whoIs(signedIn)).toBeNull();
  });
});

describe("reading a typed code", () => {
  it.each([
    ["BCDF-GHJK", "BCDFGHJK"],
    [" bcdf ghjk ", "BCDFGHJK"],
    ["bcdfghjk", "BCDFGHJK"],
    ["BCDF-GHJ", null],
    ["BCDF-GHJA", null],
    ["", null],
  ])("%j is %j", (typed, expected) => {
    expect(readPairingCode(typed)).toBe(expected);
  });
});
