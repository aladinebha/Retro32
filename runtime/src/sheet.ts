/**
 * What a sprite sheet says about its frames and clips, worked out the way the core does it (`Sheet` and the clip loader in
 * `core/crates/engine/src/project.rs`). The tools use it (the commands, the sprite editor); a running game asks the core. A test plays clips in
 * the core and compares.
 */

import type { ImageData8 } from '@retro32/renderer/resources';

/** `[x, y, width, height]` in pixels. */
export type Rect4 = readonly [number, number, number, number];

export interface SheetGrid {
  cell: readonly [number, number];
  origin?: readonly [number, number];
  columns: number;
  frames: number;
}

export interface SheetClip {
  frames: readonly number[];
  fps: number;
  /** `true` (the default) starts again at the end, `false` plays once, `'pingpong'` plays there and back. */
  loop?: boolean | 'pingpong';
  /** The clip that follows one that plays once. */
  next?: string;
  /** `frame` is a position in `frames`. */
  events?: readonly { frame: number; name: string }[];
}

export interface FrameData {
  frame: number;
  pivot?: readonly [number, number];
  bounds?: Rect4;
  /** The clip that this frame shows where it is a tile of a map. */
  clip?: string;
}

/** Other colours for a picture: the ones in it, and the ones in their place, both as `#rrggbb`. */
export type Palette = { readonly [color: string]: string };

/** The characters that the frames of a sheet show, so that texts can be written with it. */
export interface SheetFont {
  /** One character for each frame, in frame order. */
  chars: string;
  /** How wide each character is, in pixels; left out, as wide as its frame. */
  widths?: readonly number[];
  /** Pixels between two characters. */
  spacing?: number;
  /** Pixels from one line to the next; left out, the height of the tallest frame. */
  lineHeight?: number;
  /** How far to the right and below the shadow of a text lies, in pixels; left out, 1. */
  shadow?: number;
}

/** The part of an atlas asset that says how its picture is cut and played. */
export interface Sheet {
  grid?: SheetGrid;
  rects?: readonly Rect4[];
  pivot?: readonly [number, number];
  bounds?: Rect4;
  frameData?: readonly FrameData[];
  clips?: { readonly [name: string]: SheetClip };
  font?: SheetFont;
  palettes?: { readonly [name: string]: Palette };
}

export const frameCount = (s: Sheet): number => s.grid?.frames ?? s.rects?.length ?? 0;

/** Where a frame is in the picture; past the end, the last frame (as the core does). */
export function frameRect(s: Sheet, frame: number): Rect4 {
  const i = Math.min(frame, Math.max(0, frameCount(s) - 1));
  if (!s.grid) return s.rects?.[i] ?? [0, 0, 1, 1];
  const [w, h] = s.grid.cell;
  const [ox, oy] = s.grid.origin ?? [0, 0];
  return [ox + (i % s.grid.columns) * w, oy + Math.floor(i / s.grid.columns) * h, w, h];
}

export type DefaultPivot = 'top-left' | 'center' | 'bottom-center';

/** The pixel of a frame that lands on the entity's position: the frame's own, else the sheet's, else the project's default for a frame of its size. */
export function framePivot(s: Sheet, frame: number, fallback: DefaultPivot): readonly [number, number] {
  const own = s.frameData?.find((f) => f.frame === frame)?.pivot ?? s.pivot;
  if (own) return own;
  const [, , w, h] = frameRect(s, frame);
  return fallback === 'top-left' ? [0, 0] : [w / 2, fallback === 'center' ? h / 2 : h];
}

/** The solid part of a frame: the frame's own, else the sheet's. */
export const frameBounds = (s: Sheet, frame: number): Rect4 | undefined => s.frameData?.find((f) => f.frame === frame)?.bounds ?? s.bounds;

/** The smallest box around the pixels of a frame that can be seen, inside the frame; undefined for an empty frame. */
export function seenPart(image: ImageData8, [x, y, w, h]: Rect4): Rect4 | undefined {
  let [minX, minY, maxX, maxY] = [w, h, -1, -1];
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      if ((image.data[((y + j) * image.width + x + i) * 4 + 3] ?? 0) === 0) continue;
      minX = Math.min(minX, i);
      maxX = Math.max(maxX, i);
      minY = Math.min(minY, j);
      maxY = j;
    }
  }
  return maxX < 0 ? undefined : [minX, minY, maxX - minX + 1, maxY - minY + 1];
}

/** The frames of a clip in the order they are shown, once through (there and back for `'pingpong'`), and the events by position in that order. */
export function layoutClip(clip: SheetClip): { frames: number[]; events: { index: number; name: string }[] } {
  const frames = [...clip.frames];
  const events = (clip.events ?? []).map((e) => ({ index: e.frame, name: e.name }));
  const n = frames.length;
  if (clip.loop === 'pingpong' && n > 2) {
    // The ends are shown once; everything between them comes by twice, with its events.
    for (let i = n - 2; i > 0; i--) frames.push(clip.frames[i] as number);
    for (const e of clip.events ?? []) if (e.frame > 0 && e.frame < n - 1) events.push({ index: 2 * (n - 1) - e.frame, name: e.name });
  }
  events.sort((a, b) => a.index - b.index);
  return { frames, events };
}

/** How long a clip takes once through, in seconds. */
export const clipSeconds = (clip: SheetClip): number => layoutClip(clip).frames.length / clip.fps;

/** The position (in `layoutClip`) shown after `seconds`, and whether a clip that plays once has ended. */
export function clipPosition(clip: SheetClip, seconds: number): { index: number; frame: number; ended: boolean } {
  const { frames } = layoutClip(clip);
  const at = Math.floor(Math.max(0, seconds) * clip.fps);
  const ended = clip.loop === false && at >= frames.length;
  const index = clip.loop === false ? Math.min(at, frames.length - 1) : at % frames.length;
  return { index, frame: frames[index] ?? 0, ended };
}

