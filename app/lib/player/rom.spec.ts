import { OfflineError } from "@/lib/saves/cloud-api";
import { afterEach, expect, it, vi } from "vitest";
import { downloadRom } from "./rom";
import type { PlayableGame } from "./types";

const PIECE = 1000;
let disc = crypto.getRandomValues(new Uint8Array(2500));
let aGame = (id: number) =>
  ({ id, title: "Lumines", system: "PSP", core: "ppsspp" }) as PlayableGame;

/** A server that hands out `disc` a piece at a time, and can lose its way. */
function aServer() {
  let asked: string[] = [];
  let server = { asked, isDown: false, drops: 0 };
  vi.stubGlobal("fetch", async (url: string, { headers }: RequestInit) => {
    let { Range: range, "If-None-Match": eTag } = headers as Record<
      string,
      string
    >;
    asked.push(range);
    if (server.isDown) throw new TypeError("no connection");
    if (eTag === '"disc"') return new Response(null, { status: 304 });
    let start = Number(range.match(/\d+/)![0]);
    if (start > 0 && server.drops-- > 0) throw new TypeError("connection lost");
    return new Response(disc.slice(start, start + PIECE), {
      status: 206,
      headers: {
        ETag: '"disc"',
        "Content-Range": `bytes ${start}-/${disc.length}`,
      },
    });
  });
  return server;
}

/** What a browser keeps between visits, if it has room. */
function aBrowserCache({ isFull = false } = {}) {
  let kept = new Map<string, Response>();
  let cache = {
    keys: async () => [...kept.keys()],
    match: async (url: string) => kept.get(url)?.clone(),
    delete: async (url: string) => kept.delete(url),
    put: async (url: string, response: Response) => {
      let content = await response.arrayBuffer();
      if (isFull)
        throw new DOMException("Quota exceeded", "QuotaExceededError");
      kept.set(url, new Response(content, { headers: response.headers }));
    },
  };
  vi.stubGlobal("caches", { open: async () => cache });
  return kept;
}

let bytesOf = async (blob: Blob) => new Uint8Array(await blob.arrayBuffer());

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("puts a disc together from its pieces, and says how far it is", async () => {
  aBrowserCache();
  aServer();
  let progress: number[][] = [];

  let blob = await downloadRom(aGame(1), (...seen) => progress.push(seen));

  expect(await bytesOf(blob)).toEqual(disc);
  expect(progress).toEqual([
    [1000, 2500],
    [2000, 2500],
    [2500, 2500],
  ]);
});

it("asks again for a piece that got lost, and only that one", async () => {
  aBrowserCache();
  let server = aServer();
  server.drops = 2;
  vi.useFakeTimers({ toFake: ["setTimeout"] });

  let downloading = downloadRom(aGame(1));
  await vi.advanceTimersByTimeAsync(10_000);
  let blob = await downloading;

  expect(await bytesOf(blob)).toEqual(disc);
  expect(server.asked).toEqual(
    [0, 1000, 1000, 1000, 2000].map((start) => `bytes=${start}-`),
  );
});

it("keeps the disc, so the next time only asks whether it may play", async () => {
  aBrowserCache();
  let server = aServer();
  await downloadRom(aGame(1));
  server.asked.length = 0;

  let blob = await downloadRom(aGame(1));

  expect(await bytesOf(blob)).toEqual(disc);
  expect(server.asked).toHaveLength(1);
});

it("keeps the last three", async () => {
  let kept = aBrowserCache();
  aServer();

  for (let id of [1, 2, 3, 4]) await downloadRom(aGame(id));

  expect([...kept.keys()]).toEqual(
    [2, 3, 4].map((id) => `/api/games/${id}/rom`),
  );
});

it("plays a disc it has no room to keep", async () => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  let kept = aBrowserCache({ isFull: true });
  aServer();

  let blob = await downloadRom(aGame(1));

  expect(await bytesOf(blob)).toEqual(disc);
  expect(kept.size).toBe(0);
});

it("says it's offline right away, rather than trying for a while", async () => {
  aBrowserCache();
  let server = aServer();
  server.isDown = true;

  await expect(downloadRom(aGame(1))).rejects.toBeInstanceOf(OfflineError);
  expect(server.asked).toHaveLength(1);
});
