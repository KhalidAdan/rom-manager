import type { ServerRoms } from "@/lib/import/upload-roms";
import { remember } from "@epic-web/remember";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import type { IncomingMessage } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import type { Plugin } from "vite";
import type { BrowserCommand } from "vitest/node";

type Settings = {
  /** File names already in the library. */
  here?: string[];
  /** File names it fails to save. */
  refuses?: string[];
  /** Answer an upload only once the test calls finishUpload(). */
  isHolding?: boolean;
};

// Remembered, because Vitest loads this file twice: once for the server and
// once for the commands. They have to mean the same one.
let roms = remember("fake-rom-server", () => ({
  settings: {} as Settings,
  received: [] as string[],
  finished: 0,
  waiting: [] as (() => void)[],
}));

/**
 * Stands in for /api/roms. A real server rather than a mocked request, because
 * the browser only says how an upload is going when there really is one.
 */
export function fakeRomServer(): Plugin {
  return {
    name: "fake-rom-server",
    configureServer(server) {
      server.middlewares.use("/api/roms", async (request, response) => {
        response.setHeader("Content-Type", "application/json");
        if (request.method === "GET") {
          let answer: ServerRoms = {
            fileNames: roms.settings.here ?? [],
            isWaiting: false,
          };
          response.end(JSON.stringify(answer));
          return;
        }
        let fileName = await readFileName(request);
        await untilFinished();
        if (roms.settings.refuses?.includes(fileName)) {
          response.statusCode = 500;
        } else {
          roms.received.push(fileName);
          response.statusCode = 201;
        }
        response.end("{}");
      });
    },
  };
}

/** From a chosen folder, the browser sends the path within it as the name. */
async function readFileName(request: IncomingMessage) {
  let chunks: Buffer[] = [];
  for await (let chunk of request) chunks.push(chunk);
  let form = Buffer.concat(chunks).toString("latin1");
  return path.basename(/filename="([^"]*)"/.exec(form)?.[1] ?? "");
}

async function untilFinished() {
  if (!roms.settings.isHolding) return;
  if (roms.finished > 0) roms.finished -= 1;
  else await new Promise<void>((resolve) => roms.waiting.push(resolve));
}

/** What a test can ask for from the browser, through `commands`. */
export const commands = {
  resetRomServer: (async (_, settings = {}) => {
    roms.waiting.forEach((resolve) => resolve());
    Object.assign(roms, { settings, received: [], finished: 0, waiting: [] });
  }) satisfies BrowserCommand<[settings?: Settings]>,

  /** Lets one held upload finish, whether or not it has arrived yet. */
  finishUpload: (async () => {
    let resolve = roms.waiting.shift();
    if (resolve) resolve();
    else roms.finished += 1;
  }) satisfies BrowserCommand<[]>,

  receivedRoms: (async () => roms.received) satisfies BrowserCommand<[]>,

  /** Makes a real folder of these files, by size, and chooses it. */
  chooseFolder: (async ({ iframe }, label, files) => {
    let folder = await mkdtemp(path.join(tmpdir(), "roms-"));
    for (let [name, bytes] of Object.entries(files)) {
      let file = path.join(folder, name);
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(file, new Uint8Array(bytes));
    }
    await iframe.getByLabel(label).setInputFiles(folder);
  }) satisfies BrowserCommand<[label: string, files: Record<string, number>]>,
};

type Commands = typeof commands;

declare module "vitest/browser" {
  interface BrowserCommands {
    resetRomServer(settings?: Settings): ReturnType<Commands["resetRomServer"]>;
    finishUpload(): ReturnType<Commands["finishUpload"]>;
    receivedRoms(): ReturnType<Commands["receivedRoms"]>;
    chooseFolder(
      label: string,
      files: Record<string, number>
    ): ReturnType<Commands["chooseFolder"]>;
  }
}
