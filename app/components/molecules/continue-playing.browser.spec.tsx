import { ContinuePlaying } from "@/components/molecules/continue-playing";
import { createRoutesStub } from "react-router";
import { expect, it } from "vitest";
import { page } from "vitest/browser";
import { render } from "vitest-browser-react";

const WHITE_PICTURE =
  "data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' width='16' height='9'><rect width='16' height='9' fill='white'/></svg>";
const SUMMARY =
  "A tactical game with a great deal to say about itself. ".repeat(5);

/** How bright the brightest spot behind an element is, from 0 to 1. */
async function brightnessBehind(text: HTMLElement) {
  let box = text.getBoundingClientRect();
  text.style.color = "transparent";
  let { base64 } = await page.elementLocator(text).screenshot({ base64: true });
  let picture = new Image();
  picture.src = `data:image/png;base64,${base64}`;
  await picture.decode();
  let canvas = new OffscreenCanvas(box.width, box.height);
  let drawing = canvas.getContext("2d")!;
  drawing.drawImage(picture, 0, 0, box.width, box.height);
  let { data } = drawing.getImageData(0, 0, box.width, box.height);
  return (
    data.reduce(
      (most, value, i) => (i % 4 === 3 ? most : Math.max(most, value)),
      0
    ) / 255
  );
}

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

    // White text needs a background no lighter than this for 4.5:1, the least
    // that's comfortable to read at this size (WCAG AA)
    expect(await brightnessBehind(summary)).toBeLessThan(0.46);
  }
);
