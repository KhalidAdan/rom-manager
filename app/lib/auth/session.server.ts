// app/services/session.server.ts
import type { User } from "@/generated/prisma/client";
import { createCookieSessionStorage } from "react-router";
import { prisma } from "../prisma.server";
import {
  getSessionExpirationDate,
  SESSION_EXPIRATION_TIME,
  sessionKeyPrefix,
} from "./auth.server";

/** Paired devices (a Deck on the couch) shouldn't need to sign in fortnightly. */
export let DEVICE_SESSION_LIFETIME = 1000 * 60 * 60 * 24 * 180; // 180 days

export let sessionStore = createCookieSessionStorage({
  cookie: {
    name: "_session",
    sameSite: "lax",
    path: "/",
    httpOnly: true,
    secrets: [process.env.SESSION_SECRET],
    secure: process.env.NODE_ENV === "production",
    maxAge: 60 * 60 * 24 * 14,
  },
});

export async function makeSession(
  userId: User["id"],
  { deviceName, lifetime }: { deviceName?: string; lifetime?: number } = {}
) {
  return await prisma.session.create({
    data: {
      expires: getSessionExpirationDate(lifetime),
      userId,
      deviceName,
    },
  });
}

/** Start a session and return the Set-Cookie header that carries it. */
export async function signIn(
  request: Request,
  userId: User["id"],
  options: { deviceName?: string; lifetime?: number } = {}
) {
  let { id } = await makeSession(userId, options);
  let session = await getSession(request.headers.get("Cookie"));
  // Cookies from older versions carried the whole user row, hash included.
  session.unset("user");
  session.set(sessionKeyPrefix, id);
  return await commitSession(session, {
    maxAge: (options.lifetime ?? SESSION_EXPIRATION_TIME) / 1000,
  });
}

/** End the session on the server too, so a copied cookie stops working. */
export async function signOut(request: Request) {
  let session = await getSession(request.headers.get("Cookie"));
  let sessionId = session.get(sessionKeyPrefix);
  if (sessionId) {
    await prisma.session.deleteMany({ where: { id: sessionId } });
  }
  return await destroySession(session);
}

export let { getSession, commitSession, destroySession } = sessionStore;
