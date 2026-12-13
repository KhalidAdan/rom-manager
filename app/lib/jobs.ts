import { remember } from "@epic-web/remember";
import { cache } from "./cache/cache.server";
import { withRetry } from "./errors/helpers";
import { prettifyROMTitles, type Rom } from "./fs.server";
import {
  fetchGameMetadata,
  getIGDBAccessToken,
  type GameMetaData,
  type NoGameMetadata,
} from "./igdb.server";
import { prisma } from "./prisma.server";

/**
 * Adding games. An uploaded ROM waits in `metadata_job` until its art and
 * details have been looked up, then becomes a game. One at a time, in the
 * background: nobody has to keep a page open for it.
 *
 * A job is PENDING, then PROCESSING, then COMPLETED or FAILED. A COMPLETED job
 * with an `error` was added, but IGDB had nothing under its name.
 */
const NOTHING_FOUND = "Nothing found under this name";

const IGDB_RATE_LIMIT_PAUSE_MS = 250;

// How long after the last ROM arrives to start without being asked. Long
// enough that a folder sent over a slow connection is still one import.
const UNASKED_START_MS = 60_000;

// Only one import may run at a time: two would both pick up the same waiting
// ROMs and add each game twice.
let current = remember("import", () => ({
  isRunning: false,
  /** Why the last one stopped before it could look anything up. */
  problem: null as string | null,
  /** Jobs from here on belong to the import being shown. */
  firstJobId: null as number | null,
  unaskedStart: undefined as NodeJS.Timeout | undefined,
}));

export type ImportStatus = {
  isRunning: boolean;
  problem: string | null;
  total: number;
  added: number;
  /** The game being looked up right now. */
  lookingUp: string | null;
  failed: { title: string; reason: string }[];
  /** Added, but with no art or details. */
  withoutDetails: string[];
};

/**
 * Keep an uploaded ROM until it's looked up. /processing-status starts on them
 * as soon as it opens. If it never does, they're started on here: nobody's
 * games should depend on a page having opened.
 */
export async function queueRom(rom: Rom) {
  await prisma.metadataJob.create({
    data: {
      title: rom.title,
      fileName: rom.fileName,
      file: rom.file,
      systemTitle: rom.system.title,
      systemExtension: rom.system.extension,
      status: "PENDING",
    },
  });
  startSoonUnasked();
}

/** The same for a game on disc, whose file is in the discs folder already. */
export async function queueDisc({
  fileName,
  disc,
  system,
}: {
  fileName: string;
  disc: string;
  system: Rom["system"];
}) {
  await prisma.metadataJob.create({
    data: {
      title: prettifyROMTitles(fileName),
      fileName,
      file: new Uint8Array(),
      disc,
      systemTitle: system.title,
      systemExtension: system.extension,
      status: "PENDING",
    },
  });
  startSoonUnasked();
}

function startSoonUnasked() {
  clearTimeout(current.unaskedStart);
  current.unaskedStart = setTimeout(startUnasked, UNASKED_START_MS);
  current.unaskedStart.unref();
}

/** For when nobody is waiting on an answer, so a failure is only logged. */
export function startUnasked() {
  startImport().catch((error) =>
    console.error("Couldn't start on the waiting ROMs:", error)
  );
}

/** File names already in the library or on their way into it. */
export async function listRomFileNames() {
  let [games, jobs] = await Promise.all([
    prisma.game.findMany({ select: { fileName: true } }),
    prisma.metadataJob.findMany({
      where: { status: { in: ["PENDING", "PROCESSING"] } },
      select: { fileName: true },
    }),
  ]);
  return [...new Set([...games, ...jobs].map(({ fileName }) => fileName))];
}

export async function hasWaitingRoms() {
  return (
    (await prisma.metadataJob.count({
      where: { status: { in: ["PENDING", "PROCESSING"] } },
    })) > 0
  );
}

/** Null when nothing has been imported since the server started. */
export async function importStatus(): Promise<ImportStatus | null> {
  if (current.firstJobId === null) return null;
  // Never select `file` here: each one is a whole ROM
  let jobs = await prisma.metadataJob.findMany({
    where: { id: { gte: current.firstJobId } },
    select: { title: true, status: true, error: true },
    orderBy: { id: "asc" },
  });
  let completed = jobs.filter((job) => job.status === "COMPLETED");
  return {
    isRunning: current.isRunning,
    problem: current.problem,
    total: jobs.length,
    added: completed.length,
    lookingUp:
      jobs.find((job) => job.status === "PROCESSING")?.title ?? null,
    failed: jobs
      .filter((job) => job.status === "FAILED")
      .map(({ title, error }) => ({ title, reason: error ?? "Unknown" })),
    withoutDetails: completed
      .filter((job) => job.error !== null)
      .map((job) => job.title),
  };
}

/**
 * Start on the waiting ROMs, unless an import is already on them. Returns once
 * it's under way, not once it's done: `importStatus` says how it's going.
 */
