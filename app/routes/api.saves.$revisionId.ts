import { requireApiUser } from "@/lib/auth/auth.server";
import { ErrorFactory } from "@/lib/errors/factory";
import { gunzip } from "@/lib/saves/codec";
import { maxStateBytes } from "@/lib/saves/limits";
import {
  dismissConflict,
  getRevision,
  restoreRevision,
} from "@/queries/saves/saves";
import { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { z } from "zod";

function toResponse(error: unknown) {
  if (ErrorFactory.isApplicationError(error)) {
    return Response.json({ error: error.message }, { status: error.status });
  }
  throw error;
}

function attachment(fileName: string) {
  // RFC 5987 for the real name, plus an ASCII fallback
  let ascii = fileName.replace(/[^\x20-\x7e]|["\\]/g, "_");
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(fileName)}`;
}

/**
 * The bytes of one revision. `?part=` picks data (default), rtc or screenshot;
 * `?download` names it the way RetroArch expects to find it.
 */
export async function loader({ request, params }: LoaderFunctionArgs) {
  let user = await requireApiUser(request);
  let { searchParams } = new URL(request.url);
  try {
    let revision = await getRevision(user.id, Number(params.revisionId) || 0);
    let headers = new Headers({
      "Content-Type": "application/octet-stream",
      "X-Content-Type-Options": "nosniff",
      // a revision never changes
      "Cache-Control": "private, max-age=31536000, immutable",
    });

    let part = searchParams.get("part") ?? "data";
    if (part === "screenshot") {
      if (!revision.screenshot) return new Response(null, { status: 404 });
      headers.set("Content-Type", "image/png");
      return new Response(revision.screenshot, { headers });
    }

    let baseName = revision.save.game.fileName.replace(/\.[^.]+$/, "");
    if (part === "rtc") {
      if (!revision.rtc) return new Response(null, { status: 404 });
      if (searchParams.has("download")) {
        headers.set("Content-Disposition", attachment(`${baseName}.rtc`));
      }
      return new Response(revision.rtc, { headers });
    }

    if (searchParams.has("download")) {
      // a PSP's is a folder of files, see memory-stick.ts
      let battery = revision.core === "ppsspp" ? "zip" : "srm";
      let extension = revision.save.kind === "SRAM" ? battery : "state";
      headers.set(
        "Content-Disposition",
        attachment(`${baseName}.${extension}`)
      );
    }
    let data = await gunzip(revision.data, maxStateBytes(revision.core));
    return new Response(data, { headers });
  } catch (error) {
    return toResponse(error);
  }
}

let RevisionAction = z.discriminatedUnion("intent", [
  z.object({
    intent: z.literal("restore"),
    deviceId: z.string().min(1).max(64),
    deviceName: z.string().min(1).max(64),
  }),
  z.object({ intent: z.literal("dismiss") }),
]);

export async function action({ request, params }: ActionFunctionArgs) {
  let user = await requireApiUser(request);
  let revisionId = Number(params.revisionId) || 0;
  let parsed = RevisionAction.safeParse(
    Object.fromEntries(await request.formData())
  );
  if (!parsed.success) {
    return Response.json({ error: "Unknown action" }, { status: 400 });
  }

  try {
    if (parsed.data.intent === "dismiss") {
      await dismissConflict(user.id, revisionId);
      return Response.json({ head: null });
    }
    let { deviceId, deviceName } = parsed.data;
    let head = await restoreRevision(user.id, revisionId, {
      deviceId,
      deviceName,
    });
    return Response.json({ head });
  } catch (error) {
    return toResponse(error);
  }
}
