import { UserRoles } from "@/lib/auth/providers.server";
import { signIn } from "@/lib/auth/session.server";
import { prisma } from "@/lib/prisma.server";
import type { PushInput } from "@/queries/saves/saves";

let counter = 0;
let unique = () => ++counter;

export async function aUser(
  overrides: { roleId?: number; signupVerifiedAt?: Date | null } = {}
) {
  return await prisma.user.create({
    data: {
      email: `player${unique()}@example.test`,
      password: "not-a-real-hash",
      roleId: UserRoles.VIEWER,
      signupVerifiedAt: new Date(),
      ...overrides,
    },
  });
}

export let anAdmin = () => aUser({ roleId: UserRoles.ADMIN });
export let anUnapprovedUser = () => aUser({ signupVerifiedAt: null });

export async function aGame(overrides: { title?: string } = {}) {
  let title = overrides.title ?? `Game ${unique()}`;
  return await prisma.game.create({
    data: {
      title,
      fileName: `${title} (USA).gba`,
      file: Uint8Array.from([1, 2, 3, 4]),
      system: {
        connectOrCreate: {
          where: { title: "GBA" },
          create: { title: "GBA", extension: ".gba" },
        },
      },
    },
  });
}

/** Battery save contents that are distinct for distinct `progress`. */
export function sram(progress: string): Uint8Array<ArrayBuffer> {
  let data = new Uint8Array(new ArrayBuffer(256)).fill(0xff);
  data.set(new TextEncoder().encode(progress));
  return data;
}

export function aPush(
  overrides: Pick<PushInput, "userId" | "gameId"> & Partial<PushInput>
): PushInput {
  return {
    kind: "SRAM",
    slot: 0,
    baseId: null,
    writerId: "writer-deck",
    data: sram("chapter 1"),
    rtc: null,
    screenshot: null,
    core: "mgba",
    sramHash: null,
    deviceId: "deck",
    deviceName: "Steam Deck",
    capturedAt: new Date("2026-12-01T12:00:00Z"),
    ...overrides,
  };
}

/** A request carrying a real signed session cookie for `userId`. */
export async function aRequestFrom(
  userId: number,
  url: string,
  init: RequestInit = {}
) {
  let absolute = new URL(url, "http://romstho.test");
  let cookie = await signIn(new Request(absolute), userId);
  let headers = new Headers(init.headers);
  headers.set("Cookie", cookie.split(";")[0]);
  return new Request(absolute, { ...init, headers });
}

export function formPost(fields: Record<string, string>): RequestInit {
  return { method: "POST", body: new URLSearchParams(fields) };
}

/** React Router hands these to loaders; none of our code reads them. */
export function routeArgs(request: Request, params: Record<string, string>) {
  return { request, params, context: {}, url: new URL(request.url) } as never;
}
