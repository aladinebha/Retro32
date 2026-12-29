/** Scenes, entities, components and prefabs. */

import { clipsOf, limbsOf, namesIn, namesOfClips, sharedOf, whoIsMoved } from '../characters.ts';
import { cinematicName, cinematicsOf, usesInCinematics } from '../cinematics.ts';
import { defineCommand } from '../define.ts';
import { S } from '../dsl.ts';
import { CommandError } from '../errors.ts';
import { isRObject, type Json, type JsonObject, type RObject } from '../json.ts';
import { nameOf, progressOf } from '../progress.ts';
import { everyStoryStep } from '../story-check.ts';
import type { Context } from '../types.ts';
import {
  appendTo,
  COMPONENT,
  COMPONENT_NAMES,
  descendants,
  ENTITY_ID,
  entityPointer,
  entitySummary,
  findEntity,
  findScene,
  list,
  mergePatch,
  NAME,
  needTx,
  obj,
  SCENE_ID,
  str,
} from './util.ts';

const ENVIRONMENT = S.free('Scene environment: clearColor, fogColor, fogNear, fogFar, light (project.schema with part "environment" describes it).');

const SOUND = S.free('What the scene sounds like: music, ambience (ids of sounds) and echo (project.schema with part "scene" describes it).');

const COMPONENTS = S.free(
  `Components by name. Names: ${COMPONENT_NAMES.join(', ')}. Each value follows the schema that project.schema shows for that name; the whole project is validated when the change is committed.`,
);

const ENTITY_SUMMARY = S.obj({ id: ENTITY_ID, name: NAME, components: S.arr(S.str()) }, { parent: ENTITY_ID, tags: S.arr(S.str()) });

export const sceneList = defineCommand({
  name: 'scene.list',
  title: 'List scenes',
  description: 'Lists the scenes of the project with the number of entities in each and which one the game starts in.',
  scope: 'read',
  params: S.obj({}),
  result: S.obj({ scenes: S.arr(S.obj({ id: SCENE_ID, name: NAME, entities: S.int(0), entry: S.bool() })), entryScene: S.str() }),
  handler: (ctx) => {
    const entry = str(ctx.project.entryScene) ?? '';
    return {
      scenes: list(ctx.project.scenes)
        .filter(isRObject)
        .map((s) => ({ id: s.id as string, name: s.name as string, entities: list(s.entities).length, entry: s.id === entry })),
      entryScene: entry,
    };
  },
});

export const sceneGet = defineCommand<{ id: string; entities?: 'none' | 'summary' | 'full' }>({
  name: 'scene.get',
  title: 'Get a scene',
  description:
    'Returns a scene. `entities` chooses how much of each entity: "summary" (default: id, name, parent, tags, component names), "full" (everything) or "none".',
  scope: 'read',
  params: S.obj({ id: SCENE_ID }, { entities: S.enums(['none', 'summary', 'full']) }),
  result: S.obj({ scene: S.free() }),
  handler: (ctx, p) => {
    const { scene } = findScene(ctx.project, p.id);
    const mode = p.entities ?? 'summary';
    const out: JsonObject = { id: scene.id as string, name: scene.name as string };
    if (scene.environment !== undefined) out.environment = scene.environment as Json;
    if (scene.sound !== undefined) out.sound = scene.sound as Json;
    const entities = list(scene.entities).filter(isRObject);
    if (mode === 'full') out.entities = entities as unknown as Json[];
    else if (mode === 'summary') out.entities = entities.map(entitySummary);
    out.entityCount = entities.length;
    return { scene: out };
  },
});

export const sceneCreate = defineCommand<{ id: string; name: string; environment?: JsonObject; sound?: JsonObject; setEntry?: boolean }>({
  name: 'scene.create',
  title: 'Create a scene',
  description: 'Adds an empty scene. `setEntry` makes it the scene the game starts in. Add entities with entity.create.',
  scope: 'edit',
  transactional: true,
  params: S.obj({ id: SCENE_ID, name: NAME }, { environment: ENVIRONMENT, sound: SOUND, setEntry: S.bool() }),
  result: S.obj({ id: SCENE_ID, index: S.int(0) }),
  examples: [{ title: 'A second level', params: { id: 'level-2', name: 'Level 2' } }],
  handler: (ctx, p) => {
    const tx = needTx(ctx);
    if (list(ctx.project.scenes).some((s) => obj(s)?.id === p.id)) throw new CommandError('INVALID_STATE', `scene "${p.id}" already exists`);
    const index = tx.insert('/scenes/-', {
      id: p.id,
      name: p.name,
      ...(p.environment ? { environment: p.environment } : {}),
      ...(p.sound ? { sound: p.sound } : {}),
      entities: [],
    });
    if (p.setEntry) tx.set('/entryScene', p.id);
    ctx.describe(`create scene "${p.id}"`);
    return { id: p.id, index };
  },
});

