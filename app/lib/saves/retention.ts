import { AUTO_STATE_SLOT, REVISION_STATUS, type SaveKind } from "./types";

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const WEEK = 7 * DAY;

type Prunable = { id: number; status: string; createdAt: Date; size: number };

/** A PSP snapshot is 40MB before zipping, where the others are under 1MB. */
const BIG_STATE_BYTES = 8 * 1024 * 1024;

/** How many of the newest revisions survive no matter how old they get. */
function alwaysKeep(kind: SaveKind, slot: number, size: number) {
  if (kind === "SRAM") return 10;
  if (size > BIG_STATE_BYTES) return 2;
  return slot === AUTO_STATE_SLOT ? 3 : 5;
}

/**
 * Which revisions can go. Battery saves thin out with age: every recent one,
 * then hourly for a day, daily for a month, and weekly forever, so "I
 * overwrote my file last spring" stays recoverable. Save states are bigger and
 * less precious, so those just keep the newest few.
 *
 * The head and undecided conflicts are never candidates.
 */
export function selectPrunable(
  revisions: Prunable[],
  {
    kind,
    slot,
    headId,
    now,
  }: { kind: SaveKind; slot: number; headId: number | null; now: Date }
): number[] {
  let newestFirst = [...revisions].sort(
    (a, b) => b.createdAt.getTime() - a.createdAt.getTime() || b.id - a.id
  );
  let seenBuckets = new Set<string>();

  return newestFirst
    .filter((revision, index) => {
      let age = now.getTime() - revision.createdAt.getTime();
      let time = revision.createdAt.getTime();
      let bucket =
        age < DAY
          ? `h${Math.floor(time / HOUR)}`
          : age < 30 * DAY
            ? `d${Math.floor(time / DAY)}`
            : `w${Math.floor(time / WEEK)}`;
      let isFirstInBucket = !seenBuckets.has(bucket);
      seenBuckets.add(bucket);

      let keep =
        revision.id === headId ||
        revision.status === REVISION_STATUS.CONFLICT ||
        index < alwaysKeep(kind, slot, revision.size) ||
        (kind === "SRAM" && isFirstInBucket);
      return !keep;
    })
    .map((revision) => revision.id);
}
