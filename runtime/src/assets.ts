/**
 * Built-in asset sources and binding of a project's assets to renderer
 * resources. Resource IDs are asset handles: the asset's index in the
 * project's `assets` list plus one, which is what the core writes into frame
 * packets. Built-in images and meshes are generated in code (see `art.ts`,
 * `meshes.ts` and `shapes.ts`); a project's own pictures are PNG files (`assets/hero.png`,
 * see `png.ts`) and model files (`assets/hero.glb`, see `model-file.ts`), which the caller reads and hands over unpacked.
 */
import { cube, plane } from '@retro32/renderer/primitives';
import { type AtlasDesc, type DetailDesc, type ImageData8, MESH_VERTEX_STRIDE, type MeshData, type TextureDesc } from '@retro32/renderer/resources';
import { bannerAtlas, checkerTexture, coinAtlas, crateTexture, flagAtlas, fontAtlas, heroAtlas, levelAtlas, particlesAtlas, tilesAtlas } from './art.ts';
import { FACE_NAMES, faceAtlas } from './faces.ts';
import { lettersAtlas } from './letters.ts';
import { discMesh, gemMesh } from './meshes.ts';
import { type ModelFile, readModelFile } from './model-file.ts';
import { unpackPictures } from './png.ts';
import type { AssetEntry } from './project.ts';
import { SHAPE_KINDS, type Shape, type ShapeKind, shapeMesh } from './shapes.ts';
import { cutProblem, frameCount, inPalette } from './sheet.ts';

export type BuiltinSource = { type: 'image'; create: () => ImageData8 } | { type: 'mesh'; create: () => MeshData };

const image = (create: () => ImageData8): BuiltinSource => ({ type: 'image', create });
const mesh = (create: () => MeshData): BuiltinSource => ({ type: 'mesh', create });

/** Image sources can back atlases or textures; mesh sources back meshes. */
export const BUILTIN_SOURCES: ReadonlyMap<string, BuiltinSource> = new Map([
  ['builtin:hero', image(heroAtlas)],
  ['builtin:tiles', image(tilesAtlas)],
  ['builtin:level', image(levelAtlas)],
  ['builtin:coin', image(coinAtlas)],
  ['builtin:flag', image(flagAtlas)],
  ['builtin:font', image(fontAtlas)],
  ['builtin:letters', image(lettersAtlas)],
  ...FACE_NAMES.map((name) => [`builtin:${name}`, image(() => faceAtlas(name))] as const),
  ['builtin:banner', image(bannerAtlas)],
  ['builtin:particles', image(particlesAtlas)],
  ['builtin:crate', image(crateTexture)],
  ['builtin:checker', image(checkerTexture)],
  ['builtin:cube', mesh(() => cube())],
  ['builtin:plane', mesh(() => plane(16, 16))],
  ['builtin:gem', mesh(gemMesh)],
  ['builtin:disc', mesh(() => discMesh(16))],
  ...SHAPE_KINDS.filter((kind) => kind !== 'cube').map((kind) => [`builtin:${kind}`, mesh(() => shapeMesh(kind))] as const),
]);

/** Which simple shape a source is: one that takes a `shape` with its size, its corners and so on. */
export function shapeKind(source: string): ShapeKind | undefined {
  return SHAPE_KINDS.find((kind) => source === `builtin:${kind}`);
}

/** The triangles of a mesh asset; throws when there is no such mesh, or when it cannot be shaped. */
export function meshOf({ source, shape }: { source: string; shape?: Shape }): MeshData {
  const src = BUILTIN_SOURCES.get(source);
  if (src?.type !== 'mesh') throw new Error(src ? 'is an image, not a mesh' : `there is no mesh "${source}"`);
  if (!shape) return src.create();
  const kind = shapeKind(source);
  if (!kind) throw new Error(`${source} has no shape to change; these have: ${SHAPE_KINDS.map((k) => `builtin:${k}`).join(', ')}`);
  return shapeMesh(kind, shape);
}

/** The renderer methods used to create resources (a `Renderer` satisfies this). */
export interface ResourceSink {
  createAtlas(id: number, desc: AtlasDesc): void;
  createTexture(id: number, desc: TextureDesc): void;
  createMesh(id: number, mesh: MeshData): void;
}

/** The renderer has something of it: a sheet, a picture or a model. An effect is no such thing itself, but the pictures that it names are. */
export const isArt = (a: Pick<AssetEntry, 'kind'>): boolean => a.kind === 'atlas' || a.kind === 'texture' || a.kind === 'mesh';

/** The files that a project is drawn with, each once: the pictures (`assets/hero.png`) and models (`assets/hero.glb`) that its assets name. */
export function artFiles(assets: readonly AssetEntry[] = []): string[] {
  return [...new Set(assets.filter((a) => isArt(a) && a.source.startsWith('assets/')).map((a) => a.source))];
}

/** What was in the files of a project, by their path in it. */
export interface UnpackedArt {
  pictures: ReadonlyMap<string, ImageData8>;
  models: ReadonlyMap<string, ModelFile>;
}