export const sceneUpdate = defineCommand<{ id: string; name?: string; environment?: JsonObject; sound?: JsonObject }>({
  name: 'scene.update',
  title: 'Change a scene',
  description:
    'Renames a scene, or changes its environment or what it sounds like (its music and ambience, and the echo of the room). `environment` and `sound` are merge patches: the keys you give replace the old values, `null` removes a key.',
  scope: 'edit',
  transactional: true,
  params: S.obj({ id: SCENE_ID }, { name: NAME, environment: ENVIRONMENT, sound: SOUND }),
  result: S.obj({}),
  examples: [{ title: 'A cave with its own music', params: { id: 'main', sound: { music: 'cave-song', echo: { seconds: 3 } } } }],
  handler: (ctx, p) => {
    const tx = needTx(ctx);
    const { index, scene } = findScene(ctx.project, p.id);
    if (p.name !== undefined) tx.set(`/scenes/${index}/name`, p.name);
    for (const key of ['environment', 'sound'] as const) {
      const patch = p[key];
      if (!patch) continue;
      const at = `/scenes/${index}/${key}`;
      if (scene[key] === undefined) tx.set(at, {});
      mergePatch(tx, at, obj(tx.get(at)), patch);
    }
    ctx.describe(`change scene "${p.id}"`);
    return {};
  },
});

export const sceneDelete = defineCommand<{ id: string }>({
  name: 'scene.delete',
  title: 'Delete a scene',
  description:
    'Deletes a scene and every entity in it. A person has to approve this (CONFIRMATION_REQUIRED). The entry scene and the last scene cannot be deleted: change the entry first with project.update.',
  scope: 'edit',
  transactional: true,
  confirms: true,
  params: S.obj({ id: SCENE_ID }),
  result: S.obj({ removedEntities: S.int(0) }),
  handler: (ctx, p) => {
    const tx = needTx(ctx);
    const { index, scene } = findScene(ctx.project, p.id);
    if (ctx.project.entryScene === p.id)
      throw new CommandError('INVALID_STATE', `"${p.id}" is the entry scene; make another scene the entry first (project.update with entryScene)`);
    if (list(ctx.project.scenes).length <= 1) throw new CommandError('INVALID_STATE', 'a project needs at least one scene');
    const n = list(scene.entities).length;
    const playing = cinematicsOf(ctx.project).filter((c) => c.scene === p.id);
    if (playing[0]) throw new CommandError('INVALID_STATE', `${cinematicName(playing[0])} plays in the scene "${p.id}": delete it first (cinematic.delete)`);
    ctx.requireConfirmation(`delete scene "${p.id}" with ${n} entit${n === 1 ? 'y' : 'ies'}`);
    tx.remove(`/scenes/${index}`);
    ctx.describe(`delete scene "${p.id}"`);
    return { removedEntities: n };
  },
});

export const entityList = defineCommand<{ scene: string; name?: string; tag?: string; has?: string; parent?: number; limit?: number; after?: number }>({
  name: 'entity.list',
  title: 'List entities',
  description:
    'Lists the entities of a scene (id, name, parent, tags, component names), optionally only those with a name containing `name`, a tag, a component (`has`) or a parent. ' +
    'At most `limit` per call (default 100); when `next` is given, call again with `after` set to it.',
  scope: 'read',
  params: S.obj(
    { scene: SCENE_ID },
    {
      name: S.str({ max: 128, description: 'Part of the name (case-insensitive).' }),
      tag: S.str({ max: 64 }),
      has: COMPONENT,
      parent: ENTITY_ID,
      limit: S.int(1, 500),
      after: ENTITY_ID,
    },
  ),
  result: S.obj({ scene: SCENE_ID, entities: S.arr(ENTITY_SUMMARY), total: S.int(0, undefined, 'How many entities match.') }, { next: ENTITY_ID }),
  handler: (ctx, p) => {
    const { scene } = findScene(ctx.project, p.scene);
    const needle = p.name?.toLowerCase();
    let matches = list(scene.entities)
      .filter(isRObject)
      .filter((e) => {
        const c = obj(e.components) ?? {};
        if (needle !== undefined && !String(e.name).toLowerCase().includes(needle)) return false;
        if (p.tag !== undefined && !(Array.isArray(c.Tags) && c.Tags.includes(p.tag))) return false;
        if (p.has !== undefined && !Object.hasOwn(c, p.has)) return false;
        if (p.parent !== undefined && e.parent !== p.parent) return false;
        return true;
      });
    const total = matches.length;
    if (p.after !== undefined) {
      const i = matches.findIndex((e) => e.id === p.after);
      matches = i >= 0 ? matches.slice(i + 1) : matches.filter((e) => (e.id as number) > (p.after as number));
    }
    const limit = p.limit ?? 100;
    const page = matches.slice(0, limit);
    const out: JsonObject = { scene: p.scene, entities: page.map(entitySummary), total };
    if (matches.length > limit) out.next = page[page.length - 1]?.id as number;
    return out;
  },
});