/** The most frames a sheet may have, and the largest side of one (the project schema's limits). */
export const MAX_FRAMES = 4096;
export const MAX_FRAME_SIDE = 1024;

export interface CutOptions {
  /** Frame size. */
  cell: readonly [number, number];
  /** Where the first frame starts. */
  origin?: readonly [number, number];
  /** Empty pixels between frames. */
  spacing?: readonly [number, number];
  /** Stop after this many frames (the last row of a sheet is often not full). */
  frames?: number;
}

/**
 * Cuts a picture into equal frames, as many as fit, row by row. Frames that touch each other make a grid; frames with a gap between them can only be
 * written down one by one. Throws with a sentence a person can act on when nothing fits.
 */
export function cutPicture(picture: { width: number; height: number }, o: CutOptions): { grid?: SheetGrid; rects?: Rect4[]; columns: number; rows: number } {
  const [w, h] = o.cell;
  const [x, y] = o.origin ?? [0, 0];
  const [sx, sy] = o.spacing ?? [0, 0];
  const columns = Math.floor((picture.width - x + sx) / (w + sx));
  const rows = Math.floor((picture.height - y + sy) / (h + sy));
  if (columns < 1 || rows < 1) {
    throw new Error(`a frame of ${w}x${h}${x || y ? ` starting at ${x},${y}` : ''} does not fit in the picture, which is ${picture.width}x${picture.height}`);
  }
  const all = columns * rows;
  const frames = o.frames ?? all;
  if (frames > all) throw new Error(`the picture holds ${all} frames of ${w}x${h} (${columns} by ${rows}), not ${frames}`);
  if (frames > MAX_FRAMES)
    throw new Error(`a sheet has at most ${MAX_FRAMES} frames, and this makes ${frames}: use bigger frames, or give the number of frames`);
  if (sx === 0 && sy === 0 && columns <= 256) return { grid: { cell: [w, h], ...(x || y ? { origin: [x, y] } : {}), columns, frames }, columns, rows };
  const rects: Rect4[] = [];
  for (let i = 0; i < frames; i++) rects.push([x + (i % columns) * (w + sx), y + Math.floor(i / columns) * (h + sy), w, h]);
  return { rects, columns, rows };
}

/** What is wrong with a sheet's cut for a picture of this size, or undefined when every frame lies inside it. */
export function cutProblem(s: Sheet, picture: { width: number; height: number }): string | undefined {
  if (s.grid) {
    const { cell, columns, frames } = s.grid;
    const [ox, oy] = s.grid.origin ?? [0, 0];
    const needW = ox + Math.min(columns, frames) * cell[0];
    const needH = oy + Math.ceil(frames / columns) * cell[1];
    if (needW <= picture.width && needH <= picture.height) return undefined;
    return `${frames} frames of ${cell[0]}x${cell[1]}, ${columns} to a row, starting at ${ox},${oy}, need ${needW}x${needH} pixels`;
  }
  const i = (s.rects ?? []).findIndex(([x, y, w, h]) => x + w > picture.width || y + h > picture.height);
  if (i < 0) return undefined;
  const [x, y, w, h] = (s.rects as readonly Rect4[])[i] as Rect4;
  return `frame ${i} (${w}x${h} at ${x},${y}) reaches ${x + w}x${y + h}`;
}

/** The most characters a font may have (the project schema's limit). */
export const MAX_CHARACTERS = 1024;

/**
 * How wide the first `count` frames are as letters: from the left edge of the frame to the last column with something in it. An empty frame (a space)
 * gets a third of the widest letter.
 */
export function drawnWidths(s: Sheet, count: number, picture: ImageData8): number[] {
  const widths = Array.from({ length: count }, (_, frame) => {
    const [x, y, w, h] = frameRect(s, frame);
    for (let column = w - 1; column >= 0; column--) {
      for (let row = 0; row < h; row++) if ((picture.data[((y + row) * picture.width + x + column) * 4 + 3] ?? 0) > 0) return column + 1;
    }
    return 0;
  });
  const space = Math.max(1, Math.ceil(Math.max(0, ...widths) / 3));
  return widths.map((w) => w || space);
}

/** The colours of a picture that can be seen, each with its number of pixels, the most used first. */
export function colorsOf({ data }: ImageData8): Map<string, number> {
  const count = new Map<number, number>();
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] === 0) continue;
    const c = ((data[i] as number) << 16) | ((data[i + 1] as number) << 8) | (data[i + 2] as number);
    count.set(c, (count.get(c) ?? 0) + 1);
  }
  return new Map([...count].sort((a, b) => b[1] - a[1] || a[0] - b[0]).map(([c, n]) => [`#${c.toString(16).padStart(6, '0')}`, n]));
}

/** A picture in the colours of a palette. How much is seen through stays, and so does every colour that the palette does not name. */
export function inPalette(picture: ImageData8, palette: Palette): ImageData8 {
  const swaps = new Map(Object.entries(palette).map(([from, to]) => [Number.parseInt(from.slice(1), 16), Number.parseInt(to.slice(1), 16)]));
  const data = picture.data.slice();
  for (let i = 0; i < data.length; i += 4) {
    const to = swaps.get(((data[i] as number) << 16) | ((data[i + 1] as number) << 8) | (data[i + 2] as number));
    if (to === undefined) continue;
    data[i] = to >> 16;
    data[i + 1] = (to >> 8) & 255;
    data[i + 2] = to & 255;
  }
  return { ...picture, data };
}
