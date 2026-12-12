import { createRemoteJWKSet, jwtVerify, type JWTPayload } from "jose";
import { createHash, randomBytes } from "node:crypto";
import { SignInRefused, type Identity } from "./identity";

export const POCKET_ID = "pocket-id";

/** How long the instance has to answer before we say it couldn't be reached. */
const PATIENCE_MS = 10_000;

export type PocketIdSettings = {
  /** The instance's address: https://id.example.com */
  url: string;
  clientId: string;
  clientSecret: string;
};

/** What has to be remembered between leaving for Pocket ID and coming back. */
export type SignInMemo = { verifier: string; nonce: string };

/**
 * Signing in with Pocket ID (https://pocket-id.org): people prove who they are
 * with a passkey on the instance's own pages and come back with a signed
 * statement of it.
 *
 * OpenID Connect's authorization code flow, as a client with a secret and with
 * PKCE besides. The token's signature, issuer, audience, age and nonce are all
 * checked before a word of it is believed.
 */
export function pocketId(settings: PocketIdSettings) {
  let issuer = settings.url.replace(/\/+$/, "");
  let found: Promise<Discovered> | null = null;
  // Asked once and kept, but asked again after a failure, so an instance that
  // was down when we started isn't down for good.
  let discovered = () =>
    (found ??= discover(issuer).catch((error) => {
      found = null;
      throw error;
    }));

  return {
    /** Where to send the browser, and what to keep until it returns. */
    async begin(state: string, callbackUrl: string) {
      let { authorizationEndpoint } = await discovered();
      let memo: SignInMemo = {
        verifier: randomBytes(32).toString("base64url"),
        nonce: randomBytes(16).toString("base64url"),
      };
      let url = new URL(authorizationEndpoint);
      url.search = new URLSearchParams({
        response_type: "code",
        client_id: settings.clientId,
        redirect_uri: callbackUrl,
        scope: "openid profile email",
        state,
        nonce: memo.nonce,
        code_challenge: createHash("sha256")
          .update(memo.verifier)
          .digest("base64url"),
        code_challenge_method: "S256",
      }).toString();
      return { url: url.toString(), memo };
    },

    /** Who came back, from what the redirect carried in its query. */
    async finish(
      query: URLSearchParams,
      callbackUrl: string,
      memo: SignInMemo
    ): Promise<Identity> {
      let error = query.get("error");
      if (error === "access_denied") {
        throw new SignInRefused(
          "The sign-in was cancelled, or this account isn't allowed in here."
        );
      }
      if (error) {
        throw new SignInRefused(
          `Pocket ID said: ${query.get("error_description") ?? error}`
        );
      }
      let code = query.get("code");
      if (!code) {
        throw new SignInRefused("Pocket ID sent no sign-in back. Try again.");
      }
      // An answer that names another issuer was meant for someone else.
      if (query.has("iss") && query.get("iss") !== issuer) {
        throw new SignInRefused(
          "That sign-in came from somewhere other than this server's Pocket ID."
        );
      }

      let { tokenEndpoint, keys } = await discovered();
      let answer = await fetch(tokenEndpoint, {
        method: "POST",
        headers: { accept: "application/json" },
        body: new URLSearchParams({
          grant_type: "authorization_code",
          code,
          redirect_uri: callbackUrl,
          client_id: settings.clientId,
          client_secret: settings.clientSecret,
          code_verifier: memo.verifier,
        }),
        signal: AbortSignal.timeout(PATIENCE_MS),
      }).catch(() => null);
      if (!answer) throw unreachable();

      let tokens = (await answer.json().catch(() => ({}))) as {
        id_token?: string;
        error?: string;
        error_description?: string;
      };
      if (!answer.ok || !tokens.id_token) {
        let why = tokens.error_description ?? tokens.error;
        throw new SignInRefused(
          `Pocket ID wouldn't finish the sign-in${why ? `: ${why}` : "."}`
        );
      }

      let claims: JWTPayload;
      try {
        let verified = await jwtVerify(tokens.id_token, keys, {
          issuer,
          audience: settings.clientId,
        });
        claims = verified.payload;
      } catch {
        throw new SignInRefused("Pocket ID's answer didn't check out. Try again.");
      }
      if (claims.nonce !== memo.nonce) {
        throw new SignInRefused(
          "That sign-in wasn't the one this server started. Try again."
        );
      }
      return identityFrom(claims);
    },
  };
}

function unreachable() {
  return new SignInRefused(
    "Pocket ID couldn't be reached. Try again in a moment."
  );
}

function identityFrom(claims: JWTPayload): Identity {
  let text = (name: string) => {
    let value = claims[name];
    return typeof value === "string" && value ? value : null;
  };
  let subject = text("sub");
  if (!subject) {
    throw new SignInRefused("Pocket ID's answer didn't say who signed in.");
  }
  let username = text("preferred_username") ?? subject;
  return {
    provider: POCKET_ID,
    subject,
    username,
    displayName: text("display_name") ?? text("name") ?? username,
    email: text("email"),
  };
}

type Discovered = {
  authorizationEndpoint: string;
  tokenEndpoint: string;
  keys: ReturnType<typeof createRemoteJWKSet>;
};

/** What an instance says about itself at its well-known address. */
async function discover(issuer: string): Promise<Discovered> {
  let answer = await fetch(`${issuer}/.well-known/openid-configuration`, {
    headers: { accept: "application/json" },
    signal: AbortSignal.timeout(PATIENCE_MS),
  }).catch(() => null);
  if (!answer?.ok) throw unreachable();

  let said = (await answer.json().catch(() => ({}))) as {
    issuer?: string;
    authorization_endpoint?: string;
    token_endpoint?: string;
    jwks_uri?: string;
  };
  if (
    said.issuer !== issuer ||
    !said.authorization_endpoint ||
    !said.token_endpoint ||
    !said.jwks_uri
  ) {
    throw new SignInRefused(
      `There's no Pocket ID at ${issuer}. Check POCKET_ID_URL.`
    );
  }
  return {
    authorizationEndpoint: said.authorization_endpoint,
    tokenEndpoint: said.token_endpoint,
    keys: createRemoteJWKSet(new URL(said.jwks_uri)),
  };
}
