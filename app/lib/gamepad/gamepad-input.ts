import type { Direction } from "./spatial";

export type PadAction = Direction | "select" | "back" | "previous" | "next";

const REPEAT_DELAY_MS = 380;
const REPEAT_EVERY_MS = 110;
const STICK_THRESHOLD = 0.6;

// Positions in the browser's "standard" layout
const BUTTONS: [number, PadAction][] = [
  [0, "select"],
  [1, "back"],
  [4, "previous"],
  [5, "next"],
  [12, "up"],
  [13, "down"],
  [14, "left"],
  [15, "right"],
];
const REPEATS = new Set<PadAction>(["up", "down", "left", "right"]);

type Pad = Pick<Gamepad, "buttons" | "axes">;

/**
 * Turns controllers into menu actions. Feed it every frame; it answers with
 * what was just pressed, repeating directions while they're held.
 */
export function createPadReader() {
  let pressedSince = new Map<PadAction, number>();
  let repeatedAt = new Map<PadAction, number>();
  let isPrimed = false;

  return function read(pads: (Pad | null)[], now: number): PadAction[] {
    let held = new Set<PadAction>();
    for (let pad of pads) {
      if (!pad) continue;
      for (let [index, action] of BUTTONS) {
        if (pad.buttons[index]?.pressed) held.add(action);
      }
      let [x = 0, y = 0] = pad.axes;
      if (x < -STICK_THRESHOLD) held.add("left");
      if (x > STICK_THRESHOLD) held.add("right");
      if (y < -STICK_THRESHOLD) held.add("up");
      if (y > STICK_THRESHOLD) held.add("down");
    }

    let actions: PadAction[] = [];
    for (let action of held) {
      let since = pressedSince.get(action);
      if (since === undefined) {
        pressedSince.set(action, now);
        // Already down when we started looking: that press was meant for
        // whatever was on screen before.
        if (isPrimed) actions.push(action);
        continue;
      }
      let isDue =
        now - since >= REPEAT_DELAY_MS &&
        now - (repeatedAt.get(action) ?? 0) >= REPEAT_EVERY_MS;
      if (REPEATS.has(action) && isDue) {
        repeatedAt.set(action, now);
        actions.push(action);
      }
    }
    for (let action of pressedSince.keys()) {
      if (!held.has(action)) {
        pressedSince.delete(action);
        repeatedAt.delete(action);
      }
    }
    isPrimed = true;
    return actions;
  };
}
