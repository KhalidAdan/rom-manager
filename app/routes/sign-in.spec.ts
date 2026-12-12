import "@/test/database";

import { UserRoles } from "@/lib/auth/providers.server";
import { getUser } from "@/lib/auth/auth.server";
import { POCKET_ID } from "@/lib/auth/pocket-id.server";
import { prisma } from "@/lib/prisma.server";
import { expectIdentity } from "@/queries/auth/people";
import { aUser, formPost, routeArgs } from "@/test/factories";
import { fakePocketId, type FakePocketId } from "@/test/fake-pocket-id";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as authForm from "./auth.$provider";
import * as authenticate from "./authenticate";
import * as callback from "./sign-in.callback";
import * as start from "./sign-in.start";

let pocketId: FakePocketId;
let counter = 0;

beforeEach(async () => {
  pocketId = await fakePocketId();
  vi.stubEnv("SIGN_IN", "pocket-id");
  vi.stubEnv("APP_URL", "http://romstho.test");
  vi.stubEnv("POCKET_ID_URL", pocketId.url);
  vi.stubEnv("POCKET_ID_CLIENT_ID", pocketId.clientId);
  vi.stubEnv("POCKET_ID_CLIENT_SECRET", pocketId.clientSecret);
  // someone was here first, and setup is done
  await aUser();
  await prisma.settings.upsert({
    where: { id: 1 },
    create: { id: 1, onboardingComplete: new Date() },
    update: {},
  });
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await pocketId.close();
});

function somebody(overrides: Record<string, unknown> = {}) {
  let id = ++counter;
  return {
    sub: `subject-${id}`,
    preferred_username: `ann${id}`,
    display_name: "Ann",
    email: `ann${id}@example.test`,
    ...overrides,
  };
}

/** A browser: follows where it's sent and keeps the cookies it's given. */
function aBrowser() {
  let cookies = new Map<string, string>();

  async function open(
    route: { loader: (args: never) => Promise<unknown> },
    url: string
  ) {
    let cookie = [...cookies].map((pair) => pair.join("=")).join("; ");
    let request = new Request(new URL(url, "http://romstho.test"), {
      headers: { Cookie: cookie },
    });
    let answer = await route.loader(routeArgs(request, {}));
    let headers = new Headers(
      answer instanceof Response
        ? answer.headers
        : (answer as { init?: ResponseInit }).init?.headers
    );
    for (let set of headers.getSetCookie()) {
      let [name, value] = set.split(";")[0].split(/=(.*)/s);
      cookies.set(name, value);
    }
    return { answer, location: headers.get("Location") };
  }

  return {
    /** Leave for Pocket ID, sign in there, and be sent back. */
    async signInWithPocketId({ redirectTo = "/explore" } = {}) {
      let left = await open(start, `/sign-in/start?redirectTo=${redirectTo}`);
      let back = await this.returnFrom(left.location!);
      return (await open(callback, back)).location;
    },
    leaveForPocketId: async () =>
      (await open(start, "/sign-in/start")).location!,
    /** Sign in at Pocket ID's page; the address it sends this browser to. */
    async returnFrom(pocketIdPage: string) {
      let answer = await fetch(pocketIdPage, { redirect: "manual" });
      return answer.headers.get("Location")!;
    },
    arriveAt: async (url: string) => (await open(callback, url)).location,
    /** What the sign-in page is telling them. */
    async problem() {
      let { answer } = await open(authenticate, "/authenticate");
      return (answer as { data: { problem: string | null } }).data.problem;
    },
    async whoAmI() {
      let cookie = [...cookies].map((pair) => pair.join("=")).join("; ");
      let request = new Request("http://romstho.test", {
        headers: { Cookie: cookie },
      });
      return (await getUser(request)).user;
    },
  };
}

