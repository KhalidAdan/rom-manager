import { Alert, AlertDescription, AlertTitle } from "@/components/atoms/alert";
import { Badge } from "@/components/atoms/badge";
import { Button, buttonVariants } from "@/components/atoms/button";
import { Input } from "@/components/atoms/input";
import { Label } from "@/components/atoms/label";
import { TimeAgo } from "@/components/atoms/time-ago";
import { PageHeader } from "@/components/molecules/page-header";
import { SavePicture } from "@/components/player/save-picture";
import { requireVerifiedUser } from "@/lib/auth/auth.server";
import { ErrorFactory } from "@/lib/errors/factory";
import { prisma } from "@/lib/prisma.server";
import { isBlank } from "@/lib/saves/codec";
import { unpackStick } from "@/lib/player/memory-stick";
import { maxSramBytes } from "@/lib/saves/limits";
import {
  AUTO_STATE_SLOT,
  REVISION_STATUS,
  type RevisionSummary,
  type SaveKind,
} from "@/lib/saves/types";
import { findSystem } from "@/lib/systems";
import { formatBytes } from "@/lib/utils";
import {
  dismissConflict,
  getSaveHistory,
  importBatterySave,
  restoreRevision,
} from "@/queries/saves/saves";
import {
  ActionFunctionArgs,
  data,
  Form,
  Link,
  LoaderFunctionArgs,
  useActionData,
  useLoaderData,
  useNavigation,
} from "react-router";
import { z } from "zod";

async function findGame(id: string | undefined) {
  let game = await prisma.game.findUnique({
    where: { id: Number(id) || 0 },
    select: { id: true, title: true, system: { select: { title: true } } },
  });
  if (!game) throw data("No such game", { status: 404 });
  return game;
}

export async function loader({ request, params }: LoaderFunctionArgs) {
  let user = await requireVerifiedUser(request);
  let game = await findGame(params.id);
  return {
    game: { id: game.id, title: game.title, system: game.system.title },
    lines: await getSaveHistory(user.id, game.id),
  };
}

let SaveAction = z.discriminatedUnion("intent", [
  z.object({
    intent: z.literal("restore"),
    revisionId: z.coerce.number().int().positive(),
  }),
  z.object({
    intent: z.literal("keep-current"),
    revisionId: z.coerce.number().int().positive(),
  }),
  z.object({ intent: z.literal("import"), file: z.instanceof(File) }),
]);

export async function action({ request, params }: ActionFunctionArgs) {
  let user = await requireVerifiedUser(request);
  let game = await findGame(params.id);
  let core = findSystem(game.system.title)?.core ?? "unknown";
  let refuse = (error: string, status = 400) =>
    data({ message: null, error }, { status });

  // room for the file plus the form around it
  if (Number(request.headers.get("Content-Length")) > maxSramBytes(core) + 10_000) {
    return refuse("That file is too big to be a battery save.", 413);
  }
  let parsed = SaveAction.safeParse(
    Object.fromEntries(await request.formData())
  );
  if (!parsed.success) return refuse("Unknown action");
  let input = parsed.data;

  try {
    switch (input.intent) {
      case "restore":
        await restoreRevision(user.id, input.revisionId, {
          deviceId: "history",
          deviceName: "Save history",
        });
        return { error: null, message: "Restored. Every device loads it next." };
      case "keep-current":
        await dismissConflict(user.id, input.revisionId);
        return { error: null, message: "Kept. The other one is in the history." };
      case "import": {
        let bytes = new Uint8Array(await input.file.arrayBuffer());
        if (bytes.byteLength > maxSramBytes(core)) {
          return refuse("That file is too big to be a battery save.", 413);
        }
        if (bytes.byteLength === 0 || isBlank(bytes)) {
          return refuse("There is no save in that file.");
        }
        if (core === "ppsspp" && !isStick(bytes)) {
          return refuse("That isn't a PSP save downloaded from here.");
        }
        await importBatterySave({
          userId: user.id,
          gameId: game.id,
          core,
          data: bytes,
        });
        return { error: null, message: "Imported. Every device loads it next." };
      }
    }
  } catch (error) {
    if (ErrorFactory.isApplicationError(error)) {
      return refuse(error.message, error.status);
    }
    throw error;
  }
}

function isStick(bytes: Uint8Array<ArrayBuffer>) {
  try {
    return unpackStick(bytes).length > 0;
  } catch {
    return false;
  }
}

function nameOf(kind: SaveKind, slot: number) {
  if (kind === "SRAM") return "In-game saves";
  return slot === AUTO_STATE_SLOT ? "Where you left off" : `Slot ${slot}`;
}

