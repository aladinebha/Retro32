/**
 * Built-in asset sources and binding of a project's assets to renderer
 * resources. Resource IDs are asset handles: the asset's index in the
 * project's `assets` list plus one, which is what the core writes into frame
 * packets. Built-in images and meshes are generated in code (see `art.ts`,
 * `meshes.ts` and `shapes.ts`); a project's own pictures are PNG files (`assets/hero.png`,
 * see `png.ts`), which the caller reads and hands over as pixels.
 */
import { cube, plane } from '@retro32/renderer/primitives';
import type { AtlasDesc, ImageData8, MeshData, TextureDesc } from '@retro32/renderer/resources';
import { bannerAtlas, checkerTexture, coinAtlas, crateTexture, flagAtlas, fontAtlas, heroAtlas, levelAtlas, particlesAtlas, tilesAtlas } from './art.ts';
import { lettersAtlas } from './letters.ts';
import { discMesh, gemMesh } from './meshes.ts';
import type { AssetEntry } from './project.ts';
import { SHAPE_KINDS, type Shape, type ShapeKind, shapeMesh } from './shapes.ts';
import { cutProblem, frameCount } from './sheet.ts';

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

/** The picture files of a project that its assets name, each once: `assets/hero.png`. */
export function pictureFiles(assets: readonly AssetEntry[] = []): string[] {
  return [...new Set(assets.filter((a) => (a.kind === 'atlas' || a.kind === 'texture') && a.source.startsWith('assets/')).map((a) => a.source))];
}

export interface BoundAsset {
  id: string;
  kind: Exclude<AssetEntry['kind'], 'script' | 'sound'>;
  /** Renderer resource ID of this asset's kind. */
  handle: number;
  source: string;
}

/**
 * Creates one renderer resource per project asset that is art (scripts and
 * sounds are not the renderer's business and are skipped; the handle of an asset is its
 * position in the project's list plus one either way). `pictures` holds the
 * pixels of the project's own files (see `pictureFiles`). Throws, naming the
 * asset, when a source is unknown or of the wrong type, or when the renderer
 * rejects it, or when an atlas has a frame outside its picture. Call
 * `renderer.resetSession()` first when replacing another project's assets.
 */
export function bindAssets(sink: ResourceSink, assets: readonly AssetEntry[] = [], pictures: ReadonlyMap<string, ImageData8> = new Map()): BoundAsset[] {
  const out: BoundAsset[] = [];
  assets.forEach((a, i) => {
    if (a.kind === 'script' || a.kind === 'sound') return;
    const handle = i + 1;
    const where = `asset "${a.id}" (${a.source})`;
    const own = pictures.get(a.source);
    const src = own ? image(() => own) : BUILTIN_SOURCES.get(a.source);
    if (!src && a.source.startsWith('assets/')) throw new Error(`${where}: the picture is not there`);
    if (!src) throw new Error(`${where}: unknown source; built-in sources are ${[...BUILTIN_SOURCES.keys()].join(', ')}`);
    try {
      if (a.kind === 'mesh') {
        sink.createMesh(handle, meshOf(a));
      } else {
        if (src.type !== 'image') throw new Error(`is a mesh, not an image for a ${a.kind}`);
        if (a.kind === 'atlas') {
          if (frameCount(a) === 0) throw new Error('atlas has no frames (a grid or a list of rects)');
          const picture = src.create();
          const problem = cutProblem(a, picture);
          if (problem) throw new Error(`${problem}, and the picture is ${picture.width}x${picture.height}`);
          // The core says which part of the picture every sprite shows, so the renderer needs the picture alone.
          sink.createAtlas(handle, { image: picture });
        } else {
          sink.createTexture(handle, { image: src.create(), repeat: a.repeat ?? true });
        }
      }
    } catch (e) {
      throw new Error(`${where}: ${e instanceof Error ? e.message : String(e)}`);
    }
    out.push({ id: a.id, kind: a.kind, handle, source: a.source });
  });
  return out;
}
