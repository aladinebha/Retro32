/**
 * Reads glTF 2.0, as Blender and others write it: a GLB file, or a glTF file with everything inside it (or with the files that it names beside it).
 *
 * It reads a named part of the format and has a sentence for everything else. Every byte is taken as hostile: a list may say that it has four thousand
 * million numbers, a thing may hang from itself, and a file may name itself. Sizes are checked before anything is made.
 */
import { bytesOfBase64 } from '@retro32/runtime/base64';

/** What is wrong with a file, as a sentence for the person who chose it. */
export class GltfError extends Error {
  override readonly name = 'GltfError';
}

export const GLTF_LIMITS = {
  /** Bytes of the file, and of all files beside it together. */
  bytes: 67_108_864,
  /** Numbers in all lists that are read. */
  numbers: 40_000_000,
  nodes: 4096,
  depth: 100,
} as const;

export type Obj = Record<string, unknown>;
export const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);

export interface GltfNode {
  name: string;
  children: number[];
  /** -1: it hangs from nothing. */
  parent: number;
  position: number[];
  rotation: number[];
  scale: number[];
  mesh?: number;
  skin?: number;
}

const FORMATS: Readonly<Record<number, { bytes: number; get(v: DataView, at: number): number; most: number }>> = {
  5120: { bytes: 1, get: (v, at) => v.getInt8(at), most: 127 },
  5121: { bytes: 1, get: (v, at) => v.getUint8(at), most: 255 },
  5122: { bytes: 2, get: (v, at) => v.getInt16(at, true), most: 32767 },
  5123: { bytes: 2, get: (v, at) => v.getUint16(at, true), most: 65535 },
  5125: { bytes: 4, get: (v, at) => v.getUint32(at, true), most: 4294967295 },
  5126: { bytes: 4, get: (v, at) => v.getFloat32(at, true), most: 1 },
};
const WIDTHS: Readonly<Record<string, number>> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };

/** Extensions that change nothing that would be missed, and those that are read. */
const KNOWN = new Set([
  'KHR_materials_unlit',
  'KHR_texture_transform',
  'KHR_materials_emissive_strength',
  'KHR_materials_specular',
  'KHR_materials_ior',
  'KHR_materials_clearcoat',
  'KHR_materials_sheen',
  'KHR_materials_transmission',
  'KHR_materials_volume',
  'KHR_materials_variants',
  'KHR_lights_punctual',
]);
const REFUSED: Readonly<Record<string, string>> = {
  KHR_draco_mesh_compression: 'its meshes are compressed (Draco): export it again without compression',
  EXT_meshopt_compression: 'its meshes are compressed (meshopt): export it again without compression',
  KHR_meshopt_compression: 'its meshes are compressed (meshopt): export it again without compression',
  KHR_mesh_quantization: '',
  KHR_texture_basisu: 'its pictures are compressed (KTX2): export it again with PNG or JPEG pictures',
  EXT_texture_webp: 'its pictures are WebP: export it again with PNG or JPEG pictures',
};

const int = (v: unknown, below = Number.MAX_SAFE_INTEGER): number | undefined =>
  typeof v === 'number' && Number.isInteger(v) && v >= 0 && v < below ? v : undefined;
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

function numbersOf(v: unknown, count: number, otherwise: readonly number[], what: string): number[] {
  if (v === undefined) return [...otherwise];
  if (!Array.isArray(v) || v.length !== count || !v.every((n) => typeof n === 'number' && Number.isFinite(n))) throw new GltfError(`${what} is damaged`);
  return v as number[];
}

export class Gltf {
  readonly json: Obj;
  readonly nodes: GltfNode[];
  /** The things that hang from nothing in the scene that is shown. */
  readonly roots: number[];
  /** What was read and is not used, as sentences. */
  readonly notes = new Set<string>();
  private readonly buffers: Uint8Array[];
  private read = 0;

