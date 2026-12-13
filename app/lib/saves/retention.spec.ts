import { describe, expect, it } from "vitest";
import { selectPrunable } from "./retention";

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
let now = new Date("2026-12-01T12:30:00Z");

/** Revisions newest first, one per `every` ms. Ids count up with age. */
function history(count: number, every: number) {
  return Array.from({ length: count }, (_, index) => ({
    id: index + 1,
    status: "COMMITTED",
    createdAt: new Date(now.getTime() - index * every),
    size: 1024,
  }));
}

describe("selectPrunable", () => {
  it("keeps everything while history is short", () => {
    let revisions = history(10, 1000);
    expect(
      selectPrunable(revisions, { kind: "SRAM", slot: 0, headId: 1, now })
    ).toEqual([]);
  });

  it("thins an hour of autosaves down to the newest ten plus hourly ones", () => {
    let revisions = history(200, 15_000);
    let pruned = selectPrunable(revisions, {
      kind: "SRAM",
      slot: 0,
      headId: 1,
      now,
    });

    let kept = revisions.filter(({ id }) => !pruned.includes(id));
    expect(kept.length).toBeGreaterThanOrEqual(10);
    expect(kept.length).toBeLessThanOrEqual(12);
  });

  it("still has a battery save from each week of a year of daily play", () => {
    let revisions = history(365, DAY);
    let pruned = selectPrunable(revisions, {
      kind: "SRAM",
      slot: 0,
      headId: 1,
      now,
    });

    let keptAges = revisions
      .filter(({ id }) => !pruned.includes(id))
      .map(({ createdAt }) => (now.getTime() - createdAt.getTime()) / DAY);
    let largestGap = Math.max(
      ...keptAges.slice(1).map((age, index) => age - keptAges[index])
    );
    expect(largestGap).toBeLessThanOrEqual(7);
  });

  it("never prunes the current save, even when it is the oldest", () => {
    let revisions = history(50, 1000);
    let pruned = selectPrunable(revisions, {
      kind: "STATE",
      slot: 0,
      headId: 50,
      now,
    });
    expect(pruned).not.toContain(50);
  });

  it("never prunes a conflict nobody has decided yet", () => {
    let revisions = history(50, 1000);
    revisions[40].status = "CONFLICT";
    let pruned = selectPrunable(revisions, {
      kind: "STATE",
      slot: 0,
      headId: 1,
      now,
    });
    expect(pruned).not.toContain(41);
  });

  it("keeps only the three newest automatic resume points", () => {
    let pruned = selectPrunable(history(10, DAY), {
      kind: "STATE",
      slot: 0,
      headId: 1,
      now,
    });
    expect(pruned).toEqual([4, 5, 6, 7, 8, 9, 10]);
  });

  it("keeps two of a PSP's, which are a lot bigger", () => {
    let revisions = history(5, DAY).map((revision) => ({
      ...revision,
      size: 40 * 1024 * 1024,
    }));
    let pruned = selectPrunable(revisions, {
      kind: "STATE",
      slot: 1,
      headId: 1,
      now,
    });
    expect(pruned).toEqual([3, 4, 5]);
  });
});
