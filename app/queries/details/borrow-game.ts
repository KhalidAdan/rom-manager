import { BORROW_LIMIT, SEVEN_DAYS_MS } from "@/lib/const";
import { ErrorCode } from "@/lib/errors/codes";
import { ErrorFactory } from "@/lib/errors/factory";
import { prisma } from "@/lib/prisma.server";
import { activeSessionWhere } from "@/queries/sessions/play-session";

/**
 * Borrow a game for a user, or renew it if they already have it.
 *
 * One copy, one player: a game someone else holds is refused. When the user is
 * at their limit the game they have left alone the longest goes back on the
 * shelf to make room, skipping anything they're playing or took offline.
 */
export async function borrowGame(
  gameId: number,
  userId: number,
  duration = SEVEN_DAYS_MS
) {
  return await prisma.$transaction(async (tx) => {
    let now = new Date();
    let isActive = { returnedAt: null, expiresAt: { gt: now } };

    let current = await tx.borrowVoucher.findFirst({
      where: { gameId, ...isActive },
    });
    if (current && current.userId !== userId) {
      throw ErrorFactory.create(ErrorCode.GAME_BORROWED);
    }

    // never shorten a loan that was extended for offline play
    let expiresAt = new Date(
      Math.max(now.getTime() + duration, current?.expiresAt.getTime() ?? 0)
    );
    if (current) {
      return await tx.borrowVoucher.update({
        where: { id: current.id },
        data: { expiresAt },
      });
    }

    let held = await tx.borrowVoucher.findMany({
      where: { userId, ...isActive },
      select: {
        id: true,
        createdAt: true,
        downloadedAt: true,
        game: {
          select: {
            title: true,
            gameStats: { where: { userId }, select: { lastPlayedAt: true } },
            playSessions: {
              where: { userId, ...activeSessionWhere(now) },
              select: { id: true },
            },
          },
        },
      },
    });

    if (held.length >= BORROW_LIMIT) {
      let lastTouched = (voucher: (typeof held)[number]) =>
        voucher.game.gameStats[0]?.lastPlayedAt.getTime() ??
        voucher.createdAt.getTime();
      let [stalest] = held
        .filter((v) => !v.downloadedAt && v.game.playSessions.length === 0)
        .sort((a, b) => lastTouched(a) - lastTouched(b));

      if (!stalest) {
        throw ErrorFactory.create(
          ErrorCode.BORROW_LIMIT_REACHED,
          `You can only borrow up to ${BORROW_LIMIT} games at a time, and you have all of these in use or offline: ${held
            .map((voucher) => voucher.game.title)
            .join(", ")}`
        );
      }
      await tx.borrowVoucher.update({
        where: { id: stalest.id },
        data: { returnedAt: now },
      });
    }

    let loan = {
      userId,
      createdAt: now,
      expiresAt,
      returnedAt: null,
      downloadedAt: null,
    };
    return await tx.borrowVoucher.upsert({
      where: { gameId },
      create: { gameId, ...loan },
      update: loan,
    });
  });
}
