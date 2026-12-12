import Settings, { type loader } from "@/routes/settings";
import { createRoutesStub } from "react-router";
import { expect, it } from "vitest";
import { page } from "vitest/browser";
import { render } from "vitest-browser-react";

const NEW_SERVER: Awaited<ReturnType<typeof loader>> = {
  settings: {
    id: 1,
    onboardingComplete: new Date(),
    showCategoryRecs: true,
    showDiscovery: true,
    spotlightIncompleteGame: true,
  },
  users: [],
  gamesLocked: [],
};

it("has somewhere to add games on a server with nobody else on it", async () => {
  let App = createRoutesStub([
    {
      path: "/settings",
      Component: Settings,
      HydrateFallback: () => null,
      loader: () => NEW_SERVER,
    },
  ]);

  await render(<App initialEntries={["/settings"]} />);

  await expect.element(page.getByLabelText("Your ROM folder")).toBeVisible();
  await expect.element(page.getByText(/No users yet/)).toBeVisible();
});
