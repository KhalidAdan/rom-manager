import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  NotAMemoryStickError,
  packStick,
  unpackStick,
  type StickFile,
} from "./memory-stick";

let bytes = (text: string) =>
  new TextEncoder().encode(text) as Uint8Array<ArrayBuffer>;
let aFile = (path: string, content: string): StickFile => ({
  path,
  data: bytes(content),
  changedAt: new Date("2026-12-13T18:26:40Z"),
});
let aSave = () => [
  aFile("ULUS10336S0/PARAM.SFO", "what the save is called"),
  aFile("ULUS10336S0/DATA.BIN", "chapter 4"),
  aFile("ULUS10336S1/DATA.BIN", ""),
];

describe("a PSP game's memory stick", () => {
  it("comes back as it was, with the dates the save list shows", () => {
    let files = unpackStick(packStick(aSave()));

    expect(files).toHaveLength(3);
    expect(files).toEqual(expect.arrayContaining(aSave()));
  });

  it("is the same save however the files happened to be listed", () => {
    expect(packStick(aSave().reverse())).toEqual(packStick(aSave()));
  });

  it("is still the same save after being put on another stick", () => {
    let packed = packStick(aSave());

    expect(packStick(unpackStick(packed))).toEqual(packed);
  });

  it("opens like any other zip", () => {
    let folder = mkdtempSync(path.join(tmpdir(), "stick-"));
    let zip = path.join(folder, "save.zip");
    writeFileSync(zip, packStick(aSave()));

    execFileSync("unzip", ["-q", zip, "-d", folder]);

    let data = readFileSync(path.join(folder, "ULUS10336S0/DATA.BIN"), "utf8");
    expect(data).toBe("chapter 4");
    rmSync(folder, { recursive: true });
  });

  it.each([
    ["something else entirely", bytes("not a zip at all, not even close")],
    ["nothing", bytes("")],
    ["one that was cut short", packStick(aSave()).slice(0, 80)],
    ["a path out of the folder", packStick([aFile("../../etc/passwd", "x")])],
  ])("turns away %s", (_, zip) => {
    expect(() => unpackStick(zip)).toThrow(NotAMemoryStickError);
  });

  it("notices damage", () => {
    let packed = packStick(aSave());
    let place = new TextDecoder("latin1").decode(packed).indexOf("chapter 4");
    packed[place] ^= 1;

    expect(() => unpackStick(packed)).toThrow(NotAMemoryStickError);
  });
});
