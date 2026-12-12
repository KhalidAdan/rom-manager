import { requireApiUser } from "@/lib/auth/auth.server";
import { prisma } from "@/lib/prisma.server";
import { LoaderFunctionArgs } from "react-router";

/** The cartridge itself. Only for whoever is currently borrowing it. */
export async function loader({ request, params }: LoaderFunctionArgs) {
  let user = await requireApiUser(request);
  let gameId = Number(params.id) || 0;

  let voucher = await prisma.borrowVoucher.findFirst({
    where: {
      gameId,
      userId: user.id,
      returnedAt: null,
      expiresAt: { gt: new Date() },
    },
    select: { id: true },
  });
  if (!voucher) {
    return Response.json({ error: "Borrow this game first" }, { status: 403 });
  }

  let [row] = await prisma.$queryRaw<{ size: number | bigint | null }[]>`
    SELECT length(file) AS size FROM games WHERE id = ${gameId}`;
  if (!row?.size) return new Response("Not found", { status: 404 });

  // ROM bytes never change once imported, so id + size identifies them. Check
  // before reading the blob: a 304 shouldn't load 16MB out of sqlite.
  let eTag = `"rom-${gameId}-${row.size}"`;
  let headers = {
    "Cache-Control": "private, no-cache",
    ETag: eTag,
  };
  if (request.headers.get("If-None-Match") === eTag) {
    return new Response(null, { status: 304, headers });
  }

  let game = await prisma.game.findUniqueOrThrow({
    where: { id: gameId },
    select: { file: true },
  });
  return new Response(game.file, {
    headers: {
      ...headers,
      "Content-Type": "application/octet-stream",
      "Content-Length": String(row.size),
    },
  });
}
