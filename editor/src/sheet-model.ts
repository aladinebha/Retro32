/**
 * The sprite editor's plain logic, apart from the screen: which frame is under a point, what a drag means in whole pixels, what a change of the frames
 * does to their numbers, what taking a frame out of a clip does to its events, and what a clip shows at a moment. Nothing here touches the project.
 */
import type { JsonObject, RObject } from '@retro32/commands';
import type { ImageData8 } from '@retro32/renderer/resources';
import {
  clipPosition,
  clipSeconds,
  type DefaultPivot,
  frameBounds,
  frameCount,
  framePivot,
  frameRect,
  layoutClip,
  MAX_FRAME_SIDE,
  MAX_FRAMES,
  type Rect4,
  type Sheet,
  type SheetClip,
  seenPart,
} from '@retro32/runtime';
import type { Step } from './presets.ts';

export interface Picture {
  width: number;
  height: number;
}

/** What the project uses for the pivot of a frame that has none. */
export function defaultPivotOf(project: RObject): DefaultPivot {
  const settings = project.settings as { assetDefaults?: { spritePivot?: DefaultPivot } } | undefined;
  return settings?.assetDefaults?.spritePivot ?? 'bottom-center';
}

const inside = ([x, y, w, h]: Rect4, px: number, py: number): boolean => px >= x && py >= y && px < x + w && py < y + h;

/** The frame under a point of the picture; where frames cut by hand overlap, the smallest one. */
export function frameAt(sheet: Sheet, px: number, py: number): number | undefined {
  const g = sheet.grid;
  if (g) {
    const [ox, oy] = g.origin ?? [0, 0];
    const column = Math.floor((px - ox) / g.cell[0]);
    const row = Math.floor((py - oy) / g.cell[1]);
    const i = row * g.columns + column;
    return column >= 0 && column < g.columns && row >= 0 && i < g.frames ? i : undefined;
  }
  let best: number | undefined;
  let area = Number.POSITIVE_INFINITY;
  for (const [i, r] of (sheet.rects ?? []).entries()) {
    if (!inside(r, px, py) || r[2] * r[3] >= area) continue;
    best = i;
    area = r[2] * r[3];
  }
  return best;
}

/** The whole pixels between two corners of a drag, kept inside `within`; at least one pixel, at most the largest frame. */
export function rectBetween(a: readonly [number, number], b: readonly [number, number], within: Rect4): Rect4 {
  const [wx, wy, ww, wh] = within;
  const span = (p: number, q: number, from: number, length: number): [number, number] => {
    const lo = Math.min(Math.max(Math.floor(Math.min(p, q)), from), from + length - 1);
    const hi = Math.max(Math.min(Math.ceil(Math.max(p, q)), from + length), lo + 1);
    return [lo, Math.min(hi - lo, MAX_FRAME_SIDE)];
  };
  const [x, w] = span(a[0], b[0], wx, ww);
  const [y, h] = span(a[1], b[1], wy, wh);
  return [x, y, w, h];
}

/** The box around the seen parts of several frames, when all of them share one (for the solid part of a whole sheet). */
export function seenTogether(image: ImageData8, sheet: Sheet, frames: readonly number[]): Rect4 | undefined {
  let box: [number, number, number, number] | undefined;
  for (const f of frames) {
    const s = seenPart(image, frameRect(sheet, f));
    if (!s) continue;
    const edge: [number, number, number, number] = [s[0], s[1], s[0] + s[2], s[1] + s[3]];
    box = box ? [Math.min(box[0], edge[0]), Math.min(box[1], edge[1]), Math.max(box[2], edge[2]), Math.max(box[3], edge[3])] : edge;
  }
  return box ? [box[0], box[1], box[2] - box[0], box[3] - box[1]] : undefined;
}

// -- frames cut by hand --------------------------------------------------------------------------------

/** The parameters of `sprite.slice` for a changed list of frames: `was` tells which frame each one used to be. */
export interface HandCut {
  rects: Rect4[];
  was: (number | null)[];
}

const byHand = (sheet: Sheet): { rect: Rect4; was: number | null }[] =>
  Array.from({ length: frameCount(sheet) }, (_, i) => ({ rect: frameRect(sheet, i), was: i }));
const cutOf = (frames: readonly { rect: Rect4; was: number | null }[]): HandCut => ({
  rects: frames.map((f) => [...f.rect] as unknown as Rect4),
  was: frames.map((f) => f.was),
});

