/**
 * A figure out of a glTF file, as retro32 has it: things that hang from each other (bones, and whatever else moves), meshes that hang from them or bend with
 * them, pictures, and movements as clips. A file in which nothing moves becomes one mesh for each picture, and no more.
 */
import { MESH_VERTEX_STRIDE, type MeshData } from '@retro32/renderer/resources';
import { MODEL_LIMITS } from '@retro32/runtime/model-file';
import { type Gltf, GltfError, isObj, type Obj } from './gltf.ts';
import { anglesOver, type Channel, type Key, lineOver, valueAt } from './movement.ts';
import { apart, back, inside, matrixOf, mirrors, moved, NOWHERE, type Place, stands, times, turnBy, turned } from './space.ts';

/** What one AnimationPlayer moves at most, besides the entity that it is on. */
const MOST_MOVED = 256;

export interface FigureOptions {
  /** How high it is in the game, in metres. Left out: as it was made, or 1.7 when that cannot be meant. */
  height?: number;
  /** How many times as large as in the file, for one that is brought in again; `height` does not count then. */
  size?: number;
  /** Turns it round: glTF figures look towards +z and those of retro32 towards -z. Default true for a file with bones or movements. */
  turn?: boolean;
  /** Keeps the way that a movement goes. Without it a figure walks on the spot, because in a game the controller moves it. */
  travel?: boolean;
  /** The rest pose of things that are there already, by name: movements are seen from there. */
  rest?: ReadonlyMap<string, Place>;
}

export interface FigureThing extends Place {
  name: string;
  /** Its number among the things, or -1 when it hangs from the figure itself. */
  parent: number;
  bone: boolean;
  /** Where a bone ends, seen from its joint. */
  tip?: number[];
}

export interface FigurePart {
  name: string;
  /** What it hangs from: a thing, or -1 for the figure itself. */
  thing: number;
  mesh: MeshData;
  /** Names of the bones, in the order of the skin; none when it is stiff. */
  bones: string[];
  /** Its picture, by number. */
  picture?: number;
  doubleSided: boolean;
  unlit: boolean;
}

export interface FigureTrack {
  target: string;
  property: string;
  keys: Key[];
}
export interface FigureClip {
  name: string;
  duration: number;
  loop: boolean;
  tracks: FigureTrack[];
  /** How far a bone is away from how it was made at the worst moment, in degrees. */
  off: number;
  /** Metres a second at which it went over the ground in the file, for a movement that is on the spot now. */
  pace?: number;
}

export interface FigurePicture {
  name: string;
  bytes: Uint8Array;
  repeat: boolean;
}

export interface Figure {
  things: FigureThing[];
  parts: FigurePart[];
  pictures: FigurePicture[];
  clips: FigureClip[];
  /** What was left out or changed, as sentences. */
  notes: string[];
  /** How large it was made, and how large it is now, in metres. */
  height: { was: number; is: number };
  /** How many times as large as in the file, and whether it was turned round. */
  size: number;
  turned: boolean;
  /** The box around it at rest, in metres from where it stands. */
  box: { min: number[]; max: number[] };
  corners: number;
  triangles: number;
}

const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const num = (v: unknown, otherwise: number): number => (typeof v === 'number' && Number.isFinite(v) ? v : otherwise);
const WORDS = MESH_VERTEX_STRIDE / 4;
/** A file says how much light there is, and a colour of retro32 how bright it looks. */
const shown = (v: number): number => {
  const c = Math.min(Math.max(v, 0), 1);
  return c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055;
};
const LOOPS = /idle|walk|run|loop|cycle|breath|dance|swim|fly|jog|sneak|crouch|stand/i;
const RESTS = /idle|stand|breath/i;
const round = (v: number, digits: number): number => {
  const k = 10 ** digits;
  return Math.round(v * k) / k + 0;
};

/** Gives every name once. */
class Names {
  private readonly taken = new Set<string>();
  one(wish: string, otherwise: string): string {
    const base =
      wish
        .replace(/\p{Cc}/gu, ' ')
        .trim()
        .slice(0, 100) || otherwise;
    let name = base;
    for (let n = 2; this.taken.has(name); n++) name = `${base} ${n}`;
    this.taken.add(name);
    return name;
  }
}

/** The corners of one mesh that share a picture, while they are gathered. */
class Gathering {
  readonly vertices: number[] = [];
  readonly colors: number[] = [];
  readonly bends: number[] = [];
  readonly order: number[] = [];

