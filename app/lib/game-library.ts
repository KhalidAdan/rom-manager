import { prisma } from "@/lib/prisma.server";
import { getRandomGame, getTopGenres } from "@/generated/prisma/sql";
import { getArtIndex } from "./art.server";
import type { SafeUser } from "./auth/safe-user";
import { shuffle } from "./utils";

export type GameLibrary = ReturnType<typeof getGameLibrary>;
export type GameDetails = ReturnType<typeof getGameDetailsData>;

async function getLastPlayedGame(
  userId: number,
  includeMissingBackground: boolean
) {
  return await prisma.gameStats.findFirst({
    select: {
      game: {
        select: {
          id: true,
          title: true,
          summary: true,
          system: {
            select: {
              title: true,
            },
          },
        },
      },
    },
    where: {
      userId,
      ...(includeMissingBackground
        ? {}
        : { game: { backgroundImage: { not: null } } }),
    },
    orderBy: {
      lastPlayedAt: "desc",
    },
  });
}

export async function getGameLibrary(user: Pick<SafeUser, "id">) {
  let settings = await prisma.settings.findFirstOrThrow();

  let [rows, [randomGame], genres, lastPlayedGame, art] = await Promise.all([
    prisma.game.findMany({
      select: {
        id: true,
        title: true,
        rating: true,
        summary: true,
        system: {
          select: {
            title: true,
            extension: true,
          },
        },
        gameGenres: {
          select: {
            genreId: true,
          },
        },
      },
    }),
    prisma.$queryRawTyped(
      getRandomGame(settings.spotlightIncompleteGame ? 1 : 0)
    ),
    prisma.$queryRawTyped(getTopGenres()),
    getLastPlayedGame(user.id, settings.spotlightIncompleteGame),
    getArtIndex(),
  ]);

  let games = rows.map((game) => ({
    ...game,
    coverArt: art.get(game.id)?.cover,
  }));
  let topGenreIds = new Set(genres.slice(0, 5).map((genre) => genre.id));

  return {
    games,
    lastPlayedGame: lastPlayedGame
      ? {
          id: lastPlayedGame.game.id,
          title: lastPlayedGame.game.title,
          summary: lastPlayedGame.game.summary,
          system: lastPlayedGame.game.system.title,
          backgroundImage: art.get(lastPlayedGame.game.id)?.background,
        }
      : undefined,
    // undefined on an empty library, or when nothing has background art
    randomGame: randomGame
      ? { ...randomGame, backgroundImage: art.get(randomGame.id)?.background }
      : undefined,
    settings,
    discoveryQueue: shuffle(
      games.filter((game) =>
        game.gameGenres.some((gg) => topGenreIds.has(gg.genreId))
      )
    ).slice(0, 3),
    genres: genres.map((genre) => ({
      id: genre.id,
      name: genre.name,
      count: Number(genre.count),
      coverArt: art.get(genre.gameId)?.cover,
    })),
  };
}

export async function getGameDetailsData(id: number) {
  let [game, art, saveCount] = await Promise.all([
    prisma.game.findFirst({
      where: {
        id,
      },
      select: {
        id: true,
        title: true,
        fileName: true,
        releaseDate: true,
        summary: true,
        borrowVoucher: {
          select: {
            id: true,
            returnedAt: true,
            expiresAt: true,
            user: {
              select: {
                id: true,
                roleId: true,
              },
            },
          },
        },
        system: {
          select: {
            id: true,
            title: true,
          },
        },
        gameGenres: {
          select: {
            genre: {
              select: {
                name: true,
              },
            },
          },
        },
      },
    }),
    getArtIndex(),
    prisma.save.count({ where: { gameId: id } }),
  ]);

  if (!game) throw new Error("Where the game at dog?");

  return {
    ...game,
    coverArt: art.get(id)?.cover,
    backgroundImage: art.get(id)?.background,
    saveCount,
  };
}
