/** glTF files as Blender and others write them, made here for the tests, and what they look like when they are shown as glTF says. */
import { MESH_VERTEX_STRIDE, type MeshData } from '@retro32/renderer/resources';
import { encodePng } from '@retro32/runtime';
import { valueAt } from './movement.ts';
import { inverseOf, matrixOf, moved, type Place, times, turnOf } from './space.ts';

type Obj = Record<string, unknown>;

/** Puts a glTF file together, list by list. */
export class Sample {
  readonly json: Obj & { nodes: Obj[]; meshes: Obj[]; accessors: Obj[]; bufferViews: Obj[] } = {
    asset: { version: '2.0', generator: 'Khronos glTF Blender I/O v4.2.57' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [],
    meshes: [],
    accessors: [],
    bufferViews: [],
  };
  private readonly bytes: number[] = [];

  view(bytes: Uint8Array, more: Obj = {}): number {
    while (this.bytes.length % 4) this.bytes.push(0);
    this.json.bufferViews.push({ buffer: 0, byteOffset: this.bytes.length, byteLength: bytes.length, ...more });
    for (const b of bytes) this.bytes.push(b);
    return this.json.bufferViews.length - 1;
  }

  list(data: Float32Array | Uint8Array | Uint16Array | Uint32Array | Int16Array, type: string, more: Obj = {}): number {
    const width = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 }[type] ?? 1;
    const componentType =
      data instanceof Float32Array ? 5126 : data instanceof Uint8Array ? 5121 : data instanceof Uint16Array ? 5123 : data instanceof Int16Array ? 5122 : 5125;
    const bufferView = this.view(new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
    this.json.accessors.push({ bufferView, componentType, count: data.length / width, type, ...more });
    return this.json.accessors.length - 1;
  }

  floats(values: readonly number[], type: string, more: Obj = {}): number {
    return this.list(new Float32Array(values), type, more);
  }

  glb(): Uint8Array<ArrayBuffer> {
    const json = { ...this.json, buffers: [{ byteLength: this.bytes.length }] };
    const text = new TextEncoder().encode(JSON.stringify(json));
    const first = Math.ceil(text.length / 4) * 4;
    const last = Math.ceil(this.bytes.length / 4) * 4;
    const out = new Uint8Array(28 + first + last).fill(0x20, 20, 20 + first);
    const v = new DataView(out.buffer);
    [0x46546c67, 2, out.length, first, 0x4e4f534a].forEach((n, i) => {
      v.setUint32(i * 4, n, true);
    });
    out.set(text, 20);
    v.setUint32(20 + first, last, true);
    v.setUint32(24 + first, 0x004e4942, true);
    out.set(this.bytes, 28 + first);
    return out;
  }

  /** The same as text, with the numbers in it. */
  gltf(): Uint8Array {
    const uri = `data:application/octet-stream;base64,${btoa(this.bytes.map((b) => String.fromCharCode(b)).join(''))}`;
    return new TextEncoder().encode(JSON.stringify({ ...this.json, buffers: [{ byteLength: this.bytes.length, uri }] }));
  }

  /** The numbers alone, as a `.bin` file. */
  bin(): Uint8Array {
    return new Uint8Array(this.bytes);
  }
}

/** A box between two corners: places, directions, and triangles that are seen from outside. */
export function box(min: readonly number[], max: readonly number[]): { places: number[]; normals: number[]; uvs: number[]; order: number[] } {
  const out = { places: [] as number[], normals: [] as number[], uvs: [] as number[], order: [] as number[] };
  for (let axis = 0; axis < 3; axis++)
    for (const side of [0, 1]) {
      const [u, v] = side ? [(axis + 1) % 3, (axis + 2) % 3] : [(axis + 2) % 3, (axis + 1) % 3];
      const first = out.places.length / 3;
      for (const [a, b] of [
        [0, 0],
        [1, 0],
        [1, 1],
        [0, 1],
      ] as const) {
        const p = [0, 0, 0];
        p[axis] = (side ? max : min)[axis] as number;
        p[u as number] = (a ? max : min)[u as number] as number;
        p[v as number] = (b ? max : min)[v as number] as number;
        out.places.push(...p);
        out.normals.push(...[0, 1, 2].map((i) => (i === axis ? side * 2 - 1 : 0)));
        out.uvs.push(a, b);
      }
      out.order.push(first, first + 1, first + 2, first, first + 2, first + 3);
    }
  return out;
}

export const ARM = ['Hips', 'Arm', 'Hand'];

export interface WalkerOptions {
  /** As other programs do it: in centimetres, lying down, and the armature puts it right. */
  centimetres?: boolean;
  curves?: boolean;
  picture?: Uint8Array;
}

/** A small figure: a body of boxes along three bones, that stands (`Idle`), walks (`Walk`, and goes away) and waves (`Wave`). */
export function walker({ centimetres = false, curves = false, picture }: WalkerOptions = {}): Sample {
  const s = new Sample();
  const k = centimetres ? 100 : 1;
  // Bones one above the other; what a bone is at rest has turns of its own, as Blender gives them.
  const lean = turnOf([0.3, -0.2, 0.5]);
  s.json.nodes.push(
    { name: 'Armature', children: [1, 4], ...(centimetres ? { rotation: turnOf([-Math.PI / 2, 0, 0]), scale: [0.01, 0.01, 0.01] } : {}) },
    { name: 'Hips', children: [2], translation: centimetres ? [0, 0, 50] : [0, 0.5, 0], rotation: lean },
    { name: 'Arm', children: [3], translation: [0, 0.5 * k, 0], rotation: turnOf([0.1, 0, 0]) },
    { name: 'Hand', translation: [0, 0.4 * k, 0] },
    { name: 'Body', mesh: 0, skin: 0 },
  );
  const nodes = s.json.nodes as Obj[];
  const own = (i: number): number[] => matrixOf(placeOf(nodes[i] as Obj));
  const hips = times(own(0), own(1));
  const world = [hips, times(hips, own(2)), times(times(hips, own(2)), own(3))];
  // The mesh is made around the bones as they stand, so the matrices of the skin take that away again.
  const b = { places: [] as number[], normals: [] as number[], uvs: [] as number[], order: [] as number[] };
  const joints: number[] = [];
  const weights: number[] = [];
  world.forEach((m, bone) => {
    const one = box(
      [-0.1, 0, -0.1].map((v) => v * k),
      [0.1, 0.4, 0.1].map((v) => v * k),
    );
    const first = b.places.length / 3;
    for (let i = 0; i < one.places.length / 3; i++) {
      const p = one.places.slice(i * 3, i * 3 + 3);
      b.places.push(...moved(m, p));
      const top = (p[1] as number) > 0 && bone < 2;
      joints.push(bone, top ? bone + 1 : 0, 0, 0);
      weights.push(...(top ? [0.6, 0.4, 0, 0] : [1, 0, 0, 0]));
      const n = moved(m, one.normals.slice(i * 3, i * 3 + 3), 0);
      const l = Math.hypot(...n);
      b.normals.push(...n.map((v) => v / l));
    }
    b.uvs.push(...one.uvs);
    b.order.push(...one.order.map((i) => i + first));
  });
  const inverse = world.map((m) => inverseOf(m));
  if (picture) {
    s.json.images = [{ name: 'Skin colours', mimeType: 'image/png', bufferView: s.view(picture) }];
    s.json.textures = [{ source: 0 }];
  }
  s.json.materials = [{ name: 'Skin', pbrMetallicRoughness: { baseColorFactor: [1, 0.5, 0.25, 1], ...(picture ? { baseColorTexture: { index: 0 } } : {}) } }];
  s.json.meshes.push({
    name: 'Body',
    primitives: [
      {
        attributes: {
          POSITION: s.floats(b.places, 'VEC3'),
          NORMAL: s.floats(b.normals, 'VEC3'),
          TEXCOORD_0: s.floats(b.uvs, 'VEC2'),
          JOINTS_0: s.list(new Uint8Array(joints), 'VEC4'),
          WEIGHTS_0: s.floats(weights, 'VEC4'),
        },
        indices: s.list(new Uint16Array(b.order), 'SCALAR'),
        material: 0,
      },
    ],
  });
  s.json.skins = [{ joints: [1, 2, 3], inverseBindMatrices: s.floats(inverse.flat(), 'MAT4') }];

  const moments = Array.from({ length: 13 }, (_, i) => i / 12);
  const turn = (node: number, at: (t: number) => readonly [number, number, number]): { node: number; path: string; values: number[][] } => ({
    node,
    path: 'rotation',
    values: moments.map((t) => turnOf(at(t))),
  });
  const swing = (t: number): number => Math.sin(t * 2 * Math.PI);
  const movement = (name: string, channels: { node: number; path: string; values: number[][] }[]): Obj => {
    const input = s.floats(moments, 'SCALAR');
    return {
      name,
      samplers: channels.map(({ values }) => {
        const type = values[0]?.length === 4 ? 'VEC4' : 'VEC3';
        if (!curves) return { input, output: s.floats(values.flat(), type) };
        const slope = (i: number): number[] => {
          const [a, c] = [values[Math.max(i - 1, 0)] as number[], values[Math.min(i + 1, values.length - 1)] as number[]];
          return a.map((v, n) => ((c[n] as number) - v) * 6);
        };
        return {
          input,
          interpolation: 'CUBICSPLINE',
          output: s.floats(
            values.flatMap((v, i) => [...slope(i), ...v, ...slope(i)]),
            type,
          ),
        };
      }),
      channels: channels.map(({ node, path }, sampler) => ({ sampler, target: { node, path } })),
    };
  };
  s.json.animations = [
    movement('Armature|Walk', [
      turn(1, (t) => [0.3, swing(t) * 0.4, 0.5]),
      turn(2, (t) => [swing(t) * 1.2, 0, 0.2]),
      { node: 1, path: 'translation', values: moments.map((t) => (centimetres ? [0, -200 * t, 50 + 4 * swing(t)] : [0, 0.5 + 0.04 * swing(t), 2 * t])) },
    ]),
    movement('Armature|Idle', [turn(1, () => [0.3, -0.2, 0.4]), turn(2, (t) => [0.1 * swing(t), 0, 0])]),
    movement('Armature|Wave', [turn(2, (t) => [t * 2.6, t * 1.4, t * 3.9]), turn(3, (t) => [0, 0, swing(t * 2) * 1.5])]),
  ];
  return s;
}

export function placeOf(n: Obj): Place {
  return {
    position: (n.translation as number[] | undefined) ?? [0, 0, 0],
    rotation: (n.rotation as number[] | undefined) ?? [0, 0, 0, 1],
    scale: (n.scale as number[] | undefined) ?? [1, 1, 1],
  };
}

/** Where the corners of the body of a `walker` are at a moment of a movement, worked out as glTF says it, without any of the importer. */
export function shownByGltf(s: Sample, movement: number, t: number, read: (index: number) => ArrayLike<number>): number[][] {
  const nodes = s.json.nodes as (Obj & { children?: number[] })[];
  const animation = (s.json.animations as { samplers: Obj[]; channels: { sampler: number; target: { node: number; path: string } }[] }[])[movement];
  const places = nodes.map(placeOf);
  for (const c of animation?.channels ?? []) {
    const sampler = animation?.samplers[c.sampler] as Obj;
    const how = sampler.interpolation === 'CUBICSPLINE' ? 'curve' : 'straight';
    const value = valueAt(
      { times: read(sampler.input as number), values: read(sampler.output as number), width: c.target.path === 'rotation' ? 4 : 3, how },
      t,
    );
    const place = places[c.target.node] as Place;
    if (c.target.path === 'rotation') place.rotation = value;
    else place.position = value;
  }
  const world: number[][] = [];
  const go = (i: number, outer?: number[]): void => {
    const own = matrixOf(places[i] as Place);
    world[i] = outer ? times(outer, own) : own;
    for (const c of nodes[i]?.children ?? []) go(c, world[i]);
  };
  go(0);
  const { joints, inverseBindMatrices } = (s.json.skins as { joints: number[]; inverseBindMatrices: number }[])[0] as {
    joints: number[];
    inverseBindMatrices: number;
  };
  const rest = Array.from(read(inverseBindMatrices));
  const m = joints.map((j, i) => times(world[j] as number[], rest.slice(i * 16, i * 16 + 16)));
  const { POSITION, JOINTS_0, WEIGHTS_0 } = ((s.json.meshes[0] as Obj).primitives as { attributes: Record<string, number> }[])[0]?.attributes as Record<
    string,
    number
  >;
  const [p, j, w] = [read(POSITION as number), read(JOINTS_0 as number), read(WEIGHTS_0 as number)];
  return Array.from({ length: p.length / 3 }, (_, i) => {
    const out = [0, 0, 0];
    for (let k = 0; k < 4; k++) {
      const at = moved(m[j[i * 4 + k] as number] as number[], [p[i * 3], p[i * 3 + 1], p[i * 3 + 2]] as number[]);
      for (let a = 0; a < 3; a++) out[a] = (out[a] as number) + (w[i * 4 + k] as number) * (at[a] as number);
    }
    return out;
  });
}

/** An arm that lies along x: a tube with a ring of corners every few centimetres, whose two bones meet in its middle and share what is around the elbow. */
export function bendingArm({ rings = 17, around = 12, length = 2, thick = 0.3 } = {}): { mesh: MeshData; bones: string[] } {
  const words = MESH_VERTEX_STRIDE / 4;
  const vertices: number[] = [];
  const bends: number[] = [];
  const order: number[] = [];
  const corner = (at: number, turn: number, r: number, normal: readonly number[], u: number, v: number): void => {
    vertices.push(at * length, Math.cos(turn) * r, Math.sin(turn) * r, ...normal, u, v, 0);
    // From one bone to the other within the middle third.
    const share = Math.round(255 * Math.min(Math.max((at - 1 / 3) * 3, 0), 1));
    bends.push(0, 1, 0, 0, 255 - share, share, 0, 0);
  };
  for (let i = 0; i < rings; i++)
    for (let k = 0; k <= around; k++) {
      const [at, turn] = [i / (rings - 1), (k / around) * 2 * Math.PI];
      corner(at, turn, thick, [0, Math.cos(turn), Math.sin(turn)], at * 6, (k / around) * 6);
    }
  const line = around + 1;
  for (let i = 0; i + 1 < rings; i++)
    for (let k = 0; k < around; k++) {
      const a = i * line + k;
      order.push(a, a + 1, a + line, a + 1, a + line + 1, a + line);
    }
  for (const end of [0, 1]) {
    const first = vertices.length / words;
    for (let k = 0; k <= around; k++) corner(end, (k / around) * 2 * Math.PI, thick, [end * 2 - 1, 0, 0], 0.5, 0.5);
    for (let k = 1; k + 1 < around; k++) order.push(first, ...(end ? [first + k, first + k + 1] : [first + k + 1, first + k]));
  }
  const data = new Float32Array(vertices);
  new Uint8Array(data.buffer).forEach((_, i, raw) => {
    if (i % MESH_VERTEX_STRIDE >= 32) raw[i] = 255;
  });
  const rest = [0, length / 2].flatMap((x) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -x, 0, 0, 1]);
  return {
    mesh: { vertices: data, indices: new Uint16Array(order), skin: { bends: new Uint8Array(bends), rest: new Float32Array(rest) } },
    bones: ['Upper', 'Lower'],
  };
}