  data(rest: number[] | undefined): MeshData {
    const count = this.vertices.length / 8;
    const vertices = new Float32Array(count * WORDS);
    const raw = new Uint8Array(vertices.buffer);
    for (let i = 0; i < count; i++) {
      for (let k = 0; k < 8; k++) vertices[i * WORDS + k] = this.vertices[i * 8 + k] as number;
      for (let k = 0; k < 4; k++) raw[i * MESH_VERTEX_STRIDE + 32 + k] = this.colors[i * 4 + k] as number;
    }
    const indices = count > 65535 ? new Uint32Array(this.order) : new Uint16Array(this.order);
    return { vertices, indices, ...(rest ? { skin: { bends: new Uint8Array(this.bends), rest: new Float32Array(rest) } } : {}) };
  }
}

interface Look {
  key: string;
  picture: number | undefined;
  doubleSided: boolean;
  unlit: boolean;
  color: number[];
  uv: number;
  /** Where on the picture a point of the file is. */
  lay(u: number, v: number): [number, number];
}

interface Movement {
  name: string;
  /** For each thing its lists. */
  channels: Map<number, Partial<Record<'translation' | 'rotation' | 'scale', Channel>>>;
  from: number;
  to: number;
}

class Maker {
  private readonly g: Gltf;
  private readonly options: FigureOptions;
  private readonly beside: ReadonlyMap<string, Uint8Array>;
  private readonly notes: Set<string>;
  private readonly pictures: FigurePicture[] = [];
  private readonly pictureAt = new Map<string, number>();
  private readonly looks = new Map<number, Look>();
  private corners = 0;
  private triangles = 0;

  constructor(g: Gltf, options: FigureOptions, beside: ReadonlyMap<string, Uint8Array>) {
    this.g = g;
    this.options = options;
    this.beside = beside;
    this.notes = g.notes;
  }

  make(): Figure {
    const { g } = this;
    const shownNodes = this.within();
    const movements = this.movements(shownNodes);
    const joints = new Set<number>();
    for (const i of shownNodes) {
      const n = g.nodes[i];
      if (n?.mesh !== undefined && n.skin !== undefined) for (const j of this.skinOf(n.skin).joints) joints.add(j);
    }
    const moves = joints.size > 0 || movements.length > 0;
    const turns = this.options.turn ?? moves;
    const spin = turns ? [0, 1, 0, 0] : [0, 0, 0, 1];

    // How everything stands at rest: as in the first moment of the movement in which it only stands, so that the others are not far away from it.
    const calm = movements.find((m) => RESTS.test(m.name)) ?? movements[0];
    const pose = g.nodes.map((n, i): Place => {
      const c = calm?.channels.get(i);
      const at = (channel: Channel | undefined, otherwise: number[]): number[] => (channel && calm ? valueAt(channel, calm.from) : otherwise);
      return { position: at(c?.translation, n.position), rotation: at(c?.rotation, n.rotation), scale: at(c?.scale, n.scale) };
    });

    // How large it is.
    const world = this.worldOf(pose);
    const box = this.boxOf(shownNodes, world);
    const was = (box.max[1] as number) - (box.min[1] as number);
    const strange = was > 0 && (was > 20 || was < 0.05);
    const height = this.options.height ?? (strange && moves ? 1.7 : undefined);
    const size = this.options.size ?? (height !== undefined && was > 1e-6 ? height / was : 1);
    if (strange && this.options.height === undefined && this.options.size === undefined)
      this.notes.add(
        moves
          ? `It was ${was.toPrecision(3)} metres high, which was not meant: it is 1.7 metres high now.`
          : `It is ${was.toPrecision(3)} metres high: say how high it shall be.`,
      );
    const around: Place = { position: [0, 0, 0], rotation: spin, scale: [size, size, size] };

    const large = (v: number | undefined): number => round((v as number) * size, 4);

    const figure = moves ? this.moving(shownNodes, joints, movements, pose, around) : this.still(shownNodes, world, around);
    if (this.corners === 0) throw new GltfError('there is nothing to be seen in this file: it has no mesh');
    return {
      ...figure,
      pictures: this.pictures,
      notes: [...this.notes],
      height: { was: round(was, 4), is: round(was * size, 4) },
      size,
      turned: turns,
      box: turns
        ? {
            min: [-(box.max[0] as number), box.min[1], -(box.max[2] as number)].map(large),
            max: [-(box.min[0] as number), box.max[1], -(box.min[2] as number)].map(large),
          }
        : { min: box.min.map(large), max: box.max.map(large) },
      corners: this.corners,
      triangles: this.triangles,
    };
  }

  /** Everything that hangs from the scene, parents first. */
  private within(): number[] {
    const out: number[] = [];
    const open = [...this.g.roots].reverse();
    for (let i = open.pop(); i !== undefined; i = open.pop()) {
      out.push(i);
      open.push(...[...(this.g.nodes[i]?.children ?? [])].reverse());
    }
    return out;
  }

  private worldOf(pose: readonly Place[]): number[][] {
    const out: number[][] = [];
    for (const i of this.within()) {
      const parent = (this.g.nodes[i] as { parent: number }).parent;
      const own = matrixOf(pose[i] as Place);
      out[i] = parent >= 0 && out[parent] ? times(out[parent], own) : own;
    }
    return out;
  }

