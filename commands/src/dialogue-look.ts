/**
 * What a new dialogue player looks like: where its parts are in a picture of any size, and the box, the buttons and the mark that are
 * drawn for it. The drawing becomes a picture of the project, so that somebody can paint over it; the parts are ordinary entities.
 */
import type { ImageData8 } from '@retro32/runtime';

import { type Colour, colour, mix, Paint } from './paint.ts';

type Pair = [number, number];

export interface DialogueLayout {
  /** The whole thing is this many times as large as it is laid out, so that the letters can be read in a large picture. */
  unit: number;
  /** Lines of words in the box. */
  lines: number;
  box: { at: Pair; size: Pair };
  name: { at: Pair };
  line: { at: Pair; width: number };
  mark: { at: Pair };
  /** The middle of every choice. */
  choices: { at: Pair[]; size: Pair };
  /** Where characters stand (their feet), and how large they are. */
  stage: { at: { Left: Pair; Middle: Pair; Right: Pair }; scale: number };
  /** The picture of whoever speaks, in the box. */
  face: { at: Pair; scale: number } | undefined;
}

export interface LayoutOptions {
  /** The picture of the game. */
  width: number;
  height: number;
  /** Of the letters. */
  lineHeight: number;
  /** The largest frame of the characters, if any have pictures. */
  character?: Pair | undefined;
  /** Whether whoever speaks is seen in the box. */
  face?: boolean;
}

/** How far the mark reaches, and the space around the words. */
const MARK: Pair = [9, 5];
const PAD = 6;
const CHOICES = 6;

const clamp = (v: number, least: number, most: number): number => Math.max(least, Math.min(most, v));

export function layOutDialogue(o: LayoutOptions): DialogueLayout {
  const unit = Math.max(1, Math.min(Math.floor(o.height / 200), Math.floor(o.width / 240)));
  const [width, height] = [Math.floor(o.width / unit), Math.floor(o.height / unit)];
  const margin = clamp(Math.round(width / 40), 2, 12);
  const lines = height >= 200 ? 3 : 2;
  const inner = (lines + 1) * o.lineHeight + 2;
  const size: Pair = [width - 2 * margin, inner + 2 * PAD];
  const [left, top] = [margin, Math.max(0, height - margin - size[1])];

  const [frameWidth, frameHeight] = o.character ?? [0, 0];
  const faceScale = frameHeight > inner ? inner / frameHeight : Math.floor(inner / Math.max(1, frameHeight));
  const faceWidth = Math.ceil(frameWidth * faceScale);
  const face = o.face && frameHeight > 0 && faceWidth < size[0] / 2;
  const words = left + PAD + 2 + (face ? faceWidth + PAD : 0);

  // The choices stand above the box, in the middle of what is free there.
  const free = top - 2 * margin;
  const step = clamp(Math.floor(free / CHOICES), o.lineHeight + 2, o.lineHeight + 10);
  const first = Math.max(0, Math.round(margin + (free - step * CHOICES) / 2));
  const choices = Array.from({ length: CHOICES }, (_, i): Pair => [Math.round(width / 2), first + Math.floor(step * (i + 0.5))]);

  // Small characters stand on the box, as large as they fit; those that are taller than the space above it stand behind it.
  const tall = frameHeight > top;
  const feet = tall ? height : top + 1;
  const place = (part: number): Pair => [Math.round(width * part), feet];
  return {
    unit,
    lines,
    box: { at: [left, top], size },
    name: { at: [words, top + PAD] },
    line: { at: [words, top + PAD + o.lineHeight + 2], width: Math.max(8, left + size[0] - PAD - 2 - words) },
    mark: { at: [left + size[0] - PAD - MARK[0], top + size[1] - PAD - MARK[1] + 2] },
    choices: { at: choices, size: [Math.min(width - 4 * margin, 240), step - (step > o.lineHeight + 6 ? 4 : 1)] },
    stage: {
      at: { Left: place(0.22), Middle: place(0.5), Right: place(0.78) },
      scale: frameHeight > 0 && !tall ? clamp(Math.floor((0.9 * top) / frameHeight), 1, 8) : 1,
    },
    face: face ? { at: [left + PAD + 2 + Math.floor(faceWidth / 2), top + size[1] - PAD], scale: faceScale } : undefined,
  };
}

/** The colours of the box and of the buttons: a dark edge, a light line in it, and what is inside, from the top to the bottom. */
export interface DialogueColours {
  edge: string;
  box: { line: string; from: string; to: string };
  button: { line: string; from: string; to: string };
  mark: string;
}

const NIGHT: DialogueColours = {
  edge: '#0e0e20',
  box: { line: '#d6dcff', from: '#2c3268ec', to: '#141638ec' },
  button: { line: '#a0a8ec', from: '#464e96f6', to: '#303674f6' },
  mark: '#ffec96',
};
/** Shades between the top and the bottom of a panel: a few, as an old console would have it. */
const BANDS = 5;

/** What the frames of the picture are. */
export const LOOK_FRAMES = { box: 0, choice: 1, mark: 2 } as const;

/** Draws the box and a button in these sizes, and the mark that says that it goes on, into one picture. */
export function drawDialogueLook(
  box: Pair,
  choice: Pair,
  colours: DialogueColours = NIGHT,
): { picture: ImageData8; rects: [number, number, number, number][] } {
  const under = box[1] + 1;
  const rects: [number, number, number, number][] = [
    [0, 0, ...box],
    [0, under, ...choice],
    [choice[0] + 1, under, ...MARK],
  ];
  const [width, height] = [Math.max(box[0], choice[0] + 1 + MARK[0]), under + Math.max(choice[1], MARK[1])];
  const picture: ImageData8 = { width, height, data: new Uint8Array(width * height * 4) };
  const [first, second, mark] = rects.map((r) => new Paint(picture, ...r)) as [Paint, Paint, Paint];
  const edge = colour(colours.edge);
  panel(first, edge, colours.box);
  panel(second, edge, colours.button);
  for (let y = 0; y < MARK[1]; y++)
    for (let x = y; x < MARK[0] - y; x++) mark.dot(x, y, x === y || x === MARK[0] - 1 - y || y === 0 ? edge : colour(colours.mark));
  return { picture, rects };
}

/** A panel with a dark edge, a light line in it, and corners that are cut off. */
function panel(p: Paint, edge: Colour, look: DialogueColours['box']): void {
  const [line, from, to] = [colour(look.line), colour(look.from), colour(look.to)];
  for (let y = 0; y < p.height; y++) {
    const fill = mix(from, to, Math.floor((y * BANDS) / p.height) / (BANDS - 1));
    for (let x = 0; x < p.width; x++) {
      const [dx, dy] = [Math.min(x, p.width - 1 - x), Math.min(y, p.height - 1 - y)];
      // How far inside the edge a pixel is, where the corners count as further out.
      const deep = Math.min(dx, dy, dx + dy - 1);
      if (deep >= 0) p.dot(x, y, deep === 0 || deep === 2 ? edge : deep === 1 ? line : fill);
    }
  }
}
