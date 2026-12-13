import type { Prisma } from "@/generated/prisma/client";
import { getArtIndex } from "@/lib/art.server";
import { ErrorCode } from "@/lib/errors/codes";
import { ErrorFactory } from "@/lib/errors/factory";
import { prisma } from "@/lib/prisma.server";
import { gzip, sha256 } from "@/lib/saves/codec";
import { selectPrunable } from "@/lib/saves/retention";
import {
  REVISION_STATUS,
  type PushResult,
  type RevisionStatus,
  type RevisionSummary,
  type SaveKind,
  type SaveManifest,
} from "@/lib/saves/types";

type Bytes = Uint8Array<ArrayBuffer>;
type Tx = Prisma.TransactionClient;

// Everything about a revision except its payloads. Lists must never drag
// megabytes of save states out of sqlite.
const summarySelect = {
  id: true,
  status: true,
  hash: true,
  size: true,
  core: true,
  sramHash: true,
  parentId: true,
  writerId: true,
  deviceId: true,
  deviceName: true,
  capturedAt: true,
  createdAt: true,
  restoredFromId: true,
} satisfies Prisma.SaveRevisionSelect;

type SummaryRow = Prisma.SaveRevisionGetPayload<{
  select: typeof summarySelect;
}>;

async function summarize(tx: Tx, rows: SummaryRow[]) {
  if (rows.length === 0) return [];
  let ids = rows.map((row) => row.id);
  let [withRtc, withScreenshot] = await Promise.all([
    tx.saveRevision.findMany({
      where: { id: { in: ids }, rtc: { not: null } },
      select: { id: true },
    }),
    tx.saveRevision.findMany({
      where: { id: { in: ids }, screenshot: { not: null } },
      select: { id: true },
    }),
  ]);
  let rtcIds = new Set(withRtc.map((row) => row.id));
  let screenshotIds = new Set(withScreenshot.map((row) => row.id));

  return rows.map(
    (row): RevisionSummary => ({
      id: row.id,
      status: row.status as RevisionStatus,
      hash: row.hash,
      size: row.size,
      core: row.core,
      sramHash: row.sramHash,
      deviceId: row.deviceId,
      deviceName: row.deviceName,
      capturedAt: row.capturedAt.toISOString(),
      hasRtc: rtcIds.has(row.id),
      hasScreenshot: screenshotIds.has(row.id),
      restoredFromId: row.restoredFromId,
    })
  );
}

async function summarizeOne(tx: Tx, row: SummaryRow) {
  let [summary] = await summarize(tx, [row]);
  return summary;
}

export type PushInput = {
  userId: number;
  gameId: number;
  kind: SaveKind;
  slot: number;
  /** Revision the device last had in sync, or null if it never had one. */
  baseId: number | null;
  writerId: string;
  data: Bytes;
  rtc: Bytes | null;
  screenshot: Bytes | null;
  core: string;
  sramHash: string | null;
  deviceId: string;
  deviceName: string;
  capturedAt: Date;
};

/**
 * Accept a save from a device.
 *
 * The rule that makes this safe: an upload only replaces the head if it was
 * made from the head. Anything else is stored on its own branch for the player
 * to choose between. No path through here discards bytes.
 */