  private skinOf(index: number): { joints: number[]; rest: number[] } {
    const skin = list(this.g.json.skins)[index];
    if (!isObj(skin)) throw new GltfError('a mesh in it bends, and its bones are missing');
    const joints = list(skin.joints).map((j) => {
      if (typeof j !== 'number' || !this.g.nodes[j]) throw new GltfError('a mesh in it bends, and its bones are missing');
      return j;
    });
    if (joints.length === 0 || new Set(joints).size !== joints.length) throw new GltfError('a mesh in it bends, and its bones are damaged');
    if (skin.inverseBindMatrices === undefined) return { joints, rest: joints.flatMap(() => matrixOf(NOWHERE)) };
    const m = this.g.numbers(skin.inverseBindMatrices, 'MAT4');
    if (m.count < joints.length) throw new GltfError('a mesh in it bends, and its bones are damaged');
    return { joints, rest: [...m.data.subarray(0, joints.length * 16)] };
  }

  private meshOf(index: number): Obj[] {
    const mesh = list(this.g.json.meshes)[index];
    if (!isObj(mesh)) throw new GltfError('a mesh in it is missing');
    if (list(mesh.weights).length > 0 || list(mesh.primitives).some((p) => isObj(p) && list(p.targets).length > 0))
      this.notes.add('Shapes that morph (shape keys) are left out: the mesh stays as it is at rest.');
    return list(mesh.primitives).filter((p): p is Obj => {
      if (!isObj(p) || !isObj(p.attributes)) throw new GltfError('a mesh in it is damaged');
      const mode = p.mode ?? 4;
      if (mode === 4 || mode === 5 || mode === 6) return true;
      this.notes.add('Points and lines are left out.');
      return false;
    });
  }

  /** The box around everything that is seen, at rest and as large as in the file. */
  private boxOf(nodes: readonly number[], world: readonly number[][]): { min: number[]; max: number[] } {
    const [min, max] = [[0, 1, 2].map(() => Number.POSITIVE_INFINITY), [0, 1, 2].map(() => Number.NEGATIVE_INFINITY)];
    for (const i of nodes) {
      const n = this.g.nodes[i] as { mesh?: number; skin?: number };
      if (n.mesh === undefined) continue;
      for (const p of this.meshOf(n.mesh)) {
        const places = this.g.numbers((p.attributes as Obj).POSITION, 'VEC3');
        const skin = n.skin === undefined ? undefined : this.skinOf(n.skin);
        const hang = skin && this.hangingOf(p.attributes as Obj, places.count, skin.joints.length);
        const m = skin?.joints.map((j, k) => times(world[j] ?? matrixOf(NOWHERE), skin.rest.slice(k * 16, k * 16 + 16)));
        for (let v = 0; v < places.count; v++) {
          const at = places.data.subarray(v * 3, v * 3 + 3);
          let place = [0, 0, 0];
          if (hang && m)
            for (let k = 0; k < 4; k++) {
              const share = (hang[v * 8 + 4 + k] as number) / 255;
              if (share > 0)
                moved(m[hang[v * 8 + k] as number] as number[], at).forEach((c, a) => {
                  place[a] = (place[a] as number) + share * c;
                });
            }
          else place = moved(world[i] as number[], at);
          for (let a = 0; a < 3; a++) {
            min[a] = Math.min(min[a] as number, place[a] as number);
            max[a] = Math.max(max[a] as number, place[a] as number);
          }
        }
      }
    }
    return (max[0] as number) >= (min[0] as number) ? { min, max } : { min: [0, 0, 0], max: [0, 0, 0] };
  }

  /** From which bones each corner hangs, and how much: the four that matter most, together 255. */
  private hangingOf(attributes: Obj, count: number, bones: number): number[] {
    const sets: { joints: Float64Array; weights: Float64Array }[] = [];
    for (let s = 0; attributes[`JOINTS_${s}`] !== undefined && s < 4; s++) {
      const [joints, weights] = [this.g.numbers(attributes[`JOINTS_${s}`], 'VEC4'), this.g.numbers(attributes[`WEIGHTS_${s}`], 'VEC4')];
      if (joints.count !== count || weights.count !== count) throw new GltfError('a mesh in it is damaged');
      sets.push({ joints: joints.data, weights: weights.data });
    }
    if (sets.length === 0) throw new GltfError('a mesh in it has bones and does not hang from them');
    if (sets.length > 1) this.notes.add('Some corners hang from more than four bones: the four that matter most are kept.');
    const out = new Array<number>(count * 8).fill(0);
    for (let v = 0; v < count; v++) {
      const all: [bone: number, weight: number][] = [];
      for (const { joints, weights } of sets)
        for (let k = 0; k < 4; k++) {
          const [bone, weight] = [joints[v * 4 + k] as number, weights[v * 4 + k] as number];
          if (!(weight > 0)) continue;
          if (bone >= bones) throw new GltfError('a corner of a mesh hangs from a bone that is not there');
          all.push([bone, weight]);
        }
      if (all.length === 0) all.push([0, 1]);
      const most = all.sort((a, b) => b[1] - a[1]).slice(0, 4);
      const sum = most.reduce((s, [, w]) => s + w, 0);
      let left = 255;
      most.forEach(([bone, weight], k) => {
        const share = k === most.length - 1 ? left : Math.min(left, Math.round((weight / sum) * 255));
        out[v * 8 + k] = bone;
        out[v * 8 + 4 + k] = share;
        left -= share;
      });
    }
    return out;
  }

