import { Button } from "@/components/atoms/button";
import { focusOnMount } from "@/lib/focus";
import type { PlayerController } from "@/lib/player/player-controller";
import { MANUAL_STATE_SLOTS } from "@/lib/saves/types";
import { formatDistanceToNow } from "date-fns";
import { LogOut, Maximize, Play, RotateCcw } from "lucide-react";
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { SavePicture } from "./save-picture";
import { SyncBadge } from "./sync-badge";

type Slots = Awaited<ReturnType<PlayerController["sync"]["listStates"]>>;

type PauseMenuProps = {
  controller: PlayerController;
  title: string;
  onFullscreen: () => void;
  onQuit: () => Promise<void>;
};

export function PauseMenu({
  controller,
  title,
  onFullscreen,
  onQuit,
}: PauseMenuProps) {
  let status = useSyncExternalStore(
    controller.sync.subscribe,
    controller.sync.getStatus
  );
  let [slots, setSlots] = useState<Slots | null>(null);
  let refresh = useCallback(async () => {
    setSlots(await controller.sync.listStates(MANUAL_STATE_SLOTS));
  }, [controller]);
  useEffect(() => {
    void refresh();
  }, [refresh]);
  useEffect(() => {
    let onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") controller.closeMenu();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [controller]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="pause-title"
      className="absolute inset-0 z-20 overflow-y-auto bg-black/80 p-6 text-white backdrop-blur-sm md:p-12"
    >
      <div className="mx-auto grid max-w-5xl gap-8">
        <header className="grid gap-2">
          <h1 id="pause-title" className="font-serif text-4xl md:text-5xl">
            {title}
          </h1>
          <SyncBadge status={status} />
        </header>

        <div className="flex flex-wrap gap-3">
          <Button
            size="lg"
            ref={focusOnMount}
            data-pad-start
            onClick={() => controller.closeMenu()}
          >
            <Play className="mr-2" size={18} aria-hidden /> Resume
          </Button>
          <Button
            size="lg"
            variant="secondary"
            onClick={() => controller.restart()}
          >
            <RotateCcw className="mr-2" size={18} aria-hidden /> Restart from
            last in-game save
          </Button>
          <Button size="lg" variant="secondary" onClick={onFullscreen}>
            <Maximize className="mr-2" size={18} aria-hidden /> Full screen
          </Button>
          <Button
            size="lg"
            variant="secondary"
            onClick={() => void onQuit()}
          >
            <LogOut className="mr-2" size={18} aria-hidden /> Save and quit
          </Button>
        </div>

        <section aria-labelledby="slots-title" className="grid gap-3">
          <h2 id="slots-title" className="text-lg font-medium">
            Save states
          </h2>
          <ul className="grid grid-cols-2 gap-4 lg:grid-cols-4">
            {MANUAL_STATE_SLOTS.map((slot) => (
              <StateSlot
                key={slot}
                slot={slot}
                saved={slots?.find((saved) => saved.slot === slot)}
                onSave={async () => {
                  await controller.saveState(slot);
                  await refresh();
                }}
                onLoad={() => controller.loadState(slot)}
              />
            ))}
          </ul>
        </section>
      </div>
    </div>
  );
}

type StateSlotProps = {
  slot: number;
  saved: Slots[number] | undefined;
  onSave: () => Promise<void>;
  onLoad: () => Promise<void>;
};

function StateSlot({ slot, saved, onSave, onLoad }: StateSlotProps) {
  let { local, head } = saved ?? { local: null, head: null };
  // The cloud's is newer when another device wrote this slot since
  let isLocalCurrent = local && (local.dirty || local.hash === head?.hash);
  let newest = isLocalCurrent ? local : (head ?? local);

  return (
    <li className="grid gap-2 rounded-lg bg-white/5 p-3">
      <SavePicture
        image={newest === local ? local?.screenshot : null}
        revisionId={head?.hasScreenshot ? head.id : null}
        alt={`Slot ${slot}`}
      />
      <p className="text-sm">
        Slot {slot}
        <span className="block text-white/60">
          {newest
            ? `${formatDistanceToNow(new Date(newest.capturedAt))} ago`
            : "Empty"}
        </span>
      </p>
      <div className="flex gap-2">
        <Button
          size="sm"
          variant="secondary"
          className="flex-1"
          aria-label={`Save to slot ${slot}`}
          onClick={() => void onSave()}
        >
          Save
        </Button>
        <Button
          size="sm"
          variant="secondary"
          className="flex-1"
          aria-label={`Load slot ${slot}`}
          disabled={!newest}
          onClick={() => void onLoad()}
        >
          Load
        </Button>
      </div>
    </li>
  );
}
