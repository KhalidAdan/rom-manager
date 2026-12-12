import { requireApiUser } from "@/lib/auth/auth.server";
import { prisma } from "@/lib/prisma.server";
import type { Loan } from "@/lib/saves/types";
import { LoaderFunctionArgs } from "react-router";

/** What this person has out, so their devices can put back what they don't. */
export async function loader({ request }: LoaderFunctionArgs) {
  let user = await requireApiUser(request);
  let vouchers = await prisma.borrowVoucher.findMany({
    where: { userId: user.id, returnedAt: null, expiresAt: { gt: new Date() } },
    select: { gameId: true, expiresAt: true },
  });
  let loans: Loan[] = vouchers.map(({ gameId, expiresAt }) => ({
    gameId,
    expiresAt: expiresAt.toISOString(),
  }));
  return Response.json(loans);
}
