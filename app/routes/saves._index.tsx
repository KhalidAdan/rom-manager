import { TimeAgo } from "@/components/atoms/time-ago";
import { PageHeader } from "@/components/molecules/page-header";
import { requireVerifiedUser } from "@/lib/auth/auth.server";
import { listSavedGames } from "@/queries/saves/saves";
import { Link, LoaderFunctionArgs, useLoaderData } from "react-router";

export async function loader({ request }: LoaderFunctionArgs) {
  let user = await requireVerifiedUser(request);
  return { games: await listSavedGames(user.id) };
}

export default function Saves() {
  let { games } = useLoaderData<typeof loader>();
  return (
    <main className="mx-auto min-h-full max-w-6xl px-4 py-10 sm:px-8">
      <PageHeader title="Cloud saves" />
      {games.length === 0 ? (
        <p className="text-muted-foreground">
          Nothing yet. Saves show up here by themselves as you play.
        </p>
      ) : (
        <ul className="grid gap-4 md:grid-cols-2">
          {games.map((game) => (
            <li key={game.id}>
              <Link
                to={`/saves/${game.id}`}
                className="flex gap-4 rounded-xl bg-white/5 p-3 transition hover:bg-white/10"
              >
                <img
                  src={game.coverArt ?? "/art-placeholder.svg"}
                  alt=""
                  className="h-24 w-18 rounded-md object-cover"
                />
                <div className="grid content-center gap-1">
                  <h2 className="text-lg font-semibold">{game.title}</h2>
                  {game.needsDecision && (
                    <p className="text-sm text-amber-300">
                      Two versions. Choose one.
                    </p>
                  )}
                  {game.savedAt && (
                    <p className="text-sm text-muted-foreground">
                      {game.deviceName}, <TimeAgo date={game.savedAt} />
                    </p>
                  )}
                  <p className="text-sm text-muted-foreground">
                    {game.system}.{" "}
                    {game.revisionCount === 1
                      ? "1 version kept"
                      : `${game.revisionCount} versions kept`}
                  </p>
                </div>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