  private lookOf(index: unknown): Look {
    const at = typeof index === 'number' ? index : -1;
    const had = this.looks.get(at);
    if (had) return had;
    const m = list(this.g.json.materials)[at];
    const material = isObj(m) ? m : {};
    const pbr = isObj(material.pbrMetallicRoughness) ? material.pbrMetallicRoughness : {};
    const given = isObj(material.extensions) ? material.extensions : {};
    if (material.normalTexture !== undefined || material.occlusionTexture !== undefined || pbr.metallicRoughnessTexture !== undefined)
      this.notes.add('Pictures for bumps, shine and corners in the shade are left out: retro32 shows the colour alone.');
    if (material.emissiveTexture !== undefined) this.notes.add('Pictures of what shines by itself are left out.');
    if (material.alphaMode === 'BLEND')
      this.notes.add('Glass and other half-transparent things are shown solid, with holes where the picture is almost empty.');
    const factor = list(pbr.baseColorFactor);
    const color = [0, 1, 2].map((i) => shown(num(factor[i], 1)));
    const t = isObj(pbr.baseColorTexture) ? pbr.baseColorTexture : undefined;
    const picture = t ? this.pictureOf(t.index) : undefined;
    const shift = isObj(t?.extensions) && isObj(t.extensions.KHR_texture_transform) ? t.extensions.KHR_texture_transform : {};
    const [ox, oy] = [num(list(shift.offset)[0], 0), num(list(shift.offset)[1], 0)];
    const [sx, sy] = [num(list(shift.scale)[0], 1), num(list(shift.scale)[1], 1)];
    const angle = num(shift.rotation, 0);
    const [sin, cos] = [Math.sin(angle), Math.cos(angle)];
    const doubleSided = material.doubleSided === true;
    const unlit = given.KHR_materials_unlit !== undefined;
    const look: Look = {
      key: `${picture ?? ''}/${doubleSided}/${unlit}`,
      picture,
      doubleSided,
      unlit,
      color,
      uv: num(shift.texCoord, num(t?.texCoord, 0)),
      lay: (u, v) => [cos * sx * u + sin * sy * v + ox, -sin * sx * u + cos * sy * v + oy],
    };
    this.looks.set(at, look);
    return look;
  }

  private pictureOf(index: unknown): number | undefined {
    const texture = list(this.g.json.textures)[typeof index === 'number' ? index : -1];
    if (!isObj(texture) || texture.source === undefined) {
      this.notes.add('A picture is of a kind that retro32 does not read, and is left out.');
      return undefined;
    }
    const sampler = list(this.g.json.samplers)[typeof texture.sampler === 'number' ? texture.sampler : -1];
    const repeat = !(isObj(sampler) && sampler.wrapS === 33071 && sampler.wrapT === 33071);
    const key = `${String(texture.source)}/${repeat}`;
    const had = this.pictureAt.get(key);
    if (had !== undefined) return had;
    this.pictures.push({ ...this.g.picture(texture.source, this.beside), repeat });
    this.pictureAt.set(key, this.pictures.length - 1);
    return this.pictures.length - 1;
  }