export function withFrame(sheet: Sheet, rect: Rect4): HandCut | undefined {
  if (frameCount(sheet) >= MAX_FRAMES) return undefined;
  return cutOf([...byHand(sheet), { rect, was: null }]);
}

/** Without some frames; undefined when none would be left. */
export function withoutFrames(sheet: Sheet, frames: ReadonlySet<number>): HandCut | undefined {
  const left = byHand(sheet).filter((_, i) => !frames.has(i));
  return left.length > 0 ? cutOf(left) : undefined;
}

export const withFrameRect = (sheet: Sheet, frame: number, rect: Rect4): HandCut =>
  cutOf(byHand(sheet).map((f, i) => (i === frame ? { rect, was: f.was } : f)));

/** With a frame one place earlier or later in the order; undefined at the ends. */
export function withFrameMoved(sheet: Sheet, frame: number, by: -1 | 1): HandCut | undefined {
  const list = byHand(sheet);
  const to = frame + by;
  const [a, b] = [list[frame], list[to]];
  if (!a || !b) return undefined;
  list[frame] = b;
  list[to] = a;
  return cutOf(list);
}

// -- pivots and solid parts ----------------------------------------------------------------------------

export type PivotPlace = 'feet' | 'middle' | 'corner';

export function pivotAt([, , w, h]: Rect4, place: PivotPlace): [number, number] {
  return place === 'corner' ? [0, 0] : [w / 2, place === 'middle' ? h / 2 : h];
}

/** The commands that put the pivot of frames (every frame when `frames` is left out) at a place: one for the sheet when its frames are all of one size, else one for each size. */
export function pivotSteps(id: string, sheet: Sheet, frames: readonly number[] | undefined, place: PivotPlace): Step[] {
  const all = frames ?? Array.from({ length: frameCount(sheet) }, (_, i) => i);
  const bySize = new Map<string, { frames: number[]; pivot: [number, number] }>();
  for (const f of all) {
    const rect = frameRect(sheet, f);
    const key = `${rect[2]}x${rect[3]}`;
    const group = bySize.get(key) ?? { frames: [], pivot: pivotAt(rect, place) };
    group.frames.push(f);
    bySize.set(key, group);
  }
  const groups = [...bySize.values()];
  const only = groups[0];
  const step = (params: JsonObject): Step => ({ method: 'sprite.setFrameMetadata', params: { id, ...params } });
  if (!frames && only && groups.length === 1) {
    // The frames that had their own go back to following the sheet.
    const own = (sheet.frameData ?? []).filter((f) => f.pivot).map((f) => f.frame);
    return [...(own.length > 0 ? [step({ frames: own, pivot: null })] : []), step({ pivot: only.pivot })];
  }
  return groups.map((g) => step({ frames: g.frames, pivot: g.pivot }));
}

/** The collider of an entity that shows a frame: its solid part, seen from the pivot. */
export function colliderOf(
  sheet: Sheet,
  frame: number,
  fallback: DefaultPivot,
): { shape: 'rect'; size: [number, number]; offset: [number, number] } | undefined {
  const b = frameBounds(sheet, frame);
  if (!b) return undefined;
  const [px, py] = framePivot(sheet, frame, fallback);
  return { shape: 'rect', size: [b[2], b[3]], offset: [b[0] + b[2] / 2 - px, b[1] + b[3] / 2 - py] };
}

// -- clips ---------------------------------------------------------------------------------------------

export interface ClipFrames {
  frames: number[];
  events: { frame: number; name: string }[];
}

const partsOf = (c: SheetClip): { frame: number; names: string[] }[] =>
  c.frames.map((frame, i) => ({ frame, names: (c.events ?? []).filter((e) => e.frame === i).map((e) => e.name) }));
const clipOf = (parts: readonly { frame: number; names: string[] }[]): ClipFrames => ({
  frames: parts.map((p) => p.frame),
  events: parts.flatMap((p, i) => p.names.map((name) => ({ frame: i, name }))),
});

/** The frames and events of a clip, in the form that a change has. */
export const clipFrames = (c: SheetClip): ClipFrames => clipOf(partsOf(c));

/** The most frames a clip has. */
export const MAX_CLIP_FRAMES = 256;

/** With frames put in at a position (the end when it is left out); the events stay with their frames. Undefined when the clip would be too long. */
export function framesAdded(c: SheetClip, frames: readonly number[], at = c.frames.length): ClipFrames | undefined {
  if (c.frames.length + frames.length > MAX_CLIP_FRAMES) return undefined;
  const parts = partsOf(c);
  parts.splice(at, 0, ...frames.map((frame) => ({ frame, names: [] })));
  return clipOf(parts);
}

