/** What the pictures of the templates are painted with: frames in a row, and a few shapes that the plain `Paint` does not have. */
import type { ImageData8 } from '@retro32/runtime';
import { type Colour, colour, mix, Paint } from '../../../commands/src/paint.ts';

export { chance } from '../../../commands/src/paint.ts';
export type { Colour };
export { mix, Paint };

/** Colours by name: `const C = colours({ sky: '#334455' })`. */
export const colours = <K extends string>(all: Record<K, string>): Record<K, Colour> =>
  Object.fromEntries(Object.entries<string>(all).map(([k, v]) => [k, colour(v)])) as Record<K, Colour>;

/** What paints a frame. What it returns is of no use, so a painter can be one chain of shapes. */
export type Painter = (p: Paint) => unknown;

/** A picture with one frame for each painter, in rows of `columns`. */
export function frames(width: number, height: number, painters: readonly Painter[], columns = painters.length): ImageData8 {
  const w = width * columns;
  const h = height * Math.ceil(painters.length / columns);
  const picture = { width: w, height: h, data: new Uint8Array(w * h * 4) } as ImageData8;
  const all = new Paint(picture);
  painters.forEach((paint, i) => {
    paint(all.part((i % columns) * width, Math.floor(i / columns) * height, width, height));
  });
  return picture;
}

/** A thick line, as an arm or a leg is one. */
export function limb(p: Paint, x0: number, y0: number, x1: number, y1: number, thick: number, c: Colour): void {
  const steps = Math.ceil(Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0), 1) * 2);
  for (let i = 0; i <= steps; i++) {
    const [x, y] = [x0 + ((x1 - x0) * i) / steps, y0 + ((y1 - y0) * i) / steps];
    p.box(Math.round(x - thick / 2), Math.round(y - thick / 2), thick, thick, c);
  }
}

/** A picture written as rows of letters; a letter without a colour stays empty. */
export function letters(p: Paint, rows: readonly string[], palette: Readonly<Record<string, Colour>>, x = 0, y = 0): void {
  for (const [j, row] of rows.entries())
    for (const [i, letter] of [...row].entries()) {
      const c = palette[letter];
      if (c) p.dot(x + i, y + j, c);
    }
}

/** Paints a frame and puts each of its pixels somewhere else. */
const moved =
  (width: number, height: number, paint: Painter, to: (x: number, y: number) => readonly [number, number]): Painter =>
  (p) => {
    const own = frames(width, height, [paint]);
    for (let y = 0; y < height; y++)
      for (let x = 0; x < width; x++) {
        const at = (y * width + x) * 4;
        if (own.data[at + 3]) p.dot(...to(x, y), [...own.data.subarray(at, at + 4)] as unknown as Colour);
      }
  };

/** The same frame, looking the other way. */
export const mirrored = (width: number, height: number, paint: Painter): Painter => moved(width, height, paint, (x, y) => [width - 1 - x, y]);

/** The same frame, turned around its middle by some quarters. */
export const turned = (width: number, height: number, quarters: number, paint: Painter): Painter =>
  moved(width, height, paint, (x, y) => {
    let [dx, dy] = [x - (width - 1) / 2, y - (height - 1) / 2];
    for (let i = 0; i < quarters % 4; i++) [dx, dy] = [-dy, dx];
    return [Math.floor(dx + (width - 1) / 2 + (quarters % 2) * ((width - height) % 2 === 0 ? 0 : 0.5)), Math.floor(dy + (height - 1) / 2)];
  });

/** The height of land that goes on without a seam after `width` pixels: some waves of whole numbers of periods. */
export function ridge(width: number, base: number, waves: readonly (readonly [periods: number, height: number, phase: number])[]): (x: number) => number {
  return (x) => base + waves.reduce((sum, [n, h, at]) => sum + h * Math.sin((x / width) * Math.PI * 2 * n + at), 0);
}

/** Something that gives light: where it is, how far it reaches, its colour, and how strong it is (1 makes what is next to it as bright as its colour). */
export type Lamp = readonly [x: number, y: number, reach: number, light: Colour, power: number];

/** The order in which the pixels of a small square change when it gets brighter, from 0 to 1. */
const GRAIN = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map((n) => (n + 0.5) / 16);

/** Which of two neighbouring steps a pixel gets, so that a few colours look like many. */
export const grain = (x: number, y: number): number => GRAIN[(y & 3) * 4 + (x & 3)] as number;

/** Lets lamps shine on what is painted: everything near them gets some of their light, in a few steps with a grain between them. */
export function shine(p: Paint, lamps: readonly Lamp[], steps = 16): void {
  for (let y = 0; y < p.height; y++)
    for (let x = 0; x < p.width; x++) {
      let [r, g, b, a] = p.at(x, y);
      if (a === 0) continue;
      for (const [lx, ly, reach, light, power] of lamps) {
        const far = Math.hypot(x - lx, y - ly) / reach;
        if (far >= 1) continue;
        const level = Math.floor((1 - far) ** 2 * power * steps + grain(x, y)) / steps;
        [r, g, b] = [r + light[0] * level, g + light[1] * level, b + light[2] * level];
      }
      p.dot(x, y, [Math.min(255, r), Math.min(255, g), Math.min(255, b), a]);
    }
}

/** Paints on a sheet of its own and lays it over the picture, so that something can be done to it alone. */
export function layer(p: Paint, paint: Painter): void {
  const own = new Paint(frames(p.width, p.height, [paint]));
  for (let y = 0; y < p.height; y++) for (let x = 0; x < p.width; x++) if (own.has(x, y)) p.dot(x, y, own.at(x, y));
}

/** A box that goes from one colour to another without seams: the bands have a grain between them. */
export function fading(p: Paint, x: number, y: number, width: number, height: number, stops: readonly Colour[], steps = 12): void {
  for (let j = 0; j < height; j++)
    for (let i = 0; i < width; i++) {
      const part = Math.min(1, Math.floor((j / Math.max(1, height - 1)) * steps + grain(i, j) * 0.999) / steps) * (stops.length - 1);
      const k = Math.min(Math.floor(part), stops.length - 2);
      p.dot(x + i, y + j, mix(stops[k] as Colour, stops[k + 1] as Colour, part - k));
    }
}

/** A soft thing with a bend, such as an ear or a branch: ovals along a curve from one end over a middle to the other, with a thickness at each of the three. */
export function tube(p: Paint, points: readonly [number, number][], thick: readonly [number, number, number], c: Colour): void {
  const [a, b, d] = points as [[number, number], [number, number], [number, number]];
  for (let i = 0; i <= 40; i++) {
    const t = i / 40;
    const at = (k: 0 | 1): number => (1 - t) ** 2 * a[k] + 2 * (1 - t) * t * b[k] + t ** 2 * d[k];
    const r = (1 - t) ** 2 * thick[0] + 2 * (1 - t) * t * thick[1] + t ** 2 * thick[2];
    p.oval(at(0), at(1), r, r, c);
  }
}

/** Light from one side: what is painted next to an empty place in that direction gets some of the colour. */
export function rim(p: Paint, [dx, dy]: readonly [number, number], c: Colour, part: number): void {
  const found: [number, number][] = [];
  for (let y = 0; y < p.height; y++) for (let x = 0; x < p.width; x++) if (p.has(x, y) && !p.has(x + dx, y + dy)) found.push([x, y]);
  for (const [x, y] of found) p.dot(x, y, mix(p.at(x, y), c, part));
}
