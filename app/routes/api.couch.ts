import { requireApiUser } from "@/lib/auth/auth.server";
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
    shelves: await getCouchShelves(user.id),
  };
  return Response.json(library, { headers: { "Cache-Control": "no-store" } });
}