/** Without the frame at a position (its events go with it); undefined when it is the only one. */
export function frameTaken(c: SheetClip, at: number): ClipFrames | undefined {
  const parts = partsOf(c).filter((_, i) => i !== at);
  return parts.length > 0 ? clipOf(parts) : undefined;
}

export function frameMoved(c: SheetClip, at: number, by: -1 | 1): ClipFrames | undefined {
  const parts = partsOf(c);
  const [a, b] = [parts[at], parts[at + by]];
  if (!a || !b) return undefined;
  parts[at] = b;
  parts[at + by] = a;
  return clipOf(parts);
}

/** The event names at a position, as one line of text ("step, dust"), and a clip with that line changed. */
export const eventText = (c: SheetClip, at: number): string => partsOf(c)[at]?.names.join(', ') ?? '';
export function eventsSet(c: SheetClip, at: number, text: string): ClipFrames {
  const names = text
    .split(',')
    .map((t) => t.trim())
    .filter((t) => t !== '');
  return clipOf(partsOf(c).map((p, i) => (i === at ? { ...p, names: [...new Set(names)] } : p)));
}

/** A frame of a clip as it is seen: how many places one after the other show it. */
export interface Stay {
  at: number;
  places: number;
  frame: number;
}
export function staysOf(c: SheetClip): Stay[] {
  const out: Stay[] = [];
  c.frames.forEach((frame, at) => {
    const last = out.at(-1);
    if (last?.frame === frame) last.places++;
    else out.push({ at, places: 1, frame });
  });
  return out;
}

/** A frame that is seen for so many places. Events go with the places that are taken away. Undefined when the clip would be too long. */
export function stayOf(c: SheetClip, stay: Stay, places: number): ClipFrames | undefined {
  const n = Math.max(1, Math.round(places));
  if (c.frames.length + n - stay.places > MAX_CLIP_FRAMES) return undefined;
  const parts = partsOf(c);
  const kept = Array.from({ length: n }, (_, i) => (i < stay.places ? parts[stay.at + i] : undefined) ?? { frame: stay.frame, names: [] });
  parts.splice(stay.at, stay.places, ...kept);
  return clipOf(parts);
}

/** A frame, for as long as it is seen, at another place: between two others, as near as possible to the wished one. And where it is then. */
export function stayMoved(c: SheetClip, stay: Stay, wish: number): { clip: ClipFrames; at: number } {
  const parts = partsOf(c);
  const moving = parts.splice(stay.at, stay.places);
  const borders = [...staysOf(c).filter((s) => s.at !== stay.at), { at: c.frames.length }].map((s) => (s.at > stay.at ? s.at - stay.places : s.at));
  const at = borders.reduce((best, b) => (Math.abs(b - wish) < Math.abs(best - wish) ? b : best), borders[0] ?? 0);
  parts.splice(at, 0, ...moving);
  return { clip: clipOf(parts), at };
}

/** What is sent at one place, at another one. */
export function eventsMoved(c: SheetClip, from: number, to: number): ClipFrames {
  const parts = partsOf(c);
  const names = [...(parts[to]?.names ?? []), ...(parts[from]?.names ?? [])];
  return clipOf(parts.map((p, i) => (i === from && from !== to ? { ...p, names: [] } : i === to ? { ...p, names: [...new Set(names)] } : p)));
}

export const EVENT_NAME = /^[a-z0-9][a-z0-9_-]{0,63}$/;

/** A name for a new clip or palette that is not taken: `clip`, `clip-2`, … or the wished one. */
export function freeSheetName(taken: object | undefined, wish: string, plain: 'clip' | 'palette'): string {
  const base = (
    wish
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || plain
  ).slice(0, 56);
  let name = base;
  for (let n = 2; taken && Object.hasOwn(taken, name); n++) name = `${base}-${n}`;
  return name;
}

export interface Shown {
  /** The clip that is playing: the one that was asked for, or the one that follows it. */
  clip: string;
  /** The position among the frames as they are shown (there and back counts both ways). */
  index: number;
  frame: number;
  /** The names sent on this frame. */
  events: string[];
}

/** How long the preview holds the last frame of a clip that plays once, before it starts again. */
const HOLD = 0.6;

