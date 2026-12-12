import { PageHeader } from "@/components/molecules/page-header";
import { publicAddress } from "@/lib/deck/install-script";
import { LoaderFunctionArgs, useLoaderData } from "react-router";

export async function loader({ request }: LoaderFunctionArgs) {
  return { server: publicAddress(request, process.env.APP_URL) };
}

/** Best opened on the Deck itself, in Desktop Mode. */
export default function Deck() {
  let { server } = useLoaderData<typeof loader>();
  return (
    <main className="mx-auto min-h-full max-w-2xl px-4 py-10">
      <PageHeader title="Put it on a Steam Deck" />
      <ol className="grid list-decimal gap-6 pl-5 text-lg marker:text-muted-foreground">
        <li>
          Hold the power button and choose <strong>Switch to Desktop</strong>.
        </li>
        <li>
          Open <strong>Konsole</strong> and run this:
          <pre className="mt-3 overflow-x-auto rounded-lg bg-white/10 p-4 text-base select-text">
            curl -fsSL {server}/deck/install.sh | bash
          </pre>
        </li>
        <li>
          Go back to Gaming Mode. ROMSTHO is in your library under{" "}
          <strong>Non-Steam</strong>.
        </li>
        <li>
          Start it. It shows a code, which you enter at{" "}
          <strong>{server}/link</strong> on your phone or computer.
        </li>
      </ol>
      <div className="mt-10 grid gap-3 text-muted-foreground">
        <p>
          Away from home the Deck needs Tailscale, like any other device. Games
          you take offline play without it.
        </p>
        <p>
          If the buttons do nothing, press the Steam button, open the
          controller settings and pick a layout that starts with
          &ldquo;Gamepad&rdquo;.
        </p>
      </div>
    </main>
  );
}
