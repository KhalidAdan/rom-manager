import { describe, expect, it } from "vitest";
import { readSignInConfig } from "./sign-in.server";

let complete = {
  SIGN_IN: "pocket-id",
  APP_URL: "https://games.example.test/",
  POCKET_ID_URL: "https://id.example.test",
  POCKET_ID_CLIENT_ID: "client",
  POCKET_ID_CLIENT_SECRET: "secret",
};

describe("readSignInConfig", () => {
  it("keeps its own accounts unless told otherwise", () => {
    expect(readSignInConfig({})).toEqual({ with: "accounts" });
  });

  it("reads a whole Pocket ID setup", () => {
    expect(
      readSignInConfig({ ...complete, ADMINS: "ann, bea" })
    ).toMatchObject({
      with: "pocket-id",
      appUrl: "https://games.example.test",
      admins: ["ann", "bea"],
    });
  });

  it.each([
    "APP_URL",
    "POCKET_ID_URL",
    "POCKET_ID_CLIENT_ID",
    "POCKET_ID_CLIENT_SECRET",
  ])("refuses to start without %s", (missing) => {
    expect(() =>
      readSignInConfig({ ...complete, [missing]: undefined })
    ).toThrow(missing);
  });

  it("refuses to start with a way of signing in it doesn't know", () => {
    expect(() => readSignInConfig({ SIGN_IN: "pocketid" })).toThrow(
      /"accounts" or "pocket-id"/
    );
  });
});