  constructor(json: Obj, inside: Uint8Array | undefined, beside: ReadonlyMap<string, Uint8Array>) {
    this.json = json;
    const asset = json.asset;
    if (!isObj(asset) || typeof asset.version !== 'string') throw new GltfError('this is not a glTF file');
    if (!/^2\.\d+$/.test(asset.version)) throw new GltfError(`this is glTF ${asset.version.slice(0, 8)}; retro32 reads version 2`);
    for (const name of list(json.extensionsRequired)) {
      if (typeof name !== 'string' || KNOWN.has(name) || REFUSED[name] === '') continue;
      const why = Object.hasOwn(REFUSED, name) ? REFUSED[name] : `it needs "${name.slice(0, 64)}", which retro32 does not know: export it again without that`;
      throw new GltfError(`this file cannot be read: ${why}`);
    }
    this.buffers = list(json.buffers).map((b, i) => this.bufferOf(b, i, inside, beside));
    this.nodes = this.tree();
    const scenes = list(json.scenes);
    const shown = scenes[int(json.scene, scenes.length) ?? 0];
    const roots = isObj(shown) ? list(shown.nodes) : [];
    this.roots = roots.flatMap((n) => {
      const at = int(n, this.nodes.length);
      return at === undefined || this.nodes[at]?.parent !== -1 ? [] : [at];
    });
    if (this.roots.length === 0) this.roots = this.nodes.flatMap((n, i) => (n.parent === -1 ? [i] : []));
  }

  private bufferOf(b: unknown, index: number, inside: Uint8Array | undefined, beside: ReadonlyMap<string, Uint8Array>): Uint8Array {
    if (!isObj(b)) throw new GltfError('its numbers are damaged');
    const length = int(b.byteLength, GLTF_LIMITS.bytes + 1);
    const data = b.uri === undefined ? (index === 0 ? inside : undefined) : this.bytesAt(b.uri, beside);
    if (!data) throw new GltfError('the numbers of this file are missing');
    if (length === undefined || data.length < length) throw new GltfError('this file ends too early: it was not saved or sent as a whole');
    return data.subarray(0, length);
  }

  /** What stands in the file itself, or in one beside it. */
  private bytesAt(uri: unknown, beside: ReadonlyMap<string, Uint8Array>): Uint8Array {
    if (typeof uri !== 'string') throw new GltfError('it names a file in a way that cannot be read');
    const comma = uri.startsWith('data:') ? uri.indexOf(',') : -1;
    if (comma >= 0) {
      if (!uri.slice(0, comma).endsWith(';base64')) throw new GltfError('something inside it is written in a way that cannot be read');
      const bytes = bytesOfBase64(uri.slice(comma + 1));
      if (!bytes) throw new GltfError('something inside it is damaged');
      return bytes;
    }
    let name = uri;
    try {
      name = decodeURIComponent(uri);
    } catch {
      // As it stands, then.
    }
    const short = name.slice(name.lastIndexOf('/') + 1);
    const found = beside.get(name) ?? beside.get(short);
    if (!found) throw new GltfError(`the file "${short.slice(0, 80)}" that belongs to it is missing: choose both together, or export as one GLB file`);
    return found;
  }

  private tree(): GltfNode[] {
    const given = list(this.json.nodes);
    if (given.length > GLTF_LIMITS.nodes) throw new GltfError(`it has ${given.length} things; a file can have ${GLTF_LIMITS.nodes}`);
    const nodes = given.map((n, i): GltfNode => {
      if (!isObj(n)) throw new GltfError('a thing in it is damaged');
      const place = placeOf(n, () => this.notes.add('A thing is slanted, which retro32 cannot do: it was made straight.'));
      return {
        name: typeof n.name === 'string' ? n.name : '',
        children: list(n.children).map((c) => {
          const at = int(c, given.length);
          if (at === undefined || at === i) throw new GltfError('the things in it do not hang together');
          return at;
        }),
        parent: -1,
        ...place,
        mesh: int(n.mesh),
        skin: int(n.skin),
      };
    });
    nodes.forEach((n, i) => {
      for (const c of n.children) {
        const child = nodes[c] as GltfNode;
        if (child.parent !== -1) throw new GltfError('a thing in it hangs from two others');
        child.parent = i;
      }
    });
    for (let i = 0; i < nodes.length; i++) {
      let depth = 0;
      for (let at = i; at !== -1; at = (nodes[at] as GltfNode).parent)
        if (++depth > GLTF_LIMITS.depth) throw new GltfError('the things in it hang from each other in a circle, or too deep');
    }
    return nodes;
  }