  /** Puts the corners of a part of a mesh where they belong. `m`: where the mesh is, for one that does not bend. */
  private gather(into: Gathering, p: Obj, look: Look, m: number[] | undefined, bones: number): void {
    const attributes = p.attributes as Obj;
    const places = this.g.numbers(attributes.POSITION, 'VEC3');
    const count = places.count;
    if (count === 0) return;
    const same = (l: { count: number }): void => {
      if (l.count !== count) throw new GltfError('a mesh in it is damaged');
    };
    const normals = attributes.NORMAL === undefined ? undefined : this.g.numbers(attributes.NORMAL, 'VEC3');
    const uvs = attributes[`TEXCOORD_${look.uv}`] === undefined ? undefined : this.g.numbers(attributes[`TEXCOORD_${look.uv}`], 'VEC2');
    const colors = attributes.COLOR_0 === undefined ? undefined : this.g.numbers(attributes.COLOR_0, ['VEC3', 'VEC4']);
    for (const l of [normals, uvs, colors]) if (l) same(l);
    const hang = bones > 0 ? this.hangingOf(attributes, count, bones) : undefined;

    let order: ArrayLike<number> = p.indices === undefined ? Array.from({ length: count }, (_, i) => i) : this.g.numbers(p.indices, 'SCALAR').data;
    if (p.mode === 5 || p.mode === 6) {
      const strip = order;
      const whole: number[] = [];
      for (let i = 2; i < strip.length; i++) {
        const [a, b] = p.mode === 6 ? [strip[0], strip[i - 1]] : i % 2 === 0 ? [strip[i - 2], strip[i - 1]] : [strip[i - 1], strip[i - 2]];
        whole.push(a as number, b as number, strip[i] as number);
      }
      order = whole;
    }
    const whole = order.length - (order.length % 3);
    for (let i = 0; i < whole; i++) if (!((order[i] as number) < count)) throw new GltfError('a triangle in it has a corner that is not there');
    const flip = m !== undefined && mirrors(m);

    const put = (v: number, normal: ArrayLike<number> & Iterable<number>): number => {
      const at = places.data.subarray(v * 3, v * 3 + 3);
      const [x, y, z] = m ? moved(m, at) : at;
      const n = m ? stands(m, normal) : [...normal];
      const sign = flip ? -1 : 1;
      const l = Math.hypot(...n) || 1;
      const [tu, tv] = uvs ? look.lay(uvs.data[v * 2] as number, uvs.data[v * 2 + 1] as number) : [0, 0];
      into.vertices.push(
        x as number,
        y as number,
        z as number,
        (sign * (n[0] as number)) / l,
        (sign * (n[1] as number)) / l,
        (sign * (n[2] as number)) / l,
        tu,
        tv,
      );
      for (let k = 0; k < 3; k++) {
        const own = colors ? shown(colors.data[v * colors.width + k] as number) : 1;
        into.colors.push(Math.round(255 * own * (look.color[k] as number)));
      }
      into.colors.push(255);
      if (hang) for (let k = 0; k < 8; k++) into.bends.push(hang[v * 8 + k] as number);
      return into.vertices.length / 8 - 1;
    };
    const turnedRound = (i: number): number => (flip ? i - (i % 3) + (2 - (i % 3)) : i);

    this.corners += normals ? count : whole;
    this.triangles += whole / 3;
    if (this.corners > MODEL_LIMITS.vertices || this.triangles > MODEL_LIMITS.triangles)
      throw new GltfError(`it has more than ${MODEL_LIMITS.triangles.toLocaleString('en-US')} triangles: make it simpler (in Blender: Decimate)`);
    if (normals) {
      const first = into.vertices.length / 8;
      for (let v = 0; v < count; v++) put(v, normals.data.subarray(v * 3, v * 3 + 3));
      for (let i = 0; i < whole; i++) into.order.push(first + (order[turnedRound(i)] as number));
      return;
    }
    // Nobody says how the light falls: every triangle is flat, as glTF wants it.
    for (let i = 0; i < whole; i += 3) {
      const three = [0, 1, 2].map((k) => order[i + k] as number) as [number, number, number];
      const [a, b, c] = three.map((v) => places.data.subarray(v * 3, v * 3 + 3)) as [Float64Array, Float64Array, Float64Array];
      const [p1, p2] = [b.map((v, k) => v - (a[k] as number)), c.map((v, k) => v - (a[k] as number))];
      const normal = [0, 1, 2].map(
        (k) => (p1[(k + 1) % 3] as number) * (p2[(k + 2) % 3] as number) - (p1[(k + 2) % 3] as number) * (p2[(k + 1) % 3] as number),
      );
      const made = three.map((v) => put(v, normal)) as [number, number, number];
      into.order.push(...(flip ? [made[2], made[1], made[0]] : made));
    }
  }

  /** The meshes of some things, put together for each picture. */
  private groups(parts: readonly { p: Obj; m: number[] | undefined }[], bones: number): { look: Look; data: Gathering }[] {
    const out = new Map<string, { look: Look; data: Gathering }>();
    for (const { p, m } of parts) {
      const look = this.lookOf(p.material);
      let group = out.get(look.key);
      if (!group) {
        group = { look, data: new Gathering() };
        out.set(look.key, group);
      }
      this.gather(group.data, p, look, m, bones);
    }
    return [...out.values()].filter((g) => g.data.order.length > 0);
  }

