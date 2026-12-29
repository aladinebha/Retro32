/** The bones of 3D characters and the parts that hang from them. A character is an entity with a Transform3D; its bones and parts are entities below it. */
import { type AssetEntry, eulerToQuat, type GameCore, quatToEuler } from '@retro32/runtime';
import { type Limb, limbsOf, mirroredPoint, mirroredQuat, movesOf, otherSide, type Vec3 } from '../characters.ts';
import { defineCommand } from '../define.ts';
import type { Transaction } from '../document.ts';
import { S } from '../dsl.ts';
import { CommandError } from '../errors.ts';
import { lookOfMesh } from '../imported.ts';
import type { Json, JsonObject, RObject } from '../json.ts';
import { boundsOf, type Moment, momentsOf, pointAt } from '../poses.ts';
import type { Context } from '../types.ts';
import { COLOR } from './meshes.ts';
import { ASSET_ID, ENTITY_ID, entityPointer, findAsset, findEntity, findScene, list, NAME, needTx, obj, SCENE_ID } from './util.ts';

type Triple = [number, number, number];

export const CHARACTER_ID = S.int(1, 4294967295, 'The character: the id of the entity that its bones hang from.');
export const PLACE = S.tuple(3, S.num(-10000, 10000));
const at = (description: string) => ({ ...PLACE, description });
export const DEGREES = S.tuple(3, S.num(-3600, 3600), 'Turned by [x, y, z] degrees: about z first, then about x, then about y.');
const FACTORS = S.tuple(3, S.num(-1000, 1000), 'Stretched along x, y and z.');
const BONE_NAME = S.str({ min: 1, max: 128, description: 'The name of a bone.' });

const PART_FIELDS = {
  name: S.str({ min: 1, max: 128, description: 'What the part is called; default the name of its bone and "shape".' }),
  position: at('Where its middle is, seen from the joint of the bone; default the middle of the bone.'),
  degrees: DEGREES,
  scale: FACTORS,
  tint: { ...COLOR, description: 'The colour of the part (#rrggbb): the mesh is multiplied with it. Parts can share a mesh and have other colours.' },
  texture: ASSET_ID,
  unlit: S.bool('Shows the colours as they are, without light: for eyes and lamps.'),
};
const PART = S.obj({ mesh: { ...ASSET_ID, description: 'A mesh asset (mesh.createPrimitive makes one).' } }, PART_FIELDS);
const BONE_FIELDS = {
  parent: S.str({ min: 1, max: 128, description: 'The bone that this one hangs from; default the character itself.' }),
  position: at('Where its joint is, seen from the joint of its parent: the point it turns about. Default the tip of the parent.'),
  degrees: DEGREES,
  tip: at('Where the bone ends, seen from its joint: [0, -0.3, 0] hangs down. For the tools and for the place of its parts.'),
  parts: S.arr(PART, { max: 16, description: 'Meshes that hang from the bone.' }),
};
const BONE = S.obj({ name: BONE_NAME }, BONE_FIELDS);

export interface PartParams {
  mesh: string;
  name?: string;
  position?: Triple;
  degrees?: Triple;
  scale?: Triple;
  tint?: string;
  texture?: string;
  unlit?: boolean;
}
export interface BoneParams {
  name: string;
  parent?: string;
  position?: Triple;
  degrees?: Triple;
  tip?: Triple;
  parts?: PartParams[];
}

export interface Character {
  sceneId: string;
  sceneIndex: number;
  scene: RObject;
  id: number;
  entity: RObject;
  /** Where its entity is in the project. */
  pointer: string;
  limbs: Limb[];
}

