import { Login } from "@/components/organisms/login";
import { afterSignIn, getUser } from "@/lib/auth/auth.server";
import { safeRedirect } from "@/lib/auth/safe-redirect";
import {
  forgetPendingSignIn,
  readPendingSignIn,
  signInConfig,
} from "@/lib/auth/sign-in.server";
import {
  data,
  LoaderFunctionArgs,
  redirect,
  useLoaderData,
} from "react-router";

export async function loader({ request }: LoaderFunctionArgs) {
  let redirectTo = safeRedirect(
    new URL(request.url).searchParams.get("redirectTo")
  );
  let { user } = await getUser(request);
  if (user) throw redirect(await afterSignIn(redirectTo));

  let pending = await readPendingSignIn(request);
  let problem = pending && "problem" in pending ? pending.problem : null;
  return data(
    { signInWith: signInConfig().with, redirectTo, problem },
    // said once; refreshing the page shouldn't bring it back
    { headers: problem ? { "Set-Cookie": await forgetPendingSignIn() } : {} }
  );
}

export default function AuthenticationPage() {
  let { signInWith, redirectTo, problem } = useLoaderData<typeof loader>();
  return (
    <main className="h-dvh flex flex-col">
      <Login
        signInWith={signInWith}
        redirectTo={redirectTo}
        problem={problem}
      />
    </main>
  );
}
