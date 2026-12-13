import type { Device } from "../device";
import { gzip } from "./codec";
import type { LocalSave } from "./local-store";
import type {
  HeartbeatResult,
  Loan,
  PushResult,
  RevisionSummary,
  SaveManifest,
  SessionResult,
} from "./types";

/** Couldn't reach the server. Worth trying again later. */
export class OfflineError extends Error {}

/** The server said no. Trying the same thing again won't help. */
export class RejectedError extends Error {
  constructor(
    public status: number,
    message: string
  ) {
    super(message);
  }
}

export interface CloudApi {
  manifest(gameId: number): Promise<SaveManifest>;
  push(save: LocalSave, options?: { closing?: boolean }): Promise<PushResult>;
  download(revision: RevisionSummary): Promise<{
    data: Uint8Array<ArrayBuffer>;
    rtc: Uint8Array<ArrayBuffer> | null;
  }>;
  restore(revisionId: number): Promise<RevisionSummary>;
  dismiss(revisionId: number): Promise<void>;
  startSession(gameId: number): Promise<SessionResult>;
  heartbeat(
    gameId: number,
    sessionId: string,
    playing: boolean
  ): Promise<HeartbeatResult>;
  endSession(gameId: number, sessionId: string): Promise<void>;
  /** Borrow for long enough to take it somewhere without a connection. */
  takeOffline(gameId: number): Promise<{ expiresAt: string }>;
  /** Every game this person currently has out. */
  loans(): Promise<Loan[]>;
}

// Browsers cap keepalive bodies at 64KB; leave room for the form around it.
const KEEPALIVE_BYTES = 60 * 1024;
const TIMEOUT_MS = 20_000;
/** What even a poor connection manages. A PSP snapshot can be 20MB. */
const SLOW_BYTES_PER_MS = 250;

type SendInit = RequestInit & {
  /** Bytes going either way, when there are enough to need longer. */
  size?: number;
};
type Fetch = (url: string, init: RequestInit) => Promise<Response>;

async function send(
  fetch: Fetch,
  url: string,
  { size = 0, ...init }: SendInit
) {
  let response: Response;
  let patience = TIMEOUT_MS + Math.ceil(size / SLOW_BYTES_PER_MS);
  try {
    response = await fetch(url, {
      credentials: "same-origin",
      signal: init.keepalive ? undefined : AbortSignal.timeout(patience),
      ...init,
    });
  } catch (error) {
    throw new OfflineError(String(error));
  }
  if (response.ok) return response;
  // A proxy or a restarting container answers with these; the save is fine,
  // the server just isn't there right now.
  if (response.status >= 500) {
    throw new OfflineError(`Server answered ${response.status}`);
  }
  let body = (await response.json().catch(() => null)) as {
    error?: string;
  } | null;
  throw new RejectedError(
    response.status,
    body?.error ?? `Request failed (${response.status})`
  );
}

function form(fields: Record<string, string>) {
  return { method: "POST", body: new URLSearchParams(fields) };
}

export function createCloudApi(
  device: Device,
  fetch: Fetch = (url, init) => window.fetch(url, init)
): CloudApi {
  let request = (url: string, init: SendInit = {}) =>
    send(fetch, url, init);
  let identity = { deviceId: device.id, deviceName: device.name };
  let bytes = async (url: string, size?: number) =>
    new Uint8Array(await (await request(url, { size })).arrayBuffer());

  return {
    async manifest(gameId) {
      return await (await request(`/api/games/${gameId}/saves`)).json();
    },

    async push(save, { closing = false } = {}) {
      let compressed = await gzip(save.data);
      let body = new FormData();
      let fields = {
        kind: save.kind,
        slot: String(save.slot),
        baseId: save.baseId === null ? "" : String(save.baseId),
        hash: save.hash,
        core: save.core,
        sramHash: save.sramHash ?? "",
        writerId: save.writerId,
        capturedAt: save.capturedAt,
        ...identity,
      };
      for (let [name, value] of Object.entries(fields)) body.set(name, value);
      body.set("data", new Blob([compressed]), "data.gz");
      if (save.rtc) body.set("rtc", new Blob([save.rtc]), "rtc");

      let size = compressed.byteLength;
      let shot = save.screenshot;
      if (shot && !(closing && size + shot.byteLength > KEEPALIVE_BYTES)) {
        body.set("screenshot", new Blob([shot]), "screenshot.png");
        size += shot.byteLength;
      }

      let response = await request(`/api/games/${save.gameId}/saves`, {
        method: "POST",
        body,
        size,
        // lets the upload outlive the page, when it's small enough to
        keepalive: closing && size <= KEEPALIVE_BYTES,
      });
      return await response.json();
    },

    async download(revision) {
      let [data, rtc] = await Promise.all([
        bytes(`/api/saves/${revision.id}`, revision.size),
        revision.hasRtc ? bytes(`/api/saves/${revision.id}?part=rtc`) : null,
      ]);
      return { data, rtc };
    },

    async restore(revisionId) {
      let response = await request(
        `/api/saves/${revisionId}`,
        form({ intent: "restore", ...identity })
      );
      return ((await response.json()) as { head: RevisionSummary }).head;
    },

    async dismiss(revisionId) {
      await request(`/api/saves/${revisionId}`, form({ intent: "dismiss" }));
    },

    async startSession(gameId) {
      let response = await request(
        `/api/games/${gameId}/session`,
        form({ intent: "start", ...identity })
      );
      return await response.json();
    },

    async heartbeat(gameId, sessionId, playing) {
      let response = await request(
        `/api/games/${gameId}/session`,
        form({ intent: "beat", sessionId, playing: String(playing) })
      );
      return await response.json();
    },

    async endSession(gameId, sessionId) {
      await request(`/api/games/${gameId}/session`, {
        ...form({ intent: "end", sessionId }),
        keepalive: true,
      });
    },

    async takeOffline(gameId) {
      let response = await request(
        `/api/games/${gameId}/session`,
        form({ intent: "take-offline" })
      );
      return await response.json();
    },

    async loans() {
      return await (await request("/api/loans")).json();
    },
  };
}
