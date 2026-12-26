/**
 * The pixels of the pictures and the triangles of the models that a project uses, for the page: the project's own files (`assets/<name>.png` and `.glb`) and
 * the engine's. Where a file is missing or cannot be read, a stand-in takes its place, so that one bad file does not take the whole scene away.
 */
import {
  type Files,
  isModelFile,
  isPictureFile,
  modelOf,
  PROJECT_PIXELS,
  palettePixels,
  pictureOf,
  pixelCount,
  type RObject,
  tooManyPixels,
} from '@retro32/commands';
import { cube } from '@retro32/renderer/primitives';
import { type ImageData8, MESH_VERTEX_STRIDE, SKIN_VERTEX_STRIDE } from '@retro32/renderer/resources';
import { BUILTIN_SOURCES, frameCount, frameRect, type ModelFile, modelProblem, PICTURE_LIMITS, PngError, type UnpackedArt } from '@retro32/runtime';
import { assetsOf } from './project-view.ts';

const NO_FILES: Files = new Map();
const made = new Map<string, ImageData8 | undefined>();

/** The pixels behind the source of an atlas or a texture; undefined when there are none. */
export function imageOfSource(source: string, files: Files = NO_FILES): ImageData8 | undefined {
  if (isPictureFile(source)) {
    try {
      return pictureOf(files, source);
    } catch {
      return undefined;
    }
  }
  if (!made.has(source)) {
    const b = BUILTIN_SOURCES.get(source);
    made.set(source, b?.type === 'image' ? b.create() : undefined);
  }
  return made.get(source);
}

/** What is drawn where a picture is missing: squares nobody would draw, with what there is of the picture on top. */
export function standIn(width: number, height: number, have?: ImageData8): ImageData8 {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      if (have && x < have.width && y < have.height) data.set(have.data.subarray((y * have.width + x) * 4, (y * have.width + x) * 4 + 4), i);
      else data.set(((x >> 2) + (y >> 2)) % 2 === 0 ? [214, 72, 172, 255] : [44, 34, 58, 255], i);
    }
  }
  return { width, height, data };
}

/** The pictures of the project's own files that its assets show, with stand-ins, and what is wrong with them. */
export function picturesFor(project: RObject, files: Files): { pictures: Map<string, ImageData8>; problems: string[] } {
  const pictures = new Map<string, ImageData8>();
  const problems: string[] = [];
  // How large each picture has to be for the frames that are cut from it.
  const wanted = new Map<string, { id: string; w: number; h: number }>();
  for (const a of [...assetsOf(project, 'atlas'), ...assetsOf(project, 'texture')]) {
    if (!isPictureFile(a.source)) continue;
    const w = wanted.get(a.source) ?? { id: a.id, w: 0, h: 0 };
    for (let i = a.kind === 'atlas' ? frameCount(a) - 1 : -1; i >= 0; i--) {
      const [x, y, fw, fh] = frameRect(a, i);
      if (x + fw <= w.w && y + fh <= w.h) continue;
      w.id = a.id;
      w.w = Math.max(w.w, x + fw);
      w.h = Math.max(w.h, y + fh);
    }
    wanted.set(a.source, w);
  }
  let pixels = pixelCount(files, wanted.keys()) + palettePixels(project, files);
  if (pixels > PROJECT_PIXELS) return { pictures, problems: [tooManyPixels(pixels)] };
  for (const [source, { id, w, h }] of wanted) {
    let have: ImageData8 | undefined;
    try {
      have = pictureOf(files, source);
      if (have.width >= w && have.height >= h) {
        pictures.set(source, have);
        continue;
      }
      problems.push(`${source} is ${have.width} × ${have.height}, and the frames of ${id} need ${w} × ${h}`);
    } catch (e) {
      if (!(e instanceof PngError)) throw e;
      problems.push(files.has(source) ? `${source}: ${e.message}` : `${source}, the picture of ${id}, is not in the project`);
    }
    const [sw, sh] = [Math.min(PICTURE_LIMITS.side, Math.max(w, have?.width ?? 32)), Math.min(PICTURE_LIMITS.side, Math.max(h, have?.height ?? 32))];
    pixels += sw * sh;
    if (pixels > PROJECT_PIXELS) break;
    pictures.set(source, standIn(sw, sh, have));
  }
  return { pictures, problems };
}

/** What is drawn where a model is missing: a cube, which hangs from the first of its bones. */
function standInModel(bones: string[]): ModelFile {
  const mesh = cube();
  if (bones.length === 0) return { mesh, bones };
  const bends = new Uint8Array((mesh.vertices.length / (MESH_VERTEX_STRIDE / 4)) * SKIN_VERTEX_STRIDE);
  for (let i = 4; i < bends.length; i += SKIN_VERTEX_STRIDE) bends[i] = 255;
  const rest = new Float32Array(bones.length * 16);
  for (let i = 0; i < rest.length; i++) rest[i] = (i % 16) % 5 === 0 ? 1 : 0;
  return { mesh: { ...mesh, skin: { bends, rest } }, bones };
}

/** The pictures and models of the project's own files that its assets show, with stand-ins, and what is wrong with them. */
export function artOf(project: RObject, files: Files): { art: UnpackedArt; problems: string[] } {
  const { pictures, problems } = picturesFor(project, files);
  const models = new Map<string, ModelFile>();
  for (const a of assetsOf(project, 'mesh')) {
    if (!isModelFile(a.source)) continue;
    let problem: string | undefined;
    try {
      const model = modelOf(files, a.source);
      problem = modelProblem(a, model);
      if (!problem) models.set(a.source, model);
    } catch (e) {
      problem = files.has(a.source) ? (e instanceof Error ? e.message : String(e)) : `the model of ${a.id} is not in the project`;
    }
    if (problem) {
      problems.push(`${a.source}: ${problem}`);
      models.set(a.source, standInModel(a.joints ?? []));
    }
  }
  return { art: { pictures, models }, problems };
}
