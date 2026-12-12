import { describe, expect, it } from "vitest";
import { createPadReader } from "./gamepad-input";
import { nextInDirection, type Box, type Direction } from "./spatial";

function pad(...pressed: number[]) {
  return {
    axes: [0, 0],
    buttons: Array.from({ length: 16 }, (_, index) => ({
      pressed: pressed.includes(index),
      touched: false,
      value: 0,
    })),
  };
}
const A = 0;
const DOWN = 13;

describe("reading a controller", () => {
  it("reports a press once, however long it's held", () => {
    let read = createPadReader();
    read([pad()], 0);

    expect(read([pad(A)], 16)).toEqual(["select"]);
    expect(read([pad(A)], 2_000)).toEqual([]);
  });

  it("repeats directions while they're held, after a pause", () => {
    let read = createPadReader();
    read([pad()], 0);

    expect(read([pad(DOWN)], 10)).toEqual(["down"]);
    expect(read([pad(DOWN)], 200)).toEqual([]);
    expect(read([pad(DOWN)], 400)).toEqual(["down"]);
  });

  it("ignores a button that was already down when the screen appeared", () => {
    let read = createPadReader();

    expect(read([pad(A)], 0)).toEqual([]);
    read([pad()], 16);
    expect(read([pad(A)], 32)).toEqual(["select"]);
  });

  it("treats the stick as a d-pad", () => {
    let read = createPadReader();
    read([pad()], 0);

    expect(read([{ ...pad(), axes: [0.9, 0] }], 16)).toEqual(["right"]);
  });
});

describe("moving between things on screen", () => {
  let box = (left: number, top: number, width = 100, height = 50): Box => ({
    left,
    top,
    right: left + width,
    bottom: top + height,
  });
  // two rows of three, the second starting a little to the right
  let shelf = [
    { name: "a1", box: box(0, 0) },
    { name: "a2", box: box(120, 0) },
    { name: "a3", box: box(240, 0) },
    { name: "b1", box: box(20, 100) },
    { name: "b2", box: box(140, 100) },
    { name: "b3", box: box(260, 100) },
    // alone in its row, with things further right above it
    { name: "wide", box: box(0, 200, 150) },
  ];
  let at = (name: string) => shelf.find((item) => item.name === name)!;

  it.each<[string, Direction, string | undefined]>([
    ["a1", "right", "a2"],
    ["a2", "down", "b2"],
    ["b3", "up", "a3"],
    ["b2", "left", "b1"],
    ["a3", "right", undefined],
    ["a1", "up", undefined],
    ["wide", "right", undefined],
  ])("from %s, %s goes to %s", (from, direction, expected) => {
    let others = shelf.filter((item) => item.name !== from);

    expect(nextInDirection(at(from).box, others, direction)?.name).toBe(
      expected
    );
  });
});
