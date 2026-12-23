/**
 * Finds the separate pictures on a sheet that was not drawn on a grid: whatever is surrounded by transparent pixels is one picture.
 */
import type { ImageData8 } from '@retro32/renderer/resources';
import { MAX_FRAMES, type Rect4 } from './sheet.ts';

export interface FindOptions {
  /** Parts that are at most this many transparent pixels apart belong to the same picture (a dot over an i, a sword beside a hand). Default 1. */
  gap?: number;
}

/**
 * The box around each picture, in reading order: rows from the top, and from left to right in a row. `undefined` when nothing separates the pictures
 * (no transparent pixel at all), or when there are more parts than a sheet has frames.
 */
export function findFrames(picture: ImageData8, options: FindOptions = {}): Rect4[] | undefined {
  const { width, height, data } = picture;
  const gap = Math.max(0, Math.min(64, Math.floor(options.gap ?? 1)));
  // Runs of visible pixels, row by row; runs of neighbouring rows that touch (corners too) are one part. `parent` is a union-find forest over runs.
  const runs: { x0: number; x1: number; y: number }[] = [];
  const parent: number[] = [];
  const top = (i: number): number => {
    let r = i;
    while (parent[r] !== r) {
      parent[r] = parent[parent[r] as number] as number;
      r = parent[r] as number;
    }
    return r;
  };
  let clear = false;
  /** The first run of each of the last `gap + 1` rows. */
  const rows: number[] = [];
  for (let y = 0; y < height; y++) {
    rows.push(runs.length);
    const first = runs.length;
    for (let x = 0; x < width; ) {
      if (data[(y * width + x) * 4 + 3] === 0) {
        clear = true;
        x++;
        continue;
      }
      const x0 = x;
      // A run goes on over a gap that is small enough.
      let x1 = x;
      while (x < width && x - x1 <= gap + 1) {
        if (data[(y * width + x) * 4 + 3] !== 0) x1 = x;
        x++;
      }
      x = x1 + 1;
      parent.push(runs.length);
      runs.push({ x0, x1, y });
    }
    // Join with the runs of the rows just above.
    for (let back = 1; back <= gap + 1 && y - back >= 0; back++) {
      let a = rows[y - back] as number;
      const end = rows[y - back + 1] as number;
      for (let b = first; b < runs.length && a < end; ) {
        const [ra, rb] = [runs[a], runs[b]] as [(typeof runs)[0], (typeof runs)[0]];
        if (ra.x1 + 1 + gap < rb.x0) a++;
        else if (rb.x1 + 1 + gap < ra.x0) b++;
        else {
          parent[top(b)] = top(a);
          if (ra.x1 < rb.x1) a++;
          else b++;
        }
      }
    }
  }
  if (!clear) return undefined;
  const boxes = new Map<number, [number, number, number, number]>();
  runs.forEach((r, i) => {
    const key = top(i);
    const b = boxes.get(key);
    if (!b) boxes.set(key, [r.x0, r.y, r.x1, r.y]);
    else {
      b[0] = Math.min(b[0], r.x0);
      b[2] = Math.max(b[2], r.x1);
      b[3] = r.y;
    }
  });
  if (boxes.size > MAX_FRAMES) return undefined;
  return inReadingOrder(joined([...boxes.values()]));
}

/** Boxes that overlap become one: a part inside the bounds of another belongs to it. */
function joined(boxes: [number, number, number, number][]): [number, number, number, number][] {
  let list = boxes;
  for (let again = true; again; ) {
    again = false;
    const out: [number, number, number, number][] = [];
    for (const b of list.sort((p, q) => p[1] - q[1])) {
      const hit = out.find((o) => b[0] <= o[2] && b[2] >= o[0] && b[1] <= o[3] && b[3] >= o[1]);
      if (!hit) out.push([...b]);
      else {
        hit[0] = Math.min(hit[0], b[0]);
        hit[1] = Math.min(hit[1], b[1]);
        hit[2] = Math.max(hit[2], b[2]);
        hit[3] = Math.max(hit[3], b[3]);
        again = true;
      }
    }
    list = out;
  }
  return list;
}

function inReadingOrder(boxes: [number, number, number, number][]): Rect4[] {
  const left = boxes.sort((a, b) => a[1] - b[1] || a[0] - b[0]);
  const out: Rect4[] = [];
  while (left.length > 0) {
    // A row is what overlaps the height of its first (topmost) picture by its middle.
    const [, y0, , y1] = left[0] as [number, number, number, number];
    const row = left.filter((b, i) => i === 0 || (b[1] + b[3]) / 2 <= y1 || (b[1] <= y0 && b[3] >= y1));
    for (const b of row) left.splice(left.indexOf(b), 1);
    for (const [a, b, c, d] of row.sort((p, q) => p[0] - q[0])) out.push([a, b, c - a + 1, d - b + 1]);
  }
  return out;
}
