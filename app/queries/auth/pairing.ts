import { makePairingCode } from "@/lib/auth/pairing-code";
import { prisma } from "@/lib/prisma.server";
import { createHash, randomBytes } from "node:crypto";

const PAIRING_MS = 10 * 60 * 1000;

let hashOf = (secret: string) =>
  createHash("sha256").update(secret).digest("hex");

/**
 * Signing in a device that has no keyboard to speak of. The device shows a
 * short code and keeps a long secret. Someone already signed in approves the
 * code, and only whoever holds the secret can collect the sign-in.
 */
export async function startPairing(deviceName: string) {
  let now = new Date();
  await prisma.devicePairing.deleteMany({ where: { expiresAt: { lt: now } } });

  let secret = randomBytes(32).toString("base64url");
  let pairing = await prisma.devicePairing.create({
    data: {
      code: makePairingCode(),
      secretHash: hashOf(secret),
      deviceName,
      expiresAt: new Date(now.getTime() + PAIRING_MS),
    },
  });
  return { code: pairing.code, secret };
}

let isOpen = () => ({ userId: null, expiresAt: { gt: new Date() } });

/** The device waiting on this code, to show before anyone says yes to it. */
export async function findWaitingDevice(code: string) {
  return await prisma.devicePairing.findFirst({
    where: { code, ...isOpen() },
    select: { code: true, deviceName: true },
  });
}

/** Answers whether there was still something to approve. */
export async function approvePairing(code: string, userId: number) {
  let { count } = await prisma.devicePairing.updateMany({
    where: { code, ...isOpen() },
    data: { userId },
  });
  return count === 1;
}

export type PairingClaim =
  | { status: "waiting" }
  | { status: "expired" }
  | { status: "approved"; userId: number; deviceName: string };

/** The waiting device asking "is it me yet?". Says yes exactly once. */
export async function claimPairing(secret: string): Promise<PairingClaim> {
  let now = new Date();
  let pairing = await prisma.devicePairing.findUnique({
    where: { secretHash: hashOf(secret) },
  });
  if (!pairing || pairing.claimedAt || pairing.expiresAt <= now) {
    return { status: "expired" };
  }
  let { id, userId, deviceName } = pairing;
  if (userId === null) return { status: "waiting" };

  let { count } = await prisma.devicePairing.updateMany({
    where: { id, claimedAt: null },
    data: { claimedAt: now },
  });
  return count === 1
    ? { status: "approved", userId, deviceName }
    : { status: "expired" };
}

export async function listPairedDevices(userId: number) {
  return await prisma.session.findMany({
    where: {
      userId,
      deviceName: { not: null },
      expires: { gt: new Date() },
    },
    select: { id: true, deviceName: true },
    orderBy: { id: "desc" },
  });
}

export async function signOutDevice(userId: number, sessionId: number) {
  await prisma.session.deleteMany({ where: { id: sessionId, userId } });
}
