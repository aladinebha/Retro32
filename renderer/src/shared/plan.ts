/**
 * How large each part of a picture is drawn, and on what, worked out before anything is drawn: a scene with as many lines as the computer
 * draws in time, and what lies over it, letters above all, as fine as the window is.
 */
import { MAX_TARGET_DIMENSION, type PacketView, PassFlags, PassKind, type PassView, readFinish } from '@retro32/protocol';
import type { NdcRect, Picture } from './backend.ts';
import { type PresentLayout, presentLayout } from './layout.ts';
import type { Quality } from './quality.ts';

export interface Size {
  width: number;
  height: number;
}

type MostLines = Pick<Quality, 'maxLines' | 'letterLines'>;

export interface Plan {
  /** Where the picture is on the canvas, in pixels. Nothing when no pass has a size. */
  shown: PresentLayout | undefined;
  /** The same as the graphics want it. */
  rect: NdcRect;
  /** The size of what is drawn as large as the window. */
  window: Size;
  /** What is drawn on first. Nothing: right on the canvas. */
  picture: Picture | undefined;
  over: Over | undefined;
}

/** What is drawn over a scene when that has been shown enlarged. */
export interface Over {
  /** The number of its first pass. */
  from: number;
  size: Size;
  /** What it is drawn on. Nothing: right on the canvas. */
  picture: Picture | undefined;
  /** The number of a finish after it that is done before it. */
  early: number | undefined;
}

/** A picture that is shown larger than it was drawn, by so much at least, is worth a better filter, and letters that are drawn on their own. */
const ENLARGED = 0.95;

/** Where a pass says how large it is (width, height, and the shape in which it is shown); nothing for one that has no size of its own. */
function sizeAt(pass: PassView): number | undefined {
  if (pass.kind === PassKind.Scene3D) return pass.offset + 128;
  return pass.kind === PassKind.Sprites2D || pass.kind === PassKind.Lights2D ? pass.offset : undefined;
}

/** The size of what is shown with `lines` lines at most, and how much smaller that is. */
function atMost(shown: Size, lines: number): Size & { less: number } {
  const less = Math.min(1, lines / Math.max(1, shown.height), MAX_TARGET_DIMENSION / Math.max(1, shown.width));
  return { width: Math.max(1, Math.round(shown.width * less)), height: Math.max(1, Math.round(shown.height * less)), less };
}

/**
 * The first pass that has a size says which shape the picture has, so that the passes of a hybrid game line up. A pass that is drawn at the
 * size of the window makes the picture as large as it can be. `fit`: so does the one who shows the game.
 */
export function planOf(pkt: PacketView, out: Size, most: MostLines, fit: boolean): Plan {
  let first: number | undefined;
  let largest: Size = { width: 0, height: 0 };
  let asWindow = false;
  let finished = false;
  for (const pass of pkt.passes) {
    if (pass.kind === PassKind.Finish) finished = true;
    const at = sizeAt(pass);
    if (at === undefined) continue;
    first ??= at;
    if (pass.flags & PassFlags.Window) asWindow = true;
    const size = { width: pkt.view.getUint16(at, true), height: pkt.view.getUint16(at + 2, true) };
    if (size.width * size.height > largest.width * largest.height) largest = size;
  }
  if (first === undefined) return { shown: undefined, rect: [-1, -1, 1, 1], window: { ...out }, picture: undefined, over: undefined };
  const [vw, vh, num, den] = [0, 2, 4, 6].map((k) => pkt.view.getUint16(first + k, true)) as [number, number, number, number];
  const l = presentLayout(out.width, out.height, vw, vh, [num, den], fit || asWindow);
  const rect: NdcRect = [(l.x / out.width) * 2 - 1, 1 - ((l.y + l.height) / out.height) * 2, ((l.x + l.width) / out.width) * 2 - 1, 1 - (l.y / out.height) * 2];
  const { less, ...window } = atMost(l, most.maxLines);
  const enlarged = asWindow && less < ENLARGED;
  // A picture that is enlarged by less than a pixel for each is filtered; one of hard pixels never is.
  const picture = finished || (asWindow && less < 1) ? { ...(asWindow ? window : largest), rect, smooth: asWindow, enlarged } : undefined;
  return { shown: l, rect, window, picture, over: enlarged ? overOf(pkt, window, l, rect, most) : undefined };
}

/** Whether a layer in 2D has anything in it. The world of a game that is in 2D and in 3D often has nothing. */
const holds = (pkt: PacketView, pass: PassView): boolean => pkt.view.getUint32(pass.offset + 24, true) > 0;

function overOf(pkt: PacketView, window: Size, shown: Size, rect: NdcRect, most: MostLines): Over | undefined {
  const { passes } = pkt;
  const scene = passes.map((it) => it.kind).lastIndexOf(PassKind.Scene3D);
  const from = passes.findIndex((it, i) => i > scene && it.kind === PassKind.Sprites2D && (it.flags & PassFlags.Window) !== 0 && holds(pkt, it));
  if (scene < 0 || from < 0) return undefined;
  const { less, ...size } = atMost(shown, most.letterLines);
  if (size.height <= window.height) return undefined;
  const ends = [...passes.keys()].filter((i) => i > from && passes[i]!.kind === PassKind.Finish);
  // Grain that lies over all of it may as well lie under the letters. Then nothing has to be done with the whole fine picture.
  const early = ends.length === 1 && onlyGrain(pkt, passes[ends[0]!]!) ? ends[0] : undefined;
  const whole = less < 1 || (ends.length > 0 && early === undefined);
  return { from, size, picture: whole ? { ...size, rect, smooth: true, enlarged: less < ENLARGED } : undefined, early };
}

function onlyGrain(pkt: PacketView, pass: PassView): boolean {
  const { glow, vignette, bars, fade, palette } = readFinish(pkt, pass);
  return glow === 0 && vignette === 0 && bars === 0 && fade === 0 && palette.length === 0;
}
