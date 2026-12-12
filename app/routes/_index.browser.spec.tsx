import Home from "@/routes/_index";
import { contrastOf, READABLE, WHITE_PICTURE } from "@/test/browser/contrast";
import { createRoutesStub } from "react-router";
import { expect, it } from "vitest";
import { page } from "vitest/browser";
import { render } from "vitest-browser-react";

it.each([
  ["a phone", 390, 844],
  ["a tablet", 820, 1180],
  ["a small laptop", 1024, 768],
  ["a laptop", 1440, 900],
])(
  "keeps the text readable over a white picture on %s",
  async (_, width, height) => {
    await page.viewport(width, height);
    let App = createRoutesStub([
      {
        path: "/",
        Component: Home,
        HydrateFallback: () => null,
        loader: () => ({ isSignedIn: false }),
      },
    ]);
    await render(<App />);
    let picture = page.getByAltText(/young boy playing/);
    await expect.element(picture).toBeVisible();
    (picture.element() as HTMLImageElement).src = WHITE_PICTURE;

    for (let text of [
      page.getByRole("heading", { name: /Games used to make you feel/ }),
      page.getByText(/Some still exist/),
      page.getByText(/Share the magic/),
    ]) {
      expect(await contrastOf(text.element() as HTMLElement)).toBeGreaterThan(
        READABLE
      );
    }
  }
);
