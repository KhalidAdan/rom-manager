import path from "path";
import tsconfigPaths from "vite-tsconfig-paths";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [tsconfigPaths()],
  resolve: { alias: { "@": path.resolve(__dirname, "./app") } },
  test: {
    name: "server",
    environment: "node",
    globals: true,
    include: ["**/*.spec.{js,jsx,ts,tsx}"],
    exclude: ["node_modules", "build", ".react-router", "**/*.browser.spec.*"],
  },
});
