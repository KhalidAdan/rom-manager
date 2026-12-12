import { requireVerifiedUser } from "@/lib/auth/auth.server";
import { useGamepadNavigation } from "@/lib/gamepad/use-gamepad-navigation";
import { cn } from "@/lib/utils";
import { getCouchShelves, type CouchGame } from "@/queries/couch";
import { useRef, useState } from "react";
import {
  Link,
  LoaderFunctionArgs,
  useLoaderData,
  useNavigate,
} from "react-router";

export async function loader({ request }: LoaderFunctionArgs) {
  let user = await requireVerifiedUser(request);
  return { shelves: await getCouchShelves(user.id) };
}

/** The library for a TV or a Steam Deck: big, quiet, and all controller. */
export default function Couch() {
  let { shelves } = useLoaderData<typeof loader>();
  let navigate = useNavigate();
  let rows = useRef<HTMLDivElement>(null);
  let [current, setCurrent] = useState<CouchGame | null>(
    shelves[0]?.games[0] ?? null
  );

  useGamepadNavigation({
    layer: 1,
    arrowKeys: true,
    onBack: () => void navigate("/explore"),
    onPage: (step) => jumpShelf(rows.current, step),
  });

  if (!current) {
    return (
      <main className="grid h-full place-content-center gap-4 bg-black text-center text-white">
        <h1 className="font-serif text-5xl">No games yet</h1>
        <Link to="/settings" className="underline" data-pad-start>
          Add some in settings
        </Link>
      </main>
    );
  }

  return (
    <main className="relative flex h-dvh flex-col overflow-hidden bg-black text-white">
      <img
        key={current.id}
        src={current.background ?? "/art-placeholder.svg"}
        alt=""
        className="absolute inset-0 h-full w-full animate-in object-cover opacity-50 fade-in duration-500"
      />
      <div className="absolute inset-0 bg-linear-to-t from-black via-black/70 to-black/30" />

      <header className="relative grid min-h-[38%] content-end gap-2 px-12 pb-5">
        <p className="text-lg text-white/70">
          {current.system}
          {current.minutesPlayed > 0 && `, ${playtime(current.minutesPlayed)}`}
          {current.isOut && ". Someone else is playing this"}
        </p>
        <h1 className="line-clamp-2 font-serif text-5xl xl:text-7xl">
          {current.title}
        </h1>
        <p className="line-clamp-2 max-w-3xl text-lg text-white/80">
          {current.summary}
        </p>
      </header>

      <div
        ref={rows}
        className="scrollbar-hidden relative flex-1 space-y-2 overflow-y-auto pb-24"
      >
        {shelves.map((shelf, shelfIndex) => (
          <section key={shelf.title} aria-label={shelf.title}>
            <h2 className="px-12 text-2xl font-semibold">{shelf.title}</h2>
            <ul className="scrollbar-hidden flex gap-5 overflow-x-auto px-12 py-5">
              {shelf.games.map((game, index) => (
                <li key={game.id} className="w-36 shrink-0 xl:w-48">
                  <Link
                    to={`/play/${game.system}/${game.id}?from=couch`}
                    aria-label={game.title}
                    data-pad-start={
                      (shelfIndex === 0 && index === 0) || undefined
                    }
                    onFocus={() => setCurrent(game)}
                    onMouseEnter={() => setCurrent(game)}
                    className={cn(
                      "block rounded-lg transition-transform duration-150 focus:scale-108",
                      game.isOut && "opacity-40"
                    )}
                  >
                    <img
                      src={game.cover ?? "/art-placeholder.svg"}
                      alt=""
                      loading="lazy"
                      className="aspect-3/4 w-full rounded-lg object-cover"
                    />
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>

      <footer className="absolute inset-x-0 bottom-0 flex items-center justify-between bg-black/80 px-12 py-4 text-white/80">
        <p className="flex gap-6" aria-hidden>
          <Hint button="A">Play</Hint>
          <Hint button="B">Library</Hint>
          <Hint button="L R">Jump</Hint>
        </p>
        <nav className="flex gap-6">
          <Link to="/search">Search</Link>
          <Link to="/saves">Cloud saves</Link>
          <a href="/offline">On this device</a>
        </nav>
      </footer>
    </main>
  );
}

function Hint({ button, children }: { button: string; children: string }) {
  return (
    <span className="flex items-center gap-2">
      <kbd className="rounded-full border border-white/60 px-2 font-sans text-sm">
        {button}
      </kbd>
      {children}
    </span>
  );
}

function playtime(minutes: number) {
  return minutes < 60
    ? `${minutes} min played`
    : `${Math.round(minutes / 60)} h played`;
}

/** The shoulder buttons skip a whole shelf. Holding down gets old fast. */
function jumpShelf(rows: HTMLElement | null, step: -1 | 1) {
  if (!rows) return;
  let shelves = [...rows.querySelectorAll("section")];
  let here = shelves.findIndex((shelf) =>
    shelf.contains(document.activeElement)
  );
  let next = shelves[Math.min(Math.max(here + step, 0), shelves.length - 1)];
  next.querySelector("a")?.focus({ preventScroll: true });
  next.scrollIntoView({ block: "start", behavior: "smooth" });
}
