export type Device = { id: string; name: string };

const STORAGE_KEY = "romstho-device";

function guessName(userAgent: string) {
  let browser = /Edg\//.test(userAgent)
    ? "Edge"
    : /Firefox\//.test(userAgent)
      ? "Firefox"
      : /Chrome\//.test(userAgent)
        ? "Chrome"
        : /Safari\//.test(userAgent)
          ? "Safari"
          : "Browser";
  // iPhone and iPad before Mac: their user agents mention both
  let system = /iPhone/.test(userAgent)
    ? "iPhone"
    : /iPad/.test(userAgent)
      ? "iPad"
      : /Android/.test(userAgent)
        ? "Android"
        : /Windows/.test(userAgent)
          ? "Windows"
          : /Mac OS X/.test(userAgent)
            ? "Mac"
            : /Linux/.test(userAgent)
              ? "Linux"
              : "this device";
  return `${browser} on ${system}`;
}

/**
 * Who this browser is, so saves can say "from your Steam Deck". The Deck
 * launcher names itself through `?device=`, since its browser just says Linux.
 */
export function getDevice(): Device {
  let named = new URLSearchParams(window.location.search).get("device");
  let stored: Device | null = null;
  try {
    stored = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null");
  } catch {
    // unreadable storage: fall through and make a new identity
  }
  let device: Device = {
    id: stored?.id ?? randomId(),
    name: (named || stored?.name || guessName(navigator.userAgent)).slice(0, 64),
  };
  if (device.id !== stored?.id || device.name !== stored?.name) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(device));
    } catch {
      // private windows may refuse; the id then lasts as long as the page
    }
  }
  return device;
}

export function randomId() {
  // randomUUID only exists on https and localhost
  return typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) =>
        byte.toString(16).padStart(2, "0")
      ).join("");
}
