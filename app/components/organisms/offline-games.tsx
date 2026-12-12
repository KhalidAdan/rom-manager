import { Player } from "@/components/player/player";
import { Button, buttonVariants } from "@/components/atoms/button";
import { useCheckIn } from "@/hooks/use-check-in";
import {
  canPlayOffline,
  createOfflineShelf,
  type ShelvedGame,
} from "@/lib/offline/shelf";
import { rememberedViewer } from "@/lib/offline/viewer";
import { OfflineError } from "@/lib/saves/cloud-api";
import { createIndexedDbSaveStore } from "@/lib/saves/local-store";
import { formatBytes } from "@/lib/utils";
import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "react-router";

type OnDevice = { userId: number; games: ShelvedGame[]; waiting: number };

/** The games on this device. Runs without a server, so it asks only IndexedDB. */
export function OfflineGames() {
  let [onDevice, setOnDevice] = useState<OnDevice | "nobody" | null>(null);
  let [searchParams, setSearchParams] = useSearchParams();

  let look = useCallback(async () => {
    let userId = rememberedViewer();
    if (userId === null) return setOnDevice("nobody");
    let [games, unsent] = await Promise.all([
      createOfflineShelf().list(userId),
      createIndexedDbSaveStore().dirty(userId),
    ]);
    setOnDevice({ userId, games, waiting: unsent.length });
  }, []);
  useEffect(() => {
    void look();
  }, [look]);

  let playing = Number(searchParams.get("play")) || null;
  useCheckIn(
    onDevice && onDevice !== "nobody" && !playing ? onDevice.userId : null,
    look
  );

  if (onDevice === null) return null;
  if (onDevice === "nobody") {
    return (
      <Page>
        <p className="text-white/70">
          Nobody has signed in on this device yet. Connect to the server once,
          then take games offline from their page.
        </p>
      </Page>
    );
  }

  let { userId, games, waiting } = onDevice;
  let entry = games.find(({ game }) => game.id === playing);
  if (entry && canPlayOffline(entry)) {
    let leave = async () => {
      setSearchParams({}, { replace: true });
      await look();
    };
    return (
      <Player
        userId={userId}
        game={entry.game}
        loadRom={async () => {
          let rom = await createOfflineShelf().rom(userId, entry.game.id);
          if (!rom) throw new OfflineError("Not on this device");
          return rom;
        }}
        onExit={leave}
      />
    );
  }

  return (
    <Page>
      {playing && (
        <p role="alert" className="text-amber-300">
          {entry
            ? "This loan ran out. Connect to the server to renew it."
            : "That game isn't on this device. These are:"}
        </p>
      )}
      {waiting > 0 && (
        <p role="status" className="text-white/70">
          {waiting === 1 ? "1 save is" : `${waiting} saves are`} waiting to
          upload. It happens by itself when you&apos;re connected.
        </p>
      )}
      {games.length === 0 ? (
        <p className="text-white/70">
          No games here yet. Choose &ldquo;Take offline&rdquo; on a game&apos;s
          page while you&apos;re connected.
        </p>
      ) : (
        <ul className="grid grid-cols-2 gap-5 sm:grid-cols-3 lg:grid-cols-5">
          {games.map((shelved) => (
            <li key={shelved.game.id}>
              <ShelvedGameCard
                shelved={shelved}
                onPlay={() => setSearchParams({ play: `${shelved.game.id}` })}
                onRemove={async () => {
                  await createOfflineShelf().remove(userId, shelved.game.id);
                  await look();
                }}
              />
            </li>
          ))}
        </ul>
      )}
    </Page>
  );
}

function Page({ children }: { children: React.ReactNode }) {
  return (
    <main className="min-h-full bg-black px-4 py-10 text-white sm:px-8 lg:px-16">
      <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
        <h1 className="font-serif text-5xl">On this device</h1>
        {/* a real page load, so the service worker can tell if it's reachable */}
        <a href="/explore" className={buttonVariants({ variant: "secondary" })}>
          Go to the library
        </a>
      </div>
      <div className="grid gap-6">{children}</div>
    </main>
  );
}

type ShelvedGameCardProps = {
  shelved: ShelvedGame;
  onPlay: () => void;
  onRemove: () => void;
};

function ShelvedGameCard({ shelved, onPlay, onRemove }: ShelvedGameCardProps) {
  let { game, size, expiresAt } = shelved;
  let cover = useBlobUrl(shelved.cover);
  let canPlay = canPlayOffline(shelved);
  let until = new Date(expiresAt).toLocaleDateString(undefined, {
    month: "long",
    day: "numeric",
  });
  return (
    <div className="grid gap-3">
      <button
        type="button"
        disabled={!canPlay}
        onClick={onPlay}
        className="group grid gap-3 text-left disabled:opacity-50"
      >
        <img
          src={cover ?? "/art-placeholder.svg"}
          alt=""
          className="aspect-3/4 w-full rounded-lg object-cover transition group-hover:brightness-110"
        />
        <span className="font-semibold">{game.title}</span>
      </button>
      <p className="text-sm text-white/60">
        {game.system}, {formatBytes(size)}.{" "}
        {canPlay ? `Yours until ${until}.` : "Connect to renew."}
      </p>
      <Button variant="secondary" size="sm" onClick={onRemove}>
        Remove from device
      </Button>
    </div>
  );
}

function useBlobUrl(blob: Blob | null) {
  let [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!blob) return;
    let url = URL.createObjectURL(blob);
    setUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [blob]);
  return url;
}
