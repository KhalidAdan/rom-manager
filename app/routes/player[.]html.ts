import { ISOLATION_HEADERS } from "@/lib/player/isolation";
import page from "@/lib/player/player-page.html?raw";

/** The emulator's own page. Not a plain file in public/, which can't have headers. */
export function loader() {
  return new Response(page, {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      ...ISOLATION_HEADERS,
    },
  });
}
