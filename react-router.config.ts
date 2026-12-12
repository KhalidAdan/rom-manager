import type { Config } from "@react-router/dev/config";
import "dotenv/config";

// Forms are only accepted from the address the server believes it's at. Behind
// Tailscale Serve it believes http, because https ends there, and would refuse
// every one. Read when the app is built: rebuild after changing APP_URL.
let appUrl = process.env.APP_URL;

export default {
  ssr: true,
  // Every route up front. Looking them up one by one needs a server, which
  // the offline page doesn't have.
  routeDiscovery: { mode: "initial" },
  allowedActionOrigins: appUrl ? [new URL(appUrl).host] : [],
} satisfies Config;
