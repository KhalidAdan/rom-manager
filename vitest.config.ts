import { defineConfig } from "vitest/config";

// For one of them, pass its file with --config. Choosing it with --project
// works too, but leaves the other half started, and takes 10 seconds to exit.
export default defineConfig({
  test: {
    projects: ["./vitest.server.config.ts", "./vitest.browser.config.ts"],
  },
});
