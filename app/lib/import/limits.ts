/** A PSP disc holds 1.8 GB. */
export const MAX_DISC_BYTES = 2 * 1000 * 1000 * 1000;
/**
 * A disc travels in pieces, both ways. Small enough to send again without
 * minding, big enough not to crawl.
 */
export const PIECE_BYTES = 16 * 1024 * 1024;
