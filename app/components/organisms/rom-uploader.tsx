import { Button } from "@/components/atoms/button";
import { Input } from "@/components/atoms/input";
import { Label } from "@/components/atoms/label";
import { Progress } from "@/components/atoms/progress";
import {
  createRomApi,
  pickRoms,
  uploadRoms,
  type UploadProgress,
  type UploadResult,
} from "@/lib/import/upload-roms";
import { SYSTEMS } from "@/lib/systems";
import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router";

declare module "react" {
  interface InputHTMLAttributes<T> extends HTMLAttributes<T> {
    webkitdirectory?: string;
  }
}

let games = (count: number) => (count === 1 ? "1 game" : `${count} games`);
let megabytes = (bytes: number) =>
  `${(bytes / 1e6).toFixed(bytes < 1e7 ? 1 : 0)} MB`;
const SYSTEM_NAMES = new Intl.ListFormat("en").format(
  SYSTEMS.map(({ title }) => title)
);
let sizeOf = (files: File[]) => files.reduce((sum, { size }) => sum + size, 0);

/**
 * Choose a folder of ROMs and watch it go up. Once the server has them all,
 * /processing-status takes over.
 */
export function RomUploader() {
  let navigate = useNavigate();
  let [roms, setRoms] = useState<File[] | null>(null);
  let [otherFiles, setOtherFiles] = useState(0);
  let [progress, setProgress] = useState<UploadProgress | null>(null);
  let [result, setResult] = useState<UploadResult | null>(null);
  let [problem, setProblem] = useState<string | null>(null);
  let [isUploading, setIsUploading] = useState(false);

  // Leaving the page stops the upload. What went up already is kept.
  let leaving = useRef<AbortController | null>(null);
  useEffect(() => {
    let controller = new AbortController();
    leaving.current = controller;
    return () => controller.abort();
  }, []);

  async function look(input: HTMLInputElement) {
    let files = input.files ?? [];
    setRoms(null);
    setResult(null);
    setProblem(null);
    let roms = await pickRoms(files);
    if (input.files !== files) return; // another folder has been chosen since
    setRoms(roms);
    setOtherFiles(files.length - roms.length);
  }

  async function upload(files: File[]) {
    let signal = leaving.current?.signal;
    setIsUploading(true);
    setResult(null);
    setProblem(null);
    try {
      let result = await uploadRoms(files, createRomApi(), setProgress, signal);
      if (result.isWaiting && result.failed.length === 0) {
        await navigate("/processing-status");
        return;
      }
      setResult(result);
    } catch (error) {
      if (signal?.aborted) return;
      console.error(error);
      setProblem("Couldn't reach the server. Nothing was uploaded.");
    }
    setProgress(null);
    setIsUploading(false);
  }

  if (isUploading) {
    let percent = progress?.bytesTotal
      ? (progress.bytesSent / progress.bytesTotal) * 100
      : 0;
    return (
      <div className="grid gap-3">
        <Progress value={percent} aria-label="Upload" />
        {progress ? (
          <div className="grid gap-1 text-sm">
            <p className="flex justify-between gap-4 tabular-nums">
              <span>
                Uploading {progress.done + 1} of {games(progress.total)}
              </span>
              <span className="text-muted-foreground">
                {megabytes(progress.bytesSent)} of{" "}
                {megabytes(progress.bytesTotal)}
              </span>
            </p>
            <p className="truncate text-muted-foreground">
              {progress.fileName}
            </p>
          </div>
        ) : (
          <p className="text-sm">Checking what's already here…</p>
        )}
        <p className="text-sm">Keep this page open until they're all up.</p>
      </div>
    );
  }

  return (
    <div className="grid gap-4">
      <div className="grid gap-2">
        <Label htmlFor="rom-folder">Your ROM folder</Label>
        <Input
          id="rom-folder"
          type="file"
          webkitdirectory=""
          multiple
          onChange={(event) => void look(event.currentTarget)}
        />
        <p className="text-sm text-muted-foreground">
          {SYSTEM_NAMES} games are found wherever they are inside it. Ones
          you've already added are skipped, unless the file was renamed.
        </p>
      </div>

      <div role="status" className="grid gap-3 text-sm empty:hidden">
        {problem && <p>{problem}</p>}
        {roms?.length === 0 && (
          <p>
            Nothing in that folder can be played here. Only {SYSTEM_NAMES} games
            can.
          </p>
        )}
        {roms && roms.length > 0 && otherFiles > 0 && !result && (
          <p>
            {otherFiles === 1
              ? "1 other file in there can't be played here, so it's left out."
              : `${otherFiles} other files in there can't be played here, so they're left out.`}
          </p>
        )}
        {result && result.failed.length === 0 && (
          <p>
            {result.alreadyHere === 1
              ? "That game is already in your library."
              : `All ${result.alreadyHere} games are already in your library.`}
          </p>
        )}
        {result && result.failed.length > 0 && (
          <>
            <p>
              {games(result.failed.length)} didn't upload
              {result.uploaded > 0 && `. The other ${result.uploaded} did`}:
            </p>
            <ul className="max-h-40 list-disc overflow-y-auto pl-5">
              {result.failed.map((file) => (
                <li key={file.webkitRelativePath || file.name}>{file.name}</li>
              ))}
            </ul>
          </>
        )}
      </div>

      {result && result.failed.length > 0 ? (
        <div className="flex flex-wrap gap-3">
          <Button onClick={() => void upload(result.failed)}>Try again</Button>
          {result.isWaiting && (
            <Button
              variant="outline"
              onClick={() => void navigate("/processing-status")}
            >
              Carry on without them
            </Button>
          )}
        </div>
      ) : (
        <Button
          disabled={!roms?.length || result !== null}
          onClick={() => roms && void upload(roms)}
        >
          {roms?.length
            ? `Add ${games(roms.length)} (${megabytes(sizeOf(roms))})`
            : "Add games"}
        </Button>
      )}
    </div>
  );
}
