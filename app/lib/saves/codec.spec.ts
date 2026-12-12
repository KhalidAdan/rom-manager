import { describe, expect, it } from "vitest";
import { gunzip, gzip, isBlank, sha256, TooLargeError } from "./codec";

let bytes = (...values: number[]) => Uint8Array.from(values);

describe("gzip and gunzip", () => {
  it("returns exactly the bytes that went in", async () => {
    let save = crypto.getRandomValues(new Uint8Array(65536));
    expect(await gunzip(await gzip(save), 65536)).toEqual(save);
  });

  it("refuses a small upload that unpacks past the limit", async () => {
    let bomb = await gzip(new Uint8Array(5 * 1024 * 1024));
    await expect(gunzip(bomb, 1024 * 1024)).rejects.toBeInstanceOf(
      TooLargeError
    );
  });
});

describe("sha256", () => {
  it("matches the published test vector", async () => {
    expect(await sha256(new TextEncoder().encode("abc"))).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
    );
  });
});

describe("isBlank", () => {
  it.each([
    ["erased flash", bytes(0xff, 0xff, 0xff), true],
    ["zeroed ram", bytes(0, 0, 0), true],
    ["nothing at all", bytes(), true],
    ["one byte of progress", bytes(0xff, 0xff, 0x01), false],
    ["a uniform pattern that is not erased memory", bytes(7, 7, 7), false],
  ])("recognises %s", (_description, data, expected) => {
    expect(isBlank(data)).toBe(expected);
  });
});
