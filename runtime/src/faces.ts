/**
 * `builtin:sans`, `builtin:sans-bold` and `builtin:serif`: letters as the computer itself writes them, large and smooth, for texts that are as sharp as
 * the window. No font comes with a game: the picture is drawn when the game is loaded, with a font that is there.
 *
 * Not every computer has the same fonts, and a line should end at the same word on all of them. So each letter has its width in the project (those of
 * Arial and Times New Roman, which most computers have, or one that is made to the same measure), and is drawn a little narrower or wider where the
 * font is another one. Where nothing can draw letters, as in a test without a browser, the small ones of `builtin:letters` take their place.
 */
import type { ImageData8 } from '@retro32/renderer/resources';
import { LETTERS_FONT, LETTERS_GRID, lettersAtlas } from './letters.ts';

/** In frame order. A project keeps its own copy of it, so it must never change: a character that comes later goes behind the others. */
const CHARS =
  ' !"#$%&\'()*+,-./0123456789:;<=>?@ABCDEFGHIJKLMNOPQRSTUVWXYZ[\\]^_`abcdefghijklmnopqrstuvwxyz{|}~¡¢£¤¥¦§¨©ª«¬®¯°±²³´µ¶·¸¹º»¼½¾¿ÀÁÂÃÄÅÆÇÈÉÊËÌÍÎÏÐÑÒÓÔÕÖ×ØÙÚÛÜÝÞßàáâãäåæçèéêëìíîïðñòóôõö÷øùúûüýþÿĀāĂăĄąĆćĈĉĊċČčĎďĐđĒēĔĕĖėĘęĚěĜĝĞğĠġĢģĤĥĦħĨĩĪīĬĭĮįİıĲĳĴĵĶķĸĹĺĻļĽľĿŀŁłŃńŅņŇňŉŊŋŌōŎŏŐőŒœŔŕŖŗŘřŚśŜŝŞşŠšŢţŤťŦŧŨũŪūŬŭŮůŰűŲųŴŵŶŷŸŹźŻżŽžſ–—‘’‚“”„†•…‹›€™←↑→↓■▲▶▼◀●★♥✓';

