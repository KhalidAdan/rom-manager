import { page } from "vitest/browser";

/** A picture as bright as they come, so the hardest to read text over. */
export const WHITE_PICTURE =
  "data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' width='16' height='9'><rect width='16' height='9' fill='white'/></svg>";

/** The least contrast that's comfortable to read (WCAG AA, for body text). */
export const READABLE = 4.5;

/**
 * How well an element's text stands out from what's really drawn behind it,
 * where it does so least: from 1, the same colour, to 21, black on white.
 */
export async function contrastOf(text: HTMLElement) {
  let { color } = getComputedStyle(text);
  text.style.color = "transparent";
  let { base64 } = await page.elementLocator(text).screenshot({ base64: true });
  text.style.color = "";

  let picture = new Image();
  picture.src = `data:image/png;base64,${base64}`;
  await picture.decode();
  let { width, height } = picture;
  let drawing = new OffscreenCanvas(width, height).getContext("2d")!;
  drawing.drawImage(picture, 0, 0);
  let behind = drawing.getImageData(0, 0, width, height).data;
  // Over the picture, because the text may be see-through itself
  drawing.fillStyle = color;
  drawing.fillRect(0, 0, width, height);
  let written = drawing.getImageData(0, 0, width, height).data;

  let least = 21;
  for (let i = 0; i < behind.length; i += 4) {
    let [dark, light] = [luminance(behind, i), luminance(written, i)].sort(
      (a, b) => a - b
    );
    least = Math.min(least, (light + 0.05) / (dark + 0.05));
  }
  return least;
}

/** How bright a pixel looks, from 0 to 1, by WCAG's definition. */
function luminance(pixels: Uint8ClampedArray, at: number) {
  let [red, green, blue] = [...pixels.slice(at, at + 3)].map((value) => {
    let part = value / 255;
    return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}
