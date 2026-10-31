export type RGB = [number, number, number];
export const AMBER: RGB = [240, 166, 60];
const clamp = (n: number) => Math.max(0, Math.min(255, Math.round(n)));
export function fromHex(value: string): RGB {
  return /^#[0-9a-f]{6}$/i.test(value)
    ? [
        parseInt(value.slice(1, 3), 16),
        parseInt(value.slice(3, 5), 16),
        parseInt(value.slice(5, 7), 16),
      ]
    : [...AMBER];
}
export const mix = (a: RGB, b: RGB, t: number): RGB => [
  clamp(a[0] + (b[0] - a[0]) * t),
  clamp(a[1] + (b[1] - a[1]) * t),
  clamp(a[2] + (b[2] - a[2]) * t),
];
export const cssColor = (c: RGB) => `rgb(${c[0]}, ${c[1]}, ${c[2]})`;
export function paletteColor(palette: RGB[], position: number): RGB {
  if (!palette.length) return AMBER;
  const index = Math.max(0, Math.min(1, position)) * (palette.length - 1);
  return mix(
    palette[Math.floor(index)],
    palette[Math.min(Math.ceil(index), palette.length - 1)],
    index % 1,
  );
}
function saturation(rgb: RGB) {
  const hi = Math.max(...rgb),
    lo = Math.min(...rgb);
  return hi ? (hi - lo) / hi : 0;
}
function luma(rgb: RGB) {
  return 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
}
function distance(a: RGB, b: RGB) {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}
function visible(color: RGB): RGB {
  // Preserve the sampled hue while lifting dim colors against #191919.
  const lum = luma(color);
  return lum < 125 ? mix(color, [240, 240, 240], Math.min(0.65, (125 - lum) / (240 - lum))) : color;
}
/** Deterministic, saturation-aware clustering over actual sampled artwork pixels. */
export function extractPalette(pixels: Uint8ClampedArray): RGB[] {
  const bins = new Map<number, { rgb: RGB; count: number }>();
  for (let i = 0; i < pixels.length; i += 4) {
    if (pixels[i + 3] < 180) continue;
    const rgb: RGB = [pixels[i], pixels[i + 1], pixels[i + 2]];
    const key = (rgb[0] >> 4) * 256 + (rgb[1] >> 4) * 16 + (rgb[2] >> 4);
    const bin = bins.get(key);
    if (bin) {
      const n = ++bin.count;
      bin.rgb = bin.rgb.map((v, c) => v + (rgb[c] - v) / n) as RGB;
    } else bins.set(key, { rgb, count: 1 });
  }
  const all = [...bins.values()];
  if (!all.length) return [];
  const vivid = all.filter(
    ({ rgb }) =>
      luma(rgb) > 45 && luma(rgb) < 235 && saturation(rgb) > 0.4 && Math.max(...rgb) > 125,
  );
  const accents =
    vivid.length > 0
      ? vivid
      : all.filter(({ rgb }) => luma(rgb) > 35 && luma(rgb) < 235 && saturation(rgb) > 0.23);
  const candidates =
    accents.length > 0 ? accents : all.filter(({ rgb }) => luma(rgb) > 25 && luma(rgb) < 240);
  const pool = candidates.length ? candidates : all;
  const selected: RGB[] = [];
  const available = [...pool];
  while (available.length && selected.length < 5) {
    available.sort((a, b) => {
      const score = (v: typeof a) =>
        Math.sqrt(v.count) *
        (0.3 + saturation(v.rgb) * 1.8) *
        (selected.length ? Math.min(...selected.map((s) => distance(s, v.rgb))) / 100 : 1);
      return score(b) - score(a);
    });
    const next = available.shift()!;
    if (!selected.length || Math.min(...selected.map((s) => distance(s, next.rgb))) > 40)
      selected.push(next.rgb);
  }
  if (!selected.length) selected.push(AMBER);
  const colors = selected.map(visible).map((rgb) => rgb.map(clamp) as RGB);
  // Flat or monochrome covers may contain fewer than three distinct colors. Repeat
  // their actual colors rather than inventing unrelated accents.
  while (colors.length < 3) colors.push([...colors[colors.length % selected.length]]);
  return colors;
}
