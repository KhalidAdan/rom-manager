import { requireApiUser } from "@/lib/auth/auth.server";
import { getCouchShelves, type CouchShelf } from "@/queries/couch";
import { LoaderFunctionArgs } from "react-router";

export type CouchLibrary = {
  player: { id: number; name: string };
  shelves: CouchShelf[];
};

/** What the TV app could play before it learned to say so. */
const FIRST_SYSTEMS = "GBA,SNES,GBC,GB";

/**
 * Couch mode's shelves, for the TV app, which draws them itself. It says which
 * systems it plays, because one it doesn't know would stop it from opening any
 * of the shelves, and the app on someone's TV may be older than the server.
 */
export async function loader({ request }: LoaderFunctionArgs) {
  let user = await requireApiUser(request);
  let plays = new URL(request.url).searchParams.get("plays") ?? FIRST_SYSTEMS;
  let library: CouchLibrary = {
    player: { id: user.id, name: user.displayName ?? user.email },
    shelves: onlyFor(plays.split(","), await getCouchShelves(user.id)),
  };
  return Response.json(library, { headers: { "Cache-Control": "no-store" } });
}

function onlyFor(systems: string[], shelves: CouchShelf[]) {
  return shelves
    .map(({ title, games }) => ({
      title,
      games: games.filter(({ system }) => systems.includes(system)),
    }))
    .filter(({ games }) => games.length > 0);
}
