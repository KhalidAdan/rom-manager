import { prisma } from "./prisma.server";

export type ArtKind = "cover" | "background";

type ArtIndex = Map<number, { cover?: string; background?: string }>;

/**
 * The byte length doubles as a version: the URL changes when the image does,
 * so browsers can cache art forever and still pick up edits.
 */
export function artUrl(gameId: number, kind: ArtKind, byteLength: number) {
  return `/api/games/${gameId}/art/${kind}?v=${byteLength}`;
}

/**
 * Which games have art, and where to load it from. Reads only lengths, never
 * the images, so it stays cheap no matter how big the library gets.
 */
export async function getArtIndex(): Promise<ArtIndex> {
  let rows = await prisma.$queryRaw<
    {
      id: number | bigint;
      cover: number | bigint | null;
      background: number | bigint | null;
    }[]
  >`SELECT id, length(coverArt) AS cover, length(backgroundImage) AS background FROM games`;

  return new Map(
    rows.map((row) => {
      let id = Number(row.id);
      return [
        id,
        {
          cover: row.cover ? artUrl(id, "cover", Number(row.cover)) : undefined,
          background: row.background
            ? artUrl(id, "background", Number(row.background))
            : undefined,
        },
      ];
    })
  );
}
