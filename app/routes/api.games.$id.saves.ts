import { requireApiUser } from "@/lib/auth/auth.server";
import { cache } from "@/lib/cache/cache.server";
import { DETAILS_CACHE_KEY } from "@/lib/const";
import { prisma } from "@/lib/prisma.server";
import { gunzip, sha256, TooLargeError } from "@/lib/saves/codec";
import {
  MAX_PUSH_BYTES,
  MAX_RTC_BYTES,
  MAX_SCREENSHOT_BYTES,
  maxSramBytes,
  maxStateBytes,
} from "@/lib/saves/limits";
import { SAVE_KINDS } from "@/lib/saves/types";
import { getSaveManifest, pushRevision } from "@/queries/saves/saves";
import { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { z } from "zod";

let PushFields = z
  .object({
    kind: z.enum(SAVE_KINDS),
    slot: z.coerce.number().int().min(0).max(9),
    baseId: z
      .string()
      .transform((value) => (value === "" ? null : Number(value)))
      .pipe(z.number().int().positive().nullable()),
    hash: z.string().regex(/^[0-9a-f]{64}$/),
    core: z.string().min(1).max(64),
    sramHash: z
      .string()
      .regex(/^([0-9a-f]{64})?$/)
      .transform((value) => value || null),
    writerId: z.string().min(1).max(64),
    deviceId: z.string().min(1).max(64),
    deviceName: z.string().min(1).max(64),
    capturedAt: z.iso.datetime().transform((value) => new Date(value)),
  })
  .refine((fields) => fields.kind !== "SRAM" || fields.slot === 0, {
    message: "A game has one battery save",
  });

function problem(status: number, error: string) {
  return Response.json({ error }, { status });
}

async function readOptionalFile(form: FormData, name: string, max: number) {
  let file = form.get(name);
  if (!(file instanceof File) || file.size === 0) return null;
  if (file.size > max) throw new TooLargeError(`${name} is too large`);
  return new Uint8Array(await file.arrayBuffer());
}

export async function loader({ request, params }: LoaderFunctionArgs) {
  let user = await requireApiUser(request);
  return Response.json(await getSaveManifest(user.id, Number(params.id) || 0), {
    headers: { "Cache-Control": "no-store" },
  });
}

/** Upload one save. Safe to retry: see pushRevision. */
export async function action({ request, params }: ActionFunctionArgs) {
  let user = await requireApiUser(request);
  if (request.method !== "POST") return problem(405, "Method not allowed");
  if (Number(request.headers.get("Content-Length") ?? 0) > MAX_PUSH_BYTES) {
    return problem(413, "Save is too large");
  }

  let gameId = Number(params.id) || 0;
  let game = await prisma.game.findUnique({
    where: { id: gameId },
    select: { id: true },
  });
  if (!game) return problem(404, "Game not found");

  let form = await request.formData();
  let parsed = PushFields.safeParse(Object.fromEntries(form));
  let upload = form.get("data");
  if (!parsed.success || !(upload instanceof File)) {
    return problem(400, "Malformed save upload");
  }
  let { hash, ...fields } = parsed.data;

  try {
    let data = await gunzip(
      new Uint8Array(await upload.arrayBuffer()),
      fields.kind === "SRAM"
        ? maxSramBytes(fields.core)
        : maxStateBytes(fields.core)
    );
    // Catches a truncated or mangled upload before it becomes someone's save
    if (data.byteLength === 0 || (await sha256(data)) !== hash) {
      return problem(400, "Save arrived damaged, try again");
    }

    let result = await pushRevision({
      ...fields,
      userId: user.id,
      gameId,
      data,
      rtc: await readOptionalFile(form, "rtc", MAX_RTC_BYTES),
      screenshot: await readOptionalFile(
        form,
        "screenshot",
        MAX_SCREENSHOT_BYTES
      ),
    });
    // the details page shows whether a game has saves
    cache.delete(DETAILS_CACHE_KEY(gameId));
    return Response.json(result);
  } catch (error) {
    if (error instanceof TooLargeError) return problem(413, error.message);
    // DecompressionStream throws a TypeError on anything that isn't gzip
    if (error instanceof TypeError) return problem(400, "Save is not gzipped");
    throw error;
  }
}
