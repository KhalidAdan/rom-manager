import { Button } from "@/components/atoms/button";
import { getUser } from "@/lib/auth/auth.server";
import { showPairingCode } from "@/lib/auth/pairing-code";
import { safeRedirect } from "@/lib/auth/safe-redirect";
import { getDevice } from "@/lib/device";
import { useEffect, useState } from "react";
import { LoaderFunctionArgs, redirect, useLoaderData } from "react-router";

const POLL_MS = 3_000;

export async function loader({ request }: LoaderFunctionArgs) {
  let { searchParams } = new URL(request.url);
  let redirectTo = safeRedirect(searchParams.get("redirectTo"));
  let { user } = await getUser(request);
  if (user) {
    // Launchers always start here, so pass on what they call the device.
    let device = searchParams.get("device");
    if (!device) throw redirect(redirectTo);
    let named = new URLSearchParams({ device });
    throw redirect(
      `${redirectTo}${redirectTo.includes("?") ? "&" : "?"}${named}`
    );
  }
  return { redirectTo };
}

type Pairing =
  | { phase: "starting" }
  | { phase: "waiting"; code: string; secret: string }
  | { phase: "expired" }
  | { phase: "failed"; message: string };

async function ask<T>(fields: Record<string, string>): Promise<T> {
  let response = await fetch("/api/pair", {
    method: "POST",
    body: new URLSearchParams(fields),
  });
  let body = await response.json();
  if (!response.ok) throw new Error(body.error);
  return body;
}

/** A device with no keyboard, asking a phone or laptop to sign it in. */
export default function Pair() {
  let { redirectTo } = useLoaderData<typeof loader>();
  let [attempt, setAttempt] = useState(0);
  let [pairing, setPairing] = useState<Pairing>({ phase: "starting" });
  let [address, setAddress] = useState("");

  useEffect(() => {
    let isOver = false;
    setAddress(`${window.location.host}/link`);
    setPairing({ phase: "starting" });
    ask<{ code: string; secret: string }>({
      intent: "start",
      deviceName: getDevice().name,
    }).then(
      (started) => !isOver && setPairing({ phase: "waiting", ...started }),
      (error) =>
        !isOver && setPairing({ phase: "failed", message: String(error.message) })
    );
    return () => {
      isOver = true;
    };
  }, [attempt]);

  let secret = pairing.phase === "waiting" ? pairing.secret : null;
  useEffect(() => {
    if (!secret) return;
    let timer = setInterval(async () => {
      let claim = await ask<{ status: string }>({
        intent: "claim",
        secret,
      }).catch(() => null); // try again in a moment
      if (claim?.status === "expired") setPairing({ phase: "expired" });
      // A full page load, so that everything starts over as this person
      if (claim?.status === "approved") window.location.replace(redirectTo);
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [secret, redirectTo]);

  return (
    <main className="grid min-h-full place-content-center justify-items-center gap-8 bg-black p-8 text-center text-white">
      <h1 className="font-serif text-5xl">Sign in this device</h1>
      <div role="status" className="grid justify-items-center gap-6">
        {pairing.phase === "waiting" && (
          <>
            <p className="max-w-md text-lg text-white/80">
              On your phone or computer, open{" "}
              <strong className="text-white">{address}</strong> and enter this
              code:
            </p>
            <p className="font-mono text-6xl font-bold tracking-widest sm:text-8xl">
              {showPairingCode(pairing.code)}
            </p>
            <p className="text-white/60">
              This screen moves on by itself. The code works for 10 minutes.
            </p>
          </>
        )}
        {pairing.phase === "starting" && <p>Getting a code</p>}
        {pairing.phase === "expired" && <p>That code ran out.</p>}
        {pairing.phase === "failed" && <p>{pairing.message}</p>}
      </div>
      <div className="flex gap-3">
        {(pairing.phase === "expired" || pairing.phase === "failed") && (
          <Button
            size="lg"
            data-pad-start
            onClick={() => setAttempt((count) => count + 1)}
          >
            Get a new code
          </Button>
        )}
        <Button asChild variant="link">
          <a href="/authenticate">Sign in here instead</a>
        </Button>
      </div>
    </main>
  );
}