/** The character that a call names. Clips can also move things that stand in 2D, and those that have no bones; bones need something in 3D to hang from. */
export function findCharacter(ctx: Context, sceneId: string, id: number, stands: '3d' | 'anywhere' = '3d'): Character {
  const { index: sceneIndex, scene } = findScene(ctx.project, sceneId);
  const { index, entity } = findEntity(scene, id);
  const components = obj(entity.components);
  if (!components?.Transform3D && !(stands === 'anywhere' && components?.Transform2D))
    throw new CommandError(
      'INVALID_PARAMS',
      `entity ${id} "${String(entity.name)}" has no ${stands === '3d' ? 'Transform3D: bones need something that stands in 3D to hang from' : 'transform, so there is nothing to move'}`,
    );
  return { sceneId, sceneIndex, scene, id, entity, pointer: entityPointer(sceneIndex, index), limbs: limbsOf(scene, id) };
}

const quoted = (names: readonly string[]): string => names.map((n) => `"${n}"`).join(', ');

/** A bone of a character by its name. */
export function findBone(c: Character, name: string): Limb {
  const bone = c.limbs.find((l) => l.bone && l.name === name);
  if (bone) return bone;
  const names = c.limbs.filter((l) => l.bone).map((l) => l.name);
  throw new CommandError(
    'NOT_FOUND',
    `the character has no bone "${name}"; ${names.length > 0 ? `its bones are ${quoted(names.slice(0, 40))}` : 'it has no bones yet'}`,
  );
}

const digits = (n: number): number => Number(n.toFixed(6)) + 0;
const vec = (v: readonly number[]): number[] => v.map(digits);

/** A Transform3D that leaves out what is as usual. */
export const transformOf = (t: { position?: readonly number[]; degrees?: Vec3; scale?: readonly number[] }): JsonObject => ({
  position: vec(t.position ?? [0, 0, 0]),
  ...(t.degrees?.some((d) => d !== 0) ? { rotation: vec(eulerToQuat(t.degrees)) } : {}),
  ...(t.scale?.some((s) => s !== 1) ? { scale: vec(t.scale) } : {}),
});

/** Adds an entity at the end of a scene. */
export function addEntity(
  tx: Transaction,
  c: Pick<Character, 'sceneId' | 'sceneIndex'>,
  name: string,
  parent: number | undefined,
  components: JsonObject,
): number {
  const id = tx.allocEntityId(c.sceneId);
  tx.insert(`/scenes/${c.sceneIndex}/entities/-`, { id, name, ...(parent !== undefined ? { parent } : {}), components });
  return id;
}

/** Hangs a mesh from a bone. */
function attach(
  ctx: Context,
  c: Pick<Character, 'sceneId' | 'sceneIndex'>,
  bone: { id: number; name: string; tip: Vec3 },
  p: PartParams,
  taken: ReadonlySet<string>,
): { id: number; name: string } {
  if (findAsset(ctx.project, p.mesh).asset.kind !== 'mesh') throw new CommandError('INVALID_PARAMS', `asset "${p.mesh}" is not a mesh`);
  if (p.texture !== undefined && findAsset(ctx.project, p.texture).asset.kind !== 'texture')
    throw new CommandError('INVALID_PARAMS', `asset "${p.texture}" is not a texture`);
  let name = p.name ?? `${bone.name} shape`;
  for (let n = 2; p.name === undefined && taken.has(name); n++) name = `${bone.name} shape ${n}`;
  const id = addEntity(needTx(ctx), c, name, bone.id, {
    Transform3D: transformOf({ ...p, position: p.position ?? bone.tip.map((x) => x / 2) }),
    MeshRenderer: {
      mesh: p.mesh,
      ...lookOfMesh(ctx.project, ctx.files, p.mesh),
      ...(p.texture !== undefined ? { texture: p.texture } : {}),
      ...(p.tint !== undefined ? { tint: p.tint } : {}),
      ...(p.unlit ? { unlit: true } : {}),
    },
  });
  return { id, name };
}

