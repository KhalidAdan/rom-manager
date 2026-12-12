import { Button } from "@/components/atoms/button";
import { focusOnMount } from "@/lib/focus";
import type { SaveConflict } from "@/lib/saves/save-sync";
import type { RevisionSummary } from "@/lib/saves/types";
import { formatDateTime } from "@/lib/utils";
import { SavePicture } from "./save-picture";

type ConflictDialogProps = {
  title: string;
  conflict: SaveConflict;
  onChoose: (choice: "branch" | "cloud") => void;
};

export function ConflictDialog({
  title,
  conflict,
  onChoose,
}: ConflictDialogProps) {
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="conflict-title"
      className="absolute inset-0 z-20 grid place-items-center overflow-y-auto bg-black p-6 text-white"
    >
      <div className="grid w-full max-w-3xl gap-8">
        <header className="grid gap-2 text-center">
          <h1 id="conflict-title" className="font-serif text-4xl">
            Which save do you want?
          </h1>
          <p className="text-white/70">
            {title} was played in two places that couldn&apos;t reach each
            other. The one you don&apos;t pick stays in your save history.
          </p>
        </header>
        <div className="grid gap-6 sm:grid-cols-2">
          <Choice
            revision={conflict.cloud}
            onChoose={() => onChoose("cloud")}
            isFirst
          />
          <Choice
            revision={conflict.branch}
            onChoose={() => onChoose("branch")}
          />
        </div>
      </div>
    </div>
  );
}

type ChoiceProps = {
  revision: RevisionSummary;
  onChoose: () => void;
  isFirst?: boolean;
};

function Choice({ revision, onChoose, isFirst }: ChoiceProps) {
  let { deviceName, capturedAt, hasScreenshot, id } = revision;
  return (
    <section
      aria-label={`Save from ${deviceName}`}
      className="grid gap-3 rounded-xl bg-white/5 p-4"
    >
      <SavePicture
        revisionId={hasScreenshot ? id : null}
        alt={`Game as saved on ${deviceName}`}
      />
      <p>
        <span className="block text-lg font-medium">{deviceName}</span>
        <span className="text-sm text-white/60">
          {formatDateTime(capturedAt)}
        </span>
      </p>
      <Button
        size="lg"
        ref={isFirst ? focusOnMount : undefined}
        data-pad-start={isFirst || undefined}
        onClick={onChoose}
      >
        Play this one
      </Button>
    </section>
  );
}
