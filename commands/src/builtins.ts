/**
 * What an agent needs to know about the built-in art and meshes: what each one
 * is, and the grid that cuts an image into frames. The sizes come from the
 * sources themselves (the host measures them); the notes and grids here are
 * written by hand, and a test in tools checks that they cover exactly the
 * sources the engine has and that every grid fits its image.
 */
import { BUILTIN_SOURCES, faceOf, LETTERS_FONT, LETTERS_GRID, type SheetFont } from '@retro32/runtime';
import type { BuiltinInfo } from './types.ts';

export interface BuiltinNote {
  source: string;
  /** The asset kinds this source can back. */
  kinds: readonly ('atlas' | 'texture' | 'mesh')[];
  description: string;
  /** The grid to give an atlas of this image (frame i is at column i mod columns, row i div columns). */
  grid?: { cell: readonly [number, number]; columns: number; frames: number };
  /** For letters: which characters the frames show, so that Text2D can write with them. */
  font?: SheetFont;
}

export const BUILTIN_NOTES: readonly BuiltinNote[] = [
  {
    source: 'builtin:hero',
    kinds: ['atlas', 'texture'],
    description: 'A small hero: four 32x32 walk frames in one row (128x32).',
    grid: { cell: [32, 32], columns: 4, frames: 4 },
  },
  {
    source: 'builtin:tiles',
    kinds: ['atlas', 'texture'],
    description: 'A 64x16 strip of 16x16 tiles: ground top, ground fill, hill, sparkle.',
    grid: { cell: [16, 16], columns: 4, frames: 4 },
  },
  {
    source: 'builtin:level',
    kinds: ['atlas', 'texture'],
    description: 'A 160x32 strip of 32x32 level pieces: ground block, stone block, platform piece, bush, cloud.',
    grid: { cell: [32, 32], columns: 5, frames: 5 },
  },
  {
    source: 'builtin:coin',
    kinds: ['atlas', 'texture'],
    description: 'A spinning coin: four 16x16 frames (face, turning, edge, turning back).',
    grid: { cell: [16, 16], columns: 4, frames: 4 },
  },
  {
    source: 'builtin:flag',
    kinds: ['atlas', 'texture'],
    description: 'The goal flag: two 32x48 frames; the pole base is at (4, 48) of each cell.',
    grid: { cell: [32, 48], columns: 2, frames: 2 },
  },
  {
    source: 'builtin:particles',
    kinds: ['atlas'],
    description: 'Eight 16x16 pictures for particles, white so that a colour can be laid over them: soft dot, square, star, smoke, drop, leaf, flake, ring.',
    grid: { cell: [16, 16], columns: 8, frames: 8 },
  },
  {
    source: 'builtin:letters',
    kinds: ['atlas', 'texture'],
    description:
      'The letters to write texts with (Text2D): white, 7 pixels high, as wide as each letter needs, with lower case, the accents of European languages, digits, punctuation and the signs ←→↑↓▶◀▲▼♥★♪✓.',
    grid: LETTERS_GRID,
    font: LETTERS_FONT,
  },
  {
    source: 'builtin:sans',
    kinds: ['atlas'],
    description:
      'Smooth letters in the font of the computer that shows the game (Arial or one like it), 48 pixels large: for texts as sharp as the window. Give the Text2D a scale: 0.35 for lines, 0.25 for small ones.',
    ...faceOf('sans'),
  },
  {
    source: 'builtin:sans-bold',
    kinds: ['atlas'],
    description: 'The same in bold, for buttons, numbers and names.',
    ...faceOf('sans-bold'),
  },
  {
    source: 'builtin:serif',
    kinds: ['atlas'],
    description: 'Smooth letters with serifs (Times New Roman or one like it), 80 pixels large: for titles and old papers.',
    ...faceOf('serif'),
  },
  {
    source: 'builtin:font',
    kinds: ['atlas', 'texture'],
    description:
      'An 8x8 pixel font, white with a dark shadow: 41 frames in the order of the characters 0123456789/!-: ABCDEFGHIJKLMNOPQRSTUVWXYZ (digit d is frame d, "/" is frame 10). For single digits as sprites; texts look better with builtin:letters.',
    grid: { cell: [8, 8], columns: 16, frames: 41 },
    font: { chars: '0123456789/!-: ABCDEFGHIJKLMNOPQRSTUVWXYZ' },
  },
  {
    source: 'builtin:banner',
    kinds: ['atlas', 'texture'],
    description: 'Four 96x16 text banners: 0 "CLEAR!" (gold, double size), 1 "PRESS ENTER", 2 "GEMS", 3 "COINS" (white).',
    grid: { cell: [96, 16], columns: 1, frames: 4 },
  },
  { source: 'builtin:crate', kinds: ['texture', 'atlas'], description: 'A 32x32 wooden crate texture.' },
  { source: 'builtin:checker', kinds: ['texture', 'atlas'], description: 'A 16x16 two-tone checker for floors; repeats when the texture asset has repeat on.' },
  {
    source: 'builtin:cube',
    kinds: ['mesh'],
    description: 'A unit cube centred on the origin (12 triangles), one UV square per face. Can be shaped: size, taper, colours (mesh.createPrimitive).',
  },
  {
    source: 'builtin:sphere',
    kinds: ['mesh'],
    description: 'A ball of diameter 1 with 8 corners around, centred on the origin (48 triangles). Can be shaped: size, corners, smooth, colours.',
  },
  {
    source: 'builtin:cylinder',
    kinds: ['mesh'],
    description: 'An upright cylinder 1 high and 1 wide, centred on the origin (32 triangles). Can be shaped: size, corners, taper, smooth, colours.',
  },
  {
    source: 'builtin:cone',
    kinds: ['mesh'],
    description: 'An upright cone 1 high and 1 wide with its tip at the top, centred on the origin (16 triangles). Can be shaped; four corners make a pyramid.',
  },
  {
    source: 'builtin:capsule',
    kinds: ['mesh'],
    description: 'A cylinder with round ends, for arms and legs: give it a height with a shape (as high as it is wide it is a ball). Can be shaped.',
  },
  {
    source: 'builtin:plane',
    kinds: ['mesh'],
    description: 'A flat plane on the XZ axes spanning [-0.5, 0.5], facing +Y (512 triangles); scale it with Transform3D, UVs repeat 8 times.',
  },
  {
    source: 'builtin:gem',
    kinds: ['mesh'],
    description: 'An octahedron gem, apexes at y = +-1 and four equator points at radius 0.6 (8 triangles, flat shaded).',
  },
  { source: 'builtin:disc', kinds: ['mesh'], description: 'A flat disc of radius 0.5 on the XZ axes facing +Y (16 triangles), meant as a blob shadow.' },
];

let cachedBuiltins: BuiltinInfo[] | undefined;

/** The size of every built-in source, measured from the source itself (the host passes this to the commands as `services.builtins`). */
export function measureBuiltins(): readonly BuiltinInfo[] {
  cachedBuiltins ??= [...BUILTIN_SOURCES].map(([source, b]): BuiltinInfo => {
    if (b.type === 'image') {
      const img = b.create();
      return { source, type: 'image', width: img.width, height: img.height };
    }
    const m = b.create();
    return { source, type: 'mesh', triangles: Math.floor(m.indices.length / 3) };
  });
  return cachedBuiltins;
}
