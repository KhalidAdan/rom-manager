import RomDetails from "@/routes/details.$system.$id";
import { contrastOf, READABLE, WHITE_PICTURE } from "@/test/browser/contrast";
import { createRoutesStub } from "react-router";
import { expect, it } from "vitest";
import { page } from "vitest/browser";
import { render } from "vitest-browser-react";

const GAME = {
  id: 1,
  title: "Lantern Quest",
  fileName: "Lantern Quest (USA).gba",
  releaseDate: Date.UTC(2002, 11, 15, 12) / 1000,
  summary: "A tactical game with a great deal to say about itself. ".repeat(5),
  system: { id: 1, title: "GBA" },
  gameGenres: [{ genre: { name: "Puzzle" } }],
  borrowVoucher: null,
  coverArt: undefined,
  backgroundImage: WHITE_PICTURE,
  saveCount: 0,
  user: { id: 2, roleId: 3 },
};

it.each([
  ["a phone", 390, 844],
  ["a laptop", 1440, 900],
])(
  "keeps the text readable over a white picture on %s",
  async (_, width, height) => {
    await page.viewport(width, height);
    let App = createRoutesStub([
      {
        path: "/details/:system/:id",
        Component: RomDetails,
        HydrateFallback: () => null,
        loader: () => GAME,
      },
    ]);
    await render(<App initialEntries={["/details/GBA/1"]} />);
    await expect
      .element(page.getByRole("heading", { name: GAME.title }))
      .toBeVisible();

    for (let text of [
      page.getByRole("heading", { name: GAME.title }),
      page.getByText("December 15, 2002"),
      page.getByText(/A tactical game/),
    ]) {
      expect(await contrastOf(text.element() as HTMLElement)).toBeGreaterThan(
        READABLE
      );
    }
  }
);
