import { clientAddress, hitRateLimit } from "@/lib/auth/rate-limit.server";
import { DEVICE_SESSION_LIFETIME, signIn } from "@/lib/auth/session.server";
import { claimPairing, startPairing } from "@/queries/auth/pairing";
import { ActionFunctionArgs } from "react-router";
import { z } from "zod";

const MOST_CODES = { limit: 20, windowMs: 10 * 60 * 1000 };

let PairAction = z.discriminatedUnion("intent", [
  z.object({
    intent: z.literal("start"),
    deviceName: z.string().trim().min(1).max(64),
  }),
  z.object({ intent: z.literal("claim"), secret: z.string().min(1).max(128) }),
]);

/** For a device that isn't signed in yet. See queries/auth/pairing.ts. */
export async function action({ request }: ActionFunctionArgs) {
  let parsed = PairAction.safeParse(
    Object.fromEntries(await request.formData())
  );
  if (!parsed.success) {
    return Response.json({ error: "Unknown action" }, { status: 400 });
  }
  let input = parsed.data;

  if (input.intent === "start") {
    let wait = hitRateLimit(`pair:${clientAddress(request)}`, MOST_CODES);
    if (wait) {
      return Response.json(
        { error: "Too many codes. Try again in a few minutes." },
        { status: 429, headers: { "Retry-After": String(wait) } }
      );
    }
    return Response.json(await startPairing(input.deviceName));
  }

  let claim = await claimPairing(input.secret);
  if (claim.status !== "approved") {
    return Response.json({ status: claim.status });
  }
  let cookie = await signIn(request, claim.userId, {
    deviceName: claim.deviceName,
    lifetime: DEVICE_SESSION_LIFETIME,
  });
  return Response.json(
    { status: "approved" },
    { headers: { "Set-Cookie": cookie } }
  );
}