/** Adds bones, each below the character or below a bone that was there or came before it, with their parts. */
export function addBones(
  ctx: Context,
  c: Pick<Character, 'sceneId' | 'sceneIndex' | 'id' | 'limbs'>,
  bones: readonly BoneParams[],
): { bones: Record<string, number>; parts: number[] } {
  const known = new Map<string, { id: number; name: string; tip: Vec3 }>();
  const taken = new Set(c.limbs.map((l) => l.name));
  for (const l of c.limbs)
    if (l.bone && !known.has(l.name)) known.set(l.name, { id: l.id, name: l.name, tip: (obj(l.components.Bone)?.tip as unknown as Vec3) ?? [0, 0, 0] });
  const made: Record<string, number> = {};
  const parts: number[] = [];
  for (const b of bones) {
    if (taken.has(b.name))
      throw new CommandError('INVALID_STATE', `the character has a "${b.name}" already: clips find bones by their names, so each needs one of its own`);
    const parent = b.parent === undefined ? undefined : known.get(b.parent);
    if (b.parent !== undefined && !parent) {
      const names = [...known.keys()];
      throw new CommandError(
        'NOT_FOUND',
        `bone "${b.name}" hangs from "${b.parent}", which is not a bone of the character${bones.some((x) => x.name === b.parent) ? ' yet: put the parent first' : names.length > 0 ? `; its bones are ${quoted(names.slice(0, 40))}` : ''}`,
      );
    }
    const tip = b.tip ?? [0, 0, 0];
    const id = addEntity(needTx(ctx), c, b.name, parent?.id ?? c.id, {
      Transform3D: transformOf({ ...b, position: b.position ?? parent?.tip ?? [0, 0, 0] }),
      Bone: b.tip ? { tip: vec(b.tip) } : {},
    });
    const bone = { id, name: b.name, tip };
    known.set(b.name, bone);
    taken.add(b.name);
    Object.defineProperty(made, b.name, { value: id, enumerable: true });
    for (const p of b.parts ?? []) {
      const part = attach(ctx, c, bone, p, taken);
      taken.add(part.name);
      parts.push(part.id);
    }
  }
  return { bones: made, parts };
}

export const IDS_BY_NAME = S.obj({}, {}, { additional: S.int(1), description: 'The entity id of each new bone, by its name.' });

export const skeletonCreate = defineCommand<{ scene: string; entity: number; bones: BoneParams[] }>({
  name: 'skeleton.create',
  title: 'Give a character bones',
  description:
    'Adds bones below an entity with a Transform3D, and the meshes that hang from them, as one change. A bone is a joint: what hangs from it turns with it, about its joint. Parents come before their children. ' +
    'Forward is -z, up is +y, and the left hand of a character is at -x. Bones are entities, so entity.* and component.* work on them too; clips move them by their names (animation3D.create). ' +
    'character.create makes a whole person or animal; skeleton.mirror makes the right side of a body from the left one.',
  scope: 'edit',
  transactional: true,
  params: S.obj({ scene: SCENE_ID, entity: CHARACTER_ID, bones: S.arr(BONE, { min: 1, max: 63 }) }),
  result: S.obj({ bones: IDS_BY_NAME, parts: S.arr(S.int(1), { description: 'The entity ids of the parts, in order.' }) }),
  examples: [
    {
      title: 'An arm with a hand',
      params: {
        scene: 'main',
        entity: 3,
        bones: [
          { name: 'left arm', position: [-0.25, 1.2, 0], tip: [0, -0.3, 0], parts: [{ mesh: 'arm', tint: '#3060c0' }] },
          { name: 'left forearm', parent: 'left arm', tip: [0, -0.28, 0], parts: [{ mesh: 'arm', tint: '#e0b090' }] },
        ],
      },
    },
  ],
  handler: (ctx, p) => {
    const made = addBones(ctx, findCharacter(ctx, p.scene, p.entity), p.bones);
    const names = Object.keys(made.bones);
    ctx.describe(`add ${names.length === 1 ? `bone "${names[0]}"` : `${names.length} bones`} to entity ${p.entity} in "${p.scene}"`);
    return { bones: made.bones, parts: made.parts };
  },
});

