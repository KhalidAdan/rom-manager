import { Button } from "@/components/atoms/button";
import { useGamepadNavigation } from "@/lib/gamepad/use-gamepad-navigation";
import { getDevice } from "@/lib/device";
import { focusOnMount } from "@/lib/focus";
import { bootEmulator } from "@/lib/player/emulator";
import { checkCanPlay } from "@/lib/player/engine";
import {
  PlayerController,
  type PlayerState,
} from "@/lib/player/player-controller";
import type { OnProgress, PlayableGame } from "@/lib/player/types";
import { createCloudApi } from "@/lib/saves/cloud-api";
import { createIndexedDbSaveStore } from "@/lib/saves/local-store";
import { Loader, Menu } from "lucide-react";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { ConflictDialog } from "./conflict-dialog";
import { PauseMenu } from "./pause-menu";
import { SyncBadge } from "./sync-badge";

type PlayerProps = {
  userId: number;
  game: PlayableGame;
  loadRom: (onProgress: OnProgress) => Promise<Blob>;
  /** The game is put away and its save is as safe as it can be. */
  onExit: () => void;
};

/** A game, full window, from "finding your save" to "save and quit". */
export function Player(props: PlayerProps) {
  let { userId, game, loadRom } = props;
  let stage = useRef<HTMLDivElement>(null);
  let [attempt, setAttempt] = useState(0);
  let [controller, setController] = useState<PlayerController | null>(null);
  let latest = useRef({ game, loadRom });
  useLayoutEffect(() => {
    latest.current = { game, loadRom };
  });

  // A layout effect, so that leaving the page reads the game's last moment
  // while the game still exists.
  useLayoutEffect(() => {
    let frame = document.createElement("iframe");
    let isReady = new Promise((ready) =>
      frame.addEventListener("load", ready, { once: true })
    );
    frame.src = "/player.html";
    frame.title = latest.current.game.title;
    frame.allow = "autoplay; fullscreen; gamepad; screen-wake-lock";
    frame.className = "absolute inset-0 h-full w-full border-0";
    stage.current!.append(frame);

    let controller = new PlayerController({
      userId,
      game: latest.current.game,
      store: createIndexedDbSaveStore(),
      cloud: createCloudApi(getDevice()),
      loadRom: async (onProgress) => {
        checkCanPlay(latest.current.game);
        return await latest.current.loadRom(onProgress);
      },
      boot: async (options) => {
        await isReady;
        return await bootEmulator(frame, options);
      },
    });
    setController(controller);
    void controller.open();

    return () => {
      void controller.close();
      frame.remove();
    };
  }, [userId, game.id, attempt]);

  return (
    <div
      ref={stage}
      className="fixed inset-0 z-50 overflow-hidden bg-black text-white"
    >
      {controller && (
        <PlayerOverlay
          key={attempt}
          controller={controller}
          title={game.title}
          onExit={props.onExit}
          onRetry={() => setAttempt((count) => count + 1)}
          onFullscreen={() => toggleFullscreen(stage.current)}
        />
      )}
    </div>
  );
}

type PlayerOverlayProps = {
  controller: PlayerController;
  title: string;
  onExit: () => void;
  onRetry: () => void;
  onFullscreen: () => void;
};

function PlayerOverlay({
  controller,
  title,
  onExit,
  onRetry,
  onFullscreen,
}: PlayerOverlayProps) {
  let state = useSyncExternalStore(controller.subscribe, controller.getState);
  let { phase } = state;

  useKeepAwake(phase === "playing");
  useSaveOnHide(controller);
  useGamepadNavigation({
    layer: 1,
    enabled: phase !== "playing" && phase !== "leaving",
    onBack: () => {
      if (phase === "menu") controller.closeMenu();
      else onExit();
    },
  });

  let quit = async () => {
    await controller.exit();
    onExit();
  };

  return (
    <>
      {phase === "playing" && (
        <PlayingOverlay controller={controller} />
      )}
      {phase === "menu" && (
        <PauseMenu
          controller={controller}
          title={title}
          onFullscreen={onFullscreen}
          onQuit={quit}
        />
      )}
      {state.phase === "conflict" && (
        <ConflictDialog
          title={title}
          conflict={state.conflict}
          onChoose={(choice) => controller.resolveConflict(choice)}
        />
      )}
      <Curtain
        state={state}
        controller={controller}
        onExit={onExit}
        onRetry={onRetry}
      />
      <NoticeToast controller={controller} />
    </>
  );
}

function PlayingOverlay({ controller }: { controller: PlayerController }) {
  let status = useSyncExternalStore(
    controller.sync.subscribe,
    controller.sync.getStatus
  );
  return (
    <div className="absolute right-3 top-3 z-10 flex items-center gap-3">
      <SyncBadge
        status={status}
        quiet
        className="rounded-full bg-black/70 px-3 py-1"
      />
      <button
        type="button"
        aria-label="Menu"
        title="Menu (Esc, or hold Select and Start)"
        className="rounded-full bg-black/40 p-2 text-white/50 transition hover:bg-black/80 hover:text-white"
        onClick={() => controller.openMenu()}
      >
        <Menu size={20} aria-hidden />
      </button>
    </div>
  );
}

