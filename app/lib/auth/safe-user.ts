import type { User } from "@/generated/prisma/client";

/** A user as the rest of the app is allowed to see one: no password hash. */
export type SafeUser = Omit<User, "password">;