export default function SaveHistory() {
  let { game, lines } = useLoaderData<typeof loader>();
  let result = useActionData<typeof action>();
  let hasSaves = lines.some((line) => line.revisions.length > 0);

  return (
    <main className="mx-auto min-h-full max-w-6xl px-4 py-10 sm:px-8">
      <PageHeader title={game.title}>
        <Link
          to={`/play/${game.system}/${game.id}`}
          data-pad-start
          className={buttonVariants()}
        >
          Play
        </Link>
      </PageHeader>

      <div role="status">
        {result?.message && <p className="mb-6">{result.message}</p>}
      </div>
      {result?.error && (
        <Alert variant="destructive" className="mb-6">
          <AlertTitle>That didn&apos;t work</AlertTitle>
          <AlertDescription>{result.error}</AlertDescription>
        </Alert>
      )}

      <div className="grid gap-12">
        {!hasSaves && (
          <p className="text-muted-foreground">
            No saves yet. They show up here by themselves as you play.
          </p>
        )}
        {lines
          .filter((line) => line.revisions.length > 0)
          .map(({ kind, slot, headId, revisions }) => (
            <section key={`${kind}-${slot}`} aria-label={nameOf(kind, slot)}>
              <h2 className="mb-4 text-xl font-semibold">
                {nameOf(kind, slot)}
              </h2>
              <ol className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
                {revisions.map((revision) => (
                  <li key={revision.id}>
                    <RevisionCard
                      revision={revision}
                      isCurrent={revision.id === headId}
                    />
                  </li>
                ))}
              </ol>
            </section>
          ))}
        <ImportSave isFromStick={findSystem(game.system)?.core === "ppsspp"} />
      </div>
    </main>
  );
}

type RevisionCardProps = { revision: RevisionSummary; isCurrent: boolean };

function RevisionCard({ revision, isCurrent }: RevisionCardProps) {
  let { id, deviceName, capturedAt, size, hasRtc, hasScreenshot } = revision;
  let isWaiting = revision.status === REVISION_STATUS.CONFLICT;
  return (
    <div className="grid gap-3 rounded-xl bg-white/5 p-3">
      <SavePicture
        revisionId={hasScreenshot ? id : null}
        alt={`The game as saved on ${deviceName}`}
      />
      <div className="text-sm">
        <div className="flex flex-wrap items-center gap-2 font-medium">
          {deviceName}
          {isCurrent && <Badge>Current</Badge>}
          {isWaiting && <Badge variant="destructive">Choose</Badge>}
        </div>
        <p className="text-muted-foreground">
          <TimeAgo date={capturedAt} />, {formatBytes(size)}
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        {!isCurrent && (
          <RevisionButton intent="restore" revisionId={id}>
            {isWaiting ? "Use this one" : "Restore"}
          </RevisionButton>
        )}
        {isWaiting && (
          <RevisionButton intent="keep-current" revisionId={id}>
            Keep current
          </RevisionButton>
        )}
        <a
          href={`/api/saves/${id}?download`}
          className={buttonVariants({ variant: "ghost", size: "sm" })}
        >
          Download
        </a>
        {hasRtc && (
          <a
            href={`/api/saves/${id}?part=rtc&download`}
            className={buttonVariants({ variant: "ghost", size: "sm" })}
          >
            Clock
          </a>
        )}
      </div>
    </div>
  );
}

type RevisionButtonProps = {
  intent: "restore" | "keep-current";
  revisionId: number;
  children: React.ReactNode;
};

function RevisionButton({ intent, revisionId, children }: RevisionButtonProps) {
  let isBusy = useNavigation().state !== "idle";
  return (
    <Form method="POST" preventScrollReset>
      <input type="hidden" name="revisionId" value={revisionId} />
      <Button
        type="submit"
        size="sm"
        variant="secondary"
        name="intent"
        value={intent}
        disabled={isBusy}
      >
        {children}
      </Button>
    </Form>
  );
}

function ImportSave({ isFromStick }: { isFromStick: boolean }) {
  return (
    <section aria-labelledby="import-title" className="grid max-w-xl gap-3">
      <h2 id="import-title" className="text-xl font-semibold">
        Bring in a save
      </h2>
      <p className="text-sm text-muted-foreground">
        {isFromStick
          ? "A .zip of a PSP save downloaded from this page."
          : "A .srm or .sav file from RetroArch, another emulator or a cartridge reader."}{" "}
        The save you have now stays in the history.
      </p>
      <Form
        method="POST"
        encType="multipart/form-data"
        className="flex flex-wrap items-end gap-3"
      >
        <input type="hidden" name="intent" value="import" />
        <div className="grid gap-2">
          <Label htmlFor="save-file">Save file</Label>
          <Input
            id="save-file"
            name="file"
            type="file"
            accept={isFromStick ? ".zip" : ".srm,.sav"}
            required
          />
        </div>
        <Button type="submit" variant="secondary">
          Import
        </Button>
      </Form>
    </section>
  );
}
