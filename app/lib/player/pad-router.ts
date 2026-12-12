export type PadEvent = {
  type?: string;
  gamepadIndex: number;
  index?: number;
  axis?: string;
  value?: number;
  label?: string | null;
};

const SELECT = 8;
const START = 9;

/**
 * Decides which player a controller is, and when the game should hear it.
 *
 * EmulatorJS makes slot 0 player one. Browsers fill slots however they like: a
 * Steam Deck reports its built-in controls and Steam's virtual pad at once,
 * and the one that works may well be second. So players are numbered by who
 * presses a button first.
 */
export function createPadRouter({ onMenu }: { onMenu: () => void }) {
  let players: number[] = [];
  let held = new Map<number, Set<number>>();
  let isBlocked = false;
  let isWaitingForRelease = false;

  let heldBy = (pad: number) => {
    let buttons = held.get(pad) ?? new Set();
    held.set(pad, buttons);
    return buttons;
  };
  let isAnythingHeld = () =>
    [...held.values()].some((buttons) => buttons.size > 0);

  return {
    /** The event as the emulator should see it, or null to keep it quiet. */
    route(event: PadEvent): PadEvent | null {
      let pad = event.gamepadIndex;
      let buttons = heldBy(pad);

      if (event.type === "buttondown" && event.index !== undefined) {
        buttons.add(event.index);
        if (!players.includes(pad)) players.push(pad);
      }
      if (event.type === "buttonup" && event.index !== undefined) {
        buttons.delete(event.index);
      }

      let player = players.indexOf(pad);
      let isRelease =
        event.type === "buttonup" ||
        (event.type === "axischanged" && Math.abs(event.value ?? 0) < 0.5);

      if (isBlocked || isWaitingForRelease) {
        if (!isAnythingHeld()) isWaitingForRelease = false;
        // Releases still go through, or a button held as the menu opened would
        // stay pressed in the game.
        return isRelease && player >= 0
          ? { ...event, gamepadIndex: player }
          : null;
      }

      if (buttons.has(SELECT) && buttons.has(START)) {
        onMenu();
        return null;
      }
      // a stick that drifts shouldn't claim player one
      return player >= 0 ? { ...event, gamepadIndex: player } : null;
    },
    block() {
      isBlocked = true;
    },
    /** Back to the game, once the button that closed the menu is let go. */
    unblock() {
      isBlocked = false;
      isWaitingForRelease = isAnythingHeld();
    },
  };
}
