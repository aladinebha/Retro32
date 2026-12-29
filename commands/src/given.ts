/**
 * Figures and things of a scene as one glTF file, for Blender and other programs. What stands in the scene is what they get: its meshes with their colours and
 * pictures, its bones, and its movements, looked at so closely that straight lines between the moments follow the curves of the game.
 */
import type { GlbImage, GlbMovement, GlbThing, Place } from '@retro32/importers';
import { BUILTIN_SOURCES, encodePng, MODEL_LIMITS } from '@retro32/runtime';
import { bonesOfBodies } from './bending.ts';
import { type Clip, type Limb, limbsOf, movesOf, type Track, whoIsMoved } from './characters.ts';
import type { Files } from './files.ts';
import { isRObject, type RObject } from './json.ts';
import { meshIn } from './models.ts';

/** Seconds between two moments of a movement, and how many a movement has at most. */
const MOMENT = 1 / 60;
const MOST_MOMENTS = 2000;
/** How long a jump from one value to the next one takes in the file. */
const JUMP = 1 / 480;

type Keys = readonly (readonly [number, number])[];

const objOf = (v: unknown): RObject | undefined => (isRObject(v as RObject) ? (v as RObject) : undefined);

/** How steep a curve is at a key between two pieces, `h` long and `d` steep: as the engine has it (`tangent` in `core/crates/engine/src/anim.rs`). */
function tangent(h0: number, d0: number, h1: number, d1: number): number {
  if (d0 * d1 <= 0) return 0;
  const [w0, w1] = [2 * h1 + h0, h1 + 2 * h0];
  return (w0 + w1) / (w0 / d0 + w1 / d1);
}

/** The value of a track at a time, as `sample`, `sample_smooth` and `sample_step` of the engine give it. */
export function levelAt(keys: Keys, t: number, clip: Pick<Clip, 'interpolation' | 'loop' | 'duration'>): number {
  const [first, last] = [keys[0], keys.at(-1)];
  if (!first || !last) return 0;
  const i = keys.findIndex(([at]) => at > t);
  if (i === 0) return first[1];
  if (i < 0) return last[1];
  const [[t0, v0], [t1, v1]] = [keys[i - 1], keys[i]] as [readonly [number, number], readonly [number, number]];
  if (clip.interpolation === 'step') return v0;
  const span = t1 - t0;
  const s = (t - t0) / span;
  if (clip.interpolation !== 'smooth') return v0 + (v1 - v0) * s;
  const n = keys.length;
  const goesOn = (clip.loop ?? true) === true && n > 2 && first[0] === 0 && last[0] === clip.duration && first[1] === last[1];
  const beyond = (k: number, by: number): readonly [number, number] | undefined => {
    const key = goesOn ? keys[k] : undefined;
    return key && [key[0] + by, key[1]];
  };
  const before = i > 1 ? keys[i - 2] : beyond(n - 2, -clip.duration);
  const after = i + 1 < n ? keys[i + 1] : beyond(1, clip.duration);
  const slope = (v1 - v0) / span;
  const enter = before ? tangent(t0 - before[0], (v0 - before[1]) / (t0 - before[0]), span, slope) : 0;
  const leave = after ? tangent(span, slope, after[0] - t1, (after[1] - v1) / (after[0] - t1)) : 0;
  const [s2, s3] = [s * s, s * s * s];
  const v = v0 * (2 * s3 - 3 * s2 + 1) + enter * span * (s3 - 2 * s2 + s) + v1 * (3 * s2 - 2 * s3) + leave * span * (s3 - s2);
  return Math.min(Math.max(v, Math.min(v0, v1)), Math.max(v0, v1));
}

/** The moments at which a movement is written down. */
function momentsOf(clip: Clip, tracks: readonly Track[]): number[] {
  const keys = tracks.flatMap((t) => t.keys.map(([at]) => at));
  const every = Math.max(MOMENT, clip.duration / MOST_MOMENTS);
  const between =
    clip.interpolation === 'step'
      ? keys.map((t) => t - JUMP)
      : tracks.some((t) => t.keys.length > 1)
        ? Array.from({ length: Math.ceil(clip.duration / every) }, (_, i) => i * every)
        : [];
  const all = [0, clip.duration, ...keys, ...between].filter((t) => t >= 0 && t <= clip.duration).sort((a, b) => a - b);
  // Two times that are nearer than a file tells apart would be one.
  return all.filter((t, i) => i === 0 || t - (all[i - 1] as number) > 1e-5);
}

