import { reactRouter } from "@react-router/dev/vite";
import { playwright } from "@vitest/browser-playwright";
import path from "path";
import tsconfigPaths from "vite-tsconfig-paths";
import { defineConfig } from "vitest/config";
import { commands, fakeRomServer } from "./app/test/browser/rom-server";

// Pages in a real browser. In a file of its own because React Router's plugin
// insists on one. The plugin takes the server's half out of a route, as it does
// for a build, so a test can show the page itself.
export default defineConfig({
  plugins: [fakeRomServer(), reactRouter(), tsconfigPaths()],
  resolve: { alias: { "@": path.resolve(__dirname, "./app") } },
  // Found part way through a run, these would reload the page under a test
  optimizeDeps: {
    entries: ["app/routes/**/*.tsx", "!app/routes/**/*.server.*"],
    include: ["react/jsx-dev-runtime", "vitest-browser-react"],
  },
  test: {
    name: "browser",
    include: ["app/**/*.browser.spec.tsx"],
    setupFiles: ["app/test/browser/setup.ts"],
    // They share one fake server, and reset it
    fileParallelism: false,
    expect: { poll: { timeout: 5_000 } },
    browser: {
      enabled: true,
      headless: true,
      // The Chrome that's installed, so there's no other browser to download
      provider: playwright({ launchOptions: { channel: "chrome" } }),
      instances: [{ browser: "chromium" }],
      screenshotFailures: false,
      commands,
    },
  },
});
