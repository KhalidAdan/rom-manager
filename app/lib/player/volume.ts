const STORAGE_KEY = "romstho-volume";
const DEFAULT_VOLUME = 0.5;

/** One volume for every game, 0 to 1. Muting tonight mutes the next one too. */
export function readVolume(): number {
  try {
    let stored = localStorage.getItem(STORAGE_KEY);
    let volume = stored === null ? NaN : Number(stored);
    return volume >= 0 && volume <= 1 ? volume : DEFAULT_VOLUME;
  } catch {
    return DEFAULT_VOLUME;
  }
}

export function rememberVolume(volume: number) {
  try {
    localStorage.setItem(STORAGE_KEY, String(volume));
  } catch {
    // private window: it lasts as long as this game
  }
}
