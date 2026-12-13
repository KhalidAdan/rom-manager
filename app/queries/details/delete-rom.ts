import { throwAwayDisc } from "@/lib/discs.server";
import { ErrorCode } from "@/lib/errors/codes";
import { ErrorFactory } from "@/lib/errors/factory";
import { prisma } from "@/lib/prisma.server";

/**
 * Delete a ROM. Refuses while anyone has cloud saves for it unless the caller
 * has said, explicitly, to erase those as well.
 */
export async function deleteGame(
  id: number,
  { alsoDeleteSaves = false }: { alsoDeleteSaves?: boolean } = {}
) {
  let game = await prisma.$transaction(async (tx) => {
    if (alsoDeleteSaves) {
      await tx.save.deleteMany({ where: { gameId: id } });
    }

    let saves = await tx.save.findMany({
      where: { gameId: id },
      select: { userId: true },
      distinct: ["userId"],
    });
    if (saves.length > 0) {
      throw ErrorFactory.create(
        ErrorCode.INVALID_STATE,
        `${saves.length} player(s) have cloud saves for this game. Tick the box to erase them too.`
      );
    }

    return await tx.game.delete({ where: { id } });
  });
  // Last, so a deletion that was refused still has its disc
  if (game.disc) await throwAwayDisc(game.disc);
  return game;
}