/** What the preview shows after some seconds. A clip that plays once goes on with the clip that follows (once through), or holds its last frame a moment; then it all starts again. */
export function previewAt(sheet: Sheet, name: string, seconds: number): Shown | undefined {
  const clip = sheet.clips?.[name];
  if (!clip) return undefined;
  const show = (which: string, c: SheetClip, t: number): Shown => {
    const p = clipPosition(c, t);
    return { clip: which, index: p.index, frame: p.frame, events: layoutClip(c).events.flatMap((e) => (e.index === p.index ? [e.name] : [])) };
  };
  if (clip.loop !== false) return show(name, clip, seconds);
  const length = clipSeconds(clip);
  const next = clip.next !== undefined ? sheet.clips?.[clip.next] : undefined;
  const t = seconds % (length + (next ? clipSeconds(next) : HOLD));
  // The last moment of a clip can land on its end by rounding; it still shows the last frame.
  if (t < length || !next) return show(name, clip, Math.min(t, length - 1e-9));
  return show(clip.next as string, next, t - length);
}

/** A later moment at which the preview shows the next frame: the middle of it, so that rounding cannot fall back to this one. The clip that follows has a speed of its own. */
export function nextFrameTime(sheet: Sheet, name: string, seconds: number): number {
  const clip = sheet.clips?.[name];
  if (!clip) return seconds;
  const after = (c: SheetClip, t: number): number => (Math.floor(t * c.fps + 1e-6) + 1.5) / c.fps;
  if (clip.loop !== false) return after(clip, seconds);
  const length = clipSeconds(clip);
  const next = clip.next !== undefined ? sheet.clips?.[clip.next] : undefined;
  const whole = length + (next ? clipSeconds(next) : HOLD);
  const begun = Math.floor(seconds / whole) * whole;
  const t = seconds - begun;
  const again = whole + 0.5 / clip.fps;
  if (t < length) {
    const to = after(clip, t);
    return begun + (to < length ? to : next ? length + 0.5 / next.fps : again);
  }
  const to = next ? length + after(next, t - length) : again;
  return begun + (to < whole ? to : again);
}

/** The box, seen from the pivot, that holds every frame of a clip (and of the one that follows): the preview keeps still while the frames change. */
export function clipBox(sheet: Sheet, name: string, fallback: DefaultPivot): { x: number; y: number; w: number; h: number } | undefined {
  const clip = sheet.clips?.[name];
  if (!clip) return undefined;
  const next = clip.next !== undefined ? (sheet.clips?.[clip.next]?.frames ?? []) : [];
  let [x0, y0, x1, y1] = [0, 0, 0, 0];
  for (const f of new Set([...clip.frames, ...next])) {
    const [, , w, h] = frameRect(sheet, f);
    const [px, py] = framePivot(sheet, f, fallback);
    x0 = Math.min(x0, -px);
    y0 = Math.min(y0, -py);
    x1 = Math.max(x1, w - px);
    y1 = Math.max(y1, h - py);
  }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/** The places of a clip before and after one, as they are seen: the last one comes before the first where the clip starts again. */
export function beside(clip: SheetClip, place: number): { before?: number; after?: number } {
  const n = clip.frames.length;
  const at = (i: number): number | undefined => {
    const round = clip.loop !== false && clip.loop !== 'pingpong';
    const to = round ? (i + n) % n : i;
    return to < 0 || to >= n || clip.frames[to] === clip.frames[place] ? undefined : clip.frames[to];
  };
  const [before, after] = [at(place - 1), at(place + 1)];
  return { ...(before !== undefined ? { before } : {}), ...(after !== undefined ? { after } : {}) };
}

/** The tiles that move with a clip: the frames whose tiles show it on a map. */
export const tilesMovingWith = (sheet: Sheet, name: string): number[] => (sheet.frameData ?? []).filter((f) => f.clip === name).map((f) => f.frame);

/** The same box for one frame. */
export function frameBox(sheet: Sheet, frame: number, fallback: DefaultPivot): { x: number; y: number; w: number; h: number } {
  const [, , w, h] = frameRect(sheet, frame);
  const [px, py] = framePivot(sheet, frame, fallback);
  return { x: -px, y: -py, w, h };
}

/** Which frames a tap selects: one alone, or added to (taken from) those already selected. */
export function pick(selected: ReadonlySet<number>, frame: number | undefined, add: boolean): Set<number> {
  if (frame === undefined) return add ? new Set(selected) : new Set();
  if (!add) return selected.size === 1 && selected.has(frame) ? new Set() : new Set([frame]);
  const next = new Set(selected);
  if (!next.delete(frame)) next.add(frame);
  return next;
}
