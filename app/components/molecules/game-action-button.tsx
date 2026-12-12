import { getGameDetailsData } from "@/lib/game-library";
import { isActiveBorrow as borrowCheck } from "@/lib/utils";
import { action } from "@/routes/details.$system.$id";
import { System } from "@/generated/prisma/client";
import type { SafeUser } from "@/lib/auth/safe-user";
import { useFetcher } from "react-router";
import { Button } from "../atoms/button";
import { BorrowDialog } from "./borrow-dialog";
import { PlayControls } from "./play-controls";

interface GameActionButtonProps {
  borrowVoucher:
    | Awaited<ReturnType<typeof getGameDetailsData>>["borrowVoucher"]
    | null;
  user: SafeUser;
  id: number;
  system: System;
  title: string;
}

export function GameActionButton({
  borrowVoucher,
  user,
  id,
  system,
  title,
}: GameActionButtonProps) {
  let activeBorrowVoucher = borrowVoucher && borrowCheck(borrowVoucher);
  let borrowFetcher = useFetcher<typeof action>({ key: "borrow-game" });

  let hasBorrowError = borrowFetcher.data && "error" in borrowFetcher.data;

  if (!activeBorrowVoucher && !hasBorrowError) {
    return <BorrowDialog id={id} title={title} fetcher={borrowFetcher} />;
  }

  let isMyBorrow = borrowVoucher?.user.id === user.id;

  if (isMyBorrow) {
    return (
      <div className="flex gap-4">
        <PlayControls id={id} system={system} />
      </div>
    );
  }

  return <Button disabled>Not Available</Button>;
}
