import { afterSignIn, getUser } from "@/lib/auth/auth.server";
import { SignInRefused } from "@/lib/auth/identity";
import { signIn } from "@/lib/auth/session.server";
import {
  forgetPendingSignIn,
  keepPendingSignIn,
  openPocketId,
  readPendingSignIn,
} from "@/lib/auth/sign-in.server";
import { welcome } from "@/queries/auth/people";
import { LoaderFunctionArgs, redirect } from "react-router";

/** Pocket ID sends people back here, with proof of who they are. */
export async function loader({ request }: LoaderFunctionArgs) {
  let pocketId = openPocketId();
  if (!pocketId) return redirect("/authenticate");

  let query = new URL(request.url).searchParams;
  let pending = await readPendingSignIn(request);
  try {
    if (
      !pending ||
      !("state" in pending) ||
      pending.state !== query.get("state")
    ) {
      // Most often the back button, long since signed in.
      if ((await getUser(request)).user) return redirect("/explore");
      throw new SignInRefused(
        "That sign-in took too long, or was already finished. Start again."
      );
    }

    let identity = await pocketId.client.finish(
      query,
      pocketId.callbackUrl,
      pending.memo
    );
    let user = await welcome(identity, pocketId.admins);

    let headers = new Headers();
    headers.append("Set-Cookie", await forgetPendingSignIn());
    headers.append("Set-Cookie", await signIn(request, user.id));
    return redirect(await afterSignIn(pending.redirectTo), { headers });
  } catch (error) {
    if (!(error instanceof SignInRefused)) throw error;
    let problem = await keepPendingSignIn({ problem: error.message });
    return redirect("/authenticate", { headers: { "Set-Cookie": problem } });
  }
}
