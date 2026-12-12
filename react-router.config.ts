import type { Config } from "@react-router/dev/config";
export default {
  ssr: true,
  // Every route up front. Looking them up one by one needs a server, which
  // the offline page doesn't have.
  routeDiscovery: { mode: "initial" },
} satisfies Config;
