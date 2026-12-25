/**
 * The meshes that a project brings along: `assets/<name>.glb`.
 *
 * They are glTF files, so that Blender and everything else opens them, but in one arrangement only: one mesh of triangles, each of its lists in a piece of
 * its own, no pictures and no movements. The importer (`@retro32/importers`) reads the whole of glTF and writes this. So the game needs only a small reader,
 * and every byte is taken as hostile: whatever is not exactly so ends in a `ModelFileError` with a sentence that can be shown.
 */
import { MESH_VERTEX_STRIDE, type MeshData } from '@retro32/renderer/resources';

export class ModelFileError extends Error {
  override readonly name = 'ModelFileError';
}

export const MODEL_LIMITS = {
  /** Bytes of the file. */
  bytes: 16_777_216,
  vertices: 200_000,
  triangles: 200_000,
  bones: 128,
} as const;

/** A mesh, and for one that bends the names of its bones in the order in which its corners number them. */
export interface ModelFile {
  mesh: MeshData;
  bones: string[];
}

const GLB = 0x46546c67;
const JSON_CHUNK = 0x4e4f534a;
const BIN_CHUNK = 0x004e4942;
/** Bytes of the part that describes the rest. */
const TEXT_LIMIT = 1_048_576;

const FLOAT = 5126;
const U8 = 5121;
const U16 = 5123;
const U32 = 5125;

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const wrong = (why: string): ModelFileError =>
  new ModelFileError(`this is not a model file of retro32 (${why}): bring in the glTF file again, which writes it as it has to be`);

/** The two parts of a GLB file: its text and its numbers. */
export function openGlb(bytes: Uint8Array): { text: string; numbers: Uint8Array } {
  if (bytes.length < 20) throw wrong('it is too short');
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (v.getUint32(0, true) !== GLB) throw wrong('it does not begin like a GLB file');
  if (v.getUint32(4, true) !== 2) throw wrong('it is not version 2');
  if (v.getUint32(8, true) !== bytes.length) throw wrong('its length is not what it says');
  const length = v.getUint32(12, true);
  if (v.getUint32(16, true) !== JSON_CHUNK || length % 4 !== 0 || length > bytes.length - 20) throw wrong('its first part is damaged');
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(20, 20 + length));
  } catch {
    throw wrong('its first part is not text');
  }
  const at = 20 + length;
  if (at === bytes.length) return { text, numbers: new Uint8Array(0) };
  if (bytes.length - at < 8) throw wrong('its second part is damaged');
  const more = v.getUint32(at, true);
  if (v.getUint32(at + 4, true) !== BIN_CHUNK || more > bytes.length - at - 8) throw wrong('its second part is damaged');
  return { text, numbers: bytes.subarray(at + 8, at + 8 + more) };
}

class Lists {
  private readonly accessors: unknown[];
  private readonly views: unknown[];
  private readonly numbers: Uint8Array;

  constructor(json: Obj, numbers: Uint8Array) {
    this.accessors = Array.isArray(json.accessors) ? json.accessors : [];
    this.views = Array.isArray(json.bufferViews) ? json.bufferViews : [];
    this.numbers = numbers;
  }

  count(index: unknown): number {
    const a = typeof index === 'number' ? this.accessors[index] : undefined;
    const n = isObj(a) ? a.count : undefined;
    if (typeof n !== 'number' || !Number.isInteger(n) || n < 1 || n > MODEL_LIMITS.triangles * 3) throw wrong('a list has no proper length');
    return n;
  }

  /** The bytes of a list: as many as its kind needs, all of them in the file, without anything in between. */
  bytes(index: unknown, kinds: readonly number[], type: string, width: number, normalized: boolean): { kind: number; data: DataView } {
    const count = this.count(index);
    const a = this.accessors[index as number] as Obj;
    const kind = a.componentType as number;
    if (!kinds.includes(kind) || a.type !== type || (a.normalized ?? false) !== normalized || a.sparse !== undefined || (a.byteOffset ?? 0) !== 0)
      throw wrong('a list is of another kind');
    const view = typeof a.bufferView === 'number' ? this.views[a.bufferView] : undefined;
    if (!isObj(view) || (view.buffer ?? 0) !== 0 || view.byteStride !== undefined) throw wrong('a list is not where it has to be');
    const [from, length] = [view.byteOffset ?? 0, view.byteLength];
    const size = count * width * (kind === FLOAT || kind === U32 ? 4 : kind === U16 ? 2 : 1);
    if (typeof from !== 'number' || !Number.isInteger(from) || from < 0 || length !== size || from + size > this.numbers.length)
      throw wrong('a list goes beyond the end of the file');
    return { kind, data: new DataView(this.numbers.buffer, this.numbers.byteOffset + from, size) };
  }

  floats(index: unknown, type: string, width: number): Float32Array<ArrayBuffer> {
    const { data } = this.bytes(index, [FLOAT], type, width, false);
    const out = new Float32Array(data.byteLength / 4);
    for (let i = 0; i < out.length; i++) {
      const v = data.getFloat32(i * 4, true);
      if (!Number.isFinite(v)) throw wrong('it has a number that is none');
      out[i] = v;
    }
    return out;
  }

