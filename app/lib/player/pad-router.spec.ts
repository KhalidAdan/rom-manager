import { describe, expect, it, vi } from "vitest";
import { createPadRouter } from "./pad-router";

let down = (gamepadIndex: number, index: number) => ({
  type: "buttondown",
  gamepadIndex,
  index,
});
let up = (gamepadIndex: number, index: number) => ({
  type: "buttonup",
  gamepadIndex,
  index,
});
const A = 0;
const SELECT = 8;
const START = 9;

describe("who is player one", () => {
  it("is whoever presses first, whatever slot the browser gave them", () => {
    let pads = createPadRouter({ onMenu: vi.fn() });

    expect(pads.route(down(2, A))).toMatchObject({ gamepadIndex: 0 });
    expect(pads.route(down(0, A))).toMatchObject({ gamepadIndex: 1 });
  });

  it("isn't a controller with a drifting stick", () => {
    let pads = createPadRouter({ onMenu: vi.fn() });

    pads.route({ type: "axischanged", gamepadIndex: 0, axis: "X", value: 0.6 });

    expect(pads.route(down(1, A))).toMatchObject({ gamepadIndex: 0 });
  });
});

describe("opening the menu from a controller", () => {
  it("takes Select and Start together", () => {
    let onMenu = vi.fn();
    let pads = createPadRouter({ onMenu });

    pads.route(down(0, SELECT));
    expect(onMenu).not.toHaveBeenCalled();
    pads.route(down(0, START));

    expect(onMenu).toHaveBeenCalledOnce();
  });

  it("keeps menu presses out of the game", () => {
    let pads = createPadRouter({ onMenu: vi.fn() });
    pads.route(down(0, A));
    pads.route(up(0, A));
    pads.block();

    expect(pads.route(down(0, A))).toBeNull();
  });

  it("lets go of buttons that were held as it opened", () => {
    let pads = createPadRouter({ onMenu: vi.fn() });
    pads.route(down(0, A));
    pads.block();

    expect(pads.route(up(0, A))).toMatchObject({ type: "buttonup" });
  });

  it("doesn't pass on the press that closed it", () => {
    let pads = createPadRouter({ onMenu: vi.fn() });
    pads.route(down(0, A));
    pads.route(up(0, A));
    pads.block();
    pads.route(down(0, A));
    pads.unblock();
    pads.route(up(0, A));

    expect(pads.route(down(0, A))).toMatchObject({ type: "buttondown" });
  });
});
