// GBA flash tops out at 128KB, SNES well under; states are ~0.5-1MB raw.
export const MAX_SRAM_BYTES = 1024 * 1024;
export const MAX_STATE_BYTES = 16 * 1024 * 1024;
export const MAX_RTC_BYTES = 4 * 1024;
export const MAX_SCREENSHOT_BYTES = 2 * 1024 * 1024;
/** Whole upload, compressed, including the screenshot. */
export const MAX_PUSH_BYTES = 12 * 1024 * 1024;
