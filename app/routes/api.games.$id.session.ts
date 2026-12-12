import { requireApiUser } from "@/lib/auth/auth.server";
import { cache } from "@/lib/cache/cache.server";
import { OFFLINE_LOAN_MS } from "@/lib/const";
import { ErrorFactory } from "@/lib/errors/factory";
import { prisma } from "@/lib/prisma.server";
import { borrowGame } from "@/queries/details/borrow-game";
import {
  endPlaySession,
  heartbeat,
  startPlaySession,
} from "@/queries/sessions/play-session";
import { ActionFunctionArgs } from "react-router";
import { z } from "zod";

let SessionAction = z.discriminatedUnion("intent", [
  z.object({
    intent: z.literal("start"),
    deviceId: z.string().min(1).max(64),
    deviceName: z.string().min(1).max(64),
  }),
  z.object({
    intent: z.literal("beat"),
    sessionId: z.string().min(1),
    playing: z.enum(["true", "false"]).transform((value) => value === "true"),
  }),
  z.object({ intent: z.literal("end"), sessionId: z.string().min(1) }),
  z.object({ intent: z.literal("take-offline") }),
]);

/** Everything about *playing* a game, as opposed to the save data itself. */
export async function action({ request, params }: ActionFunctionArgs) {
  let user = await requireApiUser(request);
  let gameId = Number(params.id) || 0;
  let parsed = SessionAction.safeParse(
    Object.fromEntries(await request.formData())
  );
  if (!parsed.success) {
    return Response.json({ error: "Unknown action" }, { status: 400 });
  }
  let input = parsed.data;

  let loanChanged = () => {
    // Borrowing can put a different game back on the shelf to make room, so
    // any game's page may be out of date, not just this one's.
    cache.clear();
  };

  try {
    switch (input.intent) {
      case "start": {
        let { deviceId, deviceName } = input;
        let session = await startPlaySession({
          userId: user.id,
          gameId,
          deviceId,
          deviceName,
        });
        loanChanged();
        return Response.json(session);
      }
      case "beat":
        return Response.json(
          await heartbeat({
            userId: user.id,
            sessionId: input.sessionId,
            playing: input.playing,
          })
        );
      case "end":
        await endPlaySession(user.id, input.sessionId);
        return Response.json({ ok: true });
      case "take-offline": {
        let voucher = await borrowGame(gameId, user.id, OFFLINE_LOAN_MS);
        await prisma.borrowVoucher.update({
          where: { id: voucher.id },
          data: { downloadedAt: new Date() },
        });
        loanChanged();
        return Response.json({ expiresAt: voucher.expiresAt.toISOString() });
      }
    }
  } catch (error) {
    if (ErrorFactory.isApplicationError(error)) {
      return Response.json(
        { error: error.message, code: error.code },
        { status: error.status }
      );
    }
    throw error;
  }
}
