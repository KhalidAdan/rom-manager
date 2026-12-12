import { SignInRefused, type Identity } from "@/lib/auth/identity";
import { UserRoles } from "@/lib/auth/providers.server";
import { prisma } from "@/lib/prisma.server";

/** A name nobody claims within this long isn't left for whoever takes it later. */
const EXPECTED_FOR_MS = 14 * 24 * 60 * 60 * 1000;

let notBefore = () => new Date(Date.now() - EXPECTED_FOR_MS);

/**
 * The user a provider's identity is, as of this sign-in.
 *
 * Someone seen before is found by the provider's id for them. Someone new is
 * whoever an admin said to expect under that username, and otherwise a new
 * user. The provider decides who may come in, so they need no approval here.
 */
export async function welcome(identity: Identity, admins: string[] = []) {
  let { provider, subject, displayName } = identity;
  let username = identity.username.toLowerCase();

  return await prisma.$transaction(async (tx) => {
    let known = await tx.userIdentity.findUnique({
      where: { provider_subject: { provider, subject } },
    });
    let expected = known
      ? null
      : await tx.expectedIdentity.findFirst({
          where: { provider, username, createdAt: { gt: notBefore() } },
        });
    let userId = known?.userId ?? expected?.userId;

    if (!userId) {
      // Not linked on the strength of a matching address: people can change
      // theirs at the provider, and would walk off with someone's account.
      // And not quietly given an empty account either, when their saves are
      // sitting in the one they already have.
      if (identity.email) {
        let [taken] = await tx.$queryRaw<{ email: string }[]>`
          SELECT email FROM users WHERE lower(email) = lower(${identity.email})`;
        if (taken) {
          throw new SignInRefused(
            `There's already an account here for ${taken.email}. To keep its saves, whoever runs this server connects the two first: npm run link -- ${taken.email} ${identity.username}`
          );
        }
      }
      let isFirstUser = (await tx.user.count()) === 0;
      let created = await tx.user.create({
        select: { id: true },
        data: {
          email: identity.email ?? `${provider}:${subject}`,
          password: "",
          roleId: isFirstUser ? UserRoles.ADMIN : UserRoles.VIEWER,
        },
      });
      userId = created.id;
    }

    if (!known) {
      await tx.userIdentity.create({ data: { provider, subject, userId } });
    }
    if (expected) {
      await tx.expectedIdentity.deleteMany({ where: { provider, username } });
    }

    let user = await tx.user.findUniqueOrThrow({ where: { id: userId } });
    let isListedAdmin = admins.some(
      (listed) => listed === subject || listed.toLowerCase() === username
    );
    return await tx.user.update({
      where: { id: userId },
      omit: { password: true },
      data: {
        displayName,
        signupVerifiedAt: user.signupVerifiedAt ?? new Date(),
        // being listed only ever gives the role; nothing here takes it away
        ...(isListedAdmin ? { roleId: UserRoles.ADMIN } : {}),
      },
    });
  });
}

/**
 * Say who someone already here will be at a provider, before they first sign
 * in there. False when nobody here has that email.
 */
export async function expectIdentity(
  email: string,
  provider: string,
  username: string
) {
  let [user] = await prisma.$queryRaw<{ id: number | bigint }[]>`
    SELECT id FROM users WHERE lower(email) = lower(${email})`;
  if (!user) return false;

  let key = { provider, username: username.toLowerCase() };
  let expectation = { userId: Number(user.id), createdAt: new Date() };
  await prisma.expectedIdentity.upsert({
    where: { provider_username: key },
    create: { ...key, ...expectation },
    update: expectation,
  });
  return true;
}

/** Everyone here, and who they are or are expected to be at `provider`. */
export async function listIdentities(provider: string) {
  let users = await prisma.user.findMany({
    orderBy: { id: "asc" },
    select: {
      email: true,
      roleId: true,
      identities: { where: { provider } },
      expectedAs: { where: { provider, createdAt: { gt: notBefore() } } },
    },
  });
  return users.map((user) => ({
    email: user.email,
    isAdmin: user.roleId === UserRoles.ADMIN,
    isLinked: user.identities.length > 0,
    expectedAs: user.expectedAs.map((expected) => expected.username),
  }));
}
