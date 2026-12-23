/** People and animals to start from: a whole character in one change, made of the same bones, shapes and clips that the other commands make one by one. */
import type { Shape } from '@retro32/runtime';
import { ANIMAL, type Body, CREATURE, PERSON } from '../bodies.ts';
import { defineCommand } from '../define.ts';
import { S } from '../dsl.ts';
import { CommandError } from '../errors.ts';
import type { Json, JsonObject } from '../json.ts';
import type { Context } from '../types.ts';
import { WALKER_SCRIPT } from '../walker.ts';
import { COLOR } from './meshes.ts';
import { stored } from './movements.ts';
import { addBones, addEntity, IDS_BY_NAME, PLACE, transformOf } from './skeletons.ts';
import { appendTo, findScene, list, NAME, needTx, obj, SCENE_ID } from './util.ts';

const BODIES = { person: PERSON, animal: ANIMAL, creature: CREATURE } as const satisfies Record<string, Body>;
type Kind = keyof typeof BODIES;
const USUAL_NAMES: Record<Kind, string> = { person: 'Person', animal: 'Fox', creature: 'Creature' };
/** Seconds in which one movement of a new character turns into the next. */
const BLEND = 0.15;

const rounded = (n: number): number => Number(n.toFixed(4)) + 0;
const roles = (kind: Kind): string => Object.keys(BODIES[kind].colors).join(', ');

/** The id of a mesh like this one: that of the project if it has one, or a new one. */
function meshId(ctx: Context, wanted: string, primitive: string, shape: Shape): string {
  const source = `builtin:${primitive}`;
  for (let n = 1; ; n++) {
    const id = n === 1 ? wanted : `${wanted}-${n}`;
    const there = list(ctx.project.assets)
      .map(obj)
      .find((a) => a?.id === id);
    if (!there) {
      appendTo(needTx(ctx), 'assets', { id, kind: 'mesh', source, shape } as unknown as Json);
      return id;
    }
    if (there.kind === 'mesh' && there.source === source && sameShape(there.shape as unknown as Shape | undefined, shape)) return id;
  }
}
const FIELDS = ['size', 'segments', 'taper', 'smooth', 'colors'] as const;
const sameShape = (a: Shape | undefined, b: Shape): boolean => FIELDS.every((f) => JSON.stringify(a?.[f]) === JSON.stringify(b[f]));

/** The script that chooses the movements: the one that an earlier character brought, as it is now, or a new one. */
function walker(ctx: Context): { id: string; path: string } {
  for (let n = 1; ; n++) {
    const id = n === 1 ? 'walker' : `walker-${n}`;
    const path = `scripts/${id}.ts`;
    const there = list(ctx.project.assets)
      .map(obj)
      .find((a) => a?.id === id);
    if (there?.kind === 'script' && there.source === path && ctx.files.has(path)) return { id, path };
    if (there || ctx.files.has(path)) continue;
    needTx(ctx).writeFile(path, WALKER_SCRIPT);
    appendTo(needTx(ctx), 'assets', { id, kind: 'script', source: path });
    return { id, path };
  }
}

interface CreateParams {
  scene: string;
  kind: Kind;
  name?: string;
  position?: [number, number, number];
  facing?: number;
  height?: number;
  colors?: Record<string, string>;
  player?: boolean;
  camera?: boolean;
}

/** Lets the camera that the scene is seen through follow somebody of that height. */
function followed(ctx: Context, sceneIndex: number, scene: string, id: number, height: number): void {
  const cameras = list(obj(list(ctx.project.scenes)[sceneIndex])?.entities).flatMap((e, index) => {
    const camera = obj(obj(obj(e)?.components)?.Camera3D);
    return camera ? [{ index, id: Number(obj(e)?.id), camera }] : [];
  });
  // A scene is seen through the camera with the lowest number.
  const seen = cameras.sort((a, b) => a.id - b.id)[0];
  if (!seen)
    throw new CommandError('INVALID_STATE', `scene "${scene}" has no Camera3D that could follow the character: add one first, or leave \`camera\` out`);
  const at = (y: number, z: number): Json => [0, rounded(y * height), rounded(z * height)];
  const camera: JsonObject = { ...(seen.camera as JsonObject), follow: id, offset: at(1.5, 2.9), lookOffset: at(0.62, 0) };
  needTx(ctx).set(`/scenes/${sceneIndex}/entities/${seen.index}/components/Camera3D`, camera);
}

