import { Button, buttonVariants } from "@/components/atoms/button";
import { Input } from "@/components/atoms/input";
import { Label } from "@/components/atoms/label";
import { PageHeader } from "@/components/molecules/page-header";
import { requireVerifiedUser } from "@/lib/auth/auth.server";
import { readPairingCode, showPairingCode } from "@/lib/auth/pairing-code";
import { hitRateLimit } from "@/lib/auth/rate-limit.server";
import {
  approvePairing,
  findWaitingDevice,
  listPairedDevices,
  signOutDevice,
} from "@/queries/auth/pairing";
import {
  ActionFunctionArgs,
  data,
  Form,
  Link,
  LoaderFunctionArgs,
  useActionData,
  useLoaderData,
} from "react-router";

// 20 letters in 8 places is 25 billion codes; this makes guessing hopeless.
const MOST_TRIES = { limit: 20, windowMs: 10 * 60 * 1000 };

export async function loader({ request }: LoaderFunctionArgs) {
  let user = await requireVerifiedUser(request);
  let typed = new URL(request.url).searchParams.get("code");
  let devices = await listPairedDevices(user.id);
  let signedInAs = user.displayName ?? user.email;
  if (!typed) return { signedInAs, devices, waiting: null, problem: null };

  if (hitRateLimit(`link:${user.id}`, MOST_TRIES)) {
    throw data("Too many codes. Try again in a few minutes.", { status: 429 });
  }
  let code = readPairingCode(typed);
  let waiting = code ? await findWaitingDevice(code) : null;
  return {
    signedInAs,
    devices,
    waiting,
    problem: waiting
      ? null
      : "No device is waiting with that code. They run out after 10 minutes, so check for a new one.",
  };
}

export async function action({ request }: ActionFunctionArgs) {
  let user = await requireVerifiedUser(request);
  let form = await request.formData();

  if (form.get("intent") === "sign-out") {
    await signOutDevice(user.id, Number(form.get("sessionId")) || 0);
    return { approved: false, problem: null };
  }
  let code = readPairingCode(String(form.get("code") ?? ""));
  let approved =
    form.get("intent") === "approve" &&
    code !== null &&
    (await approvePairing(code, user.id));
  return {
    approved,
    problem: approved ? null : "That code ran out. Get a new one on the device.",
  };
}

/** Where a signed-in person lets another device in. */
export default function LinkDevice() {
  let { signedInAs, devices, waiting, problem } =
    useLoaderData<typeof loader>();
  let result = useActionData<typeof action>();
  let trouble = result?.problem ?? problem;

  return (
    <main className="mx-auto min-h-full max-w-xl px-4 py-10">
      <PageHeader title="Sign in a device" />
      <div className="grid gap-10">
        {result?.approved ? (
          <p role="status" className="text-lg">
            Done. The other screen signs in within a few seconds.
          </p>
        ) : waiting ? (
          <Form method="POST" className="grid gap-5">
            <input type="hidden" name="code" value={waiting.code} />
            <p className="text-lg">
              Sign in <strong>{waiting.deviceName}</strong> as{" "}
              <strong>{signedInAs}</strong>?
            </p>
            <p className="text-muted-foreground">
              Only say yes if you can see{" "}
              <span className="font-mono text-foreground">
                {showPairingCode(waiting.code)}
              </span>{" "}
              on that device right now. It will be able to play your games and
              change your saves.
            </p>
            <div className="flex gap-3">
              <Button type="submit" name="intent" value="approve">
                Yes, sign it in
              </Button>
              <Link
                to="/link"
                className={buttonVariants({ variant: "secondary" })}
              >
                No
              </Link>
            </div>
          </Form>
        ) : (
          <Form method="GET" className="grid gap-3">
            <Label htmlFor="code">Code on the other screen</Label>
            <div className="flex gap-3">
              <Input
                id="code"
                name="code"
                required
                autoComplete="off"
                autoCapitalize="characters"
                spellCheck={false}
                placeholder="XXXX-XXXX"
                className="font-mono uppercase tracking-widest"
              />
              <Button type="submit">Next</Button>
            </div>
          </Form>
        )}
        {trouble && !result?.approved && (
          <p role="alert" className="text-amber-300">
            {trouble}
          </p>
        )}

        {devices.length > 0 && (
          <section className="grid gap-3">
            <h2 className="text-xl font-semibold">Signed in this way</h2>
            <ul className="grid gap-2">
              {devices.map(({ id, deviceName }) => (
                <li
                  key={id}
                  className="flex items-center justify-between rounded-lg bg-white/5 px-4 py-2"
                >
                  {deviceName}
                  <Form method="POST">
                    <input type="hidden" name="sessionId" value={id} />
                    <Button
                      type="submit"
                      name="intent"
                      value="sign-out"
                      variant="secondary"
                      size="sm"
                      aria-label={`Sign out ${deviceName}`}
                    >
                      Sign out
                    </Button>
                  </Form>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </main>
  );
}
