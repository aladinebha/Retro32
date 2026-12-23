/**
 * What can be done with a picture before it goes into the project: a background of one colour made see-through, a smaller size, fewer colours, and the
 * ways it could be cut into frames. Pure functions over pixels; the dialog (`picture-dialog.tsx`) shows them.
 */
import type { ImageData8 } from '@retro32/renderer/resources';
import { cutProblem, findFrames, MAX_FRAME_SIDE, type Sheet } from '@retro32/runtime';
import { slugFor } from './script-model.ts';

export type Rgb = readonly [number, number, number];

/** The name an asset gets from the name of its file: "Hero Run (1).PNG" is `hero-run-1`. */
export const nameOfFile = (file: string): string =>
  slugFor(file.replace(/\.[a-z0-9]{1,5}$/i, ''), 'picture')
    .slice(0, 40)
    .replace(/-+$/, '');

const solid = (p: ImageData8): boolean => {
  for (let i = 3; i < p.data.length; i += 4) if (p.data[i] !== 255) return false;
  return true;
};

const near = (p: ImageData8, i: number, [r, g, b]: Rgb, reach: number): boolean =>
  Math.abs((p.data[i] as number) - r) <= reach && Math.abs((p.data[i + 1] as number) - g) <= reach && Math.abs((p.data[i + 2] as number) - b) <= reach;

/** The colour behind the pictures of a sheet that has no transparent pixels: the one that all four corners share. */
export function backgroundOf(p: ImageData8, reach = 0): Rgb | undefined {
  if (p.width < 2 || p.height < 2 || !solid(p)) return undefined;
  const row = (p.height - 1) * p.width;
  const colour: Rgb = [p.data[0] as number, p.data[1] as number, p.data[2] as number];
  return [p.width - 1, row, row + p.width - 1].every((at) => near(p, at * 4, colour, reach)) ? colour : undefined;
}

/** Colours nobody draws with, which say "nothing here": they go wherever they are. */
const isKey = ([r, g, b]: Rgb): boolean => g <= 8 && r >= 247 && b >= 247;

/**
 * The picture with its background made clear. Only what can be reached from the edge goes, so that a white eye stays when the paper is white; a
 * background of pure magenta goes everywhere.
 */
export function withoutBackground(p: ImageData8, colour: Rgb, reach = 0): ImageData8 {
  const { width, height } = p;
  const data = new Uint8Array(p.data);
  const clear = (at: number): void => {
    data.fill(0, at * 4, at * 4 + 4);
  };
  if (isKey(colour)) {
    for (let at = 0; at < width * height; at++) if (near(p, at * 4, colour, reach)) clear(at);
    return { width, height, data };
  }
  const seen = new Uint8Array(width * height);
  const next: number[] = [];
  const visit = (x: number, y: number): void => {
    const at = y * width + x;
    if (x < 0 || y < 0 || x >= width || y >= height || seen[at] === 1 || !near(p, at * 4, colour, reach)) return;
    seen[at] = 1;
    next.push(at);
  };
  for (let x = 0; x < width; x++) {
    visit(x, 0);
    visit(x, height - 1);
  }
  for (let y = 0; y < height; y++) {
    visit(0, y);
    visit(width - 1, y);
  }
  for (let at = next.pop(); at !== undefined; at = next.pop()) {
    clear(at);
    const x = at % width;
    const y = (at - x) / width;
    visit(x - 1, y);
    visit(x + 1, y);
    visit(x, y - 1);
    visit(x, y + 1);
  }
  return { width, height, data };
}