  /** A file in which nothing moves: one mesh for each picture. */
  private still(nodes: readonly number[], world: readonly number[][], around: Place): Pick<Figure, 'things' | 'parts' | 'clips'> {
    const outer = matrixOf(around);
    const all = nodes.flatMap((i) => {
      const mesh = this.g.nodes[i]?.mesh;
      return mesh === undefined ? [] : this.meshOf(mesh).map((p) => ({ p, m: times(outer, world[i] as number[]) }));
    });
    const names = new Names();
    const parts = this.groups(all, 0).map(({ look, data }): FigurePart => {
      return { name: names.one(this.pictures[look.picture ?? -1]?.name ?? '', 'Mesh'), thing: -1, mesh: data.data(undefined), bones: [], ...lookOnly(look) };
    });
    return { things: [], parts, clips: [] };
  }

  private moving(
    nodes: readonly number[],
    joints: ReadonlySet<number>,
    movements: readonly Movement[],
    pose: readonly Place[],
    around: Place,
  ): Pick<Figure, 'things' | 'parts' | 'clips'> {
    const { g } = this;
    // What is needed, and everything that it hangs from.
    const needed = new Set<number>();
    const need = (i: number): void => {
      for (let at = i; at !== -1 && !needed.has(at); at = (g.nodes[at] as { parent: number }).parent) needed.add(at);
    };
    for (const j of joints) need(j);
    for (const m of movements) for (const i of m.channels.keys()) need(i);
    for (const i of nodes) if (g.nodes[i]?.mesh !== undefined && g.nodes[i]?.skin === undefined) need(i);
    // Bones may hang outside of the scene that is shown; everything else is left where it is.
    const inOrder = [...nodes.filter((i) => needed.has(i)), ...[...needed].filter((i) => !nodes.includes(i)).sort((a, b) => a - b)];

    const names = new Names();
    const number = new Map<number, number>();
    const things: FigureThing[] = [];
    for (const i of ordered(inOrder, (n) => (g.nodes[n] as { parent: number }).parent)) {
      const n = g.nodes[i] as { name: string; parent: number };
      const parent = number.get(n.parent) ?? -1;
      const name = names.one(n.name, joints.has(i) ? 'Bone' : 'Thing');
      const place = this.options.rest?.get(name) ?? (parent === -1 ? inside(around, pose[i] as Place) : (pose[i] as Place));
      number.set(i, things.length);
      things.push({ name, parent, bone: joints.has(i), ...place });
    }
    for (const t of things) {
      if (!t.bone) continue;
      const below = things.filter((o) => o.bone && things[o.parent] === t).map((o) => o.position);
      const far = below.sort((a, b) => Math.hypot(...b) - Math.hypot(...a))[0];
      if (far && Math.hypot(...far) > 1e-5) t.tip = far.map((v) => round(v, 4));
    }

    const parts: FigurePart[] = [];
    const partNames = new Names();
    for (const t of things) partNames.one(t.name, 'Thing');
    /** Meshes that bend with the same bones are put together. */
    const bending = new Map<number, { p: Obj; m: undefined }[]>();
    for (const i of nodes) {
      const n = g.nodes[i] as { name: string; mesh?: number; skin?: number };
      if (n.mesh === undefined) continue;
      const mesh = this.meshOf(n.mesh);
      if (n.skin !== undefined) {
        const had = bending.get(n.skin) ?? [];
        had.push(...mesh.map((p) => ({ p, m: undefined })));
        bending.set(n.skin, had);
        continue;
      }
      for (const { look, data } of this.groups(
        mesh.map((p) => ({ p, m: matrixOf(NOWHERE) })),
        0,
      ))
        parts.push({
          name: partNames.one(`${n.name || 'Mesh'} mesh`, 'Mesh'),
          thing: number.get(i) ?? -1,
          mesh: data.data(undefined),
          bones: [],
          ...lookOnly(look),
        });
    }
    for (const [index, all] of bending) {
      const skin = this.skinOf(index);
      if (skin.joints.length > MODEL_LIMITS.bones)
        throw new GltfError(
          `a mesh in it bends with ${skin.joints.length} bones; retro32 has ${MODEL_LIMITS.bones} for one: leave out those of the fingers or the face`,
        );
      const bones = skin.joints.map((j) => (things[number.get(j) as number] as FigureThing).name);
      for (const { look, data } of this.groups(all, skin.joints.length))
        parts.push({ name: partNames.one('Body', 'Body'), thing: -1, mesh: data.data(skin.rest), bones, ...lookOnly(look) });
    }

    const clipNames = new Names();
    const clips = movements.map((m) => this.clip(m, clipNames.one(m.name.replace(/^.*\|/, ''), 'movement'), things, number, around));
    const moving = new Set(clips.flatMap((c) => c.tracks.map((t) => t.target))).size;
    if (moving > MOST_MOVED)
      throw new GltfError(`its movements move ${moving} things, and there is room for ${MOST_MOVED} in one figure: export fewer of them at a time`);
    return { things, parts, clips };
  }

