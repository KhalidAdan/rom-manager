import { Player } from "@/components/player/player";
import { requireVerifiedUser } from "@/lib/auth/auth.server";
import { getCacheManager } from "@/lib/cache/cache.client";
import { ErrorCode } from "@/lib/errors/codes";
import { ErrorFactory } from "@/lib/errors/factory";
import { downloadRom } from "@/lib/player/rom";
import type { PlayableGame } from "@/lib/player/types";
import { prisma } from "@/lib/prisma.server";
import { RefusalReason } from "@/lib/refusal-reasons";
import { findSystem } from "@/lib/systems";
import { useCallback } from "react";
import {
  LoaderFunctionArgs,
  redirect,
  useLoaderData,
  useNavigate,
  useSearchParams,
} from "react-router";

export async function loader({ request, params }: LoaderFunctionArgs) {
  let user = await requireVerifiedUser(request);

  let game = await prisma.game.findUnique({
    where: { id: Number(params.id) || 0 },
    select: {
      id: true,
      title: true,
      fileName: true,
      system: { select: { title: true } },
      borrowVoucher: {
        select: { userId: true, returnedAt: true, expiresAt: true },
      },
    },
  });
  let system = game && findSystem(game.system.title);
  if (!game || !system) {
    throw ErrorFactory.create(ErrorCode.NOT_FOUND, "Game or system not found");
  }

  // Playing borrows the game by itself; it only can't be in someone else's hands
  let loan = game.borrowVoucher;
  let isOut = loan && !loan.returnedAt && loan.expiresAt > new Date();
  if (isOut && loan?.userId !== user.id) {
    throw redirect(
      `/details/${system.title}/${game.id}?reason=${RefusalReason.GAME_BORROWED_ALREADY}`
    );
  }

  let playable: PlayableGame = {
    id: game.id,
    title: game.title,
    fileName: game.fileName,
    system: system.title,
    core: system.core,
    saveDirectory: system.saveDirectory,
  };
  return { userId: user.id, game: playable };
}

export default function Play() {
  let { userId, game } = useLoaderData<typeof loader>();
  let navigate = useNavigate();
  let [searchParams] = useSearchParams();
  let isOnCouch = searchParams.get("from") === "couch";

  let exit = useCallback(async () => {
    // It's borrowed and just played now, so the cached shelves are out of date
    await getCacheManager().clearAll();
    await navigate(
      isOnCouch ? "/couch" : `/details/${game.system}/${game.id}`,
      { replace: true }
    );
  }, [game, navigate, isOnCouch]);

  return (
    <Player
      userId={userId}
      game={game}
      loadRom={(onProgress) => downloadRom(game, onProgress)}
      onExit={exit}
    />
  );
}
