import Onboarding from "@/routes/onboarding";
import { createRoutesStub } from "react-router";
import { expect, it, vi } from "vitest";
import { commands, page } from "vitest/browser";
import { render } from "vitest-browser-react";

async function openOnboarding() {
  let App = createRoutesStub([
    { path: "/onboarding", Component: Onboarding },
    {
      path: "/processing-status",
      Component: () => <h1>The status page</h1>,
    },
  ]);
  await render(<App initialEntries={["/onboarding"]} />);
}

let choose = (files: Record<string, number>) =>
  commands.chooseFolder("Your ROM folder", files);
let button = (name: string | RegExp) => page.getByRole("button", { name });
let uploadBar = () => page.getByRole("progressbar", { name: "Upload" });

it("shows how far an upload has got, then moves on to the import", async () => {
  await commands.resetRomServer({ isHolding: true });
  await openOnboarding();
  await choose({ "GBA/Golden Sun.gba": 10_000, "GBC/Crystal.gbc": 10_000 });
  await button(/Add 2 games/).click();

  await expect.element(page.getByText("Uploading 1 of 2 games")).toBeVisible();
  await expect.element(uploadBar()).toHaveAttribute("aria-valuenow", "50");

  await commands.finishUpload();
  await expect.element(page.getByText("Uploading 2 of 2 games")).toBeVisible();
  await expect.element(uploadBar()).toHaveAttribute("aria-valuenow", "100");

  await commands.finishUpload();
  await expect.element(page.getByText("The status page")).toBeVisible();
});

it("says so when nothing in the folder can be played here", async () => {
  await openOnboarding();

  await choose({ "Metroid Prime.iso": 10, "Wind Waker.rvz": 10 });

  await expect
    .element(page.getByText(/Nothing in that folder can be played here/))
    .toBeVisible();
  await expect.element(button("Add games")).toBeDisabled();
});

it("leaves out files that can't be played here", async () => {
  await openOnboarding();

  await choose({ "Golden Sun.gba": 10, "Metroid Prime.iso": 10 });

  await expect.element(button(/Add 1 game /)).toBeEnabled();
  await expect
    .element(page.getByText(/1 other file in there can't be played here/))
    .toBeVisible();
});

it("says so when every game is in the library already", async () => {
  await commands.resetRomServer({ here: ["Golden Sun.gba"] });
  await openOnboarding();
  await choose({ "Golden Sun.gba": 10 });

  await button(/Add 1 game /).click();

  await expect
    .element(page.getByText("That game is already in your library."))
    .toBeVisible();
  expect(await commands.receivedRoms()).toEqual([]);
});

it("offers to send the ones that failed again", async () => {
  await commands.resetRomServer({ refuses: ["Crystal.gbc"] });
  await openOnboarding();
  await choose({ "Crystal.gbc": 10, "Golden Sun.gba": 10 });
  await button(/Add 2 games/).click();
  await expect
    .element(page.getByRole("listitem").filter({ hasText: "Crystal.gbc" }))
    .toBeVisible();
  vi.mocked(console.error).mockClear();

  await commands.resetRomServer();
  await button("Try again").click();

  await expect.element(page.getByText("The status page")).toBeVisible();
  expect(await commands.receivedRoms()).toEqual(["Crystal.gbc"]);
});
