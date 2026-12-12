import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { createHash, randomBytes } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

/**
 * A stand-in for a Pocket ID instance: same addresses, same shapes, and it
 * checks what a real one checks of its client (the secret, the callback
 * address, the PKCE secret behind the code). Signs `person` straight in, with
 * no page and no passkey.
 */
export async function fakePocketId(clientSecret = "the client's secret") {
  let { publicKey, privateKey } = await generateKeyPair("RS256");
  let stranger = await generateKeyPair("RS256");
  let jwk = {
    ...(await exportJWK(publicKey)),
    kid: "fake-key",
    alg: "RS256",
    use: "sig",
  };
  type Issued = {
    claims: Record<string, unknown>;
    nonce: string;
    challenge: string;
    redirect: string;
  };
  let codes = new Map<string, Issued>();

  let issuer = {
    url: "",
    clientId: "romstho-client",
    clientSecret,
    /** The claims of whoever signs in next. */
    person: {} as Record<string, unknown>,
    /** An OAuth error to refuse the next sign-in with. */
    refuses: null as string | null,
    /** Sign the next token with a key the instance never published. */
    forges: false,
    close: () =>
      new Promise<void>((done) => {
        server.close(() => done());
        server.closeAllConnections();
      }),
  };

  let server = createServer(async (request, response) => {
    let at = new URL(request.url ?? "/", issuer.url);
    let json = (status: number, body: unknown) =>
      response
        .writeHead(status, { "content-type": "application/json" })
        .end(JSON.stringify(body));

    switch (at.pathname) {
      case "/.well-known/openid-configuration":
        return json(200, {
          issuer: issuer.url,
          authorization_endpoint: `${issuer.url}/authorize`,
          token_endpoint: `${issuer.url}/api/oidc/token`,
          jwks_uri: `${issuer.url}/.well-known/jwks.json`,
        });
      case "/.well-known/jwks.json":
        return json(200, { keys: [jwk] });
      case "/authorize": {
        let asked = at.searchParams;
        if (
          asked.get("client_id") !== issuer.clientId ||
          asked.get("code_challenge_method") !== "S256"
        ) {
          return json(400, { error: "invalid_request" });
        }
        let back = new URL(asked.get("redirect_uri") ?? "");
        back.searchParams.set("state", asked.get("state") ?? "");
        back.searchParams.set("iss", issuer.url);
        if (issuer.refuses) {
          back.searchParams.set("error", issuer.refuses);
        } else {
          let code = randomBytes(12).toString("base64url");
          codes.set(code, {
            claims: { ...issuer.person },
            nonce: asked.get("nonce") ?? "",
            challenge: asked.get("code_challenge") ?? "",
            redirect: asked.get("redirect_uri") ?? "",
          });
          back.searchParams.set("code", code);
        }
        return response.writeHead(302, { location: back.toString() }).end();
      }
      case "/api/oidc/token": {
        let body = "";
        for await (let chunk of request) body += chunk;
        let sent = new URLSearchParams(body);
        let code = codes.get(sent.get("code") ?? "");
        codes.delete(sent.get("code") ?? "");
        let challenge = createHash("sha256")
          .update(sent.get("code_verifier") ?? "")
          .digest("base64url");
        if (sent.get("client_secret") !== issuer.clientSecret) {
          return json(401, { error: "invalid_client" });
        }
        if (
          !code ||
          code.redirect !== sent.get("redirect_uri") ||
          code.challenge !== challenge
        ) {
          return json(400, { error: "invalid_grant" });
        }
        let idToken = await new SignJWT({ ...code.claims, nonce: code.nonce })
          .setProtectedHeader({ alg: "RS256", kid: "fake-key" })
          .setIssuer(issuer.url)
          .setAudience(issuer.clientId)
          .setIssuedAt()
          .setExpirationTime("1h")
          .sign(issuer.forges ? stranger.privateKey : privateKey);
        return json(200, { id_token: idToken, token_type: "Bearer" });
      }
      default:
        return json(404, { error: "not_found" });
    }
  });

  await new Promise<void>((listening) =>
    server.listen(0, "127.0.0.1", listening)
  );
  issuer.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return issuer;
}

export type FakePocketId = Awaited<ReturnType<typeof fakePocketId>>;
