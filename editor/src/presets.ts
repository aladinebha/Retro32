/**
 * Starting points: what "Add" creates and what a component starts with. They only build the arguments of commands; the
 * command layer decides whether the result is a valid project (a sprite needs a transform and an atlas that exists, a
 * character needs a solid collider), so a plan that cannot work says why instead of sending a command that is refused.
 */
import { type Files, type JsonObject, type RObject, storyOf } from '@retro32/commands';
import { PARTICLE_PRESETS, particlesOf } from '@retro32/commands/looks';
import { pictureSize } from './geometry2d.ts';
import {
  type AssetKind,
  type AssetView,
  assetsOf,
  type EntityView,
  freeName,
  hasTransform2D,
  hasTransform3D,
  type SceneView,
  scenesOf,
} from './project-view.ts';
import { newScriptPlan, SAVE_POINT_SCRIPT } from './script-model.ts';
import { floorSteps, newBackgroundSteps, newMapSteps, tilesFor } from './tile-model.ts';

/** What a fade goes to, and the shadow of letters, when nobody has chosen another colour. */
export const BLACK = '#000000';

export type Group = '2d' | '3d' | 'any';
export type Kind = '2d' | '3d' | 'hybrid';

export interface EntityPlan {
  name: string;
  components: JsonObject;
}
export interface Problem {
  problem: string;
}

export interface EntityPreset {
  id: string;
  title: string;
  blurb: string;
  group: Group;
  plan(project: RObject, scene: SceneView, files: Files): EntityPlan | AddPlan | Problem;
}

const first = (project: RObject, kind: AssetKind): string | undefined => assetsOf(project, kind)[0]?.id;

/** The middle of the 2D screen, where a new 2D entity appears (the viewport is the person's view of it). */
export function screenCenter(project: RObject): [number, number] {
  const [width, height] = pictureSize(project);
  return [Math.round(width / 2), Math.round(height / 2)];
}

/** The sheets that a text can be written with: those that say which characters their frames show. */
export const fontsOf = (project: RObject): AssetView[] => assetsOf(project, 'atlas').filter((a) => a.font !== undefined);

/** The letters for a new text: a sheet that has some; a project without one gets the engine's own. */
function lettersFor(project: RObject): { atlas: string; steps: Step[] } {
  const known = fontsOf(project);
  const own = known.find((a) => a.source === LETTERS) ?? known[0];
  if (own) return { atlas: own.id, steps: [] };
  const id = freeName(new Set(assetsOf(project).map((a) => a.id)), 'letters', '-');
  return { atlas: id, steps: [{ method: 'asset.add', params: { id, kind: 'atlas', source: LETTERS } }] };
}
const LETTERS = 'builtin:letters';

/** What makes the entity that shows dialogues, with its parts. */
export function playerSteps(scene: string, layout: 'stage' | 'box', dialogue?: string): Step[] {
  return [{ method: 'dialogue.createPlayer', params: { scene, layout, ...(dialogue === undefined ? {} : { dialogue }) } }];
}
const firstDialogue = (project: RObject): string | undefined => storyOf(project).dialogues?.[0]?.id;

/** A ready-made body, with its shapes, bones and movements. */
const bodyStep = (scene: SceneView, params: JsonObject): Step => ({ method: 'character.create', params: { scene: scene.id, ...params } });

/** A box of one metre, and what brings it into a project that has none. */
function boxMesh(project: RObject): { mesh: string; steps: Step[] } {
  const own = assetsOf(project, 'mesh').find((a) => a.source === BOX && a.shape === undefined);
  if (own) return { mesh: own.id, steps: [] };
  const id = freeName(new Set(assetsOf(project).map((a) => a.id)), 'box', '-');
  return { mesh: id, steps: [{ method: 'asset.add', params: { id, kind: 'mesh', source: BOX } }] };
}
const BOX = 'builtin:cube';

/** Something solid: a box that is seen, and bumped into, at the size that it is scaled to. */
const blockSteps = (project: RObject, scene: SceneView, name: string, position: Triple, size: Triple, tint: string): Step[] => {
  const { mesh, steps } = boxMesh(project);
  const components = { Transform3D: { position, scale: size }, MeshRenderer: { mesh, tint }, Collider3D: { shape: 'box', size } };
  const named = freeName(new Set(scene.entities.map((e) => e.name)), name, ' ');
  return [...steps, { method: 'entity.create', params: { scene: scene.id, name: named, components } }];
};
type Triple = [number, number, number];