type CurtainProps = {
  state: PlayerState;
  controller: PlayerController;
  onExit: () => void;
  onRetry: () => void;
};

/** Covers the screen whenever there is no game to show. */
function Curtain({ state, controller, onExit, onRetry }: CurtainProps) {
  switch (state.phase) {
    case "loading":
      return (
        <CurtainMessage title={state.message} detail={state.detail} isBusy>
          {state.canSkip && (
            <Button
              variant="secondary"
              ref={focusOnMount}
              onClick={() => controller.skipHandover()}
            >
              Don&apos;t wait
            </Button>
          )}
        </CurtainMessage>
      );
    case "leaving":
      return <CurtainMessage title="Saving your game" isBusy />;
    case "away":
      return (
        <CurtainMessage
          title={
            state.reason === "moved"
              ? `You're playing this on ${state.deviceName ?? "another device"} now`
              : "An admin took this game back"
          }
          detail="Your progress here is saved."
        >
          {state.reason === "moved" && (
            <Button ref={focusOnMount} data-pad-start onClick={onRetry}>
              Play here instead
            </Button>
          )}
          <Button variant="secondary" onClick={onExit}>
            Leave
          </Button>
        </CurtainMessage>
      );
    case "failed":
      return (
        <CurtainMessage title="That didn't work" detail={state.message}>
          <Button ref={focusOnMount} data-pad-start onClick={onRetry}>
            Try again
          </Button>
          <Button variant="secondary" onClick={onExit}>
            Leave
          </Button>
        </CurtainMessage>
      );
    default:
      return null;
  }
}

type CurtainMessageProps = {
  title: string;
  detail?: string;
  isBusy?: boolean;
  children?: React.ReactNode;
};

function CurtainMessage({
  title,
  detail,
  isBusy,
  children,
}: CurtainMessageProps) {
  return (
    <div className="absolute inset-0 z-20 grid place-items-center bg-black/95 p-6 text-center">
      <div className="grid justify-items-center gap-5">
        {isBusy && <Loader className="animate-spin" size={28} aria-hidden />}
        <div role="status" className="grid gap-2">
          <p className="font-serif text-3xl">{title}</p>
          {detail && (
            <p className="tabular-nums text-white/70">{detail}</p>
          )}
        </div>
        <div className="flex gap-3">{children}</div>
      </div>
    </div>
  );
}

function NoticeToast({ controller }: { controller: PlayerController }) {
  let notice = useSyncExternalStore(
    controller.subscribe,
    controller.getNotice
  );
  let [dismissed, setDismissed] = useState(0);
  useEffect(() => {
    if (!notice) return;
    let timer = setTimeout(() => setDismissed(notice.id), 4000);
    return () => clearTimeout(timer);
  }, [notice]);

  return (
    <div
      role="status"
      className="pointer-events-none absolute inset-x-0 bottom-8 z-30 flex justify-center"
    >
      {notice && notice.id !== dismissed && (
        <p className="rounded-full bg-black/80 px-5 py-2 text-sm">
          {notice.text}
        </p>
      )}
    </div>
  );
}

/** Controllers don't count as activity, so screens go dark mid-boss. */
function useKeepAwake(isPlaying: boolean) {
  useEffect(() => {
    if (!isPlaying || !navigator.wakeLock) return;
    let lock: WakeLockSentinel | null = null;
    let isOver = false;
    async function hold() {
      if (document.hidden || isOver) return;
      lock = await navigator.wakeLock.request("screen").catch(() => null);
      if (isOver) void lock?.release();
    }
    void hold();
    // the browser lets go by itself whenever the page is hidden
    document.addEventListener("visibilitychange", hold);
    return () => {
      isOver = true;
      document.removeEventListener("visibilitychange", hold);
      void lock?.release();
    };
  }, [isPlaying]);
}

function useSaveOnHide(controller: PlayerController) {
  useEffect(() => {
    let onHide = () => {
      if (document.hidden) void controller.onHidden();
    };
    let onLeave = (event: PageTransitionEvent) => {
      // Gone for good: put the game away, so the next device needn't wait for
      // an answer from this one.
      void (event.persisted ? controller.onHidden() : controller.close());
    };
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("pagehide", onLeave);
    return () => {
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("pagehide", onLeave);
    };
  }, [controller]);
}

function toggleFullscreen(stage: HTMLElement | null) {
  let change = document.fullscreenElement
    ? document.exitFullscreen()
    : stage?.requestFullscreen();
  // refused without a click or tap first, which a controller can't give
  change?.catch(() => {});
}