  private movements(nodes: readonly number[]): Movement[] {
    const seen = new Set(nodes);
    return list(this.g.json.animations).flatMap((a, index): Movement[] => {
      if (!isObj(a)) throw new GltfError('a movement in it is damaged');
      const m: Movement = {
        name: typeof a.name === 'string' && a.name !== '' ? a.name : `movement ${index + 1}`,
        channels: new Map(),
        from: Number.POSITIVE_INFINITY,
        to: Number.NEGATIVE_INFINITY,
      };
      for (const c of list(a.channels)) {
        const target = isObj(c) && isObj(c.target) ? c.target : undefined;
        const sampler = isObj(c) ? list(a.samplers)[num(c.sampler, -1)] : undefined;
        if (!target || !isObj(sampler)) throw new GltfError('a movement in it is damaged');
        const path = target.path;
        const node = target.node;
        if (path === 'weights') this.notes.add('Shapes that morph (shape keys) are left out: the mesh stays as it is at rest.');
        if (typeof node !== 'number' || !seen.has(node) || (path !== 'translation' && path !== 'rotation' && path !== 'scale')) continue;
        const width = path === 'rotation' ? 4 : 3;
        const time = this.g.numbers(sampler.input, 'SCALAR').data;
        const values = this.g.numbers(sampler.output, width === 4 ? 'VEC4' : 'VEC3').data;
        const how = sampler.interpolation === 'STEP' ? 'step' : sampler.interpolation === 'CUBICSPLINE' ? 'curve' : 'straight';
        if (
          time.length === 0 ||
          values.length < time.length * width * (how === 'curve' ? 3 : 1) ||
          time.some((t, i) => i > 0 && t <= (time[i - 1] as number)) ||
          (time[0] as number) < 0
        )
          throw new GltfError(`the movement "${m.name.slice(0, 60)}" is damaged`);
        const had = m.channels.get(node) ?? {};
        had[path] = { times: time, values, width, how };
        m.channels.set(node, had);
        m.from = Math.min(m.from, time[0] as number);
        m.to = Math.max(m.to, time[time.length - 1] as number);
      }
      if (m.channels.size === 0) return [];
      if (m.to - m.from > 600) throw new GltfError(`the movement "${m.name.slice(0, 60)}" is longer than ten minutes`);
      return [m];
    });
  }

  private clip(m: Movement, name: string, things: readonly FigureThing[], number: ReadonlyMap<number, number>, around: Place): FigureClip {
    const { g } = this;
    const duration = Math.max(m.to - m.from, 0.1);
    const end = m.from + Math.max(m.to - m.from, 0);
    const tracks: FigureTrack[] = [];
    let off = 0;
    let pace: number | undefined;
    const shift = (keys: readonly Key[], digits: number): Key[] => {
      const out: Key[] = [];
      for (const [t, v] of keys) {
        const time = Math.min(round(t - m.from, 4), duration);
        if (out.length === 0 || time > (out.at(-1) as Key)[0]) out.push([time, round(v, digits)]);
      }
      const first = out[0] as Key;
      return out.every(([, v]) => v === first[1]) ? [[0, first[1]]] : out;
    };
    const size = around.scale[0] as number;
    /** Whether something is turned at the end as at the beginning. */
    const comes = (c: Channel | undefined): boolean => !c || apart(valueAt(c, m.from), valueAt(c, end)) < 0.1;
    let closes = [...m.channels.values()].every((c) => comes(c.rotation));
    const travels = closes && !this.options.travel;
    // Also what this movement leaves alone, because at rest it may stand otherwise.
    for (const [node, at] of number) {
      const thing = things[at] as FigureThing;
      const c = m.channels.get(node) ?? {};
      const own = g.nodes[node] as Place;
      const top = thing.parent === -1;
      const add = (property: string, keys: Key[], still: number, least: number): void => {
        if (keys.length > 1 || Math.abs((keys[0] as Key)[1] - still) > least) tracks.push({ target: thing.name, property, keys });
      };
      const channel = c.rotation;
      const turn = (t: number): number[] => {
        const q = channel ? valueAt(channel, t) : own.rotation;
        return top ? turnBy(around.rotation, q) : q;
      };
      const made = anglesOver(turn, channel ? [channel] : [], m.from, end, thing.rotation);
      off = Math.max(off, made.off);
      made.keys.forEach((keys, i) => {
        add(`rotation.${'xyz'[i]}`, shift(keys, 4), 0, 0.001);
      });
      const place = (t: number): number[] => {
        const v = c.translation ? valueAt(c.translation, t) : own.position;
        return top ? inside(around, { ...NOWHERE, position: v }).position : v;
      };
      const drift = c.translation && travels ? this.driftOf(place, m, thing, things, number, around, name) : undefined;
      if (drift) pace = round(drift.far / duration, 3);
      const extent = Math.max(...(thing.tip ?? [0]).map(Math.abs), Math.hypot(...thing.position), top ? 1 : 0.001);
      const by = Math.min(0.002 * extent * (top ? size : 1), 0.002) || 1e-4;
      for (let i = 0; i < 3; i++) {
        const value = (t: number): number =>
          (place(t)[i] as number) - (drift ? ((drift.way[i] as number) * (t - m.from)) / Math.max(end - m.from, 1e-6) : 0) - (thing.position[i] as number);
        const keys = lineOver(value, c.translation ? [c.translation] : [], m.from, end, by);
        if (Math.abs(value(m.from) - value(end)) > 0.02 * extent) closes = false;
        add(`position.${'xyz'[i]}`, shift(keys, 5), 0, by / 10);
      }
      for (let i = 0; i < 3; i++) {
        const rest = thing.scale[i] as number;
        if (Math.abs(rest) < 1e-6) continue;
        const factor = top ? size : 1;
        const value = (t: number): number => (((c.scale ? valueAt(c.scale, t) : own.scale)[i] as number) * factor) / rest;
        add(`scale.${'xyz'[i]}`, shift(lineOver(value, c.scale ? [c.scale] : [], m.from, end, 0.002), 4), 1, 0.0005);
      }
    }
    if (tracks.length === 0) tracks.push({ target: (things[0] as FigureThing).name, property: 'position.y', keys: [[0, 0]] });
    return {
      name,
      duration: round(duration, 4),
      loop: closes || LOOPS.test(name),
      tracks,
      off: round((off * 180) / Math.PI, 2),
      ...(pace === undefined ? {} : { pace }),
    };
  }

