import { getArtIndex } from "@/lib/art.server";
import { prisma } from "@/lib/prisma.server";
import { SYSTEMS } from "@/lib/systems";

const RECENT_GAMES = 12;

export type CouchGame = {
  id: number;
  title: string;
  system: string;
  summary: string | null;
  cover: string | null;
  background: string | null;
  /** In someone else's hands right now, so it can't be started. */
  isOut: boolean;
  minutesPlayed: number;
};

export type CouchShelf = { title: string; games: CouchGame[] };

/** The library as rows of tiles: what you were playing, then each system. */
export async function getCouchShelves(userId: number): Promise<CouchShelf[]> {
  let [rows, art] = await Promise.all([
    prisma.game.findMany({
      orderBy: { title: "asc" },
      select: {
        id: true,
        title: true,
        summary: true,
        system: { select: { title: true } },
        borrowVoucher: {
          select: { userId: true, returnedAt: true, expiresAt: true },
        },
        gameStats: {
          where: { userId },
          select: { lastPlayedAt: true, totalPlayTime: true },
        },
      },
    }),
    getArtIndex(),
  ]);

  let now = new Date();
  let games = rows.map((row) => {
    let loan = row.borrowVoucher;
    let [stats] = row.gameStats;
    let game: CouchGame = {
      id: row.id,
      title: row.title,
      system: row.system.title,
      summary: row.summary,
      cover: art.get(row.id)?.cover ?? null,
      background: art.get(row.id)?.background ?? null,
      isOut:
        loan !== null &&
        loan.userId !== userId &&
        !loan.returnedAt &&
        loan.expiresAt > now,
      minutesPlayed: Math.round((stats?.totalPlayTime ?? 0) / 60),
    };
    return { game, lastPlayedAt: stats?.lastPlayedAt.getTime() ?? 0 };
  });

  let recent = games
    .filter(({ lastPlayedAt }) => lastPlayedAt > 0)
    .sort((a, b) => b.lastPlayedAt - a.lastPlayedAt)
    .slice(0, RECENT_GAMES);
  return [
    { title: "Keep playing", games: recent.map(({ game }) => game) },
    ...SYSTEMS.map(({ title }) => ({
      title,
      games: games
        .map(({ game }) => game)
        .filter((game) => game.system === title),
    })),
  ].filter((shelf) => shelf.games.length > 0);
}