export async function startImport({ isRetry = false } = {}) {
  if (current.isRunning) return;
  current.isRunning = true;
  try {
    // Left like this by a server that stopped halfway through one
    await prisma.metadataJob.updateMany({
      where: { status: "PROCESSING" },
      data: { status: "PENDING" },
    });
    let first = await nextWaiting({ id: true });
    if (!first) {
      current.isRunning = false;
      return;
    }
    // A retry is still the same import, with the ones that worked counted in
    if (!isRetry || current.firstJobId === null) current.firstJobId = first.id;
    current.problem = null;
  } catch (error) {
    current.isRunning = false;
    throw error;
  }
  void run();
}

/** Put the ones that failed back in the queue, and start again. */
export async function retryImport() {
  if (current.isRunning) return;
  if (current.firstJobId !== null) {
    await prisma.metadataJob.updateMany({
      where: { id: { gte: current.firstJobId }, status: "FAILED" },
      data: { status: "PENDING", error: null },
    });
  }
  await startImport({ isRetry: true });
}

async function run() {
  try {
    // Before touching any job, so wrong credentials leave them all waiting
    // instead of failing every one.
    let accessToken: string;
    try {
      accessToken = await getIGDBAccessToken();
    } catch {
      current.problem =
        "Twitch wouldn't let the server sign in, so it can't look games up. Check TWITCH_CLIENT_ID and TWITCH_SECRET.";
      return;
    }

    for (;;) {
      let job = await nextWaiting({
        id: true,
        title: true,
        fileName: true,
        file: true,
        disc: true,
        systemTitle: true,
        systemExtension: true,
      });
      if (!job) break;
      await addGame(job, accessToken);
      await new Promise((done) => setTimeout(done, IGDB_RATE_LIMIT_PAUSE_MS));
    }

    await prisma.settings.upsert({
      where: { id: 1 },
      update: { onboardingComplete: new Date() },
      create: { id: 1, onboardingComplete: new Date() },
    });
  } catch (error) {
    console.error("Import stopped:", error);
    current.problem =
      "Something went wrong on the server. The games that aren't in yet are still waiting.";
  } finally {
    current.isRunning = false;
  }
}

function nextWaiting<Select extends Record<string, true>>(select: Select) {
  return prisma.metadataJob.findFirst({
    where: { status: "PENDING" },
    orderBy: { id: "asc" },
    select,
  });
}

type WaitingRom = {
  id: number;
  title: string;
  fileName: string;
  file: Uint8Array<ArrayBuffer>;
  disc: string | null;
  systemTitle: string;
  systemExtension: string;
};

async function addGame(job: WaitingRom, accessToken: string) {
  await prisma.metadataJob.update({
    where: { id: job.id },
    data: { status: "PROCESSING" },
  });

  try {
    let metadata = await lookUp(job.title, job.systemTitle, accessToken);
    // Both or neither, or a restart in between would add the game again
    await prisma.$transaction([
      prisma.game.create({
        data: {
          ...detailsFrom(metadata),
          title: metadata.title ?? job.title,
          fileName: job.fileName,
          file: job.disc ? null : job.file,
          disc: job.disc,
          system: {
            connectOrCreate: {
              where: { title: job.systemTitle },
              create: { title: job.systemTitle, extension: job.systemExtension },
            },
          },
        },
      }),
      prisma.metadataJob.update({
        where: { id: job.id },
        data: {
          status: "COMPLETED",
          error: metadata.id === undefined ? NOTHING_FOUND : null,
          // The game has the ROM now. Keeping it here too doubles the database.
          file: new Uint8Array(),
        },
      }),
    ]);
    cache.clear();
  } catch (error) {
    console.error(`Couldn't add ${job.title}:`, error);
    await prisma.metadataJob.update({
      where: { id: job.id },
      data: {
        status: "FAILED",
        error: error instanceof Error ? error.message : String(error),
      },
    });
  }
}

export async function lookUp(
  title: string,
  system: string,
  accessToken: string
) {
  return await withRetry(
    () =>
      fetchGameMetadata(
        process.env.TWITCH_CLIENT_ID!,
        accessToken,
        title,
        system
      ),
    {
      maxAttempts: 3,
      backoffMs: 1000,
      shouldRetry: ({ message }) =>
        /\(429\)|network|timeout|fetch failed/i.test(message),
    }
  );
}

/** What IGDB said about a game, as the database keeps it. */
export function detailsFrom(metadata: GameMetaData | NoGameMetadata) {
  return {
    releaseDate: metadata.releaseDate ?? 0,
    rating:
      metadata.total_rating === undefined
        ? undefined
        : Math.round(metadata.total_rating),
    summary: metadata.summary ?? "",
    coverArt: metadata.coverArt as Uint8Array<ArrayBuffer> | undefined,
    backgroundImage: metadata.backgroundImage as
      | Uint8Array<ArrayBuffer>
      | undefined,
    gameGenres: metadata.genres && {
      create: metadata.genres.map(({ name }) => ({
        genre: { connectOrCreate: { where: { name }, create: { name } } },
      })),
    },
  };
}
