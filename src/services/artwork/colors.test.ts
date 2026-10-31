import { expect, it } from 'vitest';
import { extractPalette, paletteColor } from './colors';
function pixels(groups: [number[], number][]) {
  return new Uint8ClampedArray(
    groups.flatMap(([rgb, count]) => Array.from({ length: count }, () => [...rgb, 255]).flat()),
  );
}
it('extracts deterministic, distinct colors from actual pixels instead of black/white areas', () => {
  const image = pixels([
    [[5, 5, 5], 1500],
    [[250, 250, 250], 500],
    [[30, 180, 190], 80],
    [[210, 50, 80], 80],
    [[60, 100, 220], 80],
  ]);
  const colors = extractPalette(image);
  expect(colors.length).toBeGreaterThanOrEqual(3);
  expect(colors.length).toBeLessThanOrEqual(5);
  expect(colors).toEqual(extractPalette(image));
  expect(colors.every((c) => Math.max(...c) - Math.min(...c) > 40)).toBe(true);
  expect(colors.some((c) => c[1] > c[0] + 40 && c[2] > c[0] + 40)).toBe(true);
  expect(colors.some((c) => c[0] > c[1] + 40)).toBe(true);
});
it('does not invent unrelated colors for monochrome or transparent artwork', () => {
  const gray = extractPalette(pixels([[[100, 100, 100], 200]]));
  expect(gray.every((c) => c[0] === c[1] && c[1] === c[2])).toBe(true);
  expect(extractPalette(new Uint8ClampedArray(100))).toEqual([]);
  expect(
    paletteColor(
      [
        [255, 0, 0],
        [0, 0, 255],
      ],
      0.5,
    ),
  ).toEqual([128, 0, 128]);
});
