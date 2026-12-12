import { formatDateTime } from "@/lib/utils";
import { formatDistanceToNow } from "date-fns";

/** "2 hours ago". Server and browser may disagree by a moment, or a timezone. */
export function TimeAgo({ date }: { date: string }) {
  return (
    <time dateTime={date} title={formatDateTime(date)} suppressHydrationWarning>
      {formatDistanceToNow(new Date(date), { addSuffix: true })}
    </time>
  );
}