/** How wide they are, in thousandths of the size of the letters. */
const SANS = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584,
  556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278,
  469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260,
  334, 584, 333, 556, 556, 556, 556, 260, 556, 333, 737, 370, 556, 584, 737, 552, 400, 549, 333, 333, 333, 576, 537, 333, 333, 333, 365, 556, 834, 834, 834,
  611, 667, 667, 667, 667, 667, 667, 1000, 722, 667, 667, 667, 667, 278, 278, 278, 278, 722, 722, 778, 778, 778, 778, 778, 584, 778, 722, 722, 722, 722, 667,
  667, 611, 556, 556, 556, 556, 556, 556, 889, 500, 556, 556, 556, 556, 278, 278, 278, 278, 556, 556, 556, 556, 556, 556, 556, 549, 611, 556, 556, 556, 556,
  500, 556, 500, 667, 556, 667, 556, 667, 556, 722, 500, 722, 500, 722, 500, 722, 500, 722, 615, 722, 556, 667, 556, 667, 556, 667, 556, 667, 556, 667, 556,
  778, 556, 778, 556, 778, 556, 778, 556, 722, 556, 722, 556, 278, 278, 278, 278, 278, 278, 278, 222, 278, 278, 735, 444, 500, 222, 667, 500, 500, 556, 222,
  556, 222, 556, 292, 556, 334, 556, 222, 722, 556, 722, 556, 722, 556, 604, 723, 556, 778, 556, 778, 556, 778, 556, 1000, 944, 722, 333, 722, 333, 722, 333,
  667, 500, 667, 500, 667, 500, 667, 500, 611, 278, 611, 375, 611, 278, 722, 556, 722, 556, 722, 556, 722, 556, 722, 556, 722, 556, 944, 722, 667, 500, 667,
  611, 500, 611, 500, 611, 500, 222, 556, 1000, 222, 222, 222, 333, 333, 333, 556, 350, 1000, 333, 333, 556, 1000, 1000, 500, 1000, 500, 604, 990, 917, 990,
  917, 604, 1045, 594, 884,
];
const BOLD = [
  278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 333, 333, 584, 584, 584,
  611, 975, 722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722, 611, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 333, 278, 333,
  584, 556, 333, 556, 611, 556, 611, 556, 333, 611, 611, 278, 278, 556, 278, 889, 611, 611, 611, 611, 389, 556, 333, 611, 556, 778, 556, 556, 500, 389, 280,
  389, 584, 333, 556, 556, 556, 556, 280, 556, 333, 737, 370, 556, 584, 737, 552, 400, 549, 333, 333, 333, 576, 556, 333, 333, 333, 365, 556, 834, 834, 834,
  611, 722, 722, 722, 722, 722, 722, 1000, 722, 667, 667, 667, 667, 278, 278, 278, 278, 722, 722, 778, 778, 778, 778, 778, 584, 778, 722, 722, 722, 722, 667,
  667, 611, 556, 556, 556, 556, 556, 556, 889, 556, 556, 556, 556, 556, 278, 278, 278, 278, 611, 611, 611, 611, 611, 611, 611, 549, 611, 611, 611, 611, 611,
  556, 611, 556, 722, 556, 722, 556, 722, 556, 722, 556, 722, 556, 722, 556, 722, 556, 722, 719, 722, 611, 667, 556, 667, 556, 667, 556, 667, 556, 667, 556,
  778, 611, 778, 611, 778, 611, 778, 611, 722, 611, 722, 611, 278, 278, 278, 278, 278, 278, 278, 278, 278, 278, 785, 556, 556, 278, 722, 556, 556, 611, 278,
  611, 278, 611, 385, 611, 479, 611, 278, 722, 611, 722, 611, 722, 611, 708, 723, 611, 778, 611, 778, 611, 778, 611, 1000, 944, 722, 389, 722, 389, 722, 389,
  667, 556, 667, 556, 667, 556, 667, 556, 611, 333, 611, 479, 611, 333, 722, 611, 722, 611, 722, 611, 722, 611, 722, 611, 722, 611, 944, 778, 667, 556, 667,
  611, 500, 611, 500, 611, 500, 278, 556, 1000, 278, 278, 278, 500, 500, 500, 556, 350, 1000, 333, 333, 556, 1000, 1000, 500, 1000, 500, 604, 990, 917, 990,
  917, 604, 1045, 594, 884,
];
const SERIF = [
  250, 333, 408, 500, 500, 833, 778, 180, 333, 333, 500, 564, 250, 333, 250, 278, 500, 500, 500, 500, 500, 500, 500, 500, 500, 500, 278, 278, 564, 564, 564,
  444, 921, 722, 667, 667, 722, 611, 556, 722, 722, 333, 389, 722, 611, 889, 722, 722, 556, 722, 667, 556, 611, 722, 722, 944, 722, 722, 611, 333, 278, 333,
  469, 500, 333, 444, 500, 444, 500, 444, 333, 500, 500, 278, 278, 500, 278, 778, 500, 500, 500, 500, 333, 389, 278, 500, 500, 722, 500, 500, 444, 480, 200,
  480, 541, 333, 500, 500, 500, 500, 200, 500, 333, 760, 276, 500, 564, 760, 500, 400, 549, 300, 300, 333, 576, 453, 333, 333, 300, 310, 500, 750, 750, 750,
  444, 722, 722, 722, 722, 722, 722, 889, 667, 611, 611, 611, 611, 333, 333, 333, 333, 722, 722, 722, 722, 722, 722, 722, 564, 722, 722, 722, 722, 722, 722,
  556, 500, 444, 444, 444, 444, 444, 444, 667, 444, 444, 444, 444, 444, 278, 278, 278, 278, 500, 500, 500, 500, 500, 500, 500, 549, 500, 500, 500, 500, 500,
  500, 500, 500, 722, 444, 722, 444, 722, 444, 667, 444, 667, 444, 667, 444, 667, 444, 722, 646, 722, 500, 611, 444, 611, 444, 611, 444, 611, 444, 611, 444,
  722, 500, 722, 500, 722, 500, 722, 500, 722, 500, 722, 500, 333, 278, 333, 278, 333, 278, 333, 278, 333, 278, 708, 552, 389, 278, 722, 500, 500, 611, 278,
  611, 278, 611, 406, 611, 344, 611, 278, 722, 500, 722, 500, 722, 500, 604, 702, 495, 722, 500, 722, 500, 722, 500, 889, 722, 667, 333, 667, 333, 667, 333,
  556, 389, 556, 389, 556, 389, 556, 389, 611, 278, 611, 427, 611, 278, 722, 500, 722, 500, 722, 500, 722, 500, 722, 500, 722, 500, 944, 722, 722, 500, 722,
  611, 444, 611, 444, 611, 444, 278, 500, 1000, 333, 333, 333, 444, 444, 444, 500, 350, 1000, 333, 333, 500, 980, 1000, 500, 1000, 500, 604, 990, 917, 990, 917,
  604, 1045, 594, 884,
];

interface Face {
  /** Pixels of the size of the letters, as in "48px Arial". */
  size: number;
  css: string;
  widths: readonly number[];
}