describe("signing in with Pocket ID", () => {
  it("lets someone new straight in, without an admin approving them", async () => {
    pocketId.person = somebody({ display_name: "Ann" });
    let browser = aBrowser();

    let landedOn = await browser.signInWithPocketId();

    expect(landedOn).toBe("/explore");
    expect(await browser.whoAmI()).toMatchObject({
      displayName: "Ann",
      roleId: UserRoles.VIEWER,
      signupVerifiedAt: expect.any(Date),
    });
  });

  it("goes back to the page they were after", async () => {
    pocketId.person = somebody();

    expect(
      await aBrowser().signInWithPocketId({ redirectTo: "/details/GBA/7" })
    ).toBe("/details/GBA/7");
  });

  it("knows them again after they change their name and address", async () => {
    let person = somebody();
    pocketId.person = person;
    let first = aBrowser();
    await first.signInWithPocketId();

    pocketId.person = {
      ...person,
      preferred_username: "renamed",
      email: "renamed@example.test",
    };
    let second = aBrowser();
    await second.signInWithPocketId();

    expect((await second.whoAmI())?.id).toBe((await first.whoAmI())?.id);
  });

  it.each([
    { by: "username", listed: (name: string) => `someone, ${name}` },
    { by: "username in another case", listed: (n: string) => n.toUpperCase() },
  ])("makes people listed by $by admins", async ({ listed }) => {
    let person = somebody();
    pocketId.person = person;
    vi.stubEnv("ADMINS", listed(person.preferred_username));
    let browser = aBrowser();

    await browser.signInWithPocketId();

    expect((await browser.whoAmI())?.roleId).toBe(UserRoles.ADMIN);
  });

  it("works for people whose Pocket ID account has no email", async () => {
    pocketId.person = somebody({ email: undefined });
    let browser = aBrowser();

    await browser.signInWithPocketId();

    expect(await browser.whoAmI()).not.toBeNull();
  });
});

describe("people who had an account here already", () => {
  it("keep it, once an admin has said who they are", async () => {
    let existing = await aUser();
    let person = somebody();
    pocketId.person = person;
    await expectIdentity(
      existing.email,
      POCKET_ID,
      person.preferred_username.toUpperCase()
    );
    let browser = aBrowser();

    await browser.signInWithPocketId();

    expect((await browser.whoAmI())?.id).toBe(existing.id);
  });

  it("aren't given away to whoever sets the same email address", async () => {
    let existing = await aUser();
    pocketId.person = somebody({ email: existing.email.toUpperCase() });
    let browser = aBrowser();

    let landedOn = await browser.signInWithPocketId();

    expect(landedOn).toBe("/authenticate");
    expect(await browser.whoAmI()).toBeNull();
    expect(await browser.problem()).toContain(
      `npm run link -- ${existing.email}`
    );
  });

  it("can't be claimed under a name that was expected too long ago", async () => {
    let existing = await aUser();
    let person = somebody();
    pocketId.person = person;
    await expectIdentity(existing.email, POCKET_ID, person.preferred_username);
    await prisma.expectedIdentity.updateMany({
      where: { userId: existing.id },
      data: { createdAt: new Date(Date.now() - 15 * 24 * 60 * 60 * 1000) },
    });
    let browser = aBrowser();

    await browser.signInWithPocketId();

    expect((await browser.whoAmI())?.id).not.toBe(existing.id);
  });
});

describe("sign-ins that shouldn't work", () => {
  it("turns away a token Pocket ID didn't sign", async () => {
    pocketId.person = somebody();
    pocketId.forges = true;
    let browser = aBrowser();

    expect(await browser.signInWithPocketId()).toBe("/authenticate");
    expect(await browser.problem()).toMatch(/didn't check out/);
  });

  it("ignores an answer carried to a different browser", async () => {
    pocketId.person = somebody();
    let attacker = aBrowser();
    let link = await attacker.returnFrom(await attacker.leaveForPocketId());
    let victim = aBrowser();

    expect(await victim.arriveAt(link)).toBe("/authenticate");
    expect(await victim.whoAmI()).toBeNull();
  });

  it("says so when they cancel, once", async () => {
    pocketId.refuses = "access_denied";
    let browser = aBrowser();

    await browser.signInWithPocketId();

    expect(await browser.problem()).toMatch(/cancelled/);
    expect(await browser.problem()).toBeNull();
  });

  it("says so when Pocket ID is down", async () => {
    await pocketId.close();
    let browser = aBrowser();

    await browser.leaveForPocketId();

    expect(await browser.problem()).toMatch(/couldn't be reached/);
  });

  it("shuts the password form, which would otherwise still make accounts", async () => {
    let request = new Request("http://romstho.test/auth/form", {
      ...formPost({ email: "sneaky@example.test", password: "hunter2" }),
    });

    let answer = await authForm.action(
      routeArgs(request, { provider: "form" })
    );

    expect(answer).toMatchObject({ init: { status: 403 } });
    expect(
      await prisma.user.findUnique({ where: { email: "sneaky@example.test" } })
    ).toBeNull();
  });
});