export async function pushRevision(input: PushInput): Promise<PushResult> {
  let hash = await sha256(input.data);
  let compressed = await gzip(input.data);

  return await prisma.$transaction(async (tx) => {
    let { userId, gameId, kind, slot } = input;
    let save = await tx.save.upsert({
      where: { userId_gameId_kind_slot: { userId, gameId, kind, slot } },
      create: { userId, gameId, kind, slot },
      update: {},
    });

    let append = (status: RevisionStatus, parentId: number | null) =>
      tx.saveRevision.create({
        select: summarySelect,
        data: {
          saveId: save.id,
          status,
          parentId,
          hash,
          size: input.data.byteLength,
          data: compressed,
          rtc: input.rtc,
          screenshot: input.screenshot,
          core: input.core,
          sramHash: input.sramHash,
          writerId: input.writerId,
          deviceId: input.deviceId,
          deviceName: input.deviceName,
          capturedAt: input.capturedAt,
        },
      });

    let commit = async (parentId: number | null): Promise<PushResult> => {
      let revision = await append(REVISION_STATUS.COMMITTED, parentId);
      await tx.save.update({
        where: { id: save.id },
        data: { headId: revision.id },
      });
      await prune(tx, { ...save, kind, headId: revision.id });
      return {
        outcome: "committed",
        head: await summarizeOne(tx, revision),
        branch: null,
      };
    };

    let head = save.headId
      ? await tx.saveRevision.findUnique({
          where: { id: save.headId },
          select: summarySelect,
        })
      : null;

    if (!head) return await commit(null);

    let base = input.baseId
      ? await tx.saveRevision.findFirst({
          where: { id: input.baseId, saveId: save.id },
          select: summarySelect,
        })
      : null;

    if (head.hash === hash) {
      // Both sides ended up in the same place, so any branch is moot.
      if (base?.status === REVISION_STATUS.CONFLICT) {
        await tx.saveRevision.update({
          where: { id: base.id },
          data: { status: REVISION_STATUS.RESOLVED },
        });
      }
      return {
        outcome: "unchanged",
        head: await summarizeOne(tx, head),
        branch: null,
      };
    }

    if (base?.id === head.id) return await commit(head.id);

    // Save states are bookmarks, not progress: newest wins, and the previous
    // few stay in history. Asking "which one?" here would just be noise.
    if (kind === "STATE") return await commit(head.id);

    // Continuing a branch that is already waiting for a decision: move its tip
    // along instead of asking the player about every autosave.
    if (base?.status === REVISION_STATUS.CONFLICT) {
      let branch = base;
      if (base.hash !== hash) {
        branch = await append(REVISION_STATUS.CONFLICT, base.id);
        await tx.saveRevision.update({
          where: { id: base.id },
          data: { status: REVISION_STATUS.RESOLVED },
        });
      }
      return {
        outcome: "conflict",
        head: await summarizeOne(tx, head),
        branch: await summarizeOne(tx, branch),
      };
    }

    // The device may have missed our reply to an earlier upload, in which case
    // the "newer" head is its own work and there is nothing to argue about.
    if (
      await onlyWrittenBy(tx, {
        writerId: input.writerId,
        from: head,
        until: base?.id ?? null,
      })
    ) {
      return await commit(head.id);
    }

    // Old news: this exact save is already in the timeline behind the head.
    let known = await tx.saveRevision.findFirst({
      where: { saveId: save.id, hash, status: REVISION_STATUS.COMMITTED },
      select: { id: true },
    });
    if (known) {
      return {
        outcome: "behind",
        head: await summarizeOne(tx, head),
        branch: null,
      };
    }

    // A retry of an upload that already produced a branch.
    let existing = await tx.saveRevision.findFirst({
      where: { saveId: save.id, hash, status: REVISION_STATUS.CONFLICT },
      select: summarySelect,
    });
    let branch =
      existing ?? (await append(REVISION_STATUS.CONFLICT, base?.id ?? null));
    return {
      outcome: "conflict",
      head: await summarizeOne(tx, head),
      branch: await summarizeOne(tx, branch),
    };
  });
}

/** Walk back from `from` to `until`; was everything on the way `writerId`'s? */
async function onlyWrittenBy(
  tx: Tx,
  {
    writerId,
    from,
    until,
  }: { writerId: string; from: SummaryRow; until: number | null }
) {
  let current: SummaryRow | null = from;
  while (current) {
    if (current.writerId !== writerId) return false;
    if (current.parentId === until) return true;
    if (current.parentId === null) return false;
    current = await tx.saveRevision.findUnique({
      where: { id: current.parentId },
      select: summarySelect,
    });
  }
  return false; // the chain was pruned; let the player decide
}

async function prune(
  tx: Tx,
  save: { id: number; kind: SaveKind; slot: number; headId: number }
) {
  let revisions = await tx.saveRevision.findMany({
    where: { saveId: save.id },
    select: { id: true, status: true, createdAt: true, size: true },
  });
  let ids = selectPrunable(revisions, { ...save, now: new Date() });
  if (ids.length > 0) {
    await tx.saveRevision.deleteMany({ where: { id: { in: ids } } });
  }
}

export async function getSaveManifest(
  userId: number,
  gameId: number
): Promise<SaveManifest> {
  let saves = await prisma.save.findMany({
    where: { userId, gameId },
    orderBy: [{ kind: "asc" }, { slot: "asc" }],
  });

  let lines = await Promise.all(
    saves.map(async (save) => {
      let rows = await prisma.saveRevision.findMany({
        where: {
          saveId: save.id,
          OR: [
            { id: save.headId ?? -1 },
            { status: REVISION_STATUS.CONFLICT },
          ],
        },
        select: summarySelect,
        orderBy: { id: "desc" },
      });
      let summaries = await summarize(prisma, rows);
      return {
        kind: save.kind as SaveKind,
        slot: save.slot,
        head: summaries.find((row) => row.id === save.headId) ?? null,
        conflicts: summaries.filter(
          (row) => row.status === REVISION_STATUS.CONFLICT
        ),
      };
    })
  );
  return { gameId, lines };
}

export async function getSaveHistory(userId: number, gameId: number) {
  let saves = await prisma.save.findMany({
    where: { userId, gameId },
    orderBy: [{ kind: "asc" }, { slot: "asc" }],
    include: {
      revisions: { select: summarySelect, orderBy: { id: "desc" } },
    },
  });
  return await Promise.all(
    saves.map(async (save) => ({
      kind: save.kind as SaveKind,
      slot: save.slot,
      headId: save.headId,
      revisions: await summarize(prisma, save.revisions),
    }))
  );
}

