/**
 * The colours of a sprite sheet, apart from the screen: which ones a palette can change, what a new palette starts with, and turning a colour around
 * the colour wheel. Nothing here touches the project.
 */
import type { Palette } from '@retro32/runtime';

/** The most colours that one palette changes (the project format's limit). */
export const MAX_SWAPS = 64;

type Rgb = readonly [number, number, number];
const rgbOf = (color: string): Rgb => [1, 3, 5].map((i) => Number.parseInt(color.slice(i, i + 2), 16)) as unknown as Rgb;
const hexOf = (rgb: readonly number[]): string =>
  `#${rgb
    .map((v) =>
      Math.min(255, Math.max(0, Math.round(v)))
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`;

/** The same colour some way around the colour wheel (`by`: 0 to 1): as light and as strong as it was. A grey stays the grey it is. */
export function turned(color: string, by: number): string {
  const [r, g, b] = rgbOf(color);
  const high = Math.max(r, g, b);
  const low = Math.min(r, g, b);
  const span = high - low;
  if (span === 0) return color;
  const sixth = high === r ? (g - b) / span : high === g ? 2 + (b - r) / span : 4 + (r - g) / span;
  const hue = (((sixth / 6 + by) % 1) + 1) % 1;
  // How far a channel is from its own place on the wheel decides how much of it there is.
  const channel = (place: number): number => {
    const away = Math.abs(((((hue - place + 1.5) % 1) + 1) % 1) - 0.5) * 6;
    return low + span * Math.min(1, Math.max(0, 2 - away));
  };
  return hexOf([channel(0), channel(1 / 3), channel(2 / 3)]);
}

/** What a new palette starts with: the colours turned by a third of the wheel, so that it is seen at once; without any colour the lightest one gets a tint. */
export function firstSwaps(colors: readonly string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const c of colors.slice(0, MAX_SWAPS)) {
    const to = turned(c, 1 / 3);
    if (to !== c) out[c] = to;
  }
  const first = [...colors].sort((a, b) => sum(rgbOf(b)) - sum(rgbOf(a)))[0];
  if (Object.keys(out).length === 0 && first !== undefined) out[first] = '#e8a33d';
  return out;
}
const sum = (rgb: Rgb): number => rgb[0] + rgb[1] + rgb[2];

/** A palette with one colour shown as another. A colour that is shown as itself needs no entry, but a palette keeps at least one. */
export function withSwap(palette: Palette, from: string, to: string): Record<string, string> {
  const { [from]: _old, ...rest } = palette;
  return to === from && Object.keys(rest).length > 0 ? rest : { ...palette, [from]: to };
}

/** Every colour that a palette shows, some way around the wheel. */
export const turnedPalette = (palette: Palette, by: number): Record<string, string> =>
  Object.fromEntries(Object.entries(palette).map(([from, to]) => [from, turned(to, by)]));
