import type { SyncStatus } from "@/lib/saves/save-sync";
import { cn } from "@/lib/utils";
import {
  CloudAlert,
  CloudCheck,
  CloudOff,
  CloudUpload,
  GitBranch,
  type LucideIcon,
} from "lucide-react";

let STATUS: Record<
  SyncStatus,
  { icon: LucideIcon; text: string; needsAttention?: boolean }
> = {
  synced: { icon: CloudCheck, text: "Saved to the cloud" },
  saving: { icon: CloudUpload, text: "Saving to the cloud" },
  offline: {
    icon: CloudOff,
    text: "Offline. Saved on this device",
    needsAttention: true,
  },
  conflict: {
    icon: GitBranch,
    text: "Another device saved too. You'll choose next time you play",
    needsAttention: true,
  },
  "signed-out": {
    icon: CloudAlert,
    text: "Signed out. Saved on this device only",
    needsAttention: true,
  },
  error: {
    icon: CloudAlert,
    text: "Couldn't reach the cloud. Saved on this device",
    needsAttention: true,
  },
};

type SyncBadgeProps = {
  status: SyncStatus;
  /** Stay out of the way unless something needs the player to know. */
  quiet?: boolean;
  className?: string;
};

export function SyncBadge({ status, quiet, className }: SyncBadgeProps) {
  let { icon: Icon, text, needsAttention } = STATUS[status];
  if (quiet && !needsAttention) return null;
  return (
    <p
      role="status"
      className={cn(
        "inline-flex items-center gap-2 text-sm",
        needsAttention ? "text-amber-300" : "text-white/70",
        className
      )}
    >
      <Icon size={16} aria-hidden />
      {text}
    </p>
  );
}