export const entityGet = defineCommand<{ scene: string; id: number }>({
  name: 'entity.get',
  title: 'Get an entity',
  description: 'Returns one entity with all of its components. Use entity.list to find ids, and component.get when you only need one component.',
  scope: 'read',
  params: S.obj({ scene: SCENE_ID, id: ENTITY_ID }),
  result: S.obj({ entity: S.free() }),
  handler: (ctx, p) => ({ entity: findEntity(findScene(ctx.project, p.scene).scene, p.id).entity as unknown as Json }),
});

export const entityCreate = defineCommand<{ scene: string; name: string; parent?: number; components?: JsonObject }>({
  name: 'entity.create',
  title: 'Create an entity',
  description:
    'Adds an entity to a scene and returns its id (ids are assigned by the project and start at 1; the number of a deleted entity is not given out again while the project stays loaded). `components` are given by name, for example ' +
    '{"Transform2D":{"position":[32,32]},"SpriteRenderer":{"atlas":"hero"}}. A child needs a `parent` that exists in the same scene. ' +
    'Use commands.batch to create several entities as one change.',
  scope: 'edit',
  transactional: true,
  params: S.obj({ scene: SCENE_ID, name: NAME }, { parent: ENTITY_ID, components: COMPONENTS }),
  result: S.obj({ id: ENTITY_ID, scene: SCENE_ID }),
  examples: [
    { title: 'A coin', params: { scene: 'main', name: 'Coin', components: { Transform2D: { position: [100, 120] }, SpriteRenderer: { atlas: 'coin' } } } },
    {
      title: 'A 3D crate',
      params: { scene: 'main', name: 'Crate', components: { Transform3D: { position: [0, 0.5, 0] }, MeshRenderer: { mesh: 'cube', texture: 'crate' } } },
    },
  ],
  handler: (ctx, p) => {
    const tx = needTx(ctx);
    const { index, scene } = findScene(ctx.project, p.scene);
    if (p.parent !== undefined) findEntity(scene, p.parent);
    const id = tx.allocEntityId(p.scene);
    tx.insert(`/scenes/${index}/entities/-`, { id, name: p.name, ...(p.parent !== undefined ? { parent: p.parent } : {}), components: p.components ?? {} });
    ctx.describe(`create entity ${id} "${p.name}" in "${p.scene}"`);
    return { id, scene: p.scene };
  },
});

/** The clips above an entity that move it by its name go on doing so when it is called something else. */
function renameInClips(ctx: Context, sceneIndex: number, scene: RObject, id: number, to: string): void {
  const tx = needTx(ctx);
  const byId = new Map(list(scene.entities).flatMap((e, i) => (isRObject(e) ? [[e.id, { e, i }] as const] : [])));
  const from = String(byId.get(id)?.e.name);
  const seen = new Set<unknown>([id]);
  for (let above = byId.get(id)?.e.parent; above !== undefined && !seen.has(above); above = byId.get(above)?.e.parent) {
    seen.add(above);
    const owner = byId.get(above);
    if (!owner) return;
    const components = obj(owner.e.components);
    const model = sharedOf(ctx.project, components);
    const shared = namesOfClips(model?.moves ?? {});
    const names = new Set([...namesIn(components), ...shared]);
    if (names.size === 0) continue;
    // The nearest player with names is the only one that moves it.
    const limbs = limbsOf(scene, above as number);
    if (from === to) return;
    const moved = whoIsMoved(limbs, names);
    if (moved.get(from)?.id !== id) {
      // Nothing moves this one yet. With its new name it must not be found in the place of somebody who is moved.
      const other = moved.get(to);
      const renamed = limbs.map((l) => (l.id === id ? { ...l, name: to } : l));
      if (other && whoIsMoved(renamed, names).get(to)?.id === id)
        throw new CommandError(
          'INVALID_STATE',
          `the clips of "${String(owner.e.name)}" move entity ${other.id} by the name "${to}", and they would find this one in its place: choose another name`,
        );
      return;
    }
    if (shared.has(from))
      throw new CommandError(
        'INVALID_STATE',
        `the movements of the model "${model?.id}" find "${from}" by its name, and other figures have them too: animation3D.unshare gives "${String(owner.e.name)}" its own first`,
      );
    if (limbs.some((l) => l.id !== id && l.name === to))
      throw new CommandError(
        'INVALID_STATE',
        `something else below "${String(owner.e.name)}" is called "${to}", and the clips there move "${from}" by its name: they could not tell the two apart`,
      );
    for (const [name, clip] of Object.entries(clipsOf(components))) {
      const at = `${entityPointer(sceneIndex, owner.i)}/components/AnimationPlayer/clips/${name}`;
      for (const [t, track] of clip.tracks.entries()) if (track.target === from) tx.set(`${at}/tracks/${t}/target`, to);
      if (clip.over === from) tx.set(`${at}/over`, to);
    }
    return;
  }
}

