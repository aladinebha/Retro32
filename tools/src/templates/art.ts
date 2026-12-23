/** What the pictures of the templates are painted with: frames in a row, and a few shapes that the plain `Paint` does not have. */
import type { ImageData8 } from '@retro32/runtime';
import { type Colour, colour, Paint } from '../../../commands/src/paint.ts';

export { chance, mix, Paint } from '../../../commands/src/paint.ts';
export type { Colour };

/** Colours by name: `const C = colours({ sky: '#334455' })`. */
export const colours = <K extends string>(all: Record<K, string>): Record<K, Colour> =>
  Object.fromEntries(Object.entries<string>(all).map(([k, v]) => [k, colour(v)])) as Record<K, Colour>;

export type Painter = (p: Paint) => void;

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
