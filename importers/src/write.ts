/** Writes GLB files: the meshes of a project, each alone (see `model-file.ts` of the runtime, which reads them), and whole figures for other programs. */
import { MESH_VERTEX_STRIDE, type MeshData } from '@retro32/renderer/resources';
import type { Place } from './space.ts';

type Obj = Record<string, unknown>;

export interface GlbImage {
  name: string;
  /** A PNG file. */
  bytes: Uint8Array;
  repeat: boolean;
}

export interface GlbThing extends Partial<Place> {
  name: string;
  parent: number;
  mesh?: { data: MeshData; image?: number; tint?: readonly number[]; doubleSided?: boolean; unlit?: boolean; bones?: readonly number[] };
}

export interface GlbMovement {
  name: string;
  tracks: { thing: number; path: 'translation' | 'rotation' | 'scale'; times: readonly number[]; values: readonly number[] }[];
}

export interface GlbScene {
  things: readonly GlbThing[];
  images?: readonly GlbImage[];
  movements?: readonly GlbMovement[];
}

const FLOAT = 5126;
const TYPES = { 1: 'SCALAR', 2: 'VEC2', 3: 'VEC3', 4: 'VEC4', 16: 'MAT4' } as const;

/** Collects lists of numbers, each in a piece of its own that begins at a multiple of four. */
class Numbers {
  readonly accessors: Obj[] = [];
  readonly views: Obj[] = [];
  private readonly pieces: Uint8Array[] = [];
  private size = 0;

  raw(bytes: Uint8Array, target?: number): number {
    this.views.push({ buffer: 0, byteOffset: this.size, byteLength: bytes.length, ...(target ? { target } : {}) });
    this.pieces.push(bytes);
    this.size += bytes.length + ((4 - (bytes.length % 4)) % 4);
    return this.views.length - 1;
  }

  list(data: Float32Array | Uint8Array | Uint16Array | Uint32Array, width: keyof typeof TYPES, more: Obj = {}, target?: number): number {
    const kind = data instanceof Float32Array ? FLOAT : data instanceof Uint8Array ? 5121 : data instanceof Uint16Array ? 5123 : 5125;
    const view = this.raw(new Uint8Array(data.buffer, data.byteOffset, data.byteLength), target);
    this.accessors.push({ bufferView: view, componentType: kind, count: data.length / width, type: TYPES[width], ...more });
    return this.accessors.length - 1;
  }

  whole(): Uint8Array {
    const out = new Uint8Array(this.size);
    this.pieces.forEach((p, i) => {
      out.set(p, (this.views[i] as { byteOffset: number }).byteOffset);
    });
    return out;
  }
}

function glb(json: Obj, numbers: Numbers): Uint8Array<ArrayBuffer> {
  const bin = numbers.whole();
  const text = new TextEncoder().encode(
    JSON.stringify({ ...json, buffers: [{ byteLength: bin.length }], bufferViews: numbers.views, accessors: numbers.accessors }),
  );
  const first = text.length + ((4 - (text.length % 4)) % 4);
  const out = new Uint8Array(20 + first + 8 + bin.length).fill(0x20, 20, 20 + first);
  const v = new DataView(out.buffer);
  [0x46546c67, 2, out.length, first, 0x4e4f534a].forEach((n, i) => {
    v.setUint32(i * 4, n, true);
  });
  out.set(text, 20);
  v.setUint32(20 + first, bin.length, true);
  v.setUint32(24 + first, 0x004e4942, true);
  out.set(bin, 28 + first);
  return out;
}

function primitive(numbers: Numbers, { vertices, indices, skin }: MeshData): Obj {
  const words = MESH_VERTEX_STRIDE / 4;
  const count = vertices.length / words;
  const raw = new Uint8Array(vertices.buffer, vertices.byteOffset, vertices.byteLength);
  const pick = (from: number, width: number): Float32Array => {
    const out = new Float32Array(count * width);
    for (let i = 0; i < count; i++) for (let k = 0; k < width; k++) out[i * width + k] = vertices[i * words + from + k] as number;
    return out;
  };
  const bytes = (of: Uint8Array, stride: number, from: number): Uint8Array => {
    const out = new Uint8Array(count * 4);
    for (let i = 0; i < count; i++) out.set(of.subarray(i * stride + from, i * stride + from + 4), i * 4);
    return out;
  };
  const places = pick(0, 3);
  const [min, max] = [[0, 1, 2].map(() => Number.POSITIVE_INFINITY), [0, 1, 2].map(() => Number.NEGATIVE_INFINITY)];
  places.forEach((v, i) => {
    min[i % 3] = Math.min(min[i % 3] as number, v);
    max[i % 3] = Math.max(max[i % 3] as number, v);
  });
  const attributes: Obj = {
    POSITION: numbers.list(places, 3, { min, max }, 34962),
    NORMAL: numbers.list(pick(3, 3), 3, {}, 34962),
    TEXCOORD_0: numbers.list(pick(6, 2), 2, {}, 34962),
    COLOR_0: numbers.list(bytes(raw, MESH_VERTEX_STRIDE, 32), 4, { normalized: true }, 34962),
  };
  if (skin) {
    attributes.JOINTS_0 = numbers.list(bytes(skin.bends, 8, 0), 4, {}, 34962);
    attributes.WEIGHTS_0 = numbers.list(bytes(skin.bends, 8, 4), 4, { normalized: true }, 34962);
  }
  return { attributes, indices: numbers.list(indices, 1, {}, 34963) };
}

const ASSET = { version: '2.0', generator: 'retro32' };