export const characterCreate = defineCommand<CreateParams>({
  name: 'character.create',
  title: 'Add a person, an animal or a creature',
  description:
    'Adds a low-poly 3D character that can stand, walk, run and jump: a person (also: fall, wave) or a four-legged animal, a fox unless its colours say otherwise (also: sit). ' +
    'Or a creature: a shape with two eyes on one bone that breathes, to build on with skeleton.addBone and skeleton.attach. ' +
    'It is made of bones, simple shapes and clips, all in the project, so everything about it can be changed: skeleton.query shows its bones, skeleton.attach adds a hat or a sword, animation3D.setPose changes a movement, mesh.setGeometry a shape (for all characters that share it). ' +
    'With `player` it is moved by the keys, the stick or the finger: it gets a box to collide with, a CharacterController3D and a small script that shows the movement that fits. It needs something to stand on, and a camera that follows it (`camera`). ' +
    'Without, it stands there and plays its first clip; scripts play the others (`entity.animation.play`).',
  scope: 'edit',
  transactional: true,
  params: S.obj(
    { scene: SCENE_ID, kind: S.enums(Object.keys(BODIES) as Kind[]) },
    {
      name: { ...NAME, description: 'Default "Person", "Fox" or "Creature".' },
      position: { ...PLACE, description: 'Where its feet are; default [0, 0, 0].' },
      facing: S.num(-3600, 3600, 'Degrees about the vertical: 0 (the default) looks to -z, away from the usual camera, and 180 looks into it.'),
      height: S.num(
        0.1,
        100,
        `Metres; default ${PERSON.height} for a person, ${ANIMAL.height} for an animal, up to the tips of its ears, and ${CREATURE.height} for a creature.`,
      ),
      colors: S.obj(
        {},
        {},
        {
          additional: COLOR,
          description: `Other colours for its parts. A person has ${roles('person')}; an animal has ${roles('animal')} (legs, eyes, nose); a creature has ${roles('creature')}.`,
        },
      ),
      player: S.bool('Whether the player moves it; default false.'),
      camera: S.bool('Whether the camera of the scene follows it, from behind and above (Camera3D `follow`, `offset` and `lookOffset`); default false.'),
    },
  ),
  result: S.obj(
    {
      id: S.int(1),
      name: S.str(),
      bones: IDS_BY_NAME,
      clips: S.arr(S.str(), { description: 'Its movements.' }),
      meshes: S.arr(S.str(), { description: 'The mesh assets it is made of; characters of one kind share them.' }),
    },
    { script: S.str({ description: 'The file of the script that chooses the movements of a `player`.' }) },
  ),
  examples: [
    { title: 'The hero of the game', params: { scene: 'main', kind: 'person', name: 'Hero', player: true, camera: true, colors: { top: '#c03040' } } },
    {
      title: 'A grey wolf that looks into the camera',
      params: { scene: 'main', kind: 'animal', name: 'Wolf', facing: 180, height: 1.1, colors: { fur: '#7c8088' } },
    },
  ],
  handler: (ctx, p) => {
    const body: Body = BODIES[p.kind];
    const { index: sceneIndex } = findScene(ctx.project, p.scene);
    const unknown = Object.keys(p.colors ?? {}).find((c) => !Object.hasOwn(body.colors, c));
    if (unknown !== undefined)
      throw new CommandError('INVALID_PARAMS', `${p.kind === 'animal' ? 'an animal' : `a ${p.kind}`} has no colour "${unknown}"; it has ${roles(p.kind)}`);
    const colors = { ...body.colors, ...p.colors };
    const size = (p.height ?? body.height) / body.height;
    const meshes = Object.fromEntries(Object.entries(body.meshes).map(([name, m]) => [name, meshId(ctx, `${p.kind}-${name}`, m.primitive, m.shape)]));

    const clips = Object.entries(body.clips);
    const components: JsonObject = {
      Transform3D: transformOf({ ...(p.position ? { position: p.position } : {}), degrees: [0, p.facing ?? 0, 0], scale: [size, size, size] }),
      AnimationPlayer: { clip: clips[0]?.[0] ?? '', blend: BLEND, clips: Object.fromEntries(clips.map(([name, clip]) => [name, stored(clip)])) },
    };
    let script: string | undefined;
    if (p.player) {
      const { id, path } = walker(ctx);
      script = path;
      components.Collider3D = {
        shape: 'box',
        size: body.collider.size.map((n) => rounded(n * size)),
        offset: body.collider.offset.map((n) => rounded(n * size)),
      };
      components.CharacterController3D = {
        speed: rounded(body.speeds.run * size),
        acceleration: 30,
        jumpSpeed: 7.5,
        gravity: 18,
        maxFallSpeed: 20,
        turnSpeed: 12,
        coyoteTime: 0.1,
        stepHeight: rounded(0.3 * size),
      };
      components.Tags = ['player'];
      components.Script = { script: id, props: { walkSpeed: rounded(body.speeds.walk * size), runSpeed: rounded(body.speeds.run * size) } };
    }

    const name = p.name ?? USUAL_NAMES[p.kind];
    const place = { sceneId: p.scene, sceneIndex };
    const id = addEntity(needTx(ctx), place, name, undefined, components);
    const made = addBones(
      ctx,
      { ...place, id, limbs: [] },
      body.bones.map(({ parts, ...bone }) => ({
        ...bone,
        parts: parts.map(({ mesh, color, ...part }) => ({ ...part, mesh: meshes[mesh] as string, tint: colors[color] as string })),
      })),
    );
    if (p.camera) followed(ctx, sceneIndex, p.scene, id, body.height * size);
    ctx.describe(`add ${p.kind} "${name}" to "${p.scene}"`);
    return { id, name, bones: made.bones, clips: clips.map(([n]) => n), meshes: Object.values(meshes), ...(script !== undefined ? { script } : {}) };
  },
});

export const bodyCommands = [characterCreate];
