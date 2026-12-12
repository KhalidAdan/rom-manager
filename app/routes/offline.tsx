import { OfflineGames } from "@/components/organisms/offline-games";

/**
 * Games kept on this device. The service worker saves this page and shows it
 * when the server can't be reached, so it must not have a loader: there would
 * be nobody to answer it.
 */
export default function Offline() {
  return <OfflineGames />;
}
