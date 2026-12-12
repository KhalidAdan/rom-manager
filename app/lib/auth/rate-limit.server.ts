import { remember } from "@epic-web/remember";
import { LRUCache } from "lru-cache";

type Bucket = { count: number; resetAt: number };

// In-process is enough: this app is a single container in front of one sqlite
// file. Bounded, so spraying random keys can't grow memory.
let buckets = remember(
  "rateLimitBuckets",
  () => new LRUCache<string, Bucket>({ max: 5000 })
);

/**
 * Count one attempt against `key`. Returns the seconds to wait when the limit
 * has been exceeded, or null when the attempt is allowed.
 */
export function hitRateLimit(
  key: string,
  { limit, windowMs }: { limit: number; windowMs: number },
  now = Date.now()
): number | null {
  let bucket = buckets.get(key);
  if (!bucket || bucket.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    return null;
  }
  bucket.count += 1;
  return bucket.count > limit
    ? Math.ceil((bucket.resetAt - now) / 1000)
    : null;
}

export function clearRateLimit(key: string) {
  buckets.delete(key);
}

/** Best-effort caller identity; only trustworthy behind your own proxy. */
export function clientAddress(request: Request) {
  return (
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "direct"
  );
}
