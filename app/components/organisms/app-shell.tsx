import { useToast } from "@/hooks/use-toast";
import { useCheckIn } from "@/hooks/use-check-in";
import { useGamepadNavigation } from "@/lib/gamepad/use-gamepad-navigation";
import { rememberViewer } from "@/lib/offline/viewer";
import { useEffect } from "react";
import { useNavigate } from "react-router";

/** What every page gets: controller navigation, and hand-in of offline saves. */
export function AppShell({ viewerId }: { viewerId: number | null }) {
  let navigate = useNavigate();
  let { toast } = useToast();

  useEffect(() => {
    if (viewerId !== null) rememberViewer(viewerId);
  }, [viewerId]);
  useCheckIn(viewerId, ({ uploaded }) => {
    if (uploaded === 0) return;
    toast({
      title: "Your offline saves are in the cloud",
      description: uploaded === 1 ? "1 save uploaded" : `${uploaded} saves uploaded`,
    });
  });
  useGamepadNavigation({ onBack: () => void navigate(-1) });
  useServiceWorker();

  return null;
}

function useServiceWorker() {
  useEffect(() => {
    // Vite's dev server changes files under the same names all the time
    if (!import.meta.env.PROD || !("serviceWorker" in navigator)) return;
    navigator.serviceWorker
      .register("/sw.js")
      .then(() => navigator.serviceWorker.ready)
      .then(({ active }) => active?.postMessage({ type: "refresh-shell" }))
      .catch((error) => console.error("[offline] no service worker:", error));
  }, []);
}
