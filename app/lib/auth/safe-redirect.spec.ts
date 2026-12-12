import { describe, expect, it } from "vitest";
import { safeRedirect } from "./safe-redirect";

describe("safeRedirect", () => {
  it("follows a path on this site, query string included", () => {
    expect(safeRedirect("/details/GBA/3?from=couch")).toBe(
      "/details/GBA/3?from=couch"
    );
  });

  it.each([
    ["another site", "https://evil.example"],
    ["a protocol-relative URL", "//evil.example"],
    ["a backslash URL", "/\\evil.example"],
    ["a script URL", "javascript:alert(1)"],
    ["nothing", null],
  ])("falls back to the library for %s", (_description, target) => {
    expect(safeRedirect(target)).toBe("/explore");
  });
});
