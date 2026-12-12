import script from "./install.sh?raw";

/**
 * The address people reach this server by, or null when it can't be trusted.
 * It ends up inside a script someone will run, so nothing but a plain origin
 * gets through, whatever the Host header says.
 */
export function publicAddress(
  request: Request,
  appUrl: string | undefined
): string | null {
  let url: URL;
  try {
    url = new URL(appUrl || request.url);
  } catch {
    return null;
  }
  let scheme = request.headers.get("X-Forwarded-Proto");
  // Tailscale Serve and friends take https off before it gets here
  if (!appUrl && scheme === "https") url.protocol = "https:";
  return /^https?:\/\/[a-z0-9.-]+(:\d{1,5})?$/.test(url.origin)
    ? url.origin
    : null;
}

/**
 * install.sh, knowing where it came from. `server` must come from
 * publicAddress: it goes into a script as it is.
 */
export let installScript = (server: string) =>
  script.replaceAll("__SERVER__", server).replaceAll("\r\n", "\n");