/** Reads the files that a project is drawn with. An error names the file. */
export function unpackArt(files: ReadonlyMap<string, Uint8Array>): UnpackedArt {
  const models = new Map<string, ModelFile>();
  const pictures = new Map<string, Uint8Array>();
  for (const [source, bytes] of files) {
    if (!source.endsWith('.glb')) {
      pictures.set(source, bytes);
      continue;
    }
    try {
      models.set(source, readModelFile(bytes));
    } catch (e) {
      throw new Error(`${source}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  return { pictures: unpackPictures(pictures), models };
}

export const cornersOf = (data: MeshData): number => data.vertices.length / (MESH_VERTEX_STRIDE / 4);

/** What keeps an asset from showing a model, or nothing: its bones have to be those of the file, in the same order, because the engine counts them. */
export function modelProblem(asset: Pick<AssetEntry, 'joints'>, { bones }: ModelFile): string | undefined {
  const named = asset.joints ?? [];
  if (named.length === bones.length && named.every((name, i) => name === bones[i])) return undefined;
  return `the model bends with ${bones.length} bones, and the project names ${named.length === bones.length ? 'others' : named.length}: bring the figure in again`;
}

export interface BoundAsset {
  id: string;
  kind: 'atlas' | 'texture' | 'mesh';
  /** Renderer resource ID of this asset's kind. */
  handle: number;
  source: string;
}

const NO_ART: UnpackedArt = { pictures: new Map(), models: new Map() };

/**
 * Creates one renderer resource per project asset that is art (scripts and
 * sounds are not the renderer's business and are skipped; the handle of an asset is its
 * position in the project's list plus one either way). `art` holds what is in
 * the project's own files (see `unpackArt`). Throws, naming the
 * asset, when a source is unknown or of the wrong type, or when the renderer
 * rejects it, or when an atlas has a frame outside its picture. Call
 * `renderer.resetSession()` first when replacing another project's assets.
 */
export function bindAssets(sink: ResourceSink, assets: readonly AssetEntry[] = [], { pictures, models }: UnpackedArt = NO_ART): BoundAsset[] {
  const out: BoundAsset[] = [];
  const handles = handlesOf(assets);
  assets.forEach((a, i) => {
    if (a.kind !== 'atlas' && a.kind !== 'texture' && a.kind !== 'mesh') return;
    const own = handles[i] as readonly number[];
    bindOne(sink, a, own, {
      picture: pictures.get(a.source),
      model: models.get(a.source),
      detail: detailOf(a, (id) => 1 + assets.findIndex((x) => x.id === id)),
    });
    out.push({ id: a.id, kind: a.kind, handle: own[0] as number, source: a.source });
  });
  return out;
}

/**
 * The numbers of the resources of each asset: its own, and for a sheet those of its pictures in other colours. The core numbers these behind all
 * assets, in the order of the assets and of the names (`Sheet::picture`).
 */
export function handlesOf(assets: readonly AssetEntry[]): number[][] {
  let recoloured = assets.length + 1;
  return assets.map((a, i) => [i + 1, ...(a.kind === 'atlas' ? Object.keys(a.palettes ?? {}).map(() => recoloured++) : [])]);
}

/** What the renderer is told of the fine picture that is laid over a texture: `handle` gives its number for its name. */
export function detailOf(a: Pick<AssetEntry, 'detail'>, handle: (id: string) => number | undefined): DetailDesc | undefined {
  const texture = a.detail && handle(a.detail.texture);
  return a.detail && texture ? { texture, size: a.detail.size, strength: a.detail.strength ?? 1 } : undefined;
}

/** Creates the resources of one asset that is art, under its numbers (`handlesOf`). `file` is what is in its own file, if it has one. Returns the bytes that they take. */
export function bindOne(
  sink: ResourceSink,
  a: AssetEntry,
  [handle = 0, ...recoloured]: readonly number[],
  { picture: own, model, detail }: { picture?: ImageData8 | undefined; model?: ModelFile | undefined; detail?: DetailDesc | undefined },
): number {
  const where = `asset "${a.id}" (${a.source})`;
  const src = own ? image(() => own) : model ? mesh(() => model.mesh) : BUILTIN_SOURCES.get(a.source);
  if (!src && a.source.startsWith('assets/')) throw new Error(`${where}: the ${a.kind === 'mesh' ? 'model' : 'picture'} is not there`);
  if (!src) throw new Error(`${where}: unknown source; built-in sources are ${[...BUILTIN_SOURCES.keys()].join(', ')}`);
  try {
    if (a.kind === 'mesh') {
      const problem = model && modelProblem(a, model);
      if (problem) throw new Error(problem);
      const data = model ? model.mesh : meshOf(a);
      sink.createMesh(handle, data);
      return data.vertices.byteLength + data.indices.byteLength + (data.skin?.bends.byteLength ?? 0);
    }
    if (src.type !== 'image') throw new Error(`is a mesh, not an image for a ${a.kind}`);
    if (a.kind !== 'atlas') {
      const picture = src.create();
      sink.createTexture(handle, { image: picture, repeat: a.repeat ?? true, detail });
      // It has smaller copies of itself for what is far away.
      return Math.ceil((picture.data.byteLength * 4) / 3);
    }
    if (frameCount(a) === 0) throw new Error('atlas has no frames (a grid or a list of rects)');
    const picture = src.create();
    const problem = cutProblem(a, picture);
    if (problem) throw new Error(`${problem}, and the picture is ${picture.width}x${picture.height}`);
    // The core says which part of the picture every sprite shows, so the renderer needs the picture alone.
    sink.createAtlas(handle, { image: picture });
    const names = Object.keys(a.palettes ?? {}).sort();
    names.forEach((name, i) => {
      sink.createAtlas(recoloured[i] as number, { image: inPalette(picture, a.palettes?.[name] ?? {}) });
    });
    return picture.data.byteLength * (1 + names.length);
  } catch (e) {
    throw new Error(`${where}: ${e instanceof Error ? e.message : String(e)}`);
  }
}
