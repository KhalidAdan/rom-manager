import { Button } from "@/components/atoms/button";
import { useToast } from "@/hooks/use-toast";
import { getDevice } from "@/lib/device";
import { keepEmulatorFiles, offlineProblem } from "@/lib/offline/game-files";
import { createOfflineShelf, type ShelvedGame } from "@/lib/offline/shelf";
import { takeOffline } from "@/lib/offline/take-offline";
import { downloadRom } from "@/lib/player/rom";
import type { PlayableGame } from "@/lib/player/types";
import { createCloudApi } from "@/lib/saves/cloud-api";
import { createIndexedDbSaveStore } from "@/lib/saves/local-store";
import { ArrowDownToLine, Check, Loader } from "lucide-react";
import { useCallback, useEffect, useState } from "react";

type OfflineButtonProps = {
  userId: number;
  game: PlayableGame;
  coverArt?: string;
  onChange: () => void;
};

/** Keep a game on this device, for places without a connection. */
export function OfflineButton({
  userId,
  game,
  coverArt,
  onChange,
}: OfflineButtonProps) {
  let { toast } = useToast();
  let [shelved, setShelved] = useState<ShelvedGame | null>(null);
  let [isWorking, setIsWorking] = useState(false);
  let [problem, setProblem] = useState<string | null>(null);

  let look = useCallback(async () => {
    setProblem(offlineProblem());
    setShelved(await createOfflineShelf().get(userId, game.id));
  }, [userId, game.id]);
  useEffect(() => {
    void look();
  }, [look]);

  async function take() {
    setIsWorking(true);
    try {
      // Without this the browser may throw games away when the disk fills up.
      await navigator.storage?.persist?.();
      await takeOffline(game, {
        userId,
        cloud: createCloudApi(getDevice()),
        store: createIndexedDbSaveStore(),
        shelf: createOfflineShelf(),
        loadRom: () => downloadRom(game.id),
        loadCover: async () => {
          if (!coverArt) return null;
          let response = await fetch(coverArt);
          return response.ok ? await response.blob() : null;
        },
        keepEmulator: keepEmulatorFiles,
      });
      await look();
      onChange();
      toast({
        title: `${game.title} is on this device`,
        description: "Open the app without a connection and it'll be there.",
      });
    } catch (error) {
      toast({
        title: "Couldn't take it offline",
        description: error instanceof Error ? error.message : String(error),
        variant: "destructive",
      });
    } finally {
      setIsWorking(false);
    }
  }

  async function remove() {
    await createOfflineShelf().remove(userId, game.id);
    await look();
  }

  if (shelved) {
    return (
      <Button variant="outline" onClick={remove} title="Remove from this device">
        <Check className="mr-2 h-4 w-4" aria-hidden />
        On this device
      </Button>
    );
  }
  return (
    <Button
      variant="outline"
      onClick={take}
      disabled={isWorking || problem !== null}
      title={problem ?? "Play without a connection"}
    >
      {isWorking ? (
        <Loader className="mr-2 h-4 w-4 animate-spin" aria-hidden />
      ) : (
        <ArrowDownToLine className="mr-2 h-4 w-4" aria-hidden />
      )}
      {isWorking ? "Downloading" : "Take offline"}
    </Button>
  );
}
