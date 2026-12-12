import { getDevice } from "@/lib/device";
import { createOfflineShelf } from "@/lib/offline/shelf";
import { checkIn } from "@/lib/offline/take-offline";
import { createCloudApi } from "@/lib/saves/cloud-api";
import { createIndexedDbSaveStore } from "@/lib/saves/local-store";
import { useEffect, useRef } from "react";

/**
 * Hands in saves made offline whenever the app opens, comes back to the
 * front, or regains its connection, so nobody has to open each game again.
 */
export function useCheckIn(
  userId: number | null,
  onDone?: (result: { uploaded: number; remaining: number }) => void
) {
  let latest = useRef(onDone);
  useEffect(() => {
    latest.current = onDone;
  });

  useEffect(() => {
    if (userId === null) return;
    let isBusy = false;
    async function run(userId: number) {
      if (isBusy || document.hidden || !navigator.onLine) return;
      isBusy = true;
      try {
        let result = await checkIn({
          userId,
          cloud: createCloudApi(getDevice()),
          store: createIndexedDbSaveStore(),
          shelf: createOfflineShelf(),
        });
        latest.current?.(result);
      } catch (error) {
        console.error("[offline] couldn't check in:", error);
      } finally {
        isBusy = false;
      }
    }
    let check = () => void run(userId);
    check();
    window.addEventListener("online", check);
    document.addEventListener("visibilitychange", check);
    return () => {
      window.removeEventListener("online", check);
      document.removeEventListener("visibilitychange", check);
    };
  }, [userId]);
}
