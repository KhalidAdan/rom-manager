import { aPspDisc } from "@/test/a-psp-disc";
import { expect, it } from "vitest";
import { isPspDisc } from "./psp-disc";

let from = (content: Uint8Array) => async (offset: number, length: number) =>
  content.slice(offset, offset + length);

it("knows a PSP disc by the folder every one of them has", async () => {
  expect(await isPspDisc("Lumines.iso", from(aPspDisc()))).toBe(true);
});

it("isn't fooled by another console's disc", async () => {
  let playStation2 = aPspDisc({ folder: "SYSTEM.CNF" });

  expect(await isPspDisc("Ico.iso", from(playStation2))).toBe(false);
});

it("isn't fooled by something that isn't a disc at all", async () => {
  expect(await isPspDisc("Photos.iso", from(new Uint8Array(90_000)))).toBe(
    false,
  );
  expect(await isPspDisc("Empty.iso", from(new Uint8Array(0)))).toBe(false);
});

it("takes a squeezed disc at its word", async () => {
  let squeezed = new TextEncoder().encode("CISO and then the rest");

  expect(await isPspDisc("Lumines.CSO", from(squeezed))).toBe(true);
  expect(await isPspDisc("Lumines.cso", from(aPspDisc()))).toBe(false);
});
