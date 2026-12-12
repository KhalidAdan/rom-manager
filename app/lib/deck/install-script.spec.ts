import { describe, expect, it } from "vitest";
import { installScript, publicAddress } from "./install-script";

function aRequest(url: string, headers: Record<string, string> = {}) {
  return new Request(url, { headers });
}

describe("the address put in the installer", () => {
  it("is the one in the settings, when there is one", () => {
    expect(
      publicAddress(
        aRequest("http://127.0.0.1:5173/deck"),
        "https://games.home.ts.net/"
      )
    ).toBe("https://games.home.ts.net");
  });

  it("is https when a proxy in front took that part off", () => {
    let request = aRequest("http://games.home.ts.net/deck", {
      "X-Forwarded-Proto": "https",
    });

    expect(publicAddress(request, undefined)).toBe("https://games.home.ts.net");
  });

  it.each([
    "http://games';reboot;'/deck",
    "http://$(reboot)/deck",
    "http://`reboot`/deck",
  ])("is never something a shell would run: %s", (url) => {
    // not every one of these is a URL at all, hence no real Request
    let request = { url, headers: new Headers() } as Request;

    expect(publicAddress(request, undefined)).toBeNull();
  });

  it("replaces every placeholder", () => {
    let script = installScript("https://games.home.ts.net");

    expect(script).toContain("SERVER='https://games.home.ts.net'");
    expect(script).not.toContain("__SERVER__");
  });
});