  /** The bytes of a view, from `from` on. */
  private view(index: unknown, from: number, length: number): DataView {
    const v = list(this.json.bufferViews)[int(index) ?? -1];
    const buffer = isObj(v) ? this.buffers[int(v.buffer) ?? 0] : undefined;
    const [start, size] = isObj(v) ? [int(v.byteOffset ?? 0), int(v.byteLength)] : [];
    if (!buffer || start === undefined || size === undefined || from + length > size || start + size > buffer.length)
      throw new GltfError('a list in it goes beyond the end of the file');
    return new DataView(buffer.buffer, buffer.byteOffset + start + from, length);
  }

  /** The numbers of a list, one after the other. Whole numbers that stand for parts of one become those parts. */
  numbers(index: unknown, type: string | readonly string[]): { width: number; count: number; data: Float64Array } {
    const a = list(this.json.accessors)[int(index) ?? -1];
    if (!isObj(a)) throw new GltfError('a list in it is missing');
    const width = WIDTHS[a.type as string];
    const format = FORMATS[a.componentType as number];
    const count = int(a.count);
    if (!width || !format || count === undefined || !(typeof type === 'string' ? [type] : type).includes(a.type as string))
      throw new GltfError('a list in it is of a kind that does not belong there');
    this.read += count * width;
    if (this.read > GLTF_LIMITS.numbers) throw new GltfError('it is too large: make it simpler, or bring it in as several files');
    const share = (v: number): number => (a.normalized === true && format.most !== 1 ? Math.max(v / format.most, -1) : v);
    const data = new Float64Array(count * width);
    const size = width * format.bytes;
    if (a.bufferView !== undefined && count > 0) {
      const v = list(this.json.bufferViews)[int(a.bufferView) ?? -1];
      const step = (isObj(v) ? int(v.byteStride) : undefined) ?? size;
      if (step < size || step > 1024) throw new GltfError('a list in it is damaged');
      const bytes = this.view(a.bufferView, int(a.byteOffset ?? 0) ?? 0, step * (count - 1) + size);
      for (let i = 0; i < count; i++) for (let k = 0; k < width; k++) data[i * width + k] = share(format.get(bytes, i * step + k * format.bytes));
    }
    if (isObj(a.sparse)) {
      const { count: some, indices, values } = a.sparse;
      const n = int(some, count + 1);
      const where = isObj(indices) ? FORMATS[indices.componentType as number] : undefined;
      if (n === undefined || !isObj(indices) || !isObj(values) || !where) throw new GltfError('a list in it is damaged');
      const at = this.view(indices.bufferView, int(indices.byteOffset ?? 0) ?? 0, n * where.bytes);
      const bytes = this.view(values.bufferView, int(values.byteOffset ?? 0) ?? 0, n * size);
      for (let i = 0; i < n; i++) {
        const to = where.get(at, i * where.bytes);
        if (!(to >= 0 && to < count)) throw new GltfError('a list in it is damaged');
        for (let k = 0; k < width; k++) data[to * width + k] = share(format.get(bytes, i * size + k * format.bytes));
      }
    }
    if (!data.every(Number.isFinite)) throw new GltfError('it has a number that is none');
    return { width, count, data };
  }

  /** The bytes of a picture, as they are in the file. */
  picture(index: unknown, beside: ReadonlyMap<string, Uint8Array>): { name: string; bytes: Uint8Array } {
    const image = list(this.json.images)[int(index) ?? -1];
    if (!isObj(image)) throw new GltfError('a picture in it is missing');
    const name = typeof image.name === 'string' ? image.name : '';
    if (image.uri !== undefined) return { name, bytes: this.bytesAt(image.uri, beside) };
    const v = list(this.json.bufferViews)[int(image.bufferView) ?? -1];
    const length = isObj(v) ? int(v.byteLength) : undefined;
    if (length === undefined) throw new GltfError('a picture in it is missing');
    const d = this.view(image.bufferView, 0, length);
    return { name, bytes: new Uint8Array(d.buffer, d.byteOffset, d.byteLength) };
  }
}