/** The picture at another size, every pixel the average of what it covers: a picture that was blown up four times comes back to the pixels it had. */
export function resized(p: ImageData8, width: number, height: number): ImageData8 {
  const data = new Uint8Array(width * height * 4);
  const [sx, sy] = [p.width / width, p.height / height];
  for (let y = 0; y < height; y++) {
    const [top, bottom] = [y * sy, (y + 1) * sy];
    for (let x = 0; x < width; x++) {
      const [left, right] = [x * sx, (x + 1) * sx];
      let [r, g, b, a, area] = [0, 0, 0, 0, 0];
      for (let v = Math.floor(top); v < Math.min(p.height, bottom); v++) {
        const h = Math.min(v + 1, bottom) - Math.max(v, top);
        for (let u = Math.floor(left); u < Math.min(p.width, right); u++) {
          const share = h * (Math.min(u + 1, right) - Math.max(u, left));
          const i = (v * p.width + u) * 4;
          const alpha = share * (p.data[i + 3] as number);
          area += share;
          a += alpha;
          r += alpha * (p.data[i] as number);
          g += alpha * (p.data[i + 1] as number);
          b += alpha * (p.data[i + 2] as number);
        }
      }
      if (a > 0) data.set([Math.round(r / a), Math.round(g / a), Math.round(b / a), Math.round(a / area)], (y * width + x) * 4);
    }
  }
  return { width, height, data };
}

/** The sizes offered for a picture: as it is, and smaller ones in the same shape, down to about the size of a retro screen. */
export function sizesFor(width: number, height: number): readonly [number, number][] {
  const out: [number, number][] = [[width, height]];
  for (const by of [2, 3, 4, 6, 8]) {
    const [w, h] = [Math.round(width / by), Math.round(height / by)];
    if (Math.max(w, h) >= 120) out.push([w, h]);
  }
  return out;
}

export const colourCount = (p: ImageData8, stop = 257): number => {
  const seen = new Set<number>();
  const words = new Uint32Array(new Uint8Array(p.data).buffer);
  for (const w of words) {
    seen.add(w);
    if (seen.size >= stop) break;
  }
  return seen.size;
};

/**
 * The picture in at most `most` colours, chosen from its own: the colours are split into groups where they lie widest apart, and every pixel gets the
 * average of the nearest group. Clear pixels stay clear and do not count.
 */
export function fewerColours(p: ImageData8, most: number): ImageData8 {
  // Colours are counted in steps of 8, which is finer than what is left in the end.
  const cells = new Map<number, { n: number; sum: [number, number, number] }>();
  for (let i = 0; i < p.data.length; i += 4) {
    if ((p.data[i + 3] as number) === 0) continue;
    const c: [number, number, number] = [p.data[i] as number, p.data[i + 1] as number, p.data[i + 2] as number];
    const key = ((c[0] >> 3) << 10) | ((c[1] >> 3) << 5) | (c[2] >> 3);
    const cell = cells.get(key) ?? { n: 0, sum: [0, 0, 0] };
    cell.n++;
    for (let k = 0; k < 3; k++) (cell.sum[k] as number) += c[k] as number;
    cells.set(key, cell);
  }
  interface Spot {
    n: number;
    c: number[];
  }
  const spots: Spot[] = [...cells.values()].map(({ n, sum }) => ({ n, c: sum.map((s) => s / n) }));
  if (spots.length === 0) return p;
  const spread = (box: Spot[]): { axis: number; size: number } => {
    let best = { axis: 0, size: -1 };
    for (let axis = 0; axis < 3; axis++) {
      let [lo, hi] = [255, 0];
      for (const s of box) {
        lo = Math.min(lo, s.c[axis] as number);
        hi = Math.max(hi, s.c[axis] as number);
      }
      if (hi - lo > best.size) best = { axis, size: hi - lo };
    }
    return best;
  };
  const boxes: Spot[][] = [spots];
  while (boxes.length < most) {
    let at = -1;
    let weight = 0;
    boxes.forEach((box, i) => {
      const w = box.length > 1 ? spread(box).size * Math.sqrt(box.reduce((n, s) => n + s.n, 0)) : 0;
      if (w > weight) [at, weight] = [i, w];
    });
    const box = boxes[at];
    if (!box) break;
    const { axis } = spread(box);
    box.sort((a, b) => (a.c[axis] as number) - (b.c[axis] as number));
    const half = box.reduce((n, s) => n + s.n, 0) / 2;
    let n = 0;
    let cut = 0;
    while (cut < box.length - 1 && (n < half || cut === 0)) n += box[cut++]?.n ?? 0;
    boxes.splice(at, 1, box.slice(0, cut), box.slice(cut));
  }
  const table = boxes.map((box) => {
    const n = box.reduce((sum, s) => sum + s.n, 0);
    return [0, 1, 2].map((k) => Math.round(box.reduce((sum, s) => sum + (s.c[k] as number) * s.n, 0) / n));
  });
  const known = new Map<number, number[]>();
  const data = new Uint8Array(p.data.length);
  for (let i = 0; i < p.data.length; i += 4) {
    const alpha = p.data[i + 3] as number;
    if (alpha === 0) continue;
    const [r, g, b] = [p.data[i] as number, p.data[i + 1] as number, p.data[i + 2] as number];
    const key = (r << 16) | (g << 8) | b;
    let to = known.get(key);
    if (!to) {
      let least = Number.POSITIVE_INFINITY;
      for (const c of table) {
        const d = ((c[0] as number) - r) ** 2 * 3 + ((c[1] as number) - g) ** 2 * 4 + ((c[2] as number) - b) ** 2 * 2;
        if (d < least) [least, to] = [d, c];
      }
      known.set(key, to as number[]);
    }
    data.set(to as number[], i);
    // Half clear pixels at the edges of a drawing become clear or solid, as in the games this is for.
    data[i + 3] = alpha < 128 ? 0 : 255;
    if (alpha < 128) data.fill(0, i, i + 3);
  }
  return { width: p.width, height: p.height, data };
}

