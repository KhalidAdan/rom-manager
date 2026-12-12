import { vi } from "vitest";

const STEP_MS = 100;
const MOST_STEPS = 3_000;

/**
 * Wait for something that needs both pretend time (timers are faked) and real
 * work (sqlite, gzip) to happen. Moves the clock along in small steps, letting
 * real work catch up between them, until `check` stops throwing.
 */
export async function eventually<T>(check: () => T | Promise<T>): Promise<T> {
  for (let step = 0; ; step += 1) {
    try {
      return await check();
    } catch (error) {
      if (step >= MOST_STEPS) throw error;
    }
    await vi.advanceTimersByTimeAsync(STEP_MS);
    // setImmediate is left real: it runs after pending I/O has been handled
    await new Promise((resolve) => setImmediate(resolve));
  }
}