export const skeletonAddBone = defineCommand<{ scene: string; entity: number } & BoneParams>({
  name: 'skeleton.addBone',
  title: 'Add a bone',
  description:
    'Adds one bone to a character, below the character itself or below another bone, with the meshes that hang from it. See skeleton.create, which adds many.',
  scope: 'edit',
  transactional: true,
  params: S.obj({ scene: SCENE_ID, entity: CHARACTER_ID, name: BONE_NAME }, BONE_FIELDS),
  result: S.obj({ id: ENTITY_ID, parts: S.arr(S.int(1), { description: 'The entity ids of the parts, in order.' }) }),
  examples: [{ title: 'A tail', params: { scene: 'main', entity: 3, name: 'tail', parent: 'hips', position: [0, 0.05, 0.1], tip: [0, 0.1, 0.4] } }],
  handler: (ctx, { scene, entity, ...bone }) => {
    const made = addBones(ctx, findCharacter(ctx, scene, entity), [bone]);
    ctx.describe(`add bone "${bone.name}" to entity ${entity} in "${scene}"`);
    return { id: made.bones[bone.name] as number, parts: made.parts };
  },
});

export const skeletonAttach = defineCommand<{ scene: string; entity: number; bone: string } & PartParams>({
  name: 'skeleton.attach',
  title: 'Hang a mesh from a bone',
  description:
    'Adds a part to a character: an entity with a mesh that hangs from a bone and moves with it. Without a position it is put in the middle of the bone. Change it later with component.set, or change its shape for all who have it with mesh.setGeometry.',
  scope: 'edit',
  transactional: true,
  params: S.obj({ scene: SCENE_ID, entity: CHARACTER_ID, bone: BONE_NAME, mesh: ASSET_ID }, PART_FIELDS),
  result: S.obj({ id: ENTITY_ID, name: NAME }),
  examples: [{ title: 'A hat', params: { scene: 'main', entity: 3, bone: 'head', mesh: 'cone', name: 'hat', position: [0, 0.45, 0], tint: '#802020' } }],
  handler: (ctx, { scene, entity, bone, ...part }) => {
    const c = findCharacter(ctx, scene, entity);
    const to = findBone(c, bone);
    const tip = (obj(to.components.Bone)?.tip as unknown as Vec3) ?? [0, 0, 0];
    const made = attach(ctx, c, { id: to.id, name: to.name, tip }, part, new Set(c.limbs.map((l) => l.name)));
    ctx.describe(`hang "${made.name}" from bone "${bone}" of entity ${entity} in "${scene}"`);
    return made;
  },
});

/** Components as they are on the other side of the body. */
function mirroredComponents(components: RObject): JsonObject {
  const out = { ...components } as JsonObject;
  const t = obj(components.Transform3D);
  if (t)
    out.Transform3D = {
      ...(t as JsonObject),
      ...(t.position ? { position: mirroredPoint(t.position as unknown as Vec3) } : {}),
      ...(t.rotation ? { rotation: mirroredQuat(t.rotation as unknown as [number, number, number, number]) } : {}),
    };
  const bone = obj(components.Bone);
  if (bone?.tip) out.Bone = { tip: mirroredPoint(bone.tip as unknown as Vec3) };
  const collider = obj(components.Collider3D);
  if (collider?.offset) out.Collider3D = { ...(collider as JsonObject), offset: mirroredPoint(collider.offset as unknown as Vec3) };
  return out;
}

