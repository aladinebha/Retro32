/**
 * Pictures drawn as text: one character is one pixel, and a palette says which colour a character has. This is how a program (or an agent) that has no
 * picture editor draws, and how the templates keep their art where it can be read and changed.
 */
import type { ImageData8 } from '@retro32/renderer/resources';

export interface PixelArt {
  /** The colour of each character: "#rgb", "#rrggbb" or "#rrggbbaa". A dot and a space are always clear. */
  palette: Readonly<Record<string, string>>;
  /** One picture or several of the same size, each a list of lines. */
  frames: readonly (readonly string[])[];
}

/** The largest picture that can be drawn this way, on each side, and the most frames. */
export const PIXEL_ART_LIMITS = { side: 256, frames: 256 } as const;

const CLEAR = new Set(['.', ' ']);

function colourOf(text: string): [number, number, number, number] | undefined {
  if (!/^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(text)) return undefined;
  const long = text.length === 4 ? [...text.slice(1)].map((c) => c + c).join('') : text.slice(1);
  const at = (i: number): number => Number.parseInt(long.slice(i, i + 2), 16);
  return [at(0), at(2), at(4), long.length === 8 ? at(6) : 255];
}

/** Draws the frames next to each other, in rows of at most `columns`. Throws an `Error` with a sentence that names the frame and the line. */
export function drawPixels(art: PixelArt, columns = 16): { picture: ImageData8; cell: [number, number]; columns: number; frames: number } {
  const colours = new Map<string, [number, number, number, number]>();
  for (const [key, value] of Object.entries(art.palette)) {
    if ([...key].length !== 1) throw new Error(`the palette has "${key}", and a pixel is one character`);
    if (CLEAR.has(key)) throw new Error('a dot and a space are always clear: give the palette another character');
    const colour = colourOf(value);
    if (!colour) throw new Error(`"${value}" is not a colour (for "${key}"): write "#rrggbb", or "#rrggbbaa" with how solid it is`);
    colours.set(key, colour);
  }
  const { side, frames: most } = PIXEL_ART_LIMITS;
  const frames = art.frames.map((lines) => lines.map((line) => [...line]));
  if (frames.length < 1 || frames.length > most) throw new Error(`a drawing has 1 to ${most} frames, not ${frames.length}`);
  const height = frames[0]?.length ?? 0;
  const width = frames[0]?.[0]?.length ?? 0;
  if (width < 1 || height < 1 || width > side || height > side) throw new Error(`a frame has 1 to ${side} pixels on each side, not ${width}x${height}`);
  const across = Math.min(frames.length, Math.max(1, Math.min(columns, Math.floor(2048 / width))));
  const down = Math.ceil(frames.length / across);
  if (down * height > 2048) throw new Error(`${frames.length} frames of ${width}x${height} do not fit in one picture`);
  const data = new Uint8Array(across * width * down * height * 4);
  frames.forEach((lines, f) => {
    const name = frames.length === 1 ? '' : `frame ${f}, `;
    if (lines.length !== height) throw new Error(`frame ${f} has ${lines.length} lines, and frame 0 has ${height}`);
    lines.forEach((line, y) => {
      if (line.length !== width) throw new Error(`${name}line ${y} has ${line.length} pixels, and the first line has ${width}`);
      line.forEach((char, x) => {
        if (CLEAR.has(char)) return;
        const colour = colours.get(char);
        if (!colour) throw new Error(`${name}line ${y} has "${char}", which is not in the palette`);
        data.set(colour, ((Math.floor(f / across) * height + y) * across * width + (f % across) * width + x) * 4);
      });
    });
  });
  return { picture: { width: across * width, height: down * height, data }, cell: [width, height], columns: across, frames: frames.length };
}
