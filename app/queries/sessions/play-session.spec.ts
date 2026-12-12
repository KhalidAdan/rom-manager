import "@/test/database";

import { BORROW_LIMIT } from "@/lib/const";
import { prisma } from "@/lib/prisma.server";
import { aGame, aUser } from "@/test/factories";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { heartbeat, startPlaySession } from "./play-session";

let userId: number;
let gameId: number;

beforeEach(async () => {
  // only the clock: prisma needs real timers
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-01T12:00:00Z") });
  userId = (await aUser()).id;
  gameId = (await aGame()).id;
});

afterEach(() => {
  vi.useRealTimers();
});

let deck = { deviceId: "deck", deviceName: "Steam Deck" };
let laptop = { deviceId: "laptop", deviceName: "Laptop" };
let start = (device = deck, game = gameId, user = userId) =>
  startPlaySession({ userId: user, gameId: game, ...device });

async function borrowedGameIds() {
  let vouchers = await prisma.borrowVoucher.findMany({
    where: { userId, returnedAt: null },
    select: { gameId: true },
  });
  return vouchers.map((voucher) => voucher.gameId);
}

describe("starting a game", () => {
  it("borrows it, so one press of Play is enough", async () => {
    await start();
    expect(await borrowedGameIds()).toEqual([gameId]);
  });

  it("is refused while someone else in the house has it", async () => {
    await start();
    let sibling = await aUser();

    await expect(start(laptop, gameId, sibling.id)).rejects.toMatchObject({
      status: 409,
    });
  });

  it("returns the longest-untouched game when the player is at their limit", async () => {
    let oldest = await aGame();
    await start(deck, oldest.id);
    vi.advanceTimersByTime(10 * 60_000);
    for (let index = 1; index < BORROW_LIMIT; index++) {
      await start(deck, (await aGame()).id);
      vi.advanceTimersByTime(10 * 60_000);
    }

    await start();

    let borrowed = await borrowedGameIds();
    expect(borrowed).toHaveLength(BORROW_LIMIT);
    expect(borrowed).toContain(gameId);
    expect(borrowed).not.toContain(oldest.id);
  });

  it("never returns a game that was taken offline to make room", async () => {
    let offline = await aGame();
    await start(deck, offline.id);
    await prisma.borrowVoucher.update({
      where: { gameId: offline.id },
      data: { downloadedAt: new Date() },
    });
    vi.advanceTimersByTime(10 * 60_000);
    for (let index = 1; index < BORROW_LIMIT; index++) {
      await start(deck, (await aGame()).id);
      vi.advanceTimersByTime(10 * 60_000);
    }

    await start();

    expect(await borrowedGameIds()).toContain(offline.id);
  });
});

describe("moving between devices", () => {
  it("tells the new device where the game was running", async () => {
    await start(deck);
    let session = await start(laptop);
    expect(session.takenOverFrom).toBe("Steam Deck");
  });

  it("tells the old device the game has moved, and where to", async () => {
    let onDeck = await start(deck);
    vi.advanceTimersByTime(5000);
    await start(laptop);

    expect(
      await heartbeat({ userId, sessionId: onDeck.sessionId, playing: true })
    ).toEqual({ active: false, reason: "moved", deviceName: "Laptop" });
  });

  it("stops a device that slept through the handoff when it wakes up", async () => {
    let onLaptop = await start(laptop);
    vi.advanceTimersByTime(60 * 60_000);
    await start(deck);

    expect(
      await heartbeat({ userId, sessionId: onLaptop.sessionId, playing: true })
    ).toMatchObject({ active: false, reason: "moved" });
  });

  it("stops play when an admin takes the game back", async () => {
    let session = await start();
    await prisma.borrowVoucher.update({
      where: { gameId },
      data: { returnedAt: new Date() },
    });

    expect(
      await heartbeat({ userId, sessionId: session.sessionId, playing: true })
    ).toEqual({ active: false, reason: "revoked" });
  });
});

describe("playtime", () => {
  async function secondsPlayed() {
    let stats = await prisma.gameStats.findUniqueOrThrow({
      where: { userId_gameId: { userId, gameId } },
    });
    return stats.totalPlayTime;
  }

  it("adds up the time between heartbeats", async () => {
    let { sessionId } = await start();
    vi.advanceTimersByTime(20_000);
    await heartbeat({ userId, sessionId, playing: true });
    vi.advanceTimersByTime(20_000);
    await heartbeat({ userId, sessionId, playing: true });

    expect(await secondsPlayed()).toBe(40);
  });

  it("does not count time spent paused", async () => {
    let { sessionId } = await start();
    vi.advanceTimersByTime(20_000);
    await heartbeat({ userId, sessionId, playing: false });

    expect(await secondsPlayed()).toBe(0);
  });

  it("does not count the night the laptop spent closed", async () => {
    let { sessionId } = await start();
    vi.advanceTimersByTime(8 * 60 * 60_000);
    await heartbeat({ userId, sessionId, playing: true });

    expect(await secondsPlayed()).toBe(0);
  });
});
