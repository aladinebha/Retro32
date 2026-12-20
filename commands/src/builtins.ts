/**
 * What an agent needs to know about the built-in art and meshes: what each one
 * is, and the grid that cuts an image into frames. The sizes come from the
 * sources themselves (the host measures them); the notes and grids here are
 * written by hand, and a test in tools checks that they cover exactly the
 * sources the engine has and that every grid fits its image.
 */
import { BUILTIN_SOURCES } from '@retro32/runtime';
import type { BuiltinInfo } from './types.ts';

export interface BuiltinNote {
  source: string;
  /** The asset kinds this source can back. */
  kinds: readonly ('atlas' | 'texture' | 'mesh')[];
  description: string;
  /** The grid to give an atlas of this image (frame i is at column i mod columns, row i div columns). */
  grid?: { cell: readonly [number, number]; columns: number; frames: number };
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
    source: 'builtin:font',
    kinds: ['atlas', 'texture'],
    description:
      'An 8x8 pixel font, white with a dark shadow: 41 frames in the order of the characters 0123456789/!-: ABCDEFGHIJKLMNOPQRSTUVWXYZ (digit d is frame d, "/" is frame 10).',
    grid: { cell: [8, 8], columns: 16, frames: 41 },
  },
  {
    source: 'builtin:banner',
    kinds: ['atlas', 'texture'],
    description: 'Four 96x16 text banners: 0 "CLEAR!" (gold, double size), 1 "PRESS ENTER", 2 "GEMS", 3 "COINS" (white).',
    grid: { cell: [96, 16], columns: 1, frames: 4 },
  },
  { source: 'builtin:crate', kinds: ['texture', 'atlas'], description: 'A 32x32 wooden crate texture.' },
  { source: 'builtin:checker', kinds: ['texture', 'atlas'], description: 'A 16x16 two-tone checker for floors; repeats when the texture asset has repeat on.' },
  { source: 'builtin:cube', kinds: ['mesh'], description: 'A unit cube centred on the origin (12 triangles), one UV square per face.' },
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