const LAMP_2D: JsonObject = { kind: 'lamp', color: '#ffd080', range: 80 };

/** A lamp is only seen where it is darker than that: a scene that is all bright becomes a night. */
function nightSteps(project: RObject, scene: string): Step[] {
  const light = scenesOf(project).find((s) => s.id === scene)?.environment?.light;
  const bright = light === undefined || (typeof light === 'string' && /^#ffffff/i.test(light));
  return bright ? [{ method: 'look.set', params: { scene, light: '#404870' } }] : [];
}

function lampSteps(project: RObject, scene: SceneView): Step[] {
  const name = freeName(new Set(scene.entities.map((e) => e.name)), 'Lamp', ' ');
  const components = { Transform2D: { position: screenCenter(project) }, Light: LAMP_2D };
  return [{ method: 'entity.create', params: { scene: scene.id, name, components } }, ...nightSteps(project, scene.id)];
}

/** The sheet with the pictures of particles, and what brings it into a project that has none. */
function particleSheet(project: RObject): { atlas: string; steps: Step[] } {
  const own = assetsOf(project, 'atlas').find((a) => a.source === PARTICLES);
  if (own) return { atlas: own.id, steps: [] };
  const id = freeName(new Set(assetsOf(project).map((a) => a.id)), 'particles', '-');
  return { atlas: id, steps: [{ method: 'asset.add', params: { id, kind: 'atlas', source: PARTICLES } }] };
}
const PARTICLES = 'builtin:particles';

/** The fields of a component that mean nothing for this entity, or that are changed somewhere else. */
export function unusedFields(name: string, components: { [name: string]: unknown }, kind: Kind): string[] {
  const flat = kind === '2d' || components.Transform2D !== undefined;
  // The tiles are painted, not typed.
  if (name === 'Tilemap2D') return ['chunks'];
  if (name === 'ParticleEmitter') return flat ? [] : ['space', 'layer', 'order'];
  if (name !== 'Light') return [];
  if ((components.Light as { kind?: unknown } | undefined)?.kind !== 'lamp') return ['range', 'intensity', 'cone'];
  return flat ? ['ambient', 'ground', 'direction', 'cone'] : ['ambient', 'ground'];
}

const part3d = (e: EntityView, name: string) => e.components[name] as { trigger?: boolean; follow?: number } | undefined;

/** Whether a new hero of a 3D scene can have its camera: there is one, and it has nothing to do. */
export function hasFreeCamera(scene: SceneView): boolean {
  const cameras = scene.entities.filter((e) => part3d(e, 'Camera3D'));
  return cameras.length > 0 && cameras.every((e) => part3d(e, 'Camera3D')?.follow === undefined && !part3d(e, 'Script'));
}

/** Something to stand on, for a 3D scene that has nothing. */
export const groundSteps = (project: RObject, scene: SceneView): Step[] =>
  scene.entities.some((e) => part3d(e, 'Collider3D') && part3d(e, 'Collider3D')?.trigger !== true && !part3d(e, 'CharacterController3D'))
    ? []
    : blockSteps(project, scene, 'Floor', [0, -0.5, 0], [30, 1, 30], '#6f9a5c');

/** The hero of a 3D game, with what it needs to be played with: something to stand on, and a camera that follows it, unless the scene has them. */
function heroPlan(project: RObject, scene: SceneView): AddPlan {
  const name = freeName(new Set(scene.entities.map((e) => e.name)), 'Hero', ' ');
  // The hero is the first of the new things, so it is what is selected afterwards.
  return {
    steps: [bodyStep(scene, { kind: 'person', name, player: true, ...(hasFreeCamera(scene) ? { camera: true } : {}) }), ...groundSteps(project, scene)],
  };
}

/** The sheet of a character that can stand and walk, if the project has one. */
const sheetOfHero = (project: RObject): AssetView | undefined =>
  assetsOf(project, 'atlas').find((a) => {
    const clips = Object.keys(a.clips ?? {});
    return clips.some((c) => /^(walk|run)/i.test(c)) && clips.some((c) => /^(idle|stand|wait)/i.test(c));
  });

/** Whether somebody is a character that the player moves in 2D. */
export const isHero2d = (e: EntityView): boolean =>
  e.components.CharacterController2D !== undefined && ((e.components.Tags as unknown as string[] | undefined)?.includes('player') ?? false);

/**
 * The hero of a 2D game, with what it needs to be played with. Without a sheet it is one of the project's own characters, or the engine's small hero.
 * Without a view the game is seen as its other characters see it.
 */
export function hero2dPlan(project: RObject, scene: SceneView, how: { atlas?: string; view?: 'side' | 'top' }): AddPlan {
  const part = (e: EntityView, name: string) => e.components[name] as Record<string, unknown> | undefined;
  const view = how.view ?? (scene.entities.some((e) => part(e, 'CharacterController2D')?.view === 'top') ? 'top' : 'side');
  const solid = scene.entities.some(
    (e) =>
      (part(e, 'Collider2D') && part(e, 'Collider2D')?.trigger !== true && !part(e, 'CharacterController2D')) ||
      (part(e, 'Tilemap2D') && part(e, 'Tilemap2D')?.solid !== false && ((part(e, 'Tilemap2D')?.chunks as unknown[] | undefined)?.length ?? 0) > 0),
  );
  const views = scene.entities.filter((e) => part(e, 'Camera2D'));
  const camera =
    views.length > 0
      ? views.every((e) => part(e, 'Camera2D')?.follow === undefined && !part(e, 'Script'))
      : scene.entities.some((e) => part(e, 'Transform2D') && (e.components.Tags as unknown as string[] | undefined)?.includes('camera'));
  const ids = new Set(assetsOf(project).map((a) => a.id));
  const own = how.atlas ?? sheetOfHero(project)?.id ?? assetsOf(project, 'atlas').find((a) => a.source === HERO)?.id;
  const atlas = own ?? freeName(ids, 'hero', '-');
  const [width, height] = pictureSize(project);
  const position: [number, number] = [Math.round(width / 2), Math.round((height * (view === 'side' ? 0.75 : 0.5)) / 8) * 8];
  // Another hero may stand there: this one stands beside it.
  const near = (e: EntityView): boolean => {
    const [x, y] = (part(e, 'Transform2D')?.position as [number, number] | undefined) ?? [0, 0];
    return Math.abs(x - position[0]) < 32 && Math.abs(y - position[1]) < 64;
  };
  while (scene.entities.some((e) => isHero2d(e) && near(e))) position[0] += 32;
  const name = freeName(new Set(scene.entities.map((e) => e.name)), 'Hero', ' ');
  return {
    steps: [
      ...(own === undefined ? [{ method: 'asset.add', params: { id: atlas, kind: 'atlas', source: HERO } }] : []),
      { method: 'sprite.createHero', params: { scene: scene.id, atlas, name, position, ...(view === 'top' ? { view } : {}), ...(camera ? { camera } : {}) } },
      ...(solid || view === 'top' ? [] : floorSteps(project, scene, position)),
    ],
  };
}
const HERO = 'builtin:hero';

/** A place that saves the game, with its position on the floor, where the player will stand. All of them share one script, which comes with the first; what somebody has made of it is kept. */
function savePointSteps(project: RObject, scene: SceneView, files: Files, area: JsonObject): AddPlan {
  const plan = newScriptPlan('Save point', project, files, SAVE_POINT_SCRIPT);
  const own = assetsOf(project, 'script').find((a) => a.source === 'scripts/save-point.ts');
  const name = freeName(new Set(scene.entities.map((e) => e.name)), 'Save point', ' ');
  const components = { ...area, Script: { script: own?.id ?? plan.asset } };
  return {
    steps: [...(own ? [] : [{ method: 'script.write', params: { ...plan } }]), { method: 'entity.create', params: { scene: scene.id, name, components } }],
  };
}

export const ENTITY_PRESETS: readonly EntityPreset[] = [
  {
    id: 'hero2d',
    title: 'Hero seen from the side',
    blurb: 'A figure that the player moves with keys, a stick or a finger. It walks and jumps, and the camera follows it.',
    group: '2d',
    plan: (p, scene) => hero2dPlan(p, scene, { view: 'side' }),
  },
  {
    id: 'hero2d-top',
    title: 'Hero seen from above',
    blurb: 'A figure that walks to all sides, for a game that is seen from above.',
    group: '2d',
    plan: (p, scene) => hero2dPlan(p, scene, { view: 'top' }),
  },
  {
    id: 'sprite',
    title: 'Sprite',
    blurb: 'A picture from an atlas, at the middle of the screen.',
    group: '2d',
    plan: (p) => {
      const atlas = first(p, 'atlas');
      if (!atlas) return { problem: 'A sprite needs an atlas. Add one in Assets first.' };
      return { name: 'Sprite', components: { Transform2D: { position: screenCenter(p) }, SpriteRenderer: { atlas } } };
    },
  },
  {
    id: 'tilemap',
    title: 'Tile map',
    blurb: 'A level made of tiles, which you paint in the scene.',
    group: '2d',
    plan: (p, scene) => ({ steps: newMapSteps(p, scene) }),
  },
  {
    id: 'background',
    title: 'Background layer',
    blurb: 'A tile map behind everything that moves slower than the level.',
    group: '2d',
    plan: (p, scene) => ({ steps: newBackgroundSteps(p, scene) }),
  },
  {
    id: 'text',
    title: 'Text',
    blurb: 'Words that stay on the screen: a title, a score, a button.',
    group: 'any',
    plan: (p, scene) => {
      const { atlas, steps } = lettersFor(p);
      const [x, y] = screenCenter(p);
      const components: JsonObject = {
        Transform2D: { position: [x, y] },
        Text2D: { atlas, text: 'Text', align: 'center', valign: 'middle', space: 'screen', layer: 100 },
      };
      const name = freeName(new Set(scene.entities.map((e) => e.name)), 'Text', ' ');
      return { steps: [...steps, { method: 'entity.create', params: { scene: scene.id, name, components } }] };
    },
  },
  {
    id: 'dialogue',
    title: 'Dialogue screen',
    blurb: 'Tells a story on the whole screen: places, people, words and choices.',
    group: 'any',
    plan: (p, scene) => ({ steps: playerSteps(scene.id, 'stage', firstDialogue(p)) }),
  },
  {
    id: 'dialogue-box',
    title: 'Dialogue box',
    blurb: 'Words and choices in a box over the running game.',
    group: 'any',
    plan: (p, scene) => ({ steps: playerSteps(scene.id, 'box', firstDialogue(p)) }),
  },
  {
    id: 'empty2d',
    title: 'Empty 2D entity',
    blurb: 'A position and nothing else; add components to it.',
    group: '2d',
    plan: (p) => ({ name: 'Entity', components: { Transform2D: { position: screenCenter(p) } } }),
  },
  {
    id: 'block2d',
    title: 'Solid block',
    blurb: 'A rectangle the player cannot walk through.',
    group: '2d',
    plan: (p) => ({ name: 'Block', components: { Transform2D: { position: screenCenter(p) }, Collider2D: { shape: 'rect', size: [32, 16] } } }),
  },
  {
    id: 'trigger2d',
    title: 'Trigger zone',
    blurb: 'A rectangle that reports who is inside it and never blocks.',
    group: '2d',
    plan: (p) => ({
      name: 'Trigger',
      components: { Transform2D: { position: screenCenter(p) }, Collider2D: { shape: 'rect', size: [24, 24], trigger: true } },
    }),
  },
  {
    id: 'save2d',
    title: 'Save point',
    blurb: 'A place that saves the game when the player comes to it. Whoever goes on later begins there.',
    group: '2d',
    plan: (p, scene, files) =>
      savePointSteps(p, scene, files, {
        Transform2D: { position: screenCenter(p) },
        Collider2D: { shape: 'rect', size: [24, 32], offset: [0, -16], trigger: true },
      }),
  },
  {
    id: 'hero3d',
    title: 'Hero',
    blurb: 'A person that the player moves with keys, a stick or a finger. It walks, runs and jumps, and the camera follows it.',
    group: '3d',
    plan: heroPlan,
  },
  {
    id: 'person',
    title: 'Person',
    blurb: 'A ready-made figure of simple shapes that stands, walks, runs, jumps and waves. You can change all of it.',
    group: '3d',
    plan: (_, scene) => ({ steps: [bodyStep(scene, { kind: 'person', facing: 180 })] }),
  },
  {
    id: 'animal',
    title: 'Animal',
    blurb: 'A fox on four legs that stands, walks, gallops, jumps and sits. With other colours it is a wolf or a dog.',
    group: '3d',
    plan: (_, scene) => ({ steps: [bodyStep(scene, { kind: 'animal', facing: 180 })] }),
  },
  {
    id: 'creature',
    title: 'Creature to build on',
    blurb: 'A round thing with two eyes that breathes. Give it arms, ears, wheels or a tail.',
    group: '3d',
    plan: (_, scene) => ({ steps: [bodyStep(scene, { kind: 'creature', facing: 180 })] }),
  },
  {
    id: 'mesh',
    title: 'Mesh',
    blurb: 'A 3D shape from the assets, at the origin.',
    group: '3d',
    plan: (p) => {
      const mesh = first(p, 'mesh');
      if (!mesh) return { problem: 'A mesh needs a mesh asset. Add one in Assets first.' };
      return { name: 'Mesh', components: { Transform3D: { position: [0, 0, 0] }, MeshRenderer: { mesh } } };
    },
  },
  {
    id: 'empty3d',
    title: 'Empty 3D entity',
    blurb: 'A position and nothing else; add components to it.',
    group: '3d',
    plan: () => ({ name: 'Entity', components: { Transform3D: { position: [0, 0, 0] } } }),
  },
  {
    id: 'block3d',
    title: 'Block',
    blurb: 'A solid box: a floor, a wall, a step, a crate. Scale it to the size you need.',
    group: '3d',
    plan: (project, scene) => ({ steps: blockSteps(project, scene, 'Block', [0, 0.5, 0], [1, 1, 1], '#b0a890') }),
  },
  {
    id: 'save3d',
    title: 'Save point',
    blurb: 'A place that saves the game when the player comes to it. Whoever goes on later begins there.',
    group: '3d',
    plan: (p, scene, files) =>
      savePointSteps(p, scene, files, {
        Transform3D: { position: [0, 0, 0] },
        Collider3D: { shape: 'box', size: [2, 2, 2], offset: [0, 1, 0], trigger: true },
      }),
  },
  {
    id: 'lamp2d',
    title: 'Lamp',
    blurb: 'Light around a place of a 2D scene. A scene that is all bright becomes a night with it, so that the lamp can be seen.',
    group: '2d',
    plan: (p, scene) => ({ steps: lampSteps(p, scene) }),
  },
  {
    id: 'lamp3d',
    title: 'Lamp',
    blurb: 'Light around a place of a 3D scene. With a cone it is a torch.',
    group: '3d',
    plan: () => ({ name: 'Lamp', components: { Transform3D: { position: [0, 2, 0] }, Light: { kind: 'lamp', color: '#ffd080', range: 8 } } }),
  },
  ...PARTICLE_PRESETS.flatMap((k): EntityPreset[] =>
    (['2d', '3d'] as const).map((group) => ({
      id: `${k.id}${group}`,
      title: k.title,
      blurb: `Particles in ${group === '2d' ? '2D' : '3D'}. ${k.description}`,
      group,
      plan: (_, scene) => ({ steps: [{ method: 'particles.add', params: { scene: scene.id, kind: k.id, in: group } }] }),
    })),
  ),
  {
    id: 'light',
    title: 'Light',
    blurb: 'The sun of a 3D scene: it shines everywhere from one side (the one with the lowest id is used).',
    group: '3d',
    plan: () => ({ name: 'Light', components: { Light: { direction: [-0.4, -1, -0.3] } } }),
  },
];

/** The presets that fit a project kind. */
export const presetsFor = (kind: Kind): readonly EntityPreset[] => ENTITY_PRESETS.filter((p) => p.group === 'any' || kind === 'hybrid' || p.group === kind);

/** What the button "Use as hero" of a sheet does. */
export const AS_HERO = 'A figure that the player moves: it walks, jumps and shows the clips of this sheet that are called so';

export const COMPONENT_GROUP: Readonly<Record<string, Group>> = {
  Transform2D: '2d',
  SpriteRenderer: '2d',
  SpriteAnimator: '2d',
  Tilemap2D: '2d',
  Text2D: 'any',
  DialoguePlayer: 'any',
  Parallax2D: '2d',
  Camera2D: '2d',
  Collider2D: '2d',
  CharacterController2D: '2d',
  Transform3D: '3d',
  MeshRenderer: '3d',
  Camera3D: '3d',
  Light: 'any',
  ParticleEmitter: 'any',
  Trail: '3d',
  Collider3D: '3d',
  Body3D: '3d',
  CharacterController3D: '3d',
  Bone: '3d',
  AnimationPlayer: 'any',
  SoundSource: 'any',
  Tags: 'any',
  Script: 'any',
};

export const COMPONENT_BLURB: Readonly<Record<string, string>> = {
  Transform2D: 'Where it is, how it is turned and scaled (2D).',
  SpriteRenderer: 'Draws one frame of an atlas.',
  SpriteAnimator: 'Plays frame animations on its sprite.',
  Tilemap2D: 'A level made of tiles from a sheet. Its top-left corner is at the position; turning and scaling do not change it.',
  Text2D: 'Words: a score, a title, a line of dialogue, the label of a button.',
  DialoguePlayer: 'Shows dialogues in the entities below it, by their names: Box, Name, Line, Next, Choice 1 and so on.',
  Parallax2D: 'Makes it, and everything under it, move slower or faster than the level: backgrounds and things close to the eye.',
  Camera2D: 'The view of a 2D scene.',
  Collider2D: 'A rectangle or circle for collisions and triggers.',
  CharacterController2D: 'The player moves it: from the side with jumps, or from above.',
  Transform3D: 'Where it is, how it is turned and scaled (3D).',
  MeshRenderer: 'Draws a mesh.',
  Camera3D: 'The view of a 3D scene.',
  Light: 'The sun of a 3D scene, or a lamp that shines around it.',
  ParticleEmitter: 'Many small pictures that fly and vanish: fire, smoke, snow. They are only to be seen.',
  Trail: 'A ribbon that it leaves behind as it moves: the light behind a blade.',
  Collider3D: 'A box or sphere for collisions and triggers.',
  Body3D: 'A loose thing that falls and rolls: a chair, a box, a ball. For something that has no collider.',
  CharacterController3D: 'Walking and jumping on the ground plane.',
  Bone: 'A joint of a character: what hangs from it turns with it.',
  AnimationPlayer: 'Keyframe animation of the position, rotation or scale, also of the bones and other things below it.',
  SoundSource: 'Something that is heard: a fire, a waterfall, or steps that go with an animation.',
  Tags: 'Labels that scripts and tests use to find it.',
  Script: 'Gameplay code attached to it.',
};

/** One command of a change. */
export interface Step {
  method: string;
  params: JsonObject;
}
export interface AddPlan {
  /** What to run, in order, as one change. */
  steps: Step[];
}

/** The components an entity does not have yet and that a project of this kind can use, in the order a person would reach for them. */
export function addableComponents(kind: Kind, entity: EntityView): string[] {
  const names = Object.keys(COMPONENT_GROUP);
  return names.filter((n) => {
    if (entity.components[n] !== undefined) return false;
    const g = COMPONENT_GROUP[n];
    if (g !== 'any' && kind !== 'hybrid' && g !== kind) return false;
    // An entity is placed in 2D or in 3D, not both.
    if ((n === 'Transform2D' || n === 'Text2D') && hasTransform3D(entity)) return false;
    if (n === 'Transform3D' && hasTransform2D(entity)) return false;
    return true;
  });
}

/** A loose thing that changes its shape keeps how large it is. */
function otherBody(current: unknown, patch: JsonObject): JsonObject {
  const cur = (typeof current === 'object' && current !== null ? current : {}) as { shape?: unknown; size?: unknown; radius?: unknown; height?: unknown };
  if (cur.shape === patch.shape) return patch;
  const n = (v: unknown, other: number): number => (typeof v === 'number' ? v : other);
  const [w, h, d] = Array.isArray(cur.size)
    ? [n(cur.size[0], 1), n(cur.size[1], 1), n(cur.size[2], 1)]
    : [n(cur.radius, 0.5) * 2, n(cur.height, n(cur.radius, 0.5) * 2), n(cur.radius, 0.5) * 2];
  if (patch.shape === 'box') return { size: [w, h, d], radius: null, height: null, ...patch };
  const radius = Math.max(w, d) / 2;
  return patch.shape === 'cylinder' ? { radius, height: h, size: null, ...patch } : { radius, size: null, height: null, ...patch };
}

/**
 * A patch for a component, with what has to change along with it. A collider that changes its shape trades its `size`
 * for a `radius` (or back), because the project allows only the one that belongs to the shape.
 */
export function adjustPatch(name: string, current: unknown, patch: JsonObject): JsonObject {
  if (name === 'Body3D' && typeof patch.shape === 'string') return otherBody(current, patch);
  if ((name !== 'Collider2D' && name !== 'Collider3D') || typeof patch.shape !== 'string') return patch;
  const cur = (typeof current === 'object' && current !== null && !Array.isArray(current) ? current : {}) as {
    shape?: unknown;
    size?: unknown;
    radius?: unknown;
  };
  if (cur.shape === patch.shape) return patch;
  const flat = name === 'Collider2D';
  const least = flat ? 0.01 : 0.001;
  const round = (n: number): number => Number(Math.max(least, n).toPrecision(6));
  if (patch.shape === 'circle' || patch.shape === 'sphere') {
    const sides = Array.isArray(cur.size) ? cur.size.filter((n): n is number => typeof n === 'number') : [];
    return { ...patch, radius: patch.radius ?? round(sides.length > 0 ? Math.max(...sides) / 2 : flat ? 8 : 0.5), size: null };
  }
  const side = round(typeof cur.radius === 'number' ? cur.radius * 2 : flat ? 16 : 1);
  return { ...patch, size: patch.size ?? (flat ? [side, side] : [side, side, side]), radius: null };
}

const DEFAULT_ANIMATION = {
  clip: 'spin',
  clips: {
    spin: {
      duration: 2,
      tracks: [
        {
          property: 'rotation',
          keys: [
            [0, 0],
            [2, 6.283185],
          ],
        },
      ],
    },
  },
};

/** What adding a component takes: the component itself with usable values, and what it needs that the entity lacks (a transform, a collider). */
export function planAddComponent(project: RObject, scene: string, entity: EntityView, name: string): AddPlan | Problem {
  const set = (component: string, value: unknown): Step => ({
    method: 'component.set',
    params: { scene, entity: entity.id, name: component, value: value as JsonObject, replace: true },
  });
  const steps: Step[] = [];
  const has = (c: string): boolean => entity.components[c] !== undefined || steps.some((s) => s.params.name === c);
  const needTransform2D = (): void => {
    if (!has('Transform2D')) steps.push(set('Transform2D', { position: screenCenter(project) }));
  };
  const needTransform3D = (): void => {
    if (!has('Transform3D')) steps.push(set('Transform3D', { position: [0, 0, 0] }));
  };
  const asset = (kind: AssetKind, what: string): string | Problem =>
    first(project, kind) ?? {
      problem:
        kind === 'script'
          ? `${what} needs a script. Open Scripts and press New script first.`
          : `${what} needs ${kind === 'atlas' ? 'an atlas' : `a ${kind}`} asset. Add one in Assets first.`,
    };
  switch (name) {
    case 'Transform2D':
      if (hasTransform3D(entity)) return { problem: 'An entity has a Transform2D or a Transform3D, not both.' };
      steps.push(set('Transform2D', { position: screenCenter(project) }));
      break;
    case 'Transform3D':
      if (hasTransform2D(entity)) return { problem: 'An entity has a Transform2D or a Transform3D, not both.' };
      steps.push(set('Transform3D', { position: [0, 0, 0] }));
      break;
    case 'SpriteRenderer': {
      const atlas = asset('atlas', 'A sprite');
      if (typeof atlas !== 'string') return atlas;
      needTransform2D();
      steps.push(set('SpriteRenderer', { atlas }));
      break;
    }
    case 'SpriteAnimator':
      if (!has('SpriteRenderer')) return { problem: 'An animator needs a SpriteRenderer on the same entity. Add that first.' };
      steps.push(set('SpriteAnimator', { clip: 'idle', clips: { idle: { frames: [0], fps: 8 } } }));
      break;
    case 'Tilemap2D': {
      const tiles = tilesFor(project);
      steps.push(...tiles.steps);
      needTransform2D();
      steps.push(set('Tilemap2D', { atlas: tiles.atlas }));
      break;
    }
    case 'Text2D': {
      if (hasTransform3D(entity)) return { problem: 'A text belongs to the 2D picture, and this entity is placed in 3D. Add a Text entity instead.' };
      const letters = lettersFor(project);
      steps.push(...letters.steps);
      needTransform2D();
      // On a sprite it is the label of a button: centred, in the same picture, and in front of it.
      const sprite = entity.components.SpriteRenderer as { space?: string; layer?: number; order?: number } | undefined;
      const like = sprite ? { space: sprite.space ?? 'world', layer: sprite.layer ?? 0, order: sprite.order ?? 0 } : { space: 'screen', layer: 100 };
      steps.push(set('Text2D', { atlas: letters.atlas, text: 'Text', align: 'center', valign: 'middle', ...like }));
      break;
    }
    case 'DialoguePlayer': {
      const dialogue = firstDialogue(project);
      steps.push(set('DialoguePlayer', dialogue === undefined ? {} : { dialogue }));
      break;
    }
    case 'Parallax2D':
      needTransform2D();
      steps.push(set('Parallax2D', { factor: [0.5, 0.5] }));
      break;
    case 'Camera2D':
      needTransform2D();
      steps.push(set('Camera2D', {}));
      break;
    case 'Collider2D':
      needTransform2D();
      steps.push(set('Collider2D', { shape: 'rect', size: [16, 16] }));
      break;
    case 'CharacterController2D':
      if (entity.parent !== undefined) return { problem: 'A character cannot have a parent. Move it to the top level first.' };
      needTransform2D();
      if (!has('Collider2D')) steps.push(set('Collider2D', { shape: 'rect', size: [12, 16] }));
      steps.push(set('CharacterController2D', {}));
      break;
    case 'MeshRenderer': {
      const mesh = asset('mesh', 'A mesh renderer');
      if (typeof mesh !== 'string') return mesh;
      needTransform3D();
      steps.push(set('MeshRenderer', { mesh }));
      break;
    }
    case 'Camera3D':
      needTransform3D();
      steps.push(set('Camera3D', {}));
      break;
    case 'Light':
      if (project.kind === '2d' || has('Transform2D')) {
        needTransform2D();
        steps.push(...nightSteps(project, scene), set('Light', LAMP_2D));
      } else steps.push(set('Light', has('Transform3D') ? { kind: 'lamp', range: 8 } : { direction: [-0.4, -1, -0.3] }));
      break;
    case 'ParticleEmitter': {
      const flat = project.kind === '2d' || has('Transform2D');
      const sheet = particleSheet(project);
      steps.push(...sheet.steps);
      if (flat) needTransform2D();
      else needTransform3D();
      const [fire] = PARTICLE_PRESETS;
      if (fire) steps.push(set('ParticleEmitter', { ...particlesOf(fire, sheet.atlas, flat), ...(flat ? { layer: 5 } : {}) }));
      break;
    }
    case 'Trail':
      needTransform3D();
      steps.push(set('Trail', { from: [0, 0, 0], to: [0, 1, 0], color: '#a0c8ffff' }));
      break;
    case 'Body3D':
      if (entity.parent !== undefined) return { problem: 'A loose thing cannot have a parent. Move it to the top level first.' };
      if (has('Collider3D')) return { problem: 'Something is solid or loose. Remove its Collider3D first.' };
      needTransform3D();
      steps.push(set('Body3D', { shape: 'box', size: [1, 1, 1] }));
      break;
    case 'Collider3D':
      needTransform3D();
      steps.push(set('Collider3D', { shape: 'box', size: [1, 1, 1] }));
      break;
    case 'CharacterController3D':
      if (entity.parent !== undefined) return { problem: 'A character cannot have a parent. Move it to the top level first.' };
      needTransform3D();
      if (!has('Collider3D')) steps.push(set('Collider3D', { shape: 'box', size: [0.8, 1.6, 0.8] }));
      steps.push(set('CharacterController3D', {}));
      break;
    case 'Bone':
      needTransform3D();
      steps.push(set('Bone', { tip: [0, -0.3, 0] }));
      break;
    case 'AnimationPlayer':
      if (!has('Transform2D') && !has('Transform3D')) return { problem: 'An animation moves a transform. Add a Transform2D or Transform3D first.' };
      steps.push(set('AnimationPlayer', DEFAULT_ANIMATION));
      break;
    case 'SoundSource': {
      const sound = first(project, 'sound');
      steps.push(set('SoundSource', sound === undefined ? {} : { sound }));
      break;
    }
    case 'Tags':
      steps.push(set('Tags', []));
      break;
    case 'Script': {
      const script = asset('script', 'A script component');
      if (typeof script !== 'string') return script;
      steps.push(set('Script', { script }));
      break;
    }
    default:
      return { problem: `${name} is not a component the editor knows how to add.` };
  }
  return { steps };
}
