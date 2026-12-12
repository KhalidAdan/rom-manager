import { installScript, publicAddress } from "@/lib/deck/install-script";
import { LoaderFunctionArgs } from "react-router";

/** Open to anyone: it runs before the Deck is signed in, and says no secrets. */
export async function loader({ request }: LoaderFunctionArgs) {
  let server = publicAddress(request, process.env.APP_URL);
  if (!server) {
    return new Response("echo 'This server has a strange address.' >&2; exit 1\n", {
      status: 400,
      headers: { "Content-Type": "text/plain; charset=utf-8" },
    });
  }
  return new Response(installScript(server), {
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}