/** Ownership lives in the query, so a guessed id looks the same as a bad one. */
async function findOwnRevision(tx: Tx, userId: number, revisionId: number) {
  let revision = await tx.saveRevision.findFirst({
    where: { id: revisionId, save: { userId } },
    include: {
      save: {
        include: { game: { select: { fileName: true } } },
      },
    },
  });
  if (!revision) {
    throw ErrorFactory.create(ErrorCode.NOT_FOUND, "Save not found");
  }
  return revision;
}

export async function getRevision(userId: number, revisionId: number) {
  return await findOwnRevision(prisma, userId, revisionId);
}

/**
 * Make an old revision (or the losing side of a conflict) current again. Adds
 * a copy on top rather than rewinding, so the save being replaced is itself
 * one click away from coming back.
 */
export async function restoreRevision(
  userId: number,
  revisionId: number,
  device: { deviceId: string; deviceName: string }
): Promise<RevisionSummary> {
  return await prisma.$transaction(async (tx) => {
    let source = await findOwnRevision(tx, userId, revisionId);
    let { save } = source;

    if (source.status === REVISION_STATUS.CONFLICT) {
      await tx.saveRevision.update({
        where: { id: source.id },
        data: { status: REVISION_STATUS.RESOLVED },
      });
    }

    let restored = await tx.saveRevision.create({
      select: summarySelect,
      data: {
        saveId: save.id,
        status: REVISION_STATUS.COMMITTED,
        hash: source.hash,
        size: source.size,
        data: source.data,
        rtc: source.rtc,
        screenshot: source.screenshot,
        core: source.core,
        sramHash: source.sramHash,
        parentId: save.headId,
        // a new writer: no device may mistake this for its own upload
        writerId: crypto.randomUUID(),
        restoredFromId: source.id,
        capturedAt: source.capturedAt,
        ...device,
      },
    });
    await tx.save.update({
      where: { id: save.id },
      data: { headId: restored.id },
    });
    await prune(tx, {
      ...save,
      kind: save.kind as SaveKind,
      headId: restored.id,
    });
    return await summarizeOne(tx, restored);
  });
}

/** Keep the cloud's version. The branch stays in history, just not pending. */
export async function dismissConflict(userId: number, revisionId: number) {
  return await prisma.$transaction(async (tx) => {
    let source = await findOwnRevision(tx, userId, revisionId);
    if (source.status === REVISION_STATUS.CONFLICT) {
      await tx.saveRevision.update({
        where: { id: source.id },
        data: { status: REVISION_STATUS.RESOLVED },
      });
    }
    return source.save;
  });
}

/** One row per game this person has saves for, most recently saved first. */
export async function listSavedGames(userId: number) {
  let [saves, art] = await Promise.all([
    prisma.save.findMany({
      where: { userId },
      select: {
        gameId: true,
        headId: true,
        game: {
          select: { title: true, system: { select: { title: true } } },
        },
        revisions: {
          select: {
            id: true,
            status: true,
            deviceName: true,
            capturedAt: true,
          },
        },
      },
    }),
    getArtIndex(),
  ]);

  let games = new Map<number, SavedGame>();
  for (let { gameId, headId, game, revisions } of saves) {
    let saved = games.get(gameId) ?? {
      id: gameId,
      title: game.title,
      system: game.system.title,
      coverArt: art.get(gameId)?.cover ?? null,
      savedAt: "",
      deviceName: "",
      revisionCount: 0,
      needsDecision: false,
    };
    saved.revisionCount += revisions.length;
    for (let { id, status, deviceName, capturedAt } of revisions) {
      saved.needsDecision ||= status === REVISION_STATUS.CONFLICT;
      if (id === headId && capturedAt.toISOString() > saved.savedAt) {
        saved.savedAt = capturedAt.toISOString();
        saved.deviceName = deviceName;
      }
    }
    games.set(gameId, saved);
  }
  return [...games.values()].sort((a, b) => b.savedAt.localeCompare(a.savedAt));
}

export type SavedGame = {
  id: number;
  title: string;
  system: string;
  coverArt: string | null;
  savedAt: string;
  deviceName: string;
  revisionCount: number;
  needsDecision: boolean;
};

/** Bring in a battery save from another emulator or a cartridge dumper. */
export async function importBatterySave({
  userId,
  gameId,
  core,
  data,
}: {
  userId: number;
  gameId: number;
  core: string;
  data: Bytes;
}) {
  let save = await prisma.save.findUnique({
    where: {
      userId_gameId_kind_slot: { userId, gameId, kind: "SRAM", slot: 0 },
    },
    select: { headId: true },
  });
  // Made from the head as far as anyone can tell: the player is looking at it
  // and chose to replace it. The old one stays in the history.
  return await pushRevision({
    userId,
    gameId,
    kind: "SRAM",
    slot: 0,
    baseId: save?.headId ?? null,
    writerId: crypto.randomUUID(),
    data,
    rtc: null,
    screenshot: null,
    core,
    sramHash: null,
    deviceId: "import",
    deviceName: "Imported file",
    capturedAt: new Date(),
  });
}
