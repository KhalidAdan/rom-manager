import { afterSignIn, authenticator, getUser } from "@/lib/auth/auth.server";
import { Provider, TooManyAttemptsError } from "@/lib/auth/providers.server";
import { safeRedirect } from "@/lib/auth/safe-redirect";
import { signIn } from "@/lib/auth/session.server";
import { signInConfig } from "@/lib/auth/sign-in.server";
import {
  ActionFunctionArgs,
  data,
  LoaderFunctionArgs,
  redirect,
} from "react-router";

export async function loader({ request }: LoaderFunctionArgs) {
  let { user } = await getUser(request);
  return redirect(user ? "/explore" : "/authenticate");
}

export async function action({ request, params }: ActionFunctionArgs) {
  // This form also creates accounts, so it has to be shut, not just hidden,
  // once Pocket ID decides who comes in.
  if (signInConfig().with !== "accounts") {
    return data(
      { error: "This server signs people in with Pocket ID." },
      { status: 403 }
    );
  }
  let providerName = Provider.parse(params.provider);
  let redirectTo = safeRedirect(new URL(request.url).searchParams.get("redirectTo"));
  try {
    let user = await authenticator.authenticate(providerName, request);
    let headers = { "Set-Cookie": await signIn(request, user.id) };
    return redirect(await afterSignIn(redirectTo), { headers });
  } catch (error) {
    if (error instanceof TooManyAttemptsError) {
      return data(
        { error: error.message },
        {
          status: 429,
          headers: { "Retry-After": String(error.retryAfterSeconds) },
        }
      );
    }
    console.error("[auth] sign in failed:", error);
    return data({ error: "Invalid credentials" }, { status: 401 });
  }
}
