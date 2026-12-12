export type Direction = "up" | "down" | "left" | "right";

export type Box = { left: number; top: number; right: number; bottom: number };

/** Being off to the side counts for this much more than being further along. */
const SIDEWAYS_WEIGHT = 3;
/** Settles ties between equally near boxes in favour of the better lined up. */
const ALIGNMENT_WEIGHT = 0.1;

/**
 * Which box you'd expect to land on when pressing a direction: the nearest one
 * that way, strongly preferring those in line with where you are.
 */
export function nextInDirection<T extends { box: Box }>(
  from: Box,
  candidates: T[],
  direction: Direction
): T | null {
  let best: T | null = null;
  let bestScore = Infinity;
  for (let candidate of candidates) {
    let { ahead, sideways, misalignment } = offset(
      from,
      candidate.box,
      direction
    );
    if (ahead === null) continue;
    let score =
      ahead + sideways * SIDEWAYS_WEIGHT + misalignment * ALIGNMENT_WEIGHT;
    if (score < bestScore) {
      best = candidate;
      bestScore = score;
    }
  }
  return best;
}

function offset(from: Box, to: Box, direction: Direction) {
  let isVertical = direction === "up" || direction === "down";
  let sideways = isVertical
    ? gap(from.left, from.right, to.left, to.right)
    : gap(from.top, from.bottom, to.top, to.bottom);
  let misalignment = Math.abs(
    isVertical
      ? center(from.left, from.right) - center(to.left, to.right)
      : center(from.top, from.bottom) - center(to.top, to.bottom)
  );

  let moved = {
    up: center(from.top, from.bottom) - center(to.top, to.bottom),
    down: center(to.top, to.bottom) - center(from.top, from.bottom),
    left: center(from.left, from.right) - center(to.left, to.right),
    right: center(to.left, to.right) - center(from.left, from.right),
  }[direction];
  // Must sit clear of us that way; a neighbour in the same row isn't "down"
  let clearance = {
    up: from.top - to.bottom,
    down: to.top - from.bottom,
    left: from.left - to.right,
    right: to.left - from.right,
  }[direction];
  // Left and right stay in their row: the end of a shelf is the end.
  let isOtherRow = !isVertical && sideways > 0;
  // a few pixels of overlap is a border or a shadow, not a shared row
  if (moved <= 0 || clearance < -8 || isOtherRow) {
    return { ahead: null, sideways, misalignment };
  }
  return { ahead: Math.max(0, clearance), sideways, misalignment };
}

let center = (start: number, end: number) => (start + end) / 2;

/** Distance between two spans on one axis; 0 when they overlap. */
function gap(aStart: number, aEnd: number, bStart: number, bEnd: number) {
  return Math.max(0, bStart - aEnd, aStart - bEnd);
}
