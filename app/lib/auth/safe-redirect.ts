const DEFAULT_REDIRECT = "/explore";

/**
 * Only ever send someone to a path on this site after signing in. Rejects
 * absolute and protocol-relative URLs, including the backslash spelling that
 * browsers normalise to "//".
 */
export function safeRedirect(
  to: FormDataEntryValue | string | null | undefined,
  fallback = DEFAULT_REDIRECT
) {
  if (typeof to !== "string" || !/^\/(?![/\\])/.test(to)) return fallback;
  return to;
}
