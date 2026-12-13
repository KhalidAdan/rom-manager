const MB = 1024 * 1024;

/**
 * What one game can keep. GBA flash tops out at 128KB and SNES well under, but
 * a PSP's memory stick can have a few MB of one game's saves.
 */
export let maxSramBytes = (core: string) => (core === "ppsspp" ? 16 * MB : MB);
/** States are ~0.5-1MB raw, and a PSP's is 40MB. */
export let maxStateBytes = (core: string) =>
  core === "ppsspp" ? 64 * MB : 16 * MB;
export const MAX_RTC_BYTES = 4 * 1024;
export const MAX_SCREENSHOT_BYTES = 2 * 1024 * 1024;
/** Whole upload, compressed, including the screenshot. */
export const MAX_PUSH_BYTES = 48 * MB;
