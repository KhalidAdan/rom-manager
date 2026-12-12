import { useEffect, useRef, useState } from "react";
import { createPadReader, type PadAction } from "./gamepad-input";
import { nextInDirection, type Direction } from "./spatial";

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])';

const ARROWS: Record<string, Direction | undefined> = {
  ArrowUp: "up",
  ArrowDown: "down",
  ArrowLeft: "left",
  ArrowRight: "right",
};

let isTyping = (target: EventTarget | null) =>
  target instanceof Element && target.matches("input, textarea, select");

/** An open dialog owns the controller; otherwise the whole page does. */
function currentScope(): ParentNode {
  let scopes = document.querySelectorAll(
    '[data-pad-scope], [role="dialog"], [role="alertdialog"]'
  );
  return scopes[scopes.length - 1] ?? document.body;
}

function focusableIn(scope: ParentNode) {
  return [...scope.querySelectorAll<HTMLElement>(FOCUSABLE)].flatMap(
    (element) => {
      let box = element.getBoundingClientRect();
      let isVisible =
        box.width > 1 &&
        box.height > 1 &&
        element.checkVisibility({ visibilityProperty: true });
      return isVisible ? [{ element, box }] : [];
    }
  );
}

function focus(element: HTMLElement) {
  element.focus({ preventScroll: true });
  element.scrollIntoView({
    block: "center",
    inline: "center",
    behavior: "smooth",
  });
}

function move(direction: Direction) {
  let scope = currentScope();
  let candidates = focusableIn(scope);
  let current = document.activeElement;
  let from = candidates.find(({ element }) => element === current);
  if (!from) {
    let preferred =
      candidates.find(({ element }) => element.dataset.padStart !== undefined) ??
      candidates.find(({ box }) => box.top >= 0 && box.left >= 0) ??
      candidates[0];
    if (preferred) focus(preferred.element);
    return;
  }
  let next = nextInDirection(
    from.box,
    candidates.filter((candidate) => candidate !== from),
    direction
  );
  if (next) focus(next.element);
}

// One controller, one screen it drives. Screens stack (a game over the app's
// own pages), so only the one with the highest layer may listen.
let layers = new Map<symbol, number>();

/**
 * Drive the page with a controller: d-pad or stick moves between buttons and
 * links, A presses, B goes back. Pass `enabled: false` while a game is running.
 *
 * `onBack` and `onPage` (the shoulder buttons) are up to the screen. A screen
 * on a higher `layer` silences the ones below it, even while it's disabled.
 */
export function useGamepadNavigation({
  enabled = true,
  layer = 0,
  arrowKeys = false,
  onBack,
  onPage,
}: {
  enabled?: boolean;
  layer?: number;
  /** Let a keyboard's arrows move around too. Only for pages made of tiles. */
  arrowKeys?: boolean;
  onBack: () => void;
  onPage?: (step: -1 | 1) => void;
}) {
  let handlers = useRef({ onBack, onPage });
  useEffect(() => {
    handlers.current = { onBack, onPage };
  });

  let [screen] = useState(() => Symbol("screen"));
  useEffect(() => {
    layers.set(screen, layer);
    return () => void layers.delete(screen);
  }, [screen, layer]);

  useEffect(() => {
    if (!enabled) return;
    let read = createPadReader();
    let frame = 0;

    function act(action: PadAction) {
      // tailwind.css draws a bolder focus ring while a controller is in use
      document.documentElement.dataset.input = "pad";
      switch (action) {
        case "select":
          if (document.activeElement instanceof HTMLElement) {
            document.activeElement.click();
          }
          return;
        case "back":
          return handlers.current.onBack();
        case "previous":
          return handlers.current.onPage?.(-1);
        case "next":
          return handlers.current.onPage?.(1);
        default:
          return move(action);
      }
    }

    function poll(now: number) {
      // read even when not listening, so a button held while the screen above
      // closes doesn't count as a new press down here
      let actions = read(navigator.getGamepads(), now);
      if (layer === Math.max(...layers.values())) actions.forEach(act);
      frame = requestAnimationFrame(poll);
    }
    function onKeyDown(event: KeyboardEvent) {
      let direction = arrowKeys ? ARROWS[event.key] : undefined;
      if (!direction || isTyping(event.target)) return;
      event.preventDefault();
      act(direction);
    }
    let forget = () => delete document.documentElement.dataset.input;

    frame = requestAnimationFrame(poll);
    window.addEventListener("pointermove", forget);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("pointermove", forget);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [enabled, layer, arrowKeys]);
}
