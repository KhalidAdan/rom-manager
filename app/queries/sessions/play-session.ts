import { prisma } from "@/lib/prisma.server";
import type { HeartbeatResult, SessionResult } from "@/lib/saves/types";
import { borrowGame } from "@/queries/details/borrow-game";

/** Miss this many ms of heartbeats and the device is presumed gone. */
export const SESSION_STALE_MS = 90_000;

export function activeSessionWhere(now: Date) {
  return {
    endedAt: null,
    lastSeenAt: { gt: new Date(now.getTime() - SESSION_STALE_MS) },
  };
}

/**
 * Start playing on a device: takes the game off the shelf, and if you were
 * already playing it somewhere else, moves it here.
 */
export async function startPlaySession({
  userId,
  gameId,
  deviceId,
  deviceName,
}: {
  userId: number;
  gameId: number;
  deviceId: string;
  deviceName: string;
}): Promise<SessionResult> {
  await borrowGame(gameId, userId);

  return await prisma.$transaction(async (tx) => {
    let now = new Date();
    let elsewhere = await tx.playSession.findFirst({
      where: {
        userId,
        gameId,
        deviceId: { not: deviceId },
        ...activeSessionWhere(now),
      },
      orderBy: { lastSeenAt: "desc" },
    });

    // Stale ones too: a laptop that wakes up later must learn it lost the game
    await tx.playSession.updateMany({
      where: { userId, gameId, endedAt: null },
      data: { endedAt: now },
    });

    let session = await tx.playSession.create({
      data: { userId, gameId, deviceId, deviceName },
    });
    await tx.gameStats.upsert({
      where: { userId_gameId: { userId, gameId } },
      create: { userId, gameId, lastPlayedAt: now },
      update: { lastPlayedAt: now },
    });

    return {
      sessionId: session.id,
      takenOverFrom: elsewhere?.deviceName ?? null,
    };
  });
}

/** Still here? Also where playtime is counted. */
export async function heartbeat({
  userId,
  sessionId,
  playing,
}: {
  userId: number;
  sessionId: string;
  playing: boolean;
}): Promise<HeartbeatResult> {
  return await prisma.$transaction(async (tx) => {
    let now = new Date();
    let session = await tx.playSession.findFirst({
      where: { id: sessionId, userId },
    });
    if (!session || session.endedAt) {
      let successor = session
        ? await tx.playSession.findFirst({
            where: {
              userId,
              gameId: session.gameId,
              startedAt: { gte: session.endedAt ?? session.startedAt },
              id: { not: session.id },
            },
            orderBy: { startedAt: "desc" },
          })
        : null;
      return {
        active: false,
        reason: "moved",
        deviceName: successor?.deviceName ?? null,
      };
    }

    let voucher = await tx.borrowVoucher.findFirst({
      where: {
        gameId: session.gameId,
        userId,
        returnedAt: null,
        expiresAt: { gt: now },
      },
      select: { id: true },
    });
    if (!voucher) {
      await tx.playSession.update({
        where: { id: session.id },
        data: { endedAt: now },
      });
      return { active: false, reason: "revoked" };
    }

    let elapsed = now.getTime() - session.lastSeenAt.getTime();
    // A long gap means the device slept; nobody was playing through it.
    let seconds =
      playing && elapsed < SESSION_STALE_MS ? Math.round(elapsed / 1000) : 0;

    await tx.playSession.update({
      where: { id: session.id },
      data: { lastSeenAt: now },
    });
    await tx.gameStats.updateMany({
      where: { userId, gameId: session.gameId },
      data: { lastPlayedAt: now, totalPlayTime: { increment: seconds } },
    });
    return { active: true };
  });
}

export async function endPlaySession(userId: number, sessionId: string) {
  await prisma.playSession.updateMany({
    where: { id: sessionId, userId, endedAt: null },
    data: { endedAt: new Date() },
  });
}