/** One way to cut a new picture into frames, as the arguments `sprite.import` takes. */
export interface CutChoice {
  id: 'keep' | 'whole' | 'squares' | 'found';
  label: string;
  frames: number;
  sheet: Sheet;
  params: { cell?: [number, number]; frames?: number; find?: { gap?: number } };
}

const frameWord = (n: number): string => `${n} frame${n === 1 ? '' : 's'}`;

/** The ways to cut a picture that make sense for it, the most likely one first. `kept` is the cut of the sheet whose picture is replaced. */
export function cutChoices(p: ImageData8, kept?: Sheet & { frames: number }): CutChoice[] {
  const out: CutChoice[] = [];
  if (kept && !cutProblem(kept, p)) out.push({ id: 'keep', label: `Keep its ${frameWord(kept.frames)}`, frames: kept.frames, sheet: kept, params: {} });
  const { width: w, height: h } = p;
  const squares = Math.floor(w / h);
  if (w % h === 0 && squares > 1 && squares <= 64 && h <= MAX_FRAME_SIDE)
    out.push({
      id: 'squares',
      label: `A row of ${frameWord(squares)}, ${h} × ${h} each`,
      frames: squares,
      sheet: { grid: { cell: [h, h], columns: squares, frames: squares } },
      params: { cell: [h, h] },
    });
  const rects = findFrames(p);
  if (rects && rects.length > 1 && !cutProblem({ rects }, p))
    out.push({ id: 'found', label: `${rects.length} separate pictures, found by themselves`, frames: rects.length, sheet: { rects }, params: { find: {} } });
  if (w <= MAX_FRAME_SIDE && h <= MAX_FRAME_SIDE)
    out.push({ id: 'whole', label: 'One frame: the whole picture', frames: 1, sheet: { grid: { cell: [w, h], columns: 1, frames: 1 } }, params: {} });
  if (out.length === 0) {
    // Too large for one frame: pieces of the largest size, until the person cuts it.
    const cell: [number, number] = [Math.min(w, MAX_FRAME_SIDE), Math.min(h, MAX_FRAME_SIDE)];
    const [across, down] = [Math.floor(w / cell[0]), Math.floor(h / cell[1])];
    const frames = across * down;
    out.push({ id: 'squares', label: `Pieces of ${cell[0]} × ${cell[1]}`, frames, sheet: { grid: { cell, columns: across, frames } }, params: { cell } });
  }
  return out;
}
