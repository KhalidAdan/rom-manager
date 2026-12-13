const TRIES = 4;
const RETRY_MS = 2_000;

/** For one piece of something big: worth a few goes before giving up on it all. */
export async function withTries<T>(
  work: () => Promise<T>,
  isFinal: (error: unknown) => boolean,
): Promise<T> {
  for (let triesLeft = TRIES - 1; ; triesLeft -= 1) {
    try {
      return await work();
    } catch (error) {
      if (triesLeft === 0 || isFinal(error)) throw error;
      await new Promise((resolve) => setTimeout(resolve, RETRY_MS));
    }
  }
}