/** A story that lets the player come in at a thing by its name goes on doing so when that thing is called something else. */
function renameInStory(ctx: Context, scene: RObject, id: number, to: string): void {
  const named = (s: RObject, name: unknown): boolean => list(s.entities).some((e) => obj(e)?.name === name && !(s === scene && obj(e)?.id === id));
  const name = obj(list(scene.entities).find((e) => obj(e)?.id === id))?.name;
  // Another one of the same name in this scene is the one that is meant from now on.
  if (typeof name !== 'string' || name === to || named(scene, name)) return;
  const elsewhere = list(ctx.project.scenes).some((s) => isRObject(s) && s !== scene && named(s, name));
  for (const { step, pointer } of everyStoryStep(ctx.project))
    if ((step.type === 'scene' && step.at === name && step.to === scene.id) || (step.type === 'save' && step.at === name && !elsewhere))
      needTx(ctx).set(`${pointer}/at`, to);
  for (const [i, n] of progressOf(ctx.project).entries())
    if (n.start?.scene === scene.id && n.start?.at === name) needTx(ctx).set(`/progress/${i}/start/at`, to);
}

export const entityUpdate = defineCommand<{ scene: string; id: number; name?: string; parent?: number | null }>({
  name: 'entity.update',
  title: 'Rename or move an entity',
  description:
    'Renames an entity or changes its parent (`null` makes it a root entity). An entity cannot be moved under itself or its own descendants. ' +
    'The clips of a character find its bones and parts by their names, and a story the thing at which the player comes in: they go on finding one that is renamed.',
  scope: 'edit',
  transactional: true,
  params: S.obj({ scene: SCENE_ID, id: ENTITY_ID }, { name: NAME, parent: S.oneOf(ENTITY_ID, { type: 'null' }) }),
  result: S.obj({}),
  handler: (ctx, p) => {
    const tx = needTx(ctx);
    const { index: si, scene } = findScene(ctx.project, p.scene);
    const { index } = findEntity(scene, p.id);
    const at = entityPointer(si, index);
    if (p.name !== undefined) {
      renameInClips(ctx, si, scene, p.id, p.name);
      renameInStory(ctx, scene, p.id, p.name);
      tx.set(`${at}/name`, p.name);
    }
    if (p.parent === null) {
      if (obj(tx.get(at))?.parent !== undefined) tx.remove(`${at}/parent`);
    } else if (p.parent !== undefined) {
      if (p.parent === p.id || descendants(scene, p.id).includes(p.parent))
        throw new CommandError('INVALID_STATE', `entity ${p.id} cannot be moved under ${p.parent}: that would make it its own ancestor`);
      findEntity(scene, p.parent);
      tx.set(`${at}/parent`, p.parent);
    }
    ctx.describe(`change entity ${p.id} in "${p.scene}"`);
    return {};
  },
});

/** The cameras of a scene that follow somebody. */
export const followers = (scene: RObject): { id: number; name: string; camera: 'Camera2D' | 'Camera3D'; follow: number }[] =>
  list(scene.entities).flatMap((e) =>
    (['Camera2D', 'Camera3D'] as const).flatMap((camera) => {
      const follow = obj(obj(obj(e)?.components)?.[camera])?.follow;
      return typeof follow === 'number' ? [{ id: Number(obj(e)?.id), name: String(obj(e)?.name), camera, follow }] : [];
    }),
  );

