/** Wire types shared by the browser and the server. No server imports here. */

export const SAVE_KINDS = ["SRAM", "STATE"] as const;
export type SaveKind = (typeof SAVE_KINDS)[number];

export const REVISION_STATUS = {
  /** On the main timeline. */
  COMMITTED: "COMMITTED",
  /** Diverged from the main timeline; someone has to pick. */
  CONFLICT: "CONFLICT",
  /** Was a conflict, has been decided or superseded. Kept as history. */
  RESOLVED: "RESOLVED",
} as const;
export type RevisionStatus =
  (typeof REVISION_STATUS)[keyof typeof REVISION_STATUS];

/** STATE slot 0: captured automatically so any device can pick up mid-level. */
export const AUTO_STATE_SLOT = 0;
export const MANUAL_STATE_SLOTS = [1, 2, 3, 4] as const;

export type RevisionSummary = {
  id: number;
  status: RevisionStatus;
  hash: string;
  size: number;
  core: string;
  sramHash: string | null;
  deviceId: string;
  deviceName: string;
  capturedAt: string;
  hasRtc: boolean;
  hasScreenshot: boolean;
  restoredFromId: number | null;
};

/** What the cloud currently holds for one save line. */
export type SaveLine = {
  kind: SaveKind;
  slot: number;
  head: RevisionSummary | null;
  conflicts: RevisionSummary[];
};

export type SaveManifest = { gameId: number; lines: SaveLine[] };

/**
 * - committed: the upload is now the head
 * - unchanged: the cloud already had exactly this
 * - behind:    the cloud has moved on and already contains this; load the head
 * - conflict:  stored safely on its own branch, waiting for a decision
 */
export type PushOutcome = "committed" | "unchanged" | "behind" | "conflict";

export type PushResult = {
  outcome: PushOutcome;
  head: RevisionSummary;
  /** The stored branch, when outcome is "conflict". */
  branch: RevisionSummary | null;
};

export type SessionResult = {
  sessionId: string;
  /** Set when this start took the game over from another of your devices. */
  takenOverFrom: string | null;
};

export type Loan = { gameId: number; expiresAt: string };

export type HeartbeatResult =
  | { active: true }
  | { active: false; reason: "moved"; deviceName: string | null }
  | { active: false; reason: "revoked" };

export function saveLineOf(
  manifest: SaveManifest | null,
  kind: SaveKind,
  slot: number
): SaveLine | null {
  return (
    manifest?.lines.find((line) => line.kind === kind && line.slot === slot) ??
    null
  );
}
