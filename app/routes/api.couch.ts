import { requireApiUser } from "@/lib/auth/auth.server";
import { findSystem } from "@/lib/systems";
import { getCouchShelves, type CouchShelf } from "@/queries/couch";
import { LoaderFunctionArgs } from "react-router";

export type CouchLibrary = {
  player: { id: number; name: string };
  shelves: CouchShelf[];
};

/** Couch mode's shelves, for the TV app, which draws them itself. */
export async function loader({ request }: LoaderFunctionArgs) {
  let user = await requireApiUser(request);
  let library: CouchLibrary = {
    player: { id: user.id, name: user.displayName ?? user.email },
    shelves: onlyTvGames(await getCouchShelves(user.id)),
  };
  return Response.json(library, { headers: { "Cache-Control": "no-store" } });
}

/**
 * The TV app knows the systems it was built with, and one it doesn't know
 * would stop it from opening any of the shelves.
 */
function onlyTvGames(shelves: CouchShelf[]) {
  return shelves
    .map(({ title, games }) => ({
      title,
      games: games.filter(({ system }) => findSystem(system)?.isOnTv),
    }))
    .filter(({ games }) => games.length > 0);
}
