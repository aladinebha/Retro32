/**
 * The picture files of a project: PNG files under `assets/`, held in the document as base64 text (ADR 0023). A picture that several places ask for is
 * read once; the last ones read are kept, up to a number of pixels.
 */
import { bytesOfBase64, cutProblem, decodePng, type ImageData8, PngError, pngSize, type Sheet } from '@retro32/runtime';
import { isRObject, type RObject } from './json.ts';

/** Whether an asset's `source` is a file of the project (and not one of the engine's own). */
export const isPictureFile = (source: string): boolean => source.startsWith('assets/');

/** Characters of base64 text that hold the start of a PNG file with its size. */
const HEADER_CHARS = 44;

/** Pixels that the pictures of a project have together at most. A small file can hold a large picture, so files are not counted but pixels: on the graphics card these take 64 MiB. */
export const PROJECT_PIXELS = 16_777_216;

const kept = new Map<string, ImageData8 | PngError>();

const missing = (source: string): PngError => new PngError(`There is no file ${source} in the project.`);

/** The pixels of a picture file. Throws a `PngError` with a sentence when the file is missing or is no picture. */
export function pictureOf(files: ReadonlyMap<string, string>, source: string): ImageData8 {
  const text = files.get(source);
  if (text === undefined) throw missing(source);
  let found = kept.get(text);
  if (!found) {
    try {
      const bytes = bytesOfBase64(text);
      if (!bytes) throw new PngError('This is not a PNG picture.');
      found = decodePng(bytes);
    } catch (e) {
      if (!(e instanceof PngError)) throw e;
      found = e;
    }
  }
  // Put last again, so that what goes first is what nobody has asked for longest.
  kept.delete(text);
  kept.set(text, found);
  let pixels = 0;
  for (const p of kept.values()) if (!(p instanceof PngError)) pixels += p.width * p.height;
  for (const [key, p] of kept) {
    if (pixels <= PROJECT_PIXELS || key === text) break;
    if (!(p instanceof PngError)) pixels -= p.width * p.height;
    kept.delete(key);
  }
  if (found instanceof PngError) throw found;
  return found;
}

/** The size of a picture file from its first bytes, or `undefined` when it has none. */
export function pictureSizeOf(files: ReadonlyMap<string, string>, source: string): { width: number; height: number } | undefined {
  const bytes = bytesOfBase64(files.get(source)?.slice(0, HEADER_CHARS) ?? '');
  try {
    return bytes && pngSize(bytes);
  } catch {
    return undefined;
  }
}

/** The pixels of these picture files together, from their first bytes. */
export const pixelCount = (files: ReadonlyMap<string, string>, paths: Iterable<string>): number =>
  [...paths].reduce((sum, path) => {
    const size = pictureSizeOf(files, path);
    return sum + (size ? size.width * size.height : 0);
  }, 0);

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
export function pictureProblems(project: RObject, files: ReadonlyMap<string, string>): string[] {
  // Counted before any picture is unpacked.
  const pixels = pixelCount(files, pictureFilesOf(project));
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