export const entityDelete = defineCommand<{ scene: string; id: number }>({
  name: 'entity.delete',
  title: 'Delete an entity',
  description:
    'Deletes an entity and its descendants. If something else still refers to a deleted entity (a camera that follows it, a cinematic that moves it, a chapter that begins there) the change is refused and nothing is deleted.',
  scope: 'edit',
  transactional: true,
  params: S.obj({ scene: SCENE_ID, id: ENTITY_ID }),
  result: S.obj({ removed: S.arr(ENTITY_ID) }),
  handler: (ctx, p) => {
    const tx = needTx(ctx);
    const { index: si, scene } = findScene(ctx.project, p.scene);
    findEntity(scene, p.id);
    const doomed = [p.id, ...descendants(scene, p.id)];
    for (const { id, name, camera, follow } of followers(scene)) {
      if (doomed.includes(id) || !doomed.includes(follow)) continue;
      throw new CommandError(
        'INVALID_STATE',
        `the camera of entity ${id} "${name}" follows entity ${follow}: let it follow somebody else first, or nobody (component.set ${camera} {"follow":null})`,
      );
    }
    for (const use of usesInCinematics(ctx.project))
      if (use.what === 'entity' && use.scene === p.scene && doomed.includes(Number(use.name)))
        throw new CommandError('INVALID_STATE', `${use.who} uses entity ${use.name}: take it out of there first (cinematic.get shows where)`);
    const left = list(scene.entities).filter((e) => !doomed.includes(Number(obj(e)?.id)));
    for (const n of progressOf(ctx.project))
      if (n.start?.at !== undefined && n.start.scene === p.scene && !left.some((e) => obj(e)?.name === n.start?.at))
        throw new CommandError('INVALID_STATE', `${nameOf(n)} begins at "${n.start.at}": let it begin somewhere else first (progress.set "start")`);
    // remove from the end of the array so earlier indexes stay valid
    const indexes = doomed.map((id) => findEntity(scene, id).index).sort((a, b) => b - a);
    for (const i of indexes) tx.remove(entityPointer(si, i));
    ctx.describe(`delete entity ${p.id} from "${p.scene}"${doomed.length > 1 ? ` and ${doomed.length - 1} descendants` : ''}`);
    return { removed: doomed };
  },
});

export const entityDuplicate = defineCommand<{ scene: string; id: number }>({
  name: 'entity.duplicate',
  title: 'Duplicate an entity',
  description:
    'Copies an entity with all its descendants into the same scene, under the same parent. The copies get new ids. Links among the copies point to the copies (a copied child is under the copied parent, ' +
    'a camera that follows a copied entity follows its copy); links to entities that were not copied stay as they were. The copy of `id` is named like the original with " copy" added; its descendants keep their names. ' +
    'Returns the id of the copy of `id` and every pair of original and copy. One change: one undo removes all the copies.',
  scope: 'edit',
  transactional: true,
  params: S.obj({ scene: SCENE_ID, id: ENTITY_ID }),
  result: S.obj({ id: ENTITY_ID, copies: S.arr(S.obj({ from: ENTITY_ID, id: ENTITY_ID })) }),
  examples: [{ title: 'Duplicate a coin', params: { scene: 'main', id: 5 } }],
  handler: (ctx, p) => {
    const tx = needTx(ctx);
    const { index: si, scene } = findScene(ctx.project, p.scene);
    const { entity: root } = findEntity(scene, p.id);
    const sources = [p.id, ...descendants(scene, p.id)];
    const copyOf = new Map<number, number>();
    for (const id of sources) copyOf.set(id, tx.allocEntityId(p.scene));
    for (const id of sources) {
      const { entity } = findEntity(scene, id);
      const components = JSON.parse(JSON.stringify(entity.components ?? {})) as JsonObject;
      // A camera that follows something that was copied follows the copy.
      for (const name of ['Camera2D', 'Camera3D']) {
        const camera = components[name];
        if (isRObject(camera) && typeof camera.follow === 'number' && copyOf.has(camera.follow))
          (camera as JsonObject).follow = copyOf.get(camera.follow) as number;
      }
      const parent = typeof entity.parent === 'number' ? (copyOf.get(entity.parent) ?? entity.parent) : undefined;
      const name = id === p.id ? `${String(entity.name)} copy`.slice(0, 128) : String(entity.name);
      tx.insert(`/scenes/${si}/entities/-`, { id: copyOf.get(id) as number, name, ...(parent !== undefined ? { parent } : {}), components });
    }
    ctx.describe(`duplicate entity ${p.id} "${String(root.name)}" in "${p.scene}"${sources.length > 1 ? ` with ${sources.length - 1} descendants` : ''}`);
    return { id: copyOf.get(p.id) as number, copies: sources.map((from) => ({ from, id: copyOf.get(from) as number })) };
  },
});