const FACES = {
  sans: { size: 48, css: 'Arial, "Liberation Sans", Helvetica, sans-serif', widths: SANS },
  'sans-bold': { size: 48, css: 'Arial, "Liberation Sans", Helvetica, sans-serif', widths: BOLD },
  serif: { size: 80, css: '"Times New Roman", "Liberation Serif", Times, serif', widths: SERIF },
} as const satisfies Record<string, Face>;
export type FaceName = keyof typeof FACES;
export const FACE_NAMES = Object.keys(FACES) as FaceName[];

const COLUMNS = 16;

/** Of a cell: how much room there is around the widest letter, and where the line is on which the letters stand. */
function cellOf({ size, widths }: Face): { cell: [number, number]; pad: number; base: number } {
  const pad = Math.ceil(size * 0.08);
  return { cell: [Math.ceil((Math.max(...widths) * size) / 1000) + 2 * pad, Math.ceil(size * 1.24)], pad, base: Math.ceil(size * 0.98) };
}

/** How the picture is cut, and which characters its frames show: what an atlas asset for it holds. */
export function faceOf(name: FaceName) {
  const face: Face = FACES[name];
  return {
    grid: { cell: cellOf(face).cell, columns: COLUMNS, frames: CHARS.length },
    font: {
      chars: CHARS,
      widths: face.widths.map((w) => Math.round((w * face.size) / 1000)),
      spacing: 0,
      lineHeight: Math.round(face.size * 1.2),
      shadow: Math.round(face.size / 16),
    },
  };
}

/** Something to draw letters on, where there is a browser. */
function paper(width: number, height: number): OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D | undefined {
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true }) ?? undefined;
  if (typeof document === 'undefined') return undefined;
  const canvas = document.createElement('canvas');
  Object.assign(canvas, { width, height });
  return canvas.getContext('2d', { willReadFrequently: true }) ?? undefined;
}

export function faceAtlas(name: FaceName): ImageData8 {
  const face: Face = FACES[name];
  const { grid, font } = faceOf(name);
  const [w, h] = grid.cell;
  const [width, height] = [COLUMNS * w, Math.ceil(CHARS.length / COLUMNS) * h];
  const { pad, base } = cellOf(face);
  const page = paper(width, height);
  if (!page) return coarse(width, height, name);
  page.font = `${name === 'sans-bold' ? 'bold ' : ''}${face.size}px ${face.css}`;
  page.fillStyle = '#fff';
  [...CHARS].forEach((c, i) => {
    const [x, y] = [(i % COLUMNS) * w, Math.floor(i / COLUMNS) * h];
    const has = page.measureText(c).width;
    page.save();
    page.beginPath();
    page.rect(x, y, w, h);
    page.clip();
    page.translate(x + pad, y + base);
    if (has > 0) page.scale(Math.min(1.5, Math.max(0.6, font.widths[i]! / has)), 1);
    page.fillText(c, 0, 0);
    page.restore();
  });
  const { data } = page.getImageData(0, 0, width, height);
  const out = new Uint8Array(data.length).fill(255);
  // White everywhere, also where nothing is seen: then the edge of a letter does not get dark when it is made smaller.
  for (let k = 3; k < data.length; k += 4) out[k] = data[k]!;
  return { width, height, data: out };
}

/** The small letters, enlarged. */
function coarse(width: number, height: number, name: FaceName): ImageData8 {
  const face: Face = FACES[name];
  const { grid, font } = faceOf(name);
  const { pad, base } = cellOf(face);
  const small = lettersAtlas();
  const known = [...LETTERS_FONT.chars];
  const [sw, sh] = LETTERS_GRID.cell;
  const data = new Uint8Array(width * height * 4).map((_, k) => (k % 4 === 3 ? 0 : 255));
  // A capital has seven rows, and stands on the tenth of its cell.
  const tall = Math.floor((face.size * 0.65) / 7);
  [...CHARS].forEach((c, i) => {
    if (c === ' ') return;
    const frame = known.indexOf(known.includes(c) ? c : '?');
    const wide = Math.max(1, Math.min(tall, Math.floor(font.widths[i]! / LETTERS_FONT.widths[frame]!)));
    const [x0, y0] = [(i % COLUMNS) * grid.cell[0] + pad, Math.floor(i / COLUMNS) * grid.cell[1] + base - 10 * tall];
    const [fx, fy] = [(frame % LETTERS_GRID.columns) * sw, Math.floor(frame / LETTERS_GRID.columns) * sh];
    for (let y = 0; y < sh * tall; y++)
      for (let x = 0; x < sw * wide; x++) {
        const from = (fy + Math.floor(y / tall)) * small.width + fx + Math.floor(x / wide);
        if (small.data[from * 4 + 3]! > 0) data[((y0 + y) * width + x0 + x) * 4 + 3] = 255;
      }
  });
  return { width, height, data };
}
