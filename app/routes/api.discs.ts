import { requireApiAdmin } from "@/lib/auth/auth.server";
import {
  DiscError,
  expectDisc,
  finishDisc,
  receivePiece,
} from "@/lib/discs.server";
import { MAX_DISC_BYTES } from "@/lib/import/limits";
import { listRomFileNames, queueDisc } from "@/lib/jobs";
import { systemOfFile } from "@/lib/systems";
import path from "node:path";
import { ActionFunctionArgs } from "react-router";
import { z } from "zod";

let Piece = z.object({
  uploadId: z.string().regex(/^[0-9a-f-]{32,36}$/),
  name: z.string().min(1).max(255),
  size: z.coerce.number().int().positive().max(MAX_DISC_BYTES),
  offset: z.coerce.number().int().min(0),
});

/**
 * Takes a game on disc, one piece per request. A whole one could take longer
 * than the server allows a request, and losing the connection near the end
 * would mean sending all of it again.
 */
export async function action({ request }: ActionFunctionArgs) {
  await requireApiAdmin(request);
  let parsed = Piece.safeParse(
    Object.fromEntries(new URL(request.url).searchParams),
  );
  let system = parsed.success && systemOfFile(parsed.data.name);
  if (!parsed.success || !system || !system.isOnDisc || !request.body) {
    return problem(400, "That isn't a game we can play");
  }
  let { uploadId, size, offset } = parsed.data;
  let fileName = path.basename(parsed.data.name);
  let extension = path.extname(fileName).toLowerCase();

  try {
    if (offset === 0) {
      if ((await listRomFileNames()).includes(fileName)) {
        return Response.json({ isNew: false });
      }
      await expectDisc(size);
    }
    await receivePiece(uploadId, offset, request.body);

    let length = Number(request.headers.get("Content-Length"));
    if (offset + length < size) return new Response(null, { status: 202 });

    let disc = await finishDisc(uploadId, { size, extension });
    await queueDisc({
      fileName,
      disc,
      system: { title: system.title, extension },
    });
    return Response.json({ isNew: true }, { status: 201 });
  } catch (error) {
    if (error instanceof DiscError) return problem(error.status, error.message);
    throw error;
  }
}

function problem(status: number, error: string) {
  return Response.json({ error }, { status });
}