  /**
   * How far a thing goes away over the ground in a movement: what the controller does in a game. Nothing for a short way, and nothing for what only goes
   * along because something above it does.
   */
  private driftOf(
    place: (t: number) => number[],
    m: Movement,
    thing: FigureThing,
    things: readonly FigureThing[],
    number: ReadonlyMap<number, number>,
    around: Place,
    name: string,
  ): { way: number[]; far: number } | undefined {
    const goes = new Set<number>();
    for (const [node, { translation: c }] of m.channels)
      if (c && Math.hypot(...valueAt(c, m.to).map((v, i) => v - (valueAt(c, m.from)[i] as number))) > 1e-3) goes.add(number.get(node) as number);
    let outer: Place = NOWHERE;
    const above: number[] = [];
    for (let at = thing.parent; at !== -1; at = (things[at] as FigureThing).parent) {
      if (goes.has(at)) return undefined;
      above.unshift(at);
    }
    const nodes = [...number.keys()];
    for (const at of above) {
      // Where it stands in this movement, which need not be where it is at rest.
      const node = nodes[at] as number;
      const [own, c] = [this.g.nodes[node] as Place, m.channels.get(node)];
      const stood = {
        position: c?.translation ? valueAt(c.translation, m.from) : own.position,
        rotation: c?.rotation ? valueAt(c.rotation, m.from) : own.rotation,
        scale: c?.scale ? valueAt(c.scale, m.from) : own.scale,
      };
      outer = inside(outer, (things[at] as FigureThing).parent === -1 ? inside(around, stood) : stood);
    }
    const [a, b] = [place(m.from), place(m.to)];
    const way = turned(
      outer.rotation,
      a.map((v, i) => ((b[i] as number) - v) * (outer.scale[i] as number)),
    );
    const far = Math.hypot(way[0] as number, way[2] as number);
    if (far < 0.25) return undefined;
    this.notes.add(`"${name}" goes ${far.toFixed(1)} metres away: it walks on the spot now, because the game moves the figure.`);
    return { way: turned(back(outer.rotation), [way[0] as number, 0, way[2] as number]).map((v, i) => v / ((outer.scale[i] as number) || 1)), far };
  }
}

const lookOnly = (l: Look): Pick<FigurePart, 'picture' | 'doubleSided' | 'unlit'> => ({
  ...(l.picture === undefined ? {} : { picture: l.picture }),
  doubleSided: l.doubleSided,
  unlit: l.unlit,
});

/** Parents before what hangs from them. */
function ordered(nodes: readonly number[], parentOf: (n: number) => number): number[] {
  const wanted = new Set(nodes);
  const done = new Set<number>();
  const out: number[] = [];
  const put = (n: number): void => {
    if (done.has(n)) return;
    done.add(n);
    const parent = parentOf(n);
    if (wanted.has(parent)) put(parent);
    out.push(n);
  };
  for (const n of nodes) put(n);
  return out;
}

export const figureOf = (g: Gltf, options: FigureOptions = {}, beside: ReadonlyMap<string, Uint8Array> = new Map()): Figure =>
  new Maker(g, options, beside).make();
