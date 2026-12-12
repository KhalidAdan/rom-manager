import "@/tailwind.css";
import { afterEach, beforeEach, expect, vi } from "vitest";
import { commands } from "vitest/browser";

// React Router's plugin looks for this, which the app's own page would set
Object.assign(window, { __vite_plugin_react_preamble_installed__: true });

// As root.tsx has it: the app is always dark, so its colours are too
document.documentElement.classList.add("dark");

beforeEach(async () => {
  vi.spyOn(console, "error");
  await commands.resetRomServer();
});

// React only logs what it can live with, such as HTML the browser will
// rearrange. A test that means something to go wrong calls mockClear().
afterEach(() => {
  expect(console.error).not.toHaveBeenCalled();
});
