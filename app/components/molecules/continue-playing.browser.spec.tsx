import { ContinuePlaying } from "@/components/molecules/continue-playing";
import { contrastOf, READABLE, WHITE_PICTURE } from "@/test/browser/contrast";
import { createRoutesStub } from "react-router";
import { expect, it } from "vitest";
import { page } from "vitest/browser";
import { render } from "vitest-browser-react";

const SUMMARY =
  "A tactical game with a great deal to say about itself. ".repeat(5);

it.each([
  ["a phone", 390, 844],
  ["a laptop", 1440, 900],
])(
  "keeps the text readable over a white picture on %s",
  async (_, width, height) => {
    await page.viewport(width, height);
    let App = createRoutesStub([
      {
        path: "/",
        Component: () => (
          <ContinuePlaying
            random={false}
            lastPlayedGame={{
              id: 1,
              title: "Fire Emblem: The Binding Blade",
              system: "GBA",
              summary: SUMMARY,
              backgroundImage: WHITE_PICTURE,
            }}
          />
        ),
      },
    ]);
    await render(<App />);

    let summary = page.getByText(/A tactical game/).element() as HTMLElement;

    expect(await contrastOf(summary)).toBeGreaterThan(READABLE);
  }
);