/** A picture of four dots, as red as is said. */
export const dots = (red: number): Uint8Array => encodePng({ width: 2, height: 2, data: new Uint8Array(16).map((_, i) => (i % 4 === 0 ? red : 255)) });

/** A picture whose file is as large as it can get, about three bytes for a pixel: reddish, and no two pixels alike. */
export function largePicture(side: number): Uint8Array {
  const data = new Uint8Array(side * side * 4);
  let seed = 7;
  for (let i = 0; i < data.length; i += 4) {
    seed = (Math.imul(seed, 1_103_515_245) + 12_345) >>> 0;
    data.set([192 + ((seed >>> 8) & 63), (seed >>> 14) & 63, (seed >>> 20) & 63, 255], i);
  }
  return encodePng({ width: side, height: side, data });
}

/** The walker after an evening in Blender: a longer leg, another movement, a new one, a tail, other colours. */
export function changedWalker(): Sample {
  const s = walker({ picture: dots(90) });
  Object.assign(s.json.nodes[2] as Obj, { translation: [0, 0.7, 0], rotation: [0.2, 0, 0, Math.sqrt(1 - 0.04)] });
  s.json.nodes.push({ name: 'Tail', translation: [0, 0.1, 0.2] });
  ((s.json.nodes[1] as Obj).children as number[]).push(5);
  const animations = s.json.animations as Obj[];
  const [walk, idle, wave] = animations as [Obj, Obj, Obj];
  const channels = wave.channels as Obj[];
  s.json.animations = [
    { ...walk, channels: (walk.channels as Obj[]).slice(0, 2) },
    idle,
    { ...wave, channels: [channels[1], { ...channels[0], target: { node: 5, path: 'rotation' } }] },
    { ...wave, name: 'Bow' },
  ];
  const b = box([-0.05, 0, -0.05], [0.05, 0.05, 0.3]);
  s.json.meshes.push({
    name: 'Tail',
    primitives: [
      { attributes: { POSITION: s.floats(b.places, 'VEC3'), NORMAL: s.floats(b.normals, 'VEC3') }, indices: s.list(new Uint16Array(b.order), 'SCALAR') },
    ],
  });
  (s.json.nodes[5] as Obj).mesh = 1;
  return s;
}

/** Boxes of these sizes, each a mesh of its own; all but the first are seen from both sides. */
export function crate(...sizes: number[]): Sample {
  const s = new Sample();
  s.json.scenes = [{ nodes: sizes.map((_, i) => i) }] as never;
  sizes.forEach((size, i) => {
    const b = box([0, 0, 0], [size, size, size]);
    s.json.materials = [...((s.json.materials as Obj[]) ?? []), { doubleSided: i > 0 }];
    s.json.meshes.push({
      name: 'Box',
      primitives: [
        {
          attributes: { POSITION: s.floats(b.places, 'VEC3'), NORMAL: s.floats(b.normals, 'VEC3') },
          indices: s.list(new Uint16Array(b.order), 'SCALAR'),
          material: i,
        },
      ],
    });
    (s.json.nodes as Obj[]).push({ name: `Box ${i}`, mesh: i });
  });
  return s;
}
