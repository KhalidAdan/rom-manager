import { createCookie } from "react-router";
import {
  pocketId,
  type PocketIdSettings,
  type SignInMemo,
} from "./pocket-id.server";

/**
 * How people prove who they are. One way per server: accounts kept here, or a
 * Pocket ID instance beside it.
 */
export type SignInConfig =
  | { with: "accounts" }
  | {
      with: "pocket-id";
      /** The address people reach this server by. Pocket ID sends them back to it. */
      appUrl: string;
      pocketId: PocketIdSettings;
      /** Usernames (or Pocket ID's ids) of people made admin whenever they sign in. */
      admins: string[];
    };

export function readSignInConfig(
  env: Record<string, string | undefined>
): SignInConfig {
  let chosen = env.SIGN_IN || "accounts";
  if (chosen === "accounts") return { with: "accounts" };
  if (chosen !== "pocket-id") {
    throw new Error(
      `SIGN_IN is "${chosen}": it can be "accounts" or "pocket-id".`
    );
  }
  let appUrl = env.APP_URL;
  let url = env.POCKET_ID_URL;
  let clientId = env.POCKET_ID_CLIENT_ID;
  let clientSecret = env.POCKET_ID_CLIENT_SECRET;
  if (!appUrl || !url || !clientId || !clientSecret) {
    throw new Error(
      "Signing in with Pocket ID needs APP_URL, POCKET_ID_URL, POCKET_ID_CLIENT_ID and POCKET_ID_CLIENT_SECRET."
    );
  }
  return {
    with: "pocket-id",
    appUrl: appUrl.replace(/\/+$/, ""),
    pocketId: { url, clientId, clientSecret },
    admins: (env.ADMINS ?? "")
      .split(",")
      .map((name) => name.trim())
      .filter(Boolean),
  };
}

export let signInConfig = () => readSignInConfig(process.env);

// Read once as the server loads: a Pocket ID half set up should stop the start
// with a reason, not leave a server nobody can sign in to.
signInConfig();

let current: { url: string; client: ReturnType<typeof pocketId> } | null = null;

/** The Pocket ID this server uses, or null when it keeps its own accounts. */
export function openPocketId() {
  let config = signInConfig();
  if (config.with !== "pocket-id") return null;
  if (current?.url !== config.pocketId.url) {
    current = { url: config.pocketId.url, client: pocketId(config.pocketId) };
  }
  return {
    client: current.client,
    callbackUrl: `${config.appUrl}/sign-in/callback`,
    admins: config.admins,
  };
}

/**
 * A sign-in that has left for Pocket ID and not come back, or the reason the
 * last one failed. Kept in the browser that started it, so an answer carried
 * here by any other browser is worth nothing.
 */
export type PendingSignIn =
  | { state: string; memo: SignInMemo; redirectTo: string }
  | { problem: string };

let pendingCookie = createCookie("_sign_in", {
  path: "/",
  httpOnly: true,
  // lax, not strict: the way back from Pocket ID is a cross-site navigation
  sameSite: "lax",
  secure: process.env.NODE_ENV === "production",
  maxAge: 10 * 60,
  secrets: [process.env.SESSION_SECRET],
});

export async function readPendingSignIn(
  request: Request
): Promise<PendingSignIn | null> {
  return await pendingCookie.parse(request.headers.get("Cookie"));
}

export async function keepPendingSignIn(pending: PendingSignIn) {
  return await pendingCookie.serialize(pending);
}

export async function forgetPendingSignIn() {
  return await pendingCookie.serialize("", { maxAge: 0 });
}
