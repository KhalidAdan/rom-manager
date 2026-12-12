import type { ImportStatus } from "@/lib/jobs";
import ProcessingStatus from "@/routes/processing-status";
import { createRoutesStub } from "react-router";
import { expect, it } from "vitest";
import { page } from "vitest/browser";
import { render } from "vitest-browser-react";

const RUNNING: ImportStatus = {
  isRunning: true,
  problem: null,
  total: 4,
  added: 1,
  lookingUp: "Golden Sun",
  failed: [],
  withoutDetails: [],
};

/** Opens the page on a server whose import stands as given. */
async function openStatusPage(status: ImportStatus) {
  let server = { status, retries: 0 };
  let App = createRoutesStub([
    {
      path: "/processing-status",
      Component: ProcessingStatus,
      HydrateFallback: () => null,
      loader: () => server.status,
      action: () => {
        server.retries += 1;
        return null;
      },
    },
  ]);
  await render(<App initialEntries={["/processing-status"]} />);
  return server;
}

let title = (name: string) => page.getByRole("status").getByText(name);
let bar = () => page.getByRole("progressbar", { name: "Games added" });

it("follows the import by itself until it's done", async () => {
  let server = await openStatusPage(RUNNING);
  await expect.element(title("Adding your games")).toBeVisible();
  await expect.element(page.getByText("1 of 4")).toBeVisible();
  await expect.element(bar()).toHaveAttribute("aria-valuenow", "25");

  server.status = { ...RUNNING, isRunning: false, added: 4, lookingUp: null };

  await expect.element(title("4 games added"), { timeout: 5_000 }).toBeVisible();
});

it("lets you leave while it's running", async () => {
  await openStatusPage(RUNNING);

  await expect
    .element(page.getByRole("link", { name: "Go to your library" }))
    .toHaveAttribute("href", "/explore");
});

it("says what failed and why, and tries again when asked", async () => {
  let server = await openStatusPage({
    ...RUNNING,
    isRunning: false,
    added: 3,
    failed: [{ title: "Golden Sun", reason: "IGDB couldn't answer (500)" }],
  });
  await expect
    .element(page.getByText("Golden Sun: IGDB couldn't answer (500)"))
    .toBeVisible();

  await page.getByRole("button", { name: "Try again" }).click();

  await expect.poll(() => server.retries).toBe(1);
});

it("says which games nothing was found for", async () => {
  await openStatusPage({
    ...RUNNING,
    isRunning: false,
    added: 4,
    withoutDetails: ["My Own Hack"],
  });

  await expect
    .element(page.getByRole("listitem").filter({ hasText: "My Own Hack" }))
    .toBeVisible();
});

it("explains a problem that stopped the import", async () => {
  await openStatusPage({
    ...RUNNING,
    isRunning: false,
    problem: "Twitch wouldn't let the server sign in.",
  });

  await expect.element(title("Your games aren't all in yet")).toBeVisible();
  await expect
    .element(page.getByText("Twitch wouldn't let the server sign in."))
    .toBeVisible();
});
