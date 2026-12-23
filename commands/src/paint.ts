/** Painting with whole pixels: what the pictures are made of that code draws (the dialogue box, plain characters and places). */
import type { ImageData8 } from '@retro32/runtime';

/** Red, green, blue, and how solid it is; 0 to 255. */
export type Colour = readonly [number, number, number, number];

/** `#rrggbb` or `#rrggbbaa` as a colour. */
export function colour(text: string): Colour {
  const n = Number.parseInt(text.slice(1, 7), 16);
  return [n >> 16, (n >> 8) & 255, n & 255, text.length > 7 ? Number.parseInt(text.slice(7, 9), 16) : 255];
}

/** `a` with a part of `b` in it: 0 is `a`, 1 is `b`. */
export const mix = (a: Colour, b: Colour, part: number): Colour => a.map((v, i) => Math.round(v + ((b[i] as number) - v) * part)) as unknown as Colour;

/** Numbers from 0 to 1 that look random and are the same for the same word. */
export function chance(word: string): () => number {
  let a = 0x811c9dc5;
  for (let i = 0; i < word.length; i++) a = Math.imul(a ^ word.charCodeAt(i), 0x01000193);
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Paints into one part of a picture, a frame: its corner is 0, 0, and nothing gets out of it. Places and sizes may have fractions. */
export class Paint {
  readonly #to: ImageData8;
  readonly #left: number;
  readonly #top: number;
  readonly width: number;
  readonly height: number;

  constructor(to: ImageData8, left = 0, top = 0, width = to.width, height = to.height) {
    this.#to = to;
    this.#left = left;
    this.#top = top;
    this.width = width;
    this.height = height;
  }

  /** A part of this frame, with a corner of its own. */
  part(x: number, y: number, width: number, height: number): Paint {
    return new Paint(this.#to, this.#left + x, this.#top + y, Math.min(width, this.width - x), Math.min(height, this.height - y));
  }

  dot(x: number, y: number, c: Colour): this {
    if (x >= 0 && y >= 0 && x < this.width && y < this.height) this.#to.data.set(c, ((this.#top + y) * this.#to.width + this.#left + x) * 4);
    return this;
  }

  /** The colour of a pixel; nothing outside of the frame. */
  at(x: number, y: number): Colour {
    if (x < 0 || y < 0 || x >= this.width || y >= this.height) return [0, 0, 0, 0];
    const i = ((this.#top + y) * this.#to.width + this.#left + x) * 4;
    const [r = 0, g = 0, b = 0, a = 0] = this.#to.data.subarray(i, i + 4);
    return [r, g, b, a];
  }

  /** Whether something was painted there. */
  has(x: number, y: number): boolean {
    return this.at(x, y)[3] !== 0;
  }

  box(x: number, y: number, width: number, height: number, c: Colour): this {
    for (let j = Math.round(y); j < Math.round(y + height); j++) for (let i = Math.round(x); i < Math.round(x + width); i++) this.dot(i, j, c);
    return this;
  }

  /** An oval around a place, or only its upper or lower half. */
  oval(x: number, y: number, rx: number, ry: number, c: Colour, half?: 'upper' | 'lower'): this {
    for (let j = Math.floor(half === 'lower' ? y : y - ry); j < (half === 'upper' ? y : y + ry); j++) {
      const reach = rx * Math.sqrt(Math.max(0, 1 - ((j + 0.5 - y) / ry) ** 2));
      for (let i = Math.round(x - reach); i < Math.round(x + reach); i++) this.dot(i, j, c);
    }
    return this;
  }

  /** The inside of a line that goes through all points and back to the first: `x, y, x, y …`. */
  shape(points: readonly number[], c: Colour): this {
    const rows = points.filter((_, i) => i % 2 === 1);
    for (let j = Math.floor(Math.min(...rows)); j < Math.max(...rows); j++) {
      const at = j + 0.5;
      const cuts: number[] = [];
      for (let i = 0; i < points.length; i += 2) {
        const next = (i + 2) % points.length;
        const [ax, ay, bx, by] = [points[i], points[i + 1], points[next], points[next + 1]] as [number, number, number, number];
        if (ay <= at !== by <= at) cuts.push(ax + ((at - ay) / (by - ay)) * (bx - ax));
      }
      cuts.sort((a, b) => a - b);
      for (let k = 0; k + 1 < cuts.length; k += 2) for (let i = Math.round(cuts[k] as number); i < Math.round(cuts[k + 1] as number); i++) this.dot(i, j, c);
    }
    return this;
  }

  /** A box that goes from one colour to another in some bands, as an old console would have it. */
  bands(x: number, y: number, width: number, height: number, from: Colour, to: Colour, count: number): this {
    for (let k = 0; k < count; k++) {
      const top = Math.round(y + (height * k) / count);
      this.box(x, top, width, Math.round(y + (height * (k + 1)) / count) - top, mix(from, to, count < 2 ? 0 : k / (count - 1)));
    }
    return this;
  }

  /** A line of one pixel around everything that was painted. */
  edge(c: Colour): this {
    const around: [number, number][] = [];
    for (let y = 0; y < this.height; y++)
      for (let x = 0; x < this.width; x++)
        if (!this.has(x, y) && (this.has(x - 1, y) || this.has(x + 1, y) || this.has(x, y - 1) || this.has(x, y + 1))) around.push([x, y]);
    for (const [x, y] of around) this.dot(x, y, c);
    return this;
  }
}
