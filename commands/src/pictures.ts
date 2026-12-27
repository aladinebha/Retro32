/**
 * The picture files of a project: PNG files under `assets/`, held in the document as the bytes they are (ADR 0033). A picture that several places
 * ask for is read once; the last ones read are kept, up to a number of pixels.
 */
import { cutProblem, decodePng, type ImageData8, PngError, pngSize, type Sheet } from '@retro32/runtime';
import type { Files } from './files.ts';
import { isRObject, type RObject } from './json.ts';

/** Whether an asset's `source` is a file of the project (and not one of the engine's own). */
export const isPictureFile = (source: string): boolean => source.startsWith('assets/') && source.endsWith('.png');

/** Bytes that hold the start of a PNG file with its size. */
const HEADER_BYTES = 33;

/**
 * Pixels that the pictures of a project have together at most. A small file can hold a large picture, so files are not counted but pixels. This is for a
 * game of several scenes: what one scene may bring to the graphics card has a limit of its own (`runtime/src/scene-art.ts`, ADR 0067).
 */
export const PROJECT_PIXELS = 67_108_864;
/** Pixels that stay unpacked here, for the next one who asks: 128 MiB. */
const KEPT_PIXELS = 33_554_432;

/** The pictures that were read last, by the bytes they come from, and what is wrong with those that cannot be read. */
const kept = new Map<Uint8Array, ImageData8>();
const damaged = new WeakMap<Uint8Array, PngError>();

/** The pixels of a picture file. Throws a `PngError` with a sentence when the file is missing or is no picture. */
export function pictureOf(files: Files, source: string): ImageData8 {
  const bytes = files.get(source);
  if (bytes === undefined) throw new PngError(`There is no file ${source} in the project.`);
  if (typeof bytes === 'string') throw new PngError('This is not a PNG picture.');
  const known = damaged.get(bytes);
  if (known) throw known;
  let found = kept.get(bytes);
  if (!found) {
    try {
      found = decodePng(bytes);
    } catch (e) {
      if (e instanceof PngError) damaged.set(bytes, e);
      throw e;
    }
  }
  // Put last again, so that what goes first is what nobody has asked for longest.
  kept.delete(bytes);
  kept.set(bytes, found);
  let pixels = 0;
  for (const p of kept.values()) pixels += p.width * p.height;
  for (const [key, p] of kept) {
    if (pixels <= KEPT_PIXELS || key === bytes) break;
    pixels -= p.width * p.height;
    kept.delete(key);
  }
  return found;
}

/** The size of a picture file from its first bytes, or `undefined` when it has none. */
export function pictureSizeOf(files: Files, source: string): { width: number; height: number } | undefined {
  const bytes = files.get(source);
  if (!(bytes instanceof Uint8Array)) return undefined;
  try {
    return pngSize(bytes.subarray(0, HEADER_BYTES));
  } catch {
    return undefined;
  }
}

/** The pixels of these picture files together, from their first bytes. */
export const pixelCount = (files: Files, paths: Iterable<string>): number =>
  [...paths].reduce((sum, path) => {
    const size = pictureSizeOf(files, path);
    return sum + (size ? size.width * size.height : 0);
  }, 0);

/** The pixels that the palettes of the project's sheets add: each is one more copy of its picture. `now` is a picture that is not written yet. */
export function palettePixels(project: RObject, files: Files, now?: { source: string; pixels: number }): number {
  let sum = 0;
  for (const a of Array.isArray(project.assets) ? project.assets : []) {
    if (!isRObject(a) || a.kind !== 'atlas' || typeof a.source !== 'string' || !isPictureFile(a.source) || !isRObject(a.palettes)) continue;
    sum += Object.keys(a.palettes).length * (now?.source === a.source ? now.pixels : pixelCount(files, [a.source]));
  }
  return sum;
}

export const tooManyPixels = (count: number): string =>
  `the pictures of the project have ${(count / 1e6).toFixed(1)} million pixels together, and there is room for ${(PROJECT_PIXELS / 1e6).toFixed(1)} million`;

/** The picture files that the atlases and textures of a project name, each once. */
export function pictureFilesOf(project: RObject): string[] {
  const out = new Set<string>();
  for (const a of Array.isArray(project.assets) ? project.assets : [])
    if (isRObject(a) && (a.kind === 'atlas' || a.kind === 'texture') && typeof a.source === 'string' && isPictureFile(a.source)) out.add(a.source);
  return [...out];
}

/** What is wrong with the pictures of a project, one sentence for each asset: a file that is missing or damaged, or frames outside the picture. */
export function pictureProblems(project: RObject, files: Files): string[] {
  // Counted before any picture is unpacked.
  const pixels = pixelCount(files, pictureFilesOf(project)) + palettePixels(project, files);
  if (pixels > PROJECT_PIXELS) return [tooManyPixels(pixels)];
  const out: string[] = [];
  for (const a of Array.isArray(project.assets) ? project.assets : []) {
    if (!isRObject(a) || (a.kind !== 'atlas' && a.kind !== 'texture') || typeof a.source !== 'string' || !isPictureFile(a.source)) continue;
    const where = `asset "${String(a.id)}" (${a.source})`;
    try {
      const picture = pictureOf(files, a.source);
      const problem = a.kind === 'atlas' ? cutProblem(a as unknown as Sheet, picture) : undefined;
      if (problem) out.push(`${where}: ${problem}, and the picture is ${picture.width}x${picture.height}`);
    } catch (e) {
      if (!(e instanceof PngError)) throw e;
      out.push(`${where}: ${e.message}`);
    }
  }
  return out;
}