/** Where a thing is, how it is turned, and how large it is: as it says, or taken out of its matrix. */
function placeOf(n: Obj, slanted: () => void): Pick<GltfNode, 'position' | 'rotation' | 'scale'> {
  if (n.matrix === undefined) {
    const rotation = numbersOf(n.rotation, 4, [0, 0, 0, 1], 'the turn of a thing in it');
    const l = Math.hypot(...rotation);
    return {
      position: numbersOf(n.translation, 3, [0, 0, 0], 'the place of a thing in it'),
      rotation: l > 1e-9 ? rotation.map((v) => v / l) : [0, 0, 0, 1],
      scale: numbersOf(n.scale, 3, [1, 1, 1], 'the size of a thing in it'),
    };
  }
  const m = numbersOf(n.matrix, 16, [], 'the place of a thing in it');
  const column = (c: number): number[] => [0, 1, 2].map((r) => m[c * 4 + r] as number);
  const columns = [column(0), column(1), column(2)] as [number[], number[], number[]];
  const scale = columns.map((c) => Math.hypot(...c));
  const [a, b, c] = columns as [number[], number[], number[]];
  const cross = (p: number[], q: number[]): number[] =>
    [0, 1, 2].map((i) => (p[(i + 1) % 3] as number) * (q[(i + 2) % 3] as number) - (p[(i + 2) % 3] as number) * (q[(i + 1) % 3] as number));
  const dot = (p: number[], q: number[]): number => p.reduce((sum, v, i) => sum + v * (q[i] as number), 0);
  if (dot(cross(a, b), c) < 0) scale[0] = -(scale[0] as number);
  const unit = columns.map((v, i) => v.map((x) => ((scale[i] as number) !== 0 ? x / (scale[i] as number) : 0))) as [number[], number[], number[]];
  if ([dot(unit[0], unit[1]), dot(unit[1], unit[2]), dot(unit[0], unit[2])].some((d) => Math.abs(d) > 0.01)) slanted();
  return { position: [m[12], m[13], m[14]] as number[], rotation: quatOf(unit), scale };
}

/** The turn whose three axes these are. */
function quatOf([x, y, z]: [number[], number[], number[]]): number[] {
  const [m00, m10, m20] = x as [number, number, number];
  const [m01, m11, m21] = y as [number, number, number];
  const [m02, m12, m22] = z as [number, number, number];
  const t = m00 + m11 + m22;
  const q =
    t > 0
      ? [m21 - m12, m02 - m20, m10 - m01, t + 1]
      : m00 > m11 && m00 > m22
        ? [1 + m00 - m11 - m22, m01 + m10, m02 + m20, m21 - m12]
        : m11 > m22
          ? [m01 + m10, 1 + m11 - m00 - m22, m12 + m21, m02 - m20]
          : [m02 + m20, m12 + m21, 1 + m22 - m00 - m11, m10 - m01];
  const l = Math.hypot(...q);
  return l > 1e-9 ? q.map((v) => v / l) : [0, 0, 0, 1];
}

/** Opens a GLB file or the text of a glTF file. `beside` holds the files that were chosen with it, by their names. */
export function openGltf(bytes: Uint8Array, beside: ReadonlyMap<string, Uint8Array> = new Map()): Gltf {
  let size = bytes.length;
  for (const b of beside.values()) size += b.length;
  if (size > GLTF_LIMITS.bytes) throw new GltfError(`it has ${(size / 1048576).toFixed(0)} MB; retro32 reads up to ${GLTF_LIMITS.bytes / 1048576} MB`);
  if (bytes.length === 0) throw new GltfError('the file is empty');
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let text = bytes;
  let inside: Uint8Array | undefined;
  if (bytes.length >= 12 && v.getUint32(0, true) === 0x46546c67) {
    if (v.getUint32(4, true) !== 2) throw new GltfError(`this is a GLB file of version ${v.getUint32(4, true)}; retro32 reads version 2`);
    const end = v.getUint32(8, true);
    if (end > bytes.length) throw new GltfError('this file ends too early: it was not saved or sent as a whole');
    const parts = new Map<number, Uint8Array>();
    for (let at = 12; at + 8 <= end; ) {
      const [length, kind] = [v.getUint32(at, true), v.getUint32(at + 4, true)];
      if (length > end - at - 8) throw new GltfError('this file is damaged');
      if (!parts.has(kind)) parts.set(kind, bytes.subarray(at + 8, at + 8 + length));
      at += 8 + length + ((4 - (length % 4)) % 4);
    }
    const first = parts.get(0x4e4f534a);
    if (!first) throw new GltfError('this file is damaged');
    text = first;
    inside = parts.get(0x004e4942);
  }
  let json: unknown;
  try {
    json = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(text));
  } catch {
    throw new GltfError('this is not a glTF file (.glb or .gltf)');
  }
  if (!isObj(json)) throw new GltfError('this is not a glTF file (.glb or .gltf)');
  return new Gltf(json, inside, beside);
}
