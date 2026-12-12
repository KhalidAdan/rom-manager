import { getIGDBAccessToken } from "@/lib/igdb.server";
import { detailsFrom, lookUp } from "@/lib/jobs";
import { prisma } from "@/lib/prisma.server";

type Result = { title: string; foundAs: string | null; filledIn: string[] };

/**
 * Looks up every game that's missing its art or description, and fills in only
 * what's missing, so anything edited by hand is left alone. A game with neither
 * takes IGDB's name too, as it would when being added.
 */
export async function* fillInDetails({
  isSaving,
}: {
  isSaving: boolean;
}): AsyncGenerator<Result> {
  let games = await prisma.game.findMany({
    where: {
      OR: [
        { coverArt: null },
        { backgroundImage: null },
        { summary: null },
        { summary: "" },
      ],
    },
    select: { id: true },
    orderBy: { id: "asc" },
  });
  if (games.length === 0) return;
  let accessToken = await getIGDBAccessToken();

  for (let { id } of games) {
    let game = await prisma.game.findUniqueOrThrow({
      where: { id },
      omit: { file: true },
      include: { system: true, gameGenres: true },
    });
    let metadata = await lookUp(game.title, game.system.title, accessToken);
    if (metadata.id === undefined) {
      yield { title: game.title, foundAs: null, filledIn: [] };
      continue;
    }

    let found = { title: metadata.title, ...detailsFrom(metadata) };
    let isMissing = {
      title: !game.coverArt && !game.summary,
      coverArt: !game.coverArt,
      backgroundImage: !game.backgroundImage,
      summary: !game.summary,
      releaseDate: !game.releaseDate,
      rating: game.rating === null,
      gameGenres: game.gameGenres.length === 0,
    };
    let filledIn = (
      Object.keys(isMissing) as (keyof typeof isMissing)[]
    ).filter((detail) => isMissing[detail] && found[detail]);
    if (isSaving && filledIn.length > 0) {
      let details = filledIn.map((detail) => [detail, found[detail]]);
      await prisma.game.update({
        where: { id },
        data: { ...Object.fromEntries(details), updated_at: new Date() },
      });
    }
    yield { title: game.title, foundAs: metadata.title ?? null, filledIn };
  }
}