/** What a pasted or grouped set of entities is made of: `id` and `parent` are only meant among themselves. */
interface Loose {
  id: number;
  name: string;
  parent?: number;
  components?: JsonObject;
}

export const entityInsert = defineCommand<{ scene: string; entities: Loose[]; parent?: number }>({
  name: 'entity.insert',
  title: 'Insert copied entities',
  description:
    'Puts a set of entities into a scene, as entity.get returns them: what was copied from this scene or another one. They get new ids. An `id` in the list only says who is ' +
    'whose `parent`, and who a camera follows, within the list: a parent that is not in the list is left out, or is `parent` when that is given, and a camera that follows ' +
    'somebody who is not in the list follows nobody. Returns every pair of id in the list and new id. One change: one undo removes all of them.',
  scope: 'edit',
  transactional: true,
  params: S.obj(
    {
      scene: SCENE_ID,
      entities: S.arr(S.obj({ id: ENTITY_ID, name: NAME }, { parent: ENTITY_ID, components: COMPONENTS }), { min: 1, max: 10_000 }),
    },
    { parent: ENTITY_ID },
  ),
  result: S.obj({ copies: S.arr(S.obj({ from: ENTITY_ID, id: ENTITY_ID })) }),
  examples: [
    {
      title: 'A post with a lamp on it',
      params: {
        scene: 'main',
        entities: [
          { id: 1, name: 'Post', components: { Transform2D: { position: [40, 80] } } },
          { id: 2, name: 'Lamp', parent: 1, components: { Transform2D: { position: [0, -20] } } },
        ],
      },
    },
  ],
  handler: (ctx, p) => {
    const tx = needTx(ctx);
    const { index: si, scene } = findScene(ctx.project, p.scene);
    if (p.parent !== undefined) findEntity(scene, p.parent);
    const copyOf = new Map<number, number>();
    for (const e of p.entities) {
      if (copyOf.has(e.id)) throw new CommandError('INVALID_PARAMS', `two of the entities have the id ${e.id}`);
      copyOf.set(e.id, tx.allocEntityId(p.scene));
    }
    for (const e of p.entities) {
      const components = JSON.parse(JSON.stringify(e.components ?? {})) as JsonObject;
      for (const name of ['Camera2D', 'Camera3D']) {
        const camera = components[name] as JsonObject | undefined;
        if (typeof camera?.follow !== 'number') continue;
        const follow = copyOf.get(camera.follow);
        if (follow === undefined) delete camera.follow;
        else camera.follow = follow;
      }
      const parent = (e.parent === undefined ? undefined : copyOf.get(e.parent)) ?? p.parent;
      tx.insert(`/scenes/${si}/entities/-`, { id: copyOf.get(e.id) as number, name: e.name, ...(parent !== undefined ? { parent } : {}), components });
    }
    const first = p.entities[0] as Loose;
    ctx.describe(p.entities.length === 1 ? `paste "${first.name}" into "${p.scene}"` : `paste ${p.entities.length} entities into "${p.scene}"`);
    return { copies: p.entities.map((e) => ({ from: e.id, id: copyOf.get(e.id) as number })) };
  },
});