export const skeletonMirror = defineCommand<{ scene: string; entity: number; from?: string; to?: string }>({
  name: 'skeleton.mirror',
  title: 'Make one side of a body like the other',
  description:
    'Builds the right side of a character from its left one (or the other way round): everything whose name has the word `from` in it, with all that hangs from it, gets a twin on the other side whose name has `to` instead. ' +
    'A twin that is there already is put where the mirror says and gets the same mesh and colours; what only the other side has (a sword in one hand) stays. Clips are not changed: animation3D.copyPose mirrors those.',
  scope: 'edit',
  transactional: true,
  params: S.obj(
    { scene: SCENE_ID, entity: CHARACTER_ID },
    {
      from: S.str({ min: 1, max: 32, description: 'The word in the names of the side that is there; default "left".' }),
      to: S.str({ min: 1, max: 32, description: 'The word in the names of the side that is made; default "right".' }),
    },
  ),
  result: S.obj({ made: S.arr(S.str(), { description: 'The twins that are new.' }), updated: S.arr(S.str(), { description: 'The twins that were there.' }) }),
  examples: [{ title: 'The right arm and leg from the left ones', params: { scene: 'main', entity: 3 } }],
  handler: (ctx, p) => {
    const tx = needTx(ctx);
    const c = findCharacter(ctx, p.scene, p.entity);
    const [from, to] = [p.from ?? 'left', p.to ?? 'right'];
    if (from.toLowerCase() === to.toLowerCase()) throw new CommandError('INVALID_PARAMS', '`from` and `to` are the same word: name the two sides');
    /** The id of each thing's twin on the other side. */
    const twin = new Map<number, number>();
    const [made, updated]: [string[], string[]] = [[], []];
    for (const l of c.limbs) {
      const side = otherSide(l.name, from, to);
      const above = twin.get(l.parent);
      if (side === undefined && above === undefined) continue;
      const [name, parent] = [side ?? l.name, above ?? l.parent];
      const components = mirroredComponents(l.components);
      const old = c.limbs.find((o) => o.name === name && (o.parent === parent || (side !== undefined && l.bone && o.bone)));
      if (old && old.id !== l.id) {
        twin.set(l.id, old.id);
        const pointer = entityPointer(c.sceneIndex, old.index);
        for (const key of ['Transform3D', 'Bone', 'MeshRenderer'] as const)
          if (components[key] !== undefined) tx.set(`${pointer}/components/${key}`, components[key] as Json);
        if (old.parent !== parent) tx.set(`${pointer}/parent`, parent);
        updated.push(name);
      } else if (!old) {
        twin.set(l.id, addEntity(tx, c, name, parent, components));
        made.push(name);
      }
    }
    if (made.length + updated.length === 0)
      throw new CommandError('NOT_FOUND', `nothing below entity ${p.entity} has "${from}" in its name: call one side of the body so ("${from} arm")`);
    ctx.describe(`make the ${to} side of entity ${p.entity} like the ${from} one`);
    return { made, updated };
  },
});

/** The meshes of a project by their ids. */
export const meshesOf = (project: RObject): Map<string, AssetEntry> =>
  new Map(list(project.assets).flatMap((a) => (obj(a)?.kind === 'mesh' ? [[String(obj(a)?.id), a as unknown as AssetEntry]] : [])));

/** Asks the engine's core where the limbs of a character are, or returns undefined when the host has none. */
export async function askCore(ctx: Context, c: Character, clip: string | undefined, times: readonly number[]): Promise<Moment[] | undefined> {
  let core: GameCore | undefined;
  try {
    core = await ctx.services.core?.();
  } catch (e) {
    throw new CommandError('NOT_SUPPORTED', `the engine that works out poses could not be started: ${e instanceof Error ? e.message : String(e)}`);
  }
  return core && momentsOf(core, ctx.project, c.scene, c.entity, clip, times);
}

export const BOX = S.obj(
  { min: S.tuple(3, S.num()), max: S.tuple(3, S.num()) },
  {},
  { description: 'The box around everything that is seen of it, in metres from where the character stands.' },
);
/** The box around a character at a moment, for a result. */
export function boxOf(ctx: Context, c: Character, moment: Moment): JsonObject | undefined {
  const box = boundsOf(meshesOf(ctx.project), ctx.files, c.entity, c.limbs, moment);
  return box && { min: vec(box.min), max: vec(box.max) };
}

