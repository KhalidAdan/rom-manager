import { invariant } from "@epic-web/invariant";
import argon2 from "argon2";
import { FormStrategy } from "remix-auth-form";
import { z } from "zod";
import { prisma } from "../prisma.server";
import { clearRateLimit, clientAddress, hitRateLimit } from "./rate-limit.server";
import type { SafeUser } from "./safe-user";

export let UserRoles = {
  ADMIN: 1,
  MODERATOR: 2,
  VIEWER: 3,
};

const FIFTEEN_MINUTES = 15 * 60 * 1000;
const ONE_HOUR = 60 * 60 * 1000;

export class TooManyAttemptsError extends Error {
  constructor(public retryAfterSeconds: number) {
    super(
      `Too many attempts. Try again in ${Math.ceil(retryAfterSeconds / 60)} minutes.`
    );
  }
}

function enforce(key: string, options: { limit: number; windowMs: number }) {
  let retryAfter = hitRateLimit(key, options);
  if (retryAfter !== null) throw new TooManyAttemptsError(retryAfter);
}

let formStrategy = new FormStrategy<SafeUser>(async ({ form, request }) => {
  let email = form.get("email");
  let password = form.get("password");

  invariant(typeof email === "string", "username must be a string");
  invariant(email.length > 0, "username must not be empty");

  invariant(typeof password === "string", "password must be a string");
  invariant(password.length > 0, "password must not be empty");

  let loginKey = `login:${email.toLowerCase()}`;
  enforce(loginKey, { limit: 10, windowMs: FIFTEEN_MINUTES });

  let user = await prisma.user.findUnique({
    where: {
      email: email,
    },
  });

  if (!user) {
    enforce(`signup:${clientAddress(request)}`, {
      limit: 5,
      windowMs: ONE_HOUR,
    });
    let hashedPassword = await argon2.hash(password);

    // Only the very first account is an admin. (This used to check for a
    // settings row, which made everyone who signed up before onboarding
    // finished an admin.)
    let isFirstUser = (await prisma.user.count()) === 0;
    return await prisma.user.create({
      omit: { password: true },
      data: {
        email: email,
        password: hashedPassword,
        roleId: isFirstUser ? UserRoles.ADMIN : UserRoles.VIEWER,
      },
    });
  }

  let { password: passwordHash, ...safeUser } = user;
  let isValid = await argon2.verify(passwordHash, password);
  if (!isValid) {
    throw new Error("Invalid credentials");
  }
  clearRateLimit(loginKey);
  return safeUser;
});

export let Provider = z.literal("form");

export let providers = { form: formStrategy };