export const entityGroup = defineCommand<{ scene: string; ids: number[]; name: string }>({
  name: 'entity.group',
  title: 'Put entities into a group',
  description:
    'Makes an entity in the middle of others and puts them below it, so that they move, turn and scale together. Everything stays where it is. The entities must have the same ' +
    'parent; the group takes their place under it. Returns the id of the group.',
  scope: 'edit',
  transactional: true,
  params: S.obj({ scene: SCENE_ID, ids: S.arr(ENTITY_ID, { min: 1, max: 10_000 }), name: NAME }),
  result: S.obj({ id: ENTITY_ID }),
  examples: [{ title: 'A row of coins', params: { scene: 'main', ids: [5, 6, 7], name: 'Coins' } }],
  handler: (ctx, p) => {
    const tx = needTx(ctx);
    const { index: si, scene } = findScene(ctx.project, p.scene);
    const members = [...new Set(p.ids)].map((id) => findEntity(scene, id));
    const parent = members[0]?.entity.parent;
    if (members.some((m) => m.entity.parent !== parent))
      throw new CommandError(
        'INVALID_STATE',
        'the entities have different parents, so one group cannot hold them where they are: choose entities on the same level',
      );
    const component = (['Transform2D', 'Transform3D'] as const).find((t) => members.some((m) => obj(obj(m.entity.components)?.[t]) !== undefined));
    const placeOf = (m: (typeof members)[number]): number[] | undefined => {
      const t = component && obj(obj(m.entity.components)?.[component]);
      return t && ((t.position as number[] | undefined) ?? (component === 'Transform2D' ? [0, 0] : [0, 0, 0]));
    };
    const places = members.map(placeOf);
    const known = places.filter((x) => x !== undefined);
    // Whole numbers in 2D, where a place is a pixel; hundredths in 3D. The members are then moved by numbers that are as round.
    const round = (n: number): number => (component === 'Transform2D' ? Math.round(n) : Math.round(n * 100) / 100);
    const middle = (known[0] ?? []).map((_, i) => {
      const along = known.map((k) => k[i] as number);
      return round((Math.min(...along) + Math.max(...along)) / 2);
    });
    const id = tx.allocEntityId(p.scene);
    tx.insert(`/scenes/${si}/entities/-`, {
      id,
      name: p.name,
      ...(typeof parent === 'number' ? { parent } : {}),
      components: component ? { [component]: { position: middle } } : {},
    });
    for (const [i, m] of members.entries()) {
      const at = entityPointer(si, m.index);
      const place = places[i];
      if (place && component)
        tx.set(
          `${at}/components/${component}/position`,
          place.map((n, k) => Math.round((n - (middle[k] as number)) * 1e6) / 1e6),
        );
      tx.set(`${at}/parent`, id);
    }
    ctx.describe(`group ${members.length === 1 ? `entity ${p.ids[0]}` : `${members.length} entities`} as "${p.name}" in "${p.scene}"`);
    return { id };
  },
});

export const componentGet = defineCommand<{ scene: string; entity: number; name?: string }>({
  name: 'component.get',
  title: 'Get components',
  description: 'Returns the components of an entity, or one component when `name` is given.',
  scope: 'read',
  params: S.obj({ scene: SCENE_ID, entity: ENTITY_ID }, { name: COMPONENT }),
  result: S.obj({ components: S.free() }),
  handler: (ctx, p) => {
    const { entity } = findEntity(findScene(ctx.project, p.scene).scene, p.entity);
    const components = obj(entity.components) ?? {};
    if (p.name === undefined) return { components: components as unknown as Json };
    if (!Object.hasOwn(components, p.name))
      throw new CommandError('NOT_FOUND', `entity ${p.entity} has no ${p.name}; it has: ${Object.keys(components).join(', ') || 'no components'}`);
    return { components: { [p.name]: components[p.name] as Json } };
  },
});

export const componentSet = defineCommand<{ scene: string; entity: number; name: string; value: Json; replace?: boolean }>({
  name: 'component.set',
  title: 'Set a component',
  description:
    'Adds a component to an entity or changes it. By default `value` is a merge patch: the keys you give replace the old values and `null` removes a key, so ' +
    '{"name":"Transform2D","value":{"position":[10,20]}} moves an entity and keeps its rotation and scale. With `replace` the component becomes exactly `value`. ' +
    'Tags is a list and is always replaced. The whole project is validated when the change is committed (a sprite needs a Transform2D, an atlas must exist, …).',
  scope: 'edit',
  transactional: true,
  params: S.obj({ scene: SCENE_ID, entity: ENTITY_ID, name: COMPONENT, value: S.oneOf(S.free(), S.arr(S.any())) }, { replace: S.bool() }),
  result: S.obj({ created: S.bool(), value: S.any() }),
  examples: [
    { title: 'Move an entity', params: { scene: 'main', entity: 3, name: 'Transform2D', value: { position: [64, 96] } } },
    { title: 'Tag an entity', params: { scene: 'main', entity: 3, name: 'Tags', value: ['coin'] } },
  ],
  handler: (ctx, p) => {
    const tx = needTx(ctx);
    const { index: si, scene } = findScene(ctx.project, p.scene);
    const { index, entity } = findEntity(scene, p.entity);
    const at = `${entityPointer(si, index)}/components/${p.name}`;
    const existing = obj(entity.components)?.[p.name];
    const created = existing === undefined;
    if (created || p.replace || Array.isArray(p.value) || !isRObject(existing)) tx.set(at, p.value);
    else mergePatch(tx, at, existing, p.value);
    ctx.describe(`set ${p.name} of entity ${p.entity} in "${p.scene}"`);
    return { created, value: (tx.get(at) ?? null) as Json };
  },
});

