import { SignInRefused } from "@/lib/auth/identity";
import { safeRedirect } from "@/lib/auth/safe-redirect";
import { keepPendingSignIn, openPocketId } from "@/lib/auth/sign-in.server";
import { randomBytes } from "node:crypto";
import { LoaderFunctionArgs, redirect } from "react-router";

/** Sends the browser to Pocket ID. Open it as a page, not through fetch. */
export async function loader({ request }: LoaderFunctionArgs) {
  let pocketId = openPocketId();
  if (!pocketId) return redirect("/authenticate");

  let { searchParams } = new URL(request.url);
  let redirectTo = safeRedirect(searchParams.get("redirectTo"));
  let state = randomBytes(24).toString("base64url");
  try {
    let { url, memo } = await pocketId.client.begin(
      state,
      pocketId.callbackUrl
    );
    let pending = await keepPendingSignIn({ state, memo, redirectTo });
    return redirect(url, { headers: { "Set-Cookie": pending } });
  } catch (error) {
    if (!(error instanceof SignInRefused)) throw error;
    let problem = await keepPendingSignIn({ problem: error.message });
    return redirect("/authenticate", { headers: { "Set-Cookie": problem } });
  }
}