interface Given {
  things: GlbThing[];
  images: GlbImage[];
  movements: GlbMovement[];
  notes: string[];
  bones: number;
  meshes: number;
}

/**
 * An entity with everything below it. `turn` turns it round, because figures of glTF look towards +z. The entity itself stands in the middle: where it is in
 * the scene is no part of the figure.
 */
function givenOf(
  project: RObject,
  files: Files,
  entity: { id: number; name: string; components: RObject },
  limbs: readonly Limb[],
  turn: boolean,
  { inside, onBone, restsOf, turnBy, turnOf }: typeof import('@retro32/importers'),
): Given {
  const assets = new Map((Array.isArray(project.assets) ? project.assets : []).flatMap((a) => (isRObject(a) ? [[a.id as string, a] as const] : [])));
  const notes: string[] = [];
  const images: GlbImage[] = [];
  const pictures = new Map<string, number>();
  const pictureOf = (id: string): number | undefined => {
    const had = pictures.get(id);
    if (had !== undefined) return had;
    const asset = assets.get(id);
    const source = String(asset?.source);
    const own = files.get(source);
    const made = BUILTIN_SOURCES.get(source);
    const bytes = own instanceof Uint8Array ? own : made?.type === 'image' ? encodePng(made.create()) : undefined;
    if (!bytes) return undefined;
    images.push({ name: id, bytes, repeat: asset?.repeat !== false });
    pictures.set(id, images.length - 1);
    return images.length - 1;
  };

  const own = { id: entity.id, name: entity.name, components: entity.components };
  const player = movesOf(project, entity.components);
  const movesItself = Object.values(player).some((c) => c.tracks.some((t) => t.target === undefined));
  const joints = (c: RObject): readonly string[] | undefined => {
    const list = assets.get(String(objOf(c.MeshRenderer)?.mesh))?.joints;
    return Array.isArray(list) ? list.map(String) : undefined;
  };
  const isDrawn = (c: RObject): boolean => {
    const renderer = objOf(c.MeshRenderer);
    return renderer !== undefined && renderer.visible !== false;
  };
  const names = new Set(Object.values(player).flatMap((c) => c.tracks.flatMap((t) => t.target ?? [])));
  const whom = whoIsMoved(limbs, names);
  // What neither moves nor is seen, such as a lamp or a place that a script looks for, stays here, unless something that goes along hangs from it.
  const wanted = new Set<number>();
  const moved = new Set([...whom.values()].map((l) => l.id));
  const above = new Map(limbs.map((l) => [l.id, l.parent]));
  /**
   * A shape that hangs from a bone goes along as a mesh that is all of that bone, for in glTF nothing is a bone but what a mesh bends with: without that,
   * other programs would show a heap of things and no skeleton. A shape that a movement moves by itself stays a thing.
   */
  const skeleton = limbs.filter((l) => l.bone);
  const boneOver = new Map<number, number>();
  if (skeleton.length <= MODEL_LIMITS.bones)
    for (const l of limbs) {
      const bone = l.bone ? skeleton.indexOf(l) : moved.has(l.id) ? undefined : boneOver.get(l.parent);
      if (bone !== undefined) boneOver.set(l.id, bone);
    }
  const goesWith = (l: Limb): boolean => boneOver.has(l.id) && isDrawn(l.components) && joints(l.components) === undefined;
  for (const l of limbs)
    if (l.bone || moved.has(l.id) || (isDrawn(l.components) && !goesWith(l)))
      for (let at: number | undefined = l.id; at !== undefined && at !== entity.id && !wanted.has(at); at = above.get(at)) wanted.add(at);
  const left = limbs.filter((l) => !wanted.has(l.id) && !goesWith(l)).map((l) => l.name);
  if (left.length > 0)
    notes.push(`Not in the file, because glTF has no place for them here: ${left.slice(0, 8).join(', ')}${left.length > 8 ? ' and others' : ''}.`);

  const things: GlbThing[] = [];
  const at = new Map<number, number>();
  const rest: Place[] = [];
  const placeOf = (components: RObject | undefined): Place => {
    const place = objOf(components?.Transform3D);
    const three = (v: unknown, otherwise: number): number[] => (Array.isArray(v) ? v.map(Number) : [otherwise, otherwise, otherwise]);
    return {
      position: three(place?.position, 0),
      rotation: Array.isArray(place?.rotation) ? place.rotation.map(Number) : [0, 0, 0, 1],
      scale: three(place?.scale, 1),
    };
  };
  const put = (id: number, name: string, parent: number, components: RObject | undefined): number => {
    const stands = placeOf(components);
    rest.push(stands);
    things.push({ name, parent, ...stands });
    at.set(id, things.length - 1);
    return things.length - 1;
  };
  const scale = objOf(entity.components.Transform3D)?.scale;
  const sized: RObject = scale === undefined ? {} : { scale };
  put(own.id, own.name, -1, { Transform3D: { ...(movesItself ? {} : sized), rotation: turn ? [0, 1, 0, 0] : [0, 0, 0, 1] } });
  // What the whole body does by itself (a hop, a bow) is a movement of a thing in between: the outer one says how the figure is turned.
  if (movesItself) put(own.id, `${own.name} body`, 0, { Transform3D: sized });
  for (const l of limbs) if (wanted.has(l.id)) put(l.id, l.name, at.get(l.parent) as number, l.components);

  const all = [own, ...limbs];
  /** Where everything is in the figure, as the engine puts it together. */
  const inFigure = new Map<number, Place>();
  for (const l of limbs) {
    const outer = inFigure.get(l.parent);
    inFigure.set(l.id, outer ? inside(outer, placeOf(l.components)) : placeOf(l.components));
  }
  const rests = restsOf(skeleton.map((b) => inFigure.get(b.id) as Place));
  const bends = bonesOfBodies(
    all.map((e) => ({ id: e.id, name: e.name, components: e.components, ...('parent' in e ? { parent: (e as Limb).parent } : {}) })),
    (e) => joints(e.components),
  );
  let meshes = 0;
  const [stretched, unknown] = [new Set<string>(), new Set<string>()];
  for (const e of all) {
    const renderer = objOf(e.components.MeshRenderer);
    const asset = assets.get(String(renderer?.mesh));
    if (!renderer || !asset || !isDrawn(e.components)) continue;
    const mesh = meshIn(files, asset as never);
    const rigid = 'parent' in e && goesWith(e as Limb);
    const data = rigid ? onBone(mesh, inFigure.get(e.id) as Place, boneOver.get(e.id) as number, rests) : mesh;
    // A thing that is a bone, or has something else hanging from it, is there already.
    if (rigid) things.push({ name: at.has(e.id) ? `${e.name} mesh` : e.name, parent: movesItself ? 1 : 0 });
    const index = rigid ? things.length - 1 : (at.get(e.id) as number);
    const image = typeof renderer.texture === 'string' ? pictureOf(renderer.texture) : undefined;
    const bones = rigid ? skeleton.map((b) => at.get(b.id) as number) : bends.get(e.id)?.map((b) => at.get(b) as number);
    const tint = typeof renderer.tint === 'string' ? [1, 3, 5].map((k) => Number.parseInt((renderer.tint as string).slice(k, k + 2), 16) / 255) : undefined;
    if (renderer.textureScale !== undefined) stretched.add(e.name);
    if (data.skin && !bones) unknown.add(e.name);
    (things[index] as GlbThing).mesh = {
      data: data.skin && !bones ? { vertices: data.vertices, indices: data.indices } : data,
      ...(image !== undefined ? { image } : {}),
      ...(tint ? { tint } : {}),
      ...(renderer.doubleSided === true ? { doubleSided: true } : {}),
      ...(renderer.unlit === true ? { unlit: true } : {}),
      ...(data.skin && bones ? { bones } : {}),
    };
    meshes++;
  }
  if (stretched.size > 0) notes.push(`Pictures that repeat by the metre lie as the mesh has them in the file: ${[...stretched].slice(0, 8).join(', ')}.`);
  if (unknown.size > 0) notes.push(`These do not bend, because a bone of theirs is missing: ${[...unknown].slice(0, 8).join(', ')}.`);
  const others = limbs.filter((l) => Object.keys(movesOf(project, l.components)).length > 0).map((l) => l.name);
  if (others.length > 0) notes.push(`These have movements of their own, which are not in the file: ${others.slice(0, 8).join(', ')}.`);

  const movements = Object.entries(player).flatMap(([name, clip]): GlbMovement[] => {
    const byThing = new Map<number, Track[]>();
    for (const t of clip.tracks) {
      const limb = t.target === undefined ? own.id : whom.get(t.target)?.id;
      const index = limb === undefined ? undefined : at.get(limb);
      if (index === undefined) continue;
      const had = byThing.get(index);
      if (had) had.push(t);
      else byThing.set(index, [t]);
    }
    const tracks = [...byThing].flatMap(([thing, list]) => {
      const stands = rest[thing] as Place;
      const one = (
        path: 'translation' | 'rotation' | 'scale',
        of: (value: (property: string, still: number) => number) => number[],
        ...properties: string[]
      ) => {
        const mine = list.filter((t) => properties.includes(t.property));
        if (mine.length === 0) return [];
        const times = momentsOf(clip, mine);
        const values = times.flatMap((t) =>
          of((property, still) => {
            const track = mine.find((x) => x.property === property);
            return track ? levelAt(track.keys, t, clip) : still;
          }),
        );
        return [{ thing, path, times, values }];
      };
      const axes = ['x', 'y', 'z'] as const;
      return [
        ...one('translation', (v) => axes.map((a, i) => (stands.position[i] as number) + v(`position.${a}`, 0)), ...axes.map((a) => `position.${a}`)),
        ...one(
          'rotation',
          (v) => turnBy(stands.rotation, turnOf([v('rotation.x', 0), v('rotation.y', 0) + v('yaw', 0), v('rotation.z', 0)])),
          ...axes.map((a) => `rotation.${a}`),
          'yaw',
        ),
        ...one('scale', (v) => axes.map((a, i) => (stands.scale[i] as number) * v('scale', 1) * v(`scale.${a}`, 1)), 'scale', ...axes.map((a) => `scale.${a}`)),
      ];
    });
    return tracks.length > 0 ? [{ name, tracks }] : [];
  });
  const still = Object.keys(player).filter((name) => !movements.some((m) => m.name === name));
  if (still.length > 0) notes.push(`These movements move nothing, so they are not in the file: ${still.slice(0, 8).join(', ')}.`);
  if (Object.values(player).some((c) => c.events?.length || c.next !== undefined || c.over !== undefined || c.loop === 'pingpong'))
    notes.push(
      'glTF knows only how a movement goes. Its events, what comes after it, and whether it goes there and back or is for one bone stay in this project.',
    );
  return { things, images, movements, notes, bones: limbs.filter((l) => l.bone).length, meshes };
}

export interface ModelFileMade {
  bytes: Uint8Array<ArrayBuffer>;
  bones: number;
  meshes: number;
  clips: string[];
  notes: string[];
}

/** That as a .glb file; undefined when there is nothing in it to see. What has bones or movements is turned round unless `turn` says otherwise. */
export async function modelFileFrom(project: RObject, files: Files, scene: RObject, entity: RObject, turn?: boolean): Promise<ModelFileMade | undefined> {
  const importers = await import('@retro32/importers');
  const components = objOf(entity.components) ?? {};
  const limbs = limbsOf(scene, Number(entity.id));
  const lives = limbs.some((l) => l.bone) || Object.keys(movesOf(project, components)).length > 0;
  const given = givenOf(project, files, { id: Number(entity.id), name: String(entity.name), components }, limbs, turn ?? lives, importers);
  if (given.meshes === 0) return undefined;
  const { notes, bones, meshes, ...rest } = given;
  return { bytes: importers.glbOf(rest), bones, meshes, clips: rest.movements.map((m) => m.name), notes };
}