export const componentRemove = defineCommand<{ scene: string; entity: number; name: string }>({
  name: 'component.remove',
  title: 'Remove a component',
  description: 'Removes a component from an entity. Refused if another component needs it (a sprite needs its Transform2D).',
  scope: 'edit',
  transactional: true,
  params: S.obj({ scene: SCENE_ID, entity: ENTITY_ID, name: COMPONENT }),
  result: S.obj({}),
  handler: (ctx, p) => {
    const tx = needTx(ctx);
    const { index: si, scene } = findScene(ctx.project, p.scene);
    const { index, entity } = findEntity(scene, p.entity);
    if (!Object.hasOwn(obj(entity.components) ?? {}, p.name)) throw new CommandError('NOT_FOUND', `entity ${p.entity} has no ${p.name}`);
    tx.remove(`${entityPointer(si, index)}/components/${p.name}`);
    ctx.describe(`remove ${p.name} from entity ${p.entity} in "${p.scene}"`);
    return {};
  },
});

const PREFAB_ID = S.str({ pattern: '^[a-z0-9][a-z0-9_-]{0,63}$', description: 'A prefab id (lower-case letters, digits, "-", "_").' });

export const prefabList = defineCommand({
  name: 'prefab.list',
  title: 'List prefabs',
  description: 'Lists the prefabs (entity templates that scripts spawn with world.spawn).',
  scope: 'read',
  params: S.obj({}),
  result: S.obj({ prefabs: S.arr(S.obj({ id: PREFAB_ID, name: NAME, components: S.arr(S.str()) })) }),
  handler: (ctx) => ({
    prefabs: list(ctx.project.prefabs)
      .filter(isRObject)
      .map((f) => ({ id: f.id as string, name: f.name as string, components: Object.keys(obj(f.components) ?? {}) })),
  }),
});

export const prefabGet = defineCommand<{ id: string }>({
  name: 'prefab.get',
  title: 'Get a prefab',
  description: 'Returns one prefab: its id, name and components. Use prefab.list to see which prefabs exist.',
  scope: 'read',
  params: S.obj({ id: PREFAB_ID }),
  result: S.obj({ prefab: S.free() }),
  handler: (ctx, p) => {
    const found = list(ctx.project.prefabs).find((f) => obj(f)?.id === p.id);
    if (!found) throw new CommandError('NOT_FOUND', `there is no prefab "${p.id}" (prefab.list shows them)`);
    return { prefab: found as unknown as Json };
  },
});

export const prefabSet = defineCommand<{ id: string; name: string; components?: JsonObject }>({
  name: 'prefab.set',
  title: 'Create or replace a prefab',
  description:
    'Creates a prefab, or replaces the prefab with the same id. A prefab is one entity: it has no parent, and a camera in it cannot follow another entity.',
  scope: 'edit',
  transactional: true,
  params: S.obj({ id: PREFAB_ID, name: NAME }, { components: COMPONENTS }),
  result: S.obj({ created: S.bool() }),
  handler: (ctx, p) => {
    const tx = needTx(ctx);
    const prefabs = list(ctx.project.prefabs);
    const index = prefabs.findIndex((f) => obj(f)?.id === p.id);
    const value = { id: p.id, name: p.name, components: p.components ?? {} };
    if (index >= 0) tx.set(`/prefabs/${index}`, value);
    else appendTo(tx, 'prefabs', value);
    ctx.describe(`${index >= 0 ? 'replace' : 'create'} prefab "${p.id}"`);
    return { created: index < 0 };
  },
});

export const prefabDelete = defineCommand<{ id: string }>({
  name: 'prefab.delete',
  title: 'Delete a prefab',
  description: 'Deletes a prefab. Scripts that spawn it by id will fail at run time, so search the scripts first (script.read).',
  scope: 'edit',
  transactional: true,
  params: S.obj({ id: PREFAB_ID }),
  result: S.obj({}),
  handler: (ctx, p) => {
    const tx = needTx(ctx);
    const index = list(ctx.project.prefabs).findIndex((f) => obj(f)?.id === p.id);
    if (index < 0) throw new CommandError('NOT_FOUND', `there is no prefab "${p.id}" (prefab.list shows them)`);
    tx.remove(`/prefabs/${index}`);
    ctx.describe(`delete prefab "${p.id}"`);
    return {};
  },
});

export const worldCommands = [
  sceneList,
  sceneGet,
  sceneCreate,
  sceneUpdate,
  sceneDelete,
  entityList,
  entityGet,
  entityCreate,
  entityUpdate,
  entityDelete,
  entityDuplicate,
  entityInsert,
  entityGroup,
  componentGet,
  componentSet,
  componentRemove,
  prefabList,
  prefabGet,
  prefabSet,
  prefabDelete,
];
