import { aPspDisc } from "@/test/a-psp-disc";
import {
  pickRoms,
  uploadRoms,
  type RomApi,
  type UploadProgress,
} from "./upload-roms";
import { afterEach, expect, it, vi } from "vitest";

let aFile = (name: string, bytes = 10) => new File(["x".repeat(bytes)], name);

/** A server that has `here`, and can't take the files in `refuses`. */
function aServer({ here = [] as string[], refuses = [] as string[] } = {}) {
  let received: string[] = [];
  let api: RomApi = {
    list: async () => ({ fileNames: here, isWaiting: false }),
    send: async (file, onBytes) => {
      onBytes(file.size / 2);
      if (refuses.includes(file.name)) throw new Error("no");
      onBytes(file.size);
      received.push(file.name);
    },
  };
  return { api, received };
}

afterEach(() => void vi.restoreAllMocks());

it("finds the games in a folder of other things", async () => {
  let files = [
    ...["Golden Sun.GBA", "readme.txt", "Golden Sun.sav", "Tetris.gb"].map(
      (name) => aFile(name)
    ),
    new File([aPspDisc()], "Lumines.iso"),
    new File([aPspDisc({ folder: "SYSTEM.CNF" })], "Ico, for a PS2.iso"),
  ];

  expect((await pickRoms(files)).map(({ name }) => name)).toEqual([
    "Golden Sun.GBA",
    "Tetris.gb",
    "Lumines.iso",
  ]);
});

it("says how much has gone up, of how much", async () => {
  let seen: UploadProgress[] = [];

  await uploadRoms(
    [aFile("One.gba", 10), aFile("Two.gba", 30)],
    aServer().api,
    (progress) => seen.push(progress)
  );

  expect(seen.map(({ fileName, done, bytesSent }) => [fileName, done, bytesSent])).toEqual([
    ["One.gba", 0, 0],
    ["One.gba", 0, 5],
    ["One.gba", 0, 10],
    ["Two.gba", 1, 10],
    ["Two.gba", 1, 25],
    ["Two.gba", 1, 40],
  ]);
  expect(seen.every((p) => p.total === 2 && p.bytesTotal === 40)).toBe(true);
});

it("doesn't send what the server already has", async () => {
  let server = aServer({ here: ["One.gba"] });

  let result = await uploadRoms(
    [aFile("One.gba"), aFile("Two.gba")],
    server.api,
    () => {}
  );

  expect(server.received).toEqual(["Two.gba"]);
  expect(result).toMatchObject({ uploaded: 1, alreadyHere: 1 });
});

it("gives back the ones that failed, and sends the rest", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  let server = aServer({ refuses: ["One.gba"] });

  let result = await uploadRoms(
    [aFile("One.gba"), aFile("Two.gba")],
    server.api,
    () => {}
  );

  expect(server.received).toEqual(["Two.gba"]);
  expect(result.failed.map((file) => file.name)).toEqual(["One.gba"]);
});

it("notices ROMs still waiting from an upload that was cut short", async () => {
  let { api } = aServer({ here: ["One.gba"] });
  api.list = async () => ({ fileNames: ["One.gba"], isWaiting: true });

  let result = await uploadRoms([aFile("One.gba")], api, () => {});

  expect(result).toMatchObject({ uploaded: 0, isWaiting: true });
});

it.each([
  ["part way", "One.gba", ["One.gba"]],
  ["on the last one", "Two.gba", ["One.gba", "Two.gba"]],
])("stops when the page is left %s", async (_, leftDuring, received) => {
  let leaving = new AbortController();
  let server = aServer();

  let uploading = uploadRoms(
    [aFile("One.gba"), aFile("Two.gba")],
    server.api,
    ({ fileName }) => fileName === leftDuring && leaving.abort(),
    leaving.signal
  );

  await expect(uploading).rejects.toThrow();
  expect(server.received).toEqual(received);
});