export const skeletonQuery = defineCommand<{ scene: string; entity: number; clip?: string; time?: number }>({
  name: 'skeleton.query',
  title: 'Read the bones of a character',
  description:
    'The bones of a character as a tree: where each joint is, how it is turned at rest, how long the bone is, and the parts that hang from it; and the clips of the character. ' +
    '`joint` and `end` say where the bone begins and ends in metres from where the character stands, worked out by the engine: at rest, or `time` seconds into `clip`.',
  scope: 'read',
  params: S.obj({ scene: SCENE_ID, entity: CHARACTER_ID }, { clip: S.str({ min: 1, max: 64 }), time: S.num(0, 3600, 'With `clip`; default 0.') }),
  result: S.obj(
    {
      name: S.str(),
      bones: S.arr(
        S.obj(
          { id: S.int(1), name: S.str(), position: S.tuple(3, S.num()), degrees: S.tuple(3, S.num()), length: S.num(), parts: S.arr(S.free()) },
          { parent: S.str(), tip: S.tuple(3, S.num()), joint: S.tuple(3, S.num()), end: S.tuple(3, S.num()) },
        ),
      ),
      parts: S.arr(S.free(), { description: 'What hangs from the character itself, not from a bone.' }),
      clips: S.arr(S.obj({ name: S.str(), duration: S.num() })),
    },
    { bounds: BOX },
  ),
  handler: async (ctx, p) => {
    const c = findCharacter(ctx, p.scene, p.entity);
    if (p.time !== undefined && p.clip === undefined) throw new CommandError('INVALID_PARAMS', '`time` goes with `clip`');
    const clips = movesOf(ctx.project, obj(c.entity.components));
    if (p.clip !== undefined && !Object.hasOwn(clips, p.clip))
      throw new CommandError(
        'NOT_FOUND',
        `the character has no clip "${p.clip}"; ${Object.keys(clips).length > 0 ? `its clips are ${quoted(Object.keys(clips))}` : 'it has no clips yet'}`,
      );
    const moment = (await askCore(ctx, c, p.clip, [p.time ?? 0]))?.[0];
    if (!moment && p.clip !== undefined) throw new CommandError('NOT_SUPPORTED', 'this host has no engine that could work out a pose');
    const names = new Map(c.limbs.map((l) => [l.id, l]));
    const partOf = (l: Limb): JsonObject => {
      const { degrees, position } = local(l);
      const scale = obj(l.components.Transform3D)?.scale as unknown as number[] | undefined;
      const look = obj(l.components.MeshRenderer);
      return {
        id: l.id,
        name: l.name,
        ...(look ? { mesh: String(look.mesh), ...(look.tint !== undefined ? { tint: String(look.tint) } : {}) } : {}),
        position,
        ...(degrees.some((d) => d !== 0) ? { degrees } : {}),
        ...(scale ? { scale: [...scale] } : {}),
      };
    };
    const hanging = (id: number) => c.limbs.filter((l) => !l.bone && l.parent === id).map(partOf);
    const box = moment && boxOf(ctx, c, moment);
    return {
      name: String(c.entity.name),
      bones: c.limbs
        .filter((l) => l.bone)
        .map((l) => {
          const tip = obj(l.components.Bone)?.tip as unknown as Vec3 | undefined;
          const place = moment?.places.get(l.id);
          const parent = names.get(l.parent);
          return {
            id: l.id,
            name: l.name,
            ...(parent ? { parent: parent.name } : {}),
            ...local(l),
            ...(tip ? { tip: [...tip] } : {}),
            length: digits(Math.hypot(...(tip ?? [0]))),
            ...(place ? { joint: vec(place.position), end: vec(pointAt(place, tip ?? [0, 0, 0])) } : {}),
            parts: hanging(l.id),
          };
        }),
      parts: hanging(c.id),
      clips: Object.entries(clips).map(([name, clip]) => ({ name, duration: clip.duration })),
      ...(box ? { bounds: box } : {}),
    };
  },
});

function local(l: Limb): { position: number[]; degrees: number[] } {
  const t = obj(l.components.Transform3D);
  return {
    position: [...((t?.position as unknown as number[] | undefined) ?? [0, 0, 0])],
    degrees: quatToEuler((t?.rotation as unknown as [number, number, number, number] | undefined) ?? [0, 0, 0, 1]).map((d) => Number(d.toFixed(3)) + 0),
  };
}

export const skeletonCommands = [skeletonCreate, skeletonAddBone, skeletonAttach, skeletonMirror, skeletonQuery];
