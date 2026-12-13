import { requireApiUser } from "@/lib/auth/auth.server";
import { readDisc, sizeOfDisc } from "@/lib/discs.server";
import { PIECE_BYTES } from "@/lib/import/limits";
import { prisma } from "@/lib/prisma.server";
import { LoaderFunctionArgs } from "react-router";

/** The cartridge or disc itself. Only for whoever is currently borrowing it. */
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

  let [row] = await prisma.$queryRaw<
    { size: number | bigint | null; disc: string | null }[]
  >`SELECT length(file) AS size, disc FROM games WHERE id = ${gameId}`;
  let size = row?.disc ? await sizeOfDisc(row.disc) : Number(row?.size ?? 0);
  if (!size) return new Response("Not found", { status: 404 });

  // ROM bytes never change once imported, so id + size identifies them. Check
  // before reading the blob: a 304 shouldn't load 16MB out of sqlite.
  let eTag = `"rom-${gameId}-${size}"`;
  let headers = { "Cache-Control": "private, no-cache", ETag: eTag };
  if (request.headers.get("If-None-Match") === eTag) {
    return new Response(null, { status: 304, headers });
  }
  if (row.disc) {
    return await sendPiece(
      row.disc,
      size,
      request.headers.get("Range"),
      headers,
    );
  }

  let { file } = await prisma.game.findUniqueOrThrow({
    where: { id: gameId },
    select: { file: true },
  });
  return new Response(file, {
    headers: {
      ...headers,
      "Content-Type": "application/octet-stream",
      "Content-Length": String(size),
    },
  });
}

/**
 * A disc goes out one piece per request, never whole: React Router holds on to
 * everything it has sent until an answer is finished, which for a disc would
 * be over a gigabyte of the server's memory for every player.
 */
async function sendPiece(
  disc: string,
  size: number,
  range: string | null,
  headers: Record<string, string>,
) {
  let start = Number(/^bytes=(\d+)-/.exec(range ?? "")?.[1] ?? NaN);
  if (!(start < size)) {
    return Response.json(
      { error: "Ask for a piece of this disc" },
      { status: 416, headers: { "Content-Range": `bytes */${size}` } },
    );
  }
  let piece = await readDisc(disc, start, Math.min(PIECE_BYTES, size - start));
  return new Response(piece, {
    status: 206,
    headers: {
      ...headers,
      // Or the server zips it, which takes long and gains little
      "Cache-Control": `${headers["Cache-Control"]}, no-transform`,
      "Content-Type": "application/octet-stream",
      "Content-Length": String(piece.length),
      "Content-Range": `bytes ${start}-${start + piece.length - 1}/${size}`,
    },
  });
}
