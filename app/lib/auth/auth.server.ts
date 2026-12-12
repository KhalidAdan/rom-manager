import { destroySession, getSession } from "@/lib/auth/session.server";
import { hasPermission } from "@/lib/utils.server";
import { data, redirect } from "react-router";
import { Authenticator } from "remix-auth";
import { prisma } from "../prisma.server";
import { providers } from "./providers.server";
import type { SafeUser } from "./safe-user";

// Session configuration
export let SESSION_EXPIRATION_TIME = 1000 * 60 * 60 * 24 * 14; // 14 days
export let getSessionExpirationDate = (lifetime = SESSION_EXPIRATION_TIME) =>
  new Date(Date.now() + lifetime);
export let sessionKeyPrefix = "sessionId" as const;

export let authenticator = new Authenticator<SafeUser>();

for (let provider of Object.values(providers)) {
  authenticator.use(provider);
}

export async function getUser(
  request: Request
): Promise<{ user: SafeUser | null; cookie: string | null }> {
  let authSession = await getSession(request.headers.get("Cookie"));
  let sessionId = authSession.get(sessionKeyPrefix);

  if (!sessionId) {
    let cookie = await destroySession(authSession);
    return { user: null, cookie };
  }

  let dbSession = await prisma.session.findUnique({
    select: {
      // Loaders return this object to the browser, so the hash must never be
      // on it in the first place.
      user: { omit: { password: true } },
    },
    where: { id: sessionId, expires: { gt: new Date() } },
  });

  if (!dbSession?.user) {
    let cookie = await destroySession(authSession);
    return { user: null, cookie };
  }

  return { user: dbSession.user, cookie: null };
}

export async function getUserId(request: Request) {
  let { user } = await getUser(request);
  if (user == null) {
    return null;
  }
  return user.id;
}

export async function requireUser(
  request: Request,
  { redirectTo }: { redirectTo?: string | null } = {}
) {
  let { user, cookie } = await getUser(request);

  if (!user) {
    let requestUrl = new URL(request.url);
    if (redirectTo === null) {
      redirectTo = null;
    } else {
      if (redirectTo === undefined) {
        redirectTo = `${requestUrl.pathname}${requestUrl.search}`;
      }
    }
    let loginParams = redirectTo ? new URLSearchParams({ redirectTo }) : null;
    let loginRedirect = ["/authenticate", loginParams?.toString()]
      .filter(Boolean)
      .join("?");

    throw redirect(loginRedirect, {
      headers: cookie ? { "Set-Cookie": cookie } : undefined,
    });
  }

  return user;
}

/** Where someone who just signed in goes: setup first, if it never finished. */
export async function afterSignIn(redirectTo: string) {
  let settings = await prisma.settings.findFirst({
    select: { onboardingComplete: true },
  });
  return settings?.onboardingComplete ? redirectTo : "/onboarding";
}

/** Signed in AND approved by an admin. Use for anything that touches games. */
export async function requireVerifiedUser(request: Request) {
  let user = await requireUser(request);
  if (!hasPermission(user, { requireVerified: true })) {
    throw redirect("/needs-permission");
  }
  return user;
}

/**
 * Guard for actions only admins may take. Every admin action needs this, not
 * just the page that renders the button: an action is reachable by anyone who
 * can send a POST.
 */
export async function requireAdmin(request: Request) {
  let user = await requireUser(request);
  if (!hasPermission(user, { adminOnly: true })) {
    throw data({ error: "Admins only" }, { status: 403 });
  }
  return user;
}

/**
 * Guard for endpoints called by fetch() rather than navigated to. Answers with
 * a status code instead of redirecting into the login page's HTML.
 */
export async function requireApiUser(request: Request) {
  let { user } = await getUser(request);
  if (!user) {
    throw Response.json({ error: "Not signed in" }, { status: 401 });
  }
  if (!hasPermission(user, { requireVerified: true })) {
    throw Response.json({ error: "Not approved yet" }, { status: 403 });
  }
  return user;
}

/** requireApiUser, for what only admins may do. */
export async function requireApiAdmin(request: Request) {
  let user = await requireApiUser(request);
  if (!hasPermission(user, { adminOnly: true })) {
    throw Response.json({ error: "Admins only" }, { status: 403 });
  }
  return user;
}