  small(index: unknown, normalized: boolean): Uint8Array {
    const { data } = this.bytes(index, [U8], 'VEC4', 4, normalized);
    return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  }
}

/** Reads a model file, or says what is wrong with it. */
export function readModelFile(bytes: Uint8Array): ModelFile {
  if (bytes.length > MODEL_LIMITS.bytes) throw new ModelFileError(`a model file has at most ${MODEL_LIMITS.bytes / 1048576} MB`);
  const { text, numbers } = openGlb(bytes);
  if (text.length > TEXT_LIMIT) throw wrong('its first part is too long');
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw wrong('its first part cannot be read');
  }
  if (!isObj(json) || !isObj(json.asset) || json.asset.version !== '2.0') throw wrong('it is not glTF 2.0');
  if (json.extensionsRequired !== undefined) throw wrong('it needs an extension');
  const meshes = json.meshes;
  const [mesh] = Array.isArray(meshes) ? meshes : [];
  const [part, ...others] = isObj(mesh) && Array.isArray(mesh.primitives) ? mesh.primitives : [];
  if (!Array.isArray(meshes) || meshes.length !== 1 || !isObj(part) || others.length > 0 || (part.mode ?? 4) !== 4 || !isObj(part.attributes))
    throw wrong('it does not have one mesh of triangles');

  const lists = new Lists(json, numbers);
  const { POSITION, NORMAL, TEXCOORD_0, COLOR_0, JOINTS_0, WEIGHTS_0 } = part.attributes;
  const count = lists.count(POSITION);
  if (count > MODEL_LIMITS.vertices) throw wrong(`it has more than ${MODEL_LIMITS.vertices} corners`);
  if ([NORMAL, TEXCOORD_0, COLOR_0, ...(JOINTS_0 === undefined ? [] : [JOINTS_0, WEIGHTS_0])].some((i) => lists.count(i) !== count))
    throw wrong('its lists are not equally long');
  const [places, normals, uvs] = [lists.floats(POSITION, 'VEC3', 3), lists.floats(NORMAL, 'VEC3', 3), lists.floats(TEXCOORD_0, 'VEC2', 2)];
  const colors = lists.small(COLOR_0, true);
  const words = MESH_VERTEX_STRIDE / 4;
  const vertices = new Float32Array(count * words);
  const raw = new Uint8Array(vertices.buffer);
  for (let i = 0; i < count; i++) {
    vertices.set(places.subarray(i * 3, i * 3 + 3), i * words);
    vertices.set(normals.subarray(i * 3, i * 3 + 3), i * words + 3);
    vertices.set(uvs.subarray(i * 2, i * 2 + 2), i * words + 6);
    raw.set(colors.subarray(i * 4, i * 4 + 4), i * MESH_VERTEX_STRIDE + 32);
  }

  const order = lists.bytes(part.indices, [U16, U32], 'SCALAR', 1, false);
  const n = lists.count(part.indices);
  if (n % 3 !== 0) throw wrong('its last triangle is not whole');
  const indices = order.kind === U16 ? new Uint16Array(n) : new Uint32Array(n);
  for (let i = 0; i < n; i++) {
    const v = order.kind === U16 ? order.data.getUint16(i * 2, true) : order.data.getUint32(i * 4, true);
    if (v >= count) throw wrong('a triangle has a corner that is not there');
    indices[i] = v;
  }
  if (JOINTS_0 === undefined) return { mesh: { vertices, indices }, bones: [] };

  const skin = Array.isArray(json.skins) ? json.skins[0] : undefined;
  const nodes = Array.isArray(json.nodes) ? json.nodes : [];
  if (!isObj(skin) || !Array.isArray(skin.joints) || skin.joints.length < 1 || skin.joints.length > MODEL_LIMITS.bones)
    throw wrong('it bends, and has no bones');
  const bones = skin.joints.map((j) => {
    const node = typeof j === 'number' ? nodes[j] : undefined;
    if (!isObj(node) || typeof node.name !== 'string' || node.name === '' || node.name.length > 128) throw wrong('a bone has no name');
    return node.name;
  });
  if (new Set(bones).size !== bones.length) throw wrong('two bones have one name');
  if (lists.count(skin.inverseBindMatrices) !== bones.length) throw wrong('its bones have no place');
  const rest = lists.floats(skin.inverseBindMatrices, 'MAT4', 16);
  const [joints, weights] = [lists.small(JOINTS_0, false), lists.small(WEIGHTS_0, true)];
  const bends = new Uint8Array(count * 8);
  for (let i = 0; i < count; i++) {
    let sum = 0;
    for (let k = 0; k < 4; k++) {
      const [bone, weight] = [joints[i * 4 + k] as number, weights[i * 4 + k] as number];
      if (bone >= bones.length) throw wrong('a corner hangs from a bone that is not there');
      bends[i * 8 + k] = bone;
      bends[i * 8 + 4 + k] = weight;
      sum += weight;
    }
    if (sum !== 255) throw wrong('a corner does not hang from its bones as a whole');
  }
  return { mesh: { vertices, indices, skin: { bends, rest } }, bones };
}
