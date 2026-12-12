const STORAGE_KEY = "romstho-viewer";

/**
 * Who was last signed in here. Without a server there's nobody to ask, and
 * the games and saves on this device belong to someone in particular.
 */
export function rememberViewer(userId: number) {
  try {
    localStorage.setItem(STORAGE_KEY, String(userId));
  } catch {
    // storage refused: this browser just can't play offline
  }
}

export function forgetViewer() {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // then there was nothing to forget
  }
}

export function rememberedViewer(): number | null {
  try {
    return Number(localStorage.getItem(STORAGE_KEY)) || null;
  } catch {
    return null;
  }
}