/** Things as the nodes of a file, from number `first` on; those that hang from nothing are the scene's. */
function nodesOf(things: readonly GlbThing[], first = 0): { nodes: Obj[]; tops: number[] } {
  const children = new Map<number, number[]>();
  things.forEach(({ parent }, i) => {
    const had = children.get(parent);
    if (had) had.push(i + first);
    else children.set(parent, [i + first]);
  });
  const nodes = things.map(({ name, position, rotation, scale }, i): Obj => {
    const below = children.get(i);
    return {
      name,
      ...(position ? { translation: position } : {}),
      ...(rotation ? { rotation } : {}),
      ...(scale ? { scale } : {}),
      ...(below ? { children: below } : {}),
    };
  });
  return { nodes, tops: children.get(-1) ?? [] };
}

/**
 * A mesh as a file of a project. `things` are the bones and whatever else moves in its figure, at rest: the game does not read them, but other programs show the
 * mesh as it stands, and whoever brings the figure in again sees what has been changed since. `extras` is what they want to know besides.
 */
export function modelFileOf(
  mesh: MeshData,
  bones: readonly string[] = [],
  name = 'Mesh',
  things: readonly GlbThing[] = bones.map((b) => ({ name: b, parent: -1 })),
  extras?: Obj,
): Uint8Array<ArrayBuffer> {
  const numbers = new Numbers();
  const part = primitive(numbers, mesh);
  const { nodes, tops } = nodesOf(things, 1);
  const json: Obj = { asset: { ...ASSET, ...(extras ? { extras } : {}) }, scene: 0, scenes: [{ nodes: [0, ...tops] }], meshes: [{ name, primitives: [part] }] };
  json.nodes = [{ name, mesh: 0, ...(mesh.skin ? { skin: 0 } : {}) }, ...nodes];
  const places = new Map(things.map((t, i) => [t.name, i + 1]));
  if (mesh.skin) json.skins = [{ joints: bones.map((b) => places.get(b) as number), inverseBindMatrices: numbers.list(mesh.skin.rest, 16) }];
  return glb(json, numbers);
}

/** Things with their meshes, pictures and movements as one file for other programs. */
export function glbOf({ things, images = [], movements = [] }: GlbScene): Uint8Array<ArrayBuffer> {
  const numbers = new Numbers();
  const materials: Obj[] = [];
  const meshes: Obj[] = [];
  const skins: Obj[] = [];
  const light = (v: number): number => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  const { nodes, tops } = nodesOf(things);
  things.forEach(({ name, mesh }, i) => {
    const node = nodes[i] as Obj;
    if (!mesh) return;
    materials.push({
      name,
      doubleSided: mesh.doubleSided === true,
      alphaMode: mesh.image === undefined ? 'OPAQUE' : 'MASK',
      pbrMetallicRoughness: {
        metallicFactor: 0,
        roughnessFactor: 1,
        baseColorFactor: [...[0, 1, 2].map((k) => light(mesh.tint?.[k] ?? 1)), 1],
        ...(mesh.image === undefined ? {} : { baseColorTexture: { index: mesh.image } }),
      },
      ...(mesh.unlit ? { extensions: { KHR_materials_unlit: {} } } : {}),
    });
    meshes.push({ name, primitives: [{ ...primitive(numbers, linear(mesh.data, light)), material: materials.length - 1 }] });
    node.mesh = meshes.length - 1;
    if (mesh.data.skin && mesh.bones) {
      skins.push({ joints: mesh.bones, inverseBindMatrices: numbers.list(mesh.data.skin.rest, 16) });
      node.skin = skins.length - 1;
    }
  });
  const animations = movements.map(({ name, tracks }) => ({
    name,
    samplers: tracks.map(({ path, times, values }) => ({
      input: numbers.list(new Float32Array(times), 1, { min: [Math.fround(times[0] as number)], max: [Math.fround(times.at(-1) as number)] }),
      output: numbers.list(new Float32Array(values), path === 'rotation' ? 4 : 3),
      interpolation: 'LINEAR',
    })),
    channels: tracks.map(({ thing, path }, i) => ({ sampler: i, target: { node: thing, path } })),
  }));
  const some = (name: string, v: readonly unknown[]): Obj => (v.length > 0 ? { [name]: v } : {});
  return glb(
    {
      asset: ASSET,
      ...(things.some((t) => t.mesh?.unlit) ? { extensionsUsed: ['KHR_materials_unlit'] } : {}),
      scene: 0,
      scenes: [{ nodes: tops }],
      nodes,
      ...some('meshes', meshes),
      ...some('materials', materials),
      ...some('skins', skins),
      ...some('animations', animations),
      ...some(
        'images',
        images.map((im) => ({ name: im.name, mimeType: 'image/png', bufferView: numbers.raw(im.bytes) })),
      ),
      ...some(
        'textures',
        images.map((_, i) => ({ source: i, sampler: i })),
      ),
      ...some(
        'samplers',
        images.map((im) => ({ magFilter: 9728, minFilter: 9984, wrapS: im.repeat ? 10497 : 33071, wrapT: im.repeat ? 10497 : 33071 })),
      ),
    },
    numbers,
  );
}

/** The colours of the corners as glTF has them: how much light there is, and not how bright it looks. */
function linear(mesh: MeshData, light: (v: number) => number): MeshData {
  const vertices = mesh.vertices.slice();
  const raw = new Uint8Array(vertices.buffer);
  for (let i = 32; i < raw.length; i += MESH_VERTEX_STRIDE) for (let k = 0; k < 3; k++) raw[i + k] = Math.round(255 * light((raw[i + k] as number) / 255));
  return { ...mesh, vertices };
}
