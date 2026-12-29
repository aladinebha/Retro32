/**
 * Project file validation: the semantic checks a JSON Schema cannot express,
 * and the glue that runs a schema check first. The module does not read files
 * and does not compile a schema, so it runs in Node (where `tools` compiles the
 * schema with Ajv) and in the editor's page (where a validator generated at
 * build time is passed in, because the page's Content Security Policy forbids
 * the code generation Ajv does at run time). The Rust loader
 * (`core/crates/engine/src/project.rs`) enforces the same rules at run time;
 * `pnpm validate:projects` and the Rust parity test run both over the same
 * example and fixture files.
 */
import { closest } from './alike.ts';
import { type Cinematic, checkCinematic } from './cinematic.ts';
import { MAX_PICTURE_PIXELS } from './frame-packet.ts';
import { checkProgress, type ProgressNode } from './progress.ts';
import { checkSound, type SoundAsset } from './sound.ts';
import {
  type AssetFacts,
  checkCharacter,
  checkPlayer,
  checkSoundRef,
  checkText,
  DialogueChecker,
  indexStory,
  isDeeperThan,
  type Lookups,
  MAX_VARIABLES,
  passagesOf,
  type Story,
  type StoryDialogue,
} from './story.ts';
import type { Translation } from './texts.ts';
import { checkVariables, type Variable, type VariableKind } from './variables.ts';

/** Checks a value against the project JSON Schema. Returns the problems as `<pointer> <message>` lines, or nothing when the schema accepts it. */
export type SchemaCheck = (data: unknown) => string[] | undefined;

const F32_MAX = 3.4028234663852886e38;
const MAX_BUTTON_ACTIONS = 32;
const MAX_GRID_EXTENT = 4096;
const MAX_FRAME_SIDE = 1024;
const MAX_SCRIPT_PROPS_BYTES = 2048;
/** How many entities the clips of one player may move besides its own. */
const MAX_TARGETS = 256;

type Obj = Record<string, unknown>;
interface Grid {
  cell: [number, number];
  origin?: [number, number];
  columns: number;
  frames: number;
}
interface SpriteClip {
  frames: number[];
  loop?: boolean | 'pingpong';
  next?: string;
  events?: { frame: number }[];
}
interface Asset {
  id: string;
  kind: 'atlas' | 'texture' | 'mesh' | 'script' | 'sound' | 'effect';
  source: string;
  shape?: Obj;
  joints?: string[];
  grid?: Grid;
  rects?: number[][];
  bounds?: number[];
  frameData?: { frame: number; bounds?: number[]; clip?: string }[];
  palettes?: Record<string, Record<string, string>>;
  clips?: Record<string, SpriteClip>;
  font?: { chars: string; widths?: number[] };
  moves?: Record<string, Move>;
  effect?: { file: string; pictures?: Record<string, string> };
  detail?: { texture: string };
}
/** A movement of a figure. */
interface Move {
  duration: number;
  loop?: boolean | 'pingpong';
  next?: string;
  over?: string;
  tracks: { target?: string; keys: [number, number][] }[];
  events?: { time: number }[];
}
interface Entity {
  id: number;
  parent?: number;
  components: Obj;
}
interface Prefab {
  id: string;
  name: string;
  components: Obj;
}
interface Scene {
  id: string;
  environment?: { fogNear?: number; fogFar?: number };
  navigation?: { area?: number[]; vertices: number[]; polygons: number[][] };
  sound?: { music?: string; ambience?: string };
  entities: Entity[];
}
interface Project {
  schemaVersion: number;
  kind: string;
  variables?: Variable[];
  settings: {
    input?: { actions?: Obj };
    render2d?: { virtualWidth: number; virtualHeight: number };
    render3d?: string | { internalWidth?: number; internalHeight?: number };
  };
  assets?: Asset[];
  progress?: ProgressNode[];
  story?: Story;
  prefabs?: Prefab[];
  scenes: Scene[];
  cinematics?: Cinematic[];
  entryScene: string;
  language?: string;
  translations?: Translation[];
}

/** How deep a story may be nested before anything else looks at it. The engine's JSON reader has a limit of its own, which is 64. */
const MAX_STORY_DEPTH = 60;

/** Every number must fit a 32-bit float, as the engine stores them. */
function checkNumbers(v: unknown, path: string, errors: string[]): void {
  if (typeof v === 'number') {
    if (Math.abs(v) > F32_MAX) errors.push(`${path} must fit a 32-bit float`);
  } else if (Array.isArray(v)) {
    for (const [i, x] of v.entries()) checkNumbers(x, `${path}/${i}`, errors);
  } else if (v !== null && typeof v === 'object') {
    for (const [k, x] of Object.entries(v)) checkNumbers(x, `${path}/${k}`, errors);
  }
}

/** How many frames a sheet is cut into, by a grid or by hand. */
const framesOf = (a: Asset | undefined): number => a?.grid?.frames ?? a?.rects?.length ?? 0;

/** An asset, as the others ask about it. */
class Facts implements AssetFacts {
  private readonly asset: Asset;

  constructor(asset: Asset) {
    this.asset = asset;
  }

  get kind(): string {
    return this.asset.kind;
  }

  get frames(): number {
    return framesOf(this.asset);
  }

  joints(): string {
    return this.asset.joints ? JSON.stringify(this.asset.joints) : '';
  }

  hasFrame(n: number): boolean {
    return n < framesOf(this.asset);
  }

  hasClip(name: string): boolean {
    return Object.hasOwn(this.asset.clips ?? {}, name);
  }

  hasPalette(name: string): boolean {
    return Object.hasOwn(this.asset.palettes ?? {}, name);
  }

  hasFont(): boolean {
    return this.asset.font !== undefined;
  }

  move(name: string): 'body' | 'part' | undefined {
    const moves = this.asset.moves ?? {};
    return Object.hasOwn(moves, name) ? (moves[name]?.over === undefined ? 'body' : 'part') : undefined;
  }

  moved(): string {
    return this.asset.moves ? JSON.stringify([...movedBy(this.asset.moves)].sort()) : '';
  }
}

/** The names of the entities that movements move, besides the one that they belong to. */
const movedBy = (moves: Record<string, Move>): Set<string> =>
  new Set(Object.values(moves).flatMap((m) => [...m.tracks.map((t) => t.target), m.over].filter((n) => n !== undefined)));

/** The movements of a model or of one entity. `model` has those that are there besides, for an entity whose player names one. */
function checkMoves(moves: Record<string, Move>, model: AssetFacts | undefined, path: string, errors: string[]): void {
  const moved = movedBy(moves);
  if (model) for (const name of JSON.parse(model.moved() || '[]') as string[]) moved.add(name);
  if (moved.size > MAX_TARGETS) errors.push(`${path} must move at most ${MAX_TARGETS} other entities`);
  const kind = (name: string): 'body' | 'part' | undefined =>
    Object.hasOwn(moves, name) ? (moves[name]?.over === undefined ? 'body' : 'part') : model?.move(name);
  for (const [name, move] of Object.entries(moves)) {
    const at = `${path}/${name}`;
    checkNext(move, (next) => kind(next) !== undefined, at, errors);
    if (move.next !== undefined && (move.over !== undefined || kind(move.next) === 'part'))
      errors.push(`${at}/next must go from one clip for the whole body to another: a clip with "over" ends by itself`);
    for (const [i, ev] of (move.events ?? []).entries()) {
      if (ev.time > move.duration) errors.push(`${at}/events/${i}/time event time must be within the clip duration`);
    }
    move.tracks.forEach((t, ti) => {
      t.keys.forEach(([time], ki) => {
        const kp = `${at}/tracks/${ti}/keys/${ki}`;
        if (time < 0 || time > move.duration) errors.push(`${kp} key time must be within the clip duration`);
        if (ki > 0 && t.keys[ki - 1]![0] >= time) errors.push(`${kp} key times must increase`);
      });
    });
  }
}

/** The clips of a sheet or of one entity. `sheet` is what they are cut from. Without it, the missing sheet is the problem that is reported. */
function checkSpriteClips(clips: Record<string, SpriteClip>, sheet: AssetFacts | undefined, path: string, errors: string[]): void {
  for (const [name, clip] of Object.entries(clips)) {
    // The highest number is asked about first: it stands for all of them.
    if (sheet && clip.frames.length > 0 && !sheet.hasFrame(Math.max(...clip.frames)))
      clip.frames.forEach((f, i) => {
        if (sheet.frames > 0 && f >= sheet.frames) errors.push(`${path}/${name}/frames/${i} must be between 0 and ${sheet.frames - 1}`);
      });
    for (const [i, ev] of (clip.events ?? []).entries()) {
      if (ev.frame >= clip.frames.length) errors.push(`${path}/${name}/events/${i}/frame event frame must index the clip's frames`);
    }
    checkNext(clip, (next) => Object.hasOwn(clips, next) || sheet?.hasClip(next) === true, `${path}/${name}`, errors);
  }
}

function checkNext(clip: { loop?: boolean | 'pingpong'; next?: string }, exists: (name: string) => boolean, path: string, errors: string[]): void {
  if (clip.next === undefined) return;
  if (clip.loop !== false) errors.push(`${path}/next only a clip that plays once has a next clip (set "loop" to false)`);
  else if (!exists(clip.next)) errors.push(`${path}/next clip "${clip.next}" does not exist`);
}

function checkSheet(a: Asset, path: string, errors: string[]): void {
  a.rects?.forEach((r, i) => {
    const [x, y, w, h] = r as [number, number, number, number];
    if (w < 1 || h < 1 || w > MAX_FRAME_SIDE || h > MAX_FRAME_SIDE) errors.push(`${path}/rects/${i} width and height must be between 1 and ${MAX_FRAME_SIDE}`);
    else if (x + w > MAX_GRID_EXTENT || y + h > MAX_GRID_EXTENT) errors.push(`${path}/rects/${i} rectangle extends beyond 4096x4096 pixels`);
  });
  const frames = framesOf(a);
  const checkBounds = (b: number[] | undefined, at: string) => {
    if (b && (b[2]! < 0.01 || b[3]! < 0.01)) errors.push(`${at}/bounds width and height must be at least 0.01`);
  };
  checkBounds(a.bounds, path);
  a.frameData?.forEach((f, i) => {
    const at = `${path}/frameData/${i}`;
    if (f.frame >= frames) errors.push(`${at}/frame must be between 0 and ${frames - 1}`);
    if (i > 0 && a.frameData![i - 1]!.frame >= f.frame) errors.push(`${at}/frame frames must increase`);
    checkBounds(f.bounds, at);
    if (f.clip !== undefined && !Object.hasOwn(a.clips ?? {}, f.clip)) errors.push(`${at}/clip clip "${f.clip}" does not exist`);
  });
  if (a.clips) checkSpriteClips(a.clips, new Facts(a), `${path}/clips`, errors);
  if (a.font) checkFont(a.font, frames, `${path}/font`, errors);
}

/** A font names one character for each frame, in frame order. */
function checkFont(font: { chars: string; widths?: number[] }, frames: number, path: string, errors: string[]): void {
  // By code point, as the engine counts them.
  const chars = [...font.chars];
  if (chars.length > frames) errors.push(`${path}/chars names ${chars.length} characters, but the sheet has frames for ${frames}`);
  if (new Set(chars).size < chars.length) errors.push(`${path}/chars has a character twice`);
  if (font.widths && font.widths.length !== chars.length) errors.push(`${path}/widths must have ${chars.length} items, one for each character`);
}

/** The renderer refuses larger pictures, so a project that has one could be opened but never seen. */
function checkPictures(settings: Project['settings'], errors: string[]): void {
  const check = (width: number, height: number, path: string) => {
    if (width * height > MAX_PICTURE_PIXELS) errors.push(`${path} a picture has at most ${MAX_PICTURE_PIXELS} pixels (4096 x 2160)`);
  };
  const { render2d, render3d } = settings;
  if (render2d) check(render2d.virtualWidth, render2d.virtualHeight, '/settings/render2d');
  // A side that is not given is the preset's, and those are far below the limit.
  if (typeof render3d === 'object') check(render3d.internalWidth ?? 0, render3d.internalHeight ?? 0, '/settings/render3d');
}

/** The assets by their ids; `errors` gets the ids that are there twice. */
function indexAssets(p: Project, errors: string[]): Map<string, Asset> {
  const assets = new Map<string, Asset>();
  (p.assets ?? []).forEach((a, i) => {
    if (assets.has(a.id)) errors.push(`/assets/${i}/id asset id "${a.id}" is duplicated`);
    assets.set(a.id, a);
  });
  return assets;
}

/** One asset, and that what it names of the others is there. */
function checkAsset(a: Asset, path: string, look: Lookups, errors: string[]): void {
  const g = a.grid;
  if (g) {
    const [ox, oy] = g.origin ?? [0, 0];
    const right = ox + Math.min(g.columns, g.frames) * g.cell[0];
    const bottom = oy + Math.ceil(g.frames / g.columns) * g.cell[1];
    if (right > MAX_GRID_EXTENT || bottom > MAX_GRID_EXTENT) errors.push(`${path}/grid grid extends beyond 4096x4096 pixels`);
  }
  if (a.kind === 'atlas') checkSheet(a, path, errors);
  if (a.kind === 'mesh') {
    const own = !a.source.startsWith('builtin:');
    if (own && a.shape) errors.push(`${path}/shape only built-in meshes have a shape`);
    if (!own && a.joints) errors.push(`${path}/joints only models of the project have joints`);
    if (a.moves) checkMoves(a.moves, undefined, `${path}/moves`, errors);
  } else if (a.moves) errors.push(`${path}/moves only meshes have moves`);
  if ((a.kind === 'effect') !== (a.effect !== undefined)) errors.push(`${path}/effect every effect has it, and nothing else`);
  if (a.kind === 'effect' && a.source !== 'builtin:effect') errors.push(`${path}/source must be "builtin:effect"; the effect itself is in effect`);
  for (const [name, id] of Object.entries(a.effect?.pictures ?? {}))
    if (look.asset(id)?.kind !== 'atlas') errors.push(`${path}/effect/pictures/${name} "${id}" is not an atlas of the project`);
  const over = a.detail?.texture;
  if (over === a.id) errors.push(`${path}/detail/texture must be another texture`);
  else if (over !== undefined && look.asset(over)?.kind !== 'texture') errors.push(`${path}/detail/texture "${over}" is not a texture of the project`);
  if (a.kind === 'sound') checkSound(a as unknown as SoundAsset, path, errors);
}

/** The sun has no place; a lamp has one, and only a lamp has a range. */
function checkLight(light: Obj, path: string, in2d: boolean, in3d: boolean, errors: string[]): void {
  const lamp = light.kind === 'lamp';
  if (lamp && !in2d && !in3d) errors.push(`${path} a lamp needs a Transform2D or a Transform3D`);
  const foreign = lamp ? (in3d ? ['ambient', 'ground'] : ['ambient', 'ground', 'cone', 'direction']) : ['range', 'intensity', 'cone'];
  for (const key of foreign)
    if (light[key] !== undefined) errors.push(`${path}/${key} is not a property of ${lamp ? (in3d ? 'a lamp' : 'a lamp in 2D') : 'a sun; kind "lamp" has it'}`);
  const dir = light.direction as number[] | undefined;
  if (dir && Math.hypot(...dir) <= 1e-6) errors.push(`${path}/direction must not be zero`);
}

/** The ranges of the pairs of an emitter, as the engine has them. */
const EMITTER_PAIRS: Readonly<Record<string, readonly [number, number]>> = { life: [0.02, 60], speed: [-1e5, 1e5], size: [0, 1e4], spin: [-3600, 3600] };

function checkEmitter(emitter: Obj, path: string, in2d: boolean, in3d: boolean, errors: string[]): void {
  if (!in2d && !in3d) errors.push(`${path} needs a Transform2D or a Transform3D`);
  for (const [key, [lo, hi]] of Object.entries(EMITTER_PAIRS)) {
    ((emitter[key] ?? []) as number[]).forEach((x, i) => {
      if (x < lo || x > hi) errors.push(`${path}/${key}/${i} must be between ${lo} and ${hi}`);
    });
  }
  const count = in2d ? 2 : 3;
  for (const key of ['direction', 'pull', 'area']) {
    const v = emitter[key] as number[] | undefined;
    if (v && v.length !== count) errors.push(`${path}/${key} must have exactly ${count} items`);
  }
  if (Math.hypot(...((emitter.direction ?? [1]) as number[])) <= 1e-6) errors.push(`${path}/direction must not be zero`);
  if (!in2d) for (const key of ['space', 'layer', 'order']) if (emitter[key] !== undefined) errors.push(`${path}/${key} needs a Transform2D`);
}

/** `label` names what is checked in messages, such as `scene "level-1"` or `prefab "sparkle"`. */
function checkComponents(label: string, e: Entity, path: string, look: Lookups, byId: ReadonlyMap<number, Entity>, errors: string[]): void {
  const c = e.components as Record<string, Obj | undefined>;
  const here = `${label}: entity ${e.id}`;
  const needs = (ok: boolean, what: string, dep: string) => {
    if (!ok) errors.push(`${here}: ${what} needs ${dep}`);
  };
  const ref = (o: Obj, comp: string, key: string, kind: Asset['kind'], article: string): AssetFacts | undefined => {
    const id = o[key] as string;
    const a = look.asset(id);
    if (!a) errors.push(`${path}/${comp}/${key} asset "${id}" does not exist`);
    else if (a.kind !== kind) errors.push(`${path}/${comp}/${key} asset "${id}" is not ${article} ${kind}`);
    return a?.kind === kind ? a : undefined;
  };
  const sprite = c.SpriteRenderer;
  const atlas = sprite && ref(sprite, 'SpriteRenderer', 'atlas', 'atlas', 'an');
  if (sprite && atlas && !atlas.hasFrame((sprite.frame as number | undefined) ?? 0))
    errors.push(`${path}/SpriteRenderer/frame must be between 0 and ${atlas.frames - 1}`);
  const wears = (o: Obj, comp: string, sheet: AssetFacts | undefined): void => {
    if (sheet && o.palette !== undefined && !sheet.hasPalette(o.palette as string))
      errors.push(`${path}/${comp}/palette palette "${o.palette as string}" does not exist`);
  };
  if (sprite) wears(sprite, 'SpriteRenderer', atlas);
  const animator = c.SpriteAnimator;
  if (animator) {
    const clips = (animator.clips ?? {}) as Record<string, SpriteClip>;
    const start = String(animator.clip);
    // Without a sheet the missing sheet is the problem that is reported.
    if (atlas && !Object.hasOwn(clips, start) && !atlas.hasClip(start)) errors.push(`${path}/SpriteAnimator/clip clip "${start}" does not exist`);
    checkSpriteClips(clips, atlas, `${path}/SpriteAnimator/clips`, errors);
  }
  const map = c.Tilemap2D;
  if (map) {
    const sheet = ref(map, 'Tilemap2D', 'atlas', 'atlas', 'an');
    wears(map, 'Tilemap2D', sheet);
    const seen = new Set<string>();
    ((map.chunks ?? []) as { at: number[]; tiles: number[] }[]).forEach((chunk, i) => {
      const at = `[${chunk.at.join(', ')}]`;
      if (seen.has(at)) errors.push(`${path}/Tilemap2D/chunks/${i}/at there are two chunks at ${at}`);
      seen.add(at);
      // One message for a chunk is enough: a sheet that lost frames makes hundreds of tiles wrong at once.
      if (sheet && chunk.tiles.length > 0 && !sheet.hasFrame(Math.max(...chunk.tiles)) && sheet.frames > 0)
        errors.push(`${path}/Tilemap2D/chunks/${i}/tiles/${chunk.tiles.findIndex((t) => t >= sheet.frames)} must be between -1 and ${sheet.frames - 1}`);
    });
  }
  const text = c.Text2D;
  if (text) {
    const letters = ref(text, 'Text2D', 'atlas', 'atlas', 'an');
    if (text.text !== undefined) checkText(text.text as string, `${path}/Text2D/text`, look, errors);
    if (letters && !letters.hasFont()) errors.push(`${path}/Text2D/atlas is a sheet without a font: it does not say which characters its frames show`);
  }
  const player = c.DialoguePlayer;
  if (player) checkPlayer(player, `${path}/DialoguePlayer`, look, errors);
  const script = c.Script;
  if (script) {
    ref(script, 'Script', 'script', 'script', 'a');
    const props = script.props;
    if (props !== undefined && JSON.stringify(props).length > MAX_SCRIPT_PROPS_BYTES)
      errors.push(`${path}/Script/props at most ${MAX_SCRIPT_PROPS_BYTES} bytes of JSON`);
  }
  const sound = c.SoundSource;
  if (sound) {
    checkSoundRef(sound.sound, `${path}/SoundSource/sound`, look, errors);
    for (const [event, id] of Object.entries((sound.on ?? {}) as Obj)) checkSoundRef(id, `${path}/SoundSource/on/${event}`, look, errors);
    if (typeof sound.near === 'number' && typeof sound.far === 'number' && sound.far <= sound.near)
      errors.push(`${path}/SoundSource/far must be greater than near`);
  }
  const mesh = c.MeshRenderer;
  if (mesh) {
    ref(mesh, 'MeshRenderer', 'mesh', 'mesh', 'a');
    if (mesh.texture !== undefined) ref(mesh, 'MeshRenderer', 'texture', 'texture', 'a');
    if (mesh.glow !== undefined) ref(mesh, 'MeshRenderer', 'glow', 'texture', 'a');
    const range = mesh.range as [number, number] | undefined;
    if (range && range[0] >= range[1]) errors.push(`${path}/MeshRenderer/range must be [from, to] with to greater than from`);
    if (((mesh.sway as number | undefined) ?? 0) > 0 && (((mesh.edge as number | undefined) ?? 0) > 0 || mesh.blend !== undefined))
      errors.push(`${path}/MeshRenderer/sway: what the wind moves has no edge and no blend`);
  }
  const cam2 = c.Camera2D;
  const bounds = cam2?.bounds as number[] | undefined;
  if (bounds && (bounds[2]! <= bounds[0]! || bounds[3]! <= bounds[1]!)) errors.push(`${path}/Camera2D/bounds must be [minX, minY, maxX, maxY] with max > min`);
  const cam3 = c.Camera3D;
  if (cam3 && ((cam3.far as number | undefined) ?? 100) <= ((cam3.near as number | undefined) ?? 0.1))
    errors.push(`${path}/Camera3D far must be greater than near`);
  if (c.Light) checkLight(c.Light, `${path}/Light`, c.Transform2D !== undefined, c.Transform3D !== undefined, errors);
  const emitter = c.ParticleEmitter;
  if (emitter) {
    const sheet = ref(emitter, 'ParticleEmitter', 'atlas', 'atlas', 'an');
    const frames = (emitter.frames as number | undefined) ?? 1;
    if (sheet && sheet.frames > 0 && !sheet.hasFrame(((emitter.frame as number | undefined) ?? 0) + frames - 1))
      errors.push(`${path}/ParticleEmitter/frame must leave room for ${frames} of the ${sheet.frames} frames of the atlas`);
    checkEmitter(emitter, `${path}/ParticleEmitter`, c.Transform2D !== undefined, c.Transform3D !== undefined, errors);
  }
  const rot = c.Transform3D?.rotation as number[] | undefined;
  if (rot && rot.reduce((s, x) => s + x * x, 0) <= 1e-6) errors.push(`${path}/Transform3D/rotation must be a non-zero quaternion [x, y, z, w]`);
  const anim = c.AnimationPlayer;
  if (anim) {
    const model = anim.model === undefined ? undefined : ref(anim, 'AnimationPlayer', 'model', 'mesh', 'a');
    if (model?.moved() === '') errors.push(`${path}/AnimationPlayer/model must be a model with moves`);
    if (anim.clips === undefined && anim.model === undefined) errors.push(`${path}/AnimationPlayer must have required property 'clips'`);
    const moves = (anim.clips ?? {}) as Record<string, Move>;
    checkMoves(moves, model, `${path}/AnimationPlayer/clips`, errors);
    const start = String(anim.clip);
    const kind = Object.hasOwn(moves, start) ? (moves[start]?.over === undefined ? 'body' : 'part') : model?.move(start);
    // Without the model the missing model is the problem that is reported.
    if (kind === undefined && (model || anim.model === undefined)) errors.push(`${path}/AnimationPlayer/clip clip "${start}" does not exist`);
    if (kind === 'part') errors.push(`${path}/AnimationPlayer/clip must be a clip for the whole body, and "${start}" plays over another one`);
  }
  const t2 = c.Transform2D !== undefined;
  const t3 = c.Transform3D !== undefined;
  needs(!sprite || t2, 'SpriteRenderer', 'Transform2D');
  needs(!animator || !!sprite, 'SpriteAnimator', 'SpriteRenderer');
  needs(!map || t2, 'Tilemap2D', 'Transform2D');
  needs(!text || t2, 'Text2D', 'Transform2D');
  needs(!player || t2, 'DialoguePlayer', 'Transform2D');
  needs(!c.Parallax2D || t2, 'Parallax2D', 'Transform2D');
  needs(!cam2 || t2, 'Camera2D', 'Transform2D');
  needs(!c.Collider2D || t2, 'Collider2D', 'Transform2D');
  needs(!mesh || t3, 'MeshRenderer', 'Transform3D');
  needs(!cam3 || t3, 'Camera3D', 'Transform3D');
  needs(!c.Trail || t3, 'Trail', 'Transform3D');
  needs(!c.Collider3D || t3, 'Collider3D', 'Transform3D');
  if (c.Body3D) {
    needs(t3, 'Body3D', 'Transform3D');
    needs(!c.Collider3D && !c.CharacterController3D, 'Body3D', 'an entity without a Collider3D or a CharacterController3D');
    needs(e.parent === undefined, 'Body3D', 'an entity without a parent');
  }
  needs(!anim || t2 || t3, 'AnimationPlayer', 'a transform');
  needs(!c.Bone || t3, 'Bone', 'Transform3D');
  if (c.CharacterController2D) {
    const col = c.Collider2D;
    needs(!!col && col.shape === 'rect' && col.trigger !== true, 'CharacterController2D', 'a non-trigger rect Collider2D');
    needs(e.parent === undefined, 'CharacterController2D', 'an entity without a parent');
  }
  if (c.CharacterController3D) {
    const col = c.Collider3D;
    needs(!!col && col.shape === 'box' && col.trigger !== true, 'CharacterController3D', 'a non-trigger box Collider3D');
    needs(e.parent === undefined, 'CharacterController3D', 'an entity without a parent');
  }
  const follow2 = cam2?.follow as number | undefined;
  if (follow2 !== undefined) needs(byId.get(follow2)?.components.Transform2D !== undefined, 'Camera2D.follow', 'an entity with Transform2D');
  const follow3 = cam3?.follow as number | undefined;
  if (follow3 !== undefined) needs(byId.get(follow3)?.components.Transform3D !== undefined, 'Camera3D.follow', 'an entity with Transform3D');
}

/**
 * The first object key that occurs twice in the same object of a JSON text,
 * with its offset (UTF-16 code units). `JSON.parse` silently keeps the last
 * value, while the engine rejects such files, so validation must look at the
 * text. Expects otherwise valid JSON.
 */
export function findDuplicateKey(text: string): { key: string; offset: number } | undefined {
  // One entry per open object (its keys so far) or array (null).
  const open: (Set<string> | null)[] = [];
  let expectKey = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '"') {
      let j = i + 1;
      while (j < text.length && text[j] !== '"') j += text[j] === '\\' ? 2 : 1;
      const keys = open.at(-1);
      if (expectKey && keys) {
        const key = JSON.parse(text.slice(i, j + 1)) as string;
        if (keys.has(key)) return { key, offset: i };
        keys.add(key);
        expectKey = false;
      }
      i = j;
    } else if (ch === '{') {
      open.push(new Set());
      expectKey = true;
    } else if (ch === '[') {
      open.push(null);
      expectKey = false;
    } else if (ch === '}' || ch === ']') {
      open.pop();
      expectKey = false;
    } else if (ch === ',') {
      expectKey = open.at(-1) instanceof Set;
    }
  }
  return undefined;
}

/** Validates a project file's text: JSON syntax, duplicate keys, then {@link validateProjectWith}. */
export function validateProjectTextWith(schema: SchemaCheck, text: string): string[] {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch (e) {
    return [`invalid JSON: ${(e as Error).message}`];
  }
  const dup = findDuplicateKey(text);
  if (dup) return [`invalid JSON at character ${dup.offset}: duplicate key "${dup.key}"`];
  return validateProjectWith(schema, data);
}

/**
 * The ids of the entities whose chain of parents never ends at an entity without a parent: the ones in a cycle and the ones that hang from one.
 * One pass over the entities, however long the chains are (a walk that starts again at every entity costs the square of the length of a chain,
 * and a scene may be a single chain of 10,000 entities).
 */
function inParentCycle(byId: ReadonlyMap<number, Entity>): Set<number> {
  const walked = new Map<number, 'on the walk' | 'ends' | 'cycles'>();
  const cyclic = new Set<number>();
  for (const start of byId.values()) {
    if (walked.has(start.id)) continue;
    const path: Entity[] = [];
    let verdict: 'ends' | 'cycles' = 'ends';
    for (let cur: Entity | undefined = start; cur; cur = cur.parent === undefined ? undefined : byId.get(cur.parent)) {
      const known = walked.get(cur.id);
      if (known === 'on the walk') {
        verdict = 'cycles';
        break;
      }
      if (known !== undefined) {
        verdict = known;
        break;
      }
      walked.set(cur.id, 'on the walk');
      path.push(cur);
    }
    for (const e of path) {
      walked.set(e.id, verdict);
      if (verdict === 'cycles') cyclic.add(e.id);
    }
  }
  return cyclic;
}

/** The rules about the settings, which depend on nothing else. */
function checkSettings(p: Project, errors: string[]): void {
  checkPictures(p.settings, errors);
  const actions = Object.keys(p.settings.input?.actions ?? {});
  if (actions.filter((a) => a !== 'move' && a !== 'look').length > MAX_BUTTON_ACTIONS)
    errors.push(`/settings/input/actions at most ${MAX_BUTTON_ACTIONS} button actions`);
}

function checkDeclarations(p: Project, errors: string[]): void {
  if (p.variables === undefined) return;
  if (p.schemaVersion === 1) errors.push('/variables needs schemaVersion 2');
  checkVariables(p.variables, errors);
}

function checkCinematics(p: Project, look: Lookups, errors: string[]): void {
  if (p.cinematics === undefined) return;
  const scenes = new Map(p.scenes.map((s) => [s.id, s]));
  twice(
    p.cinematics.map((c) => c.id),
    (id, i) => `/cinematics/${i}/id cinematic id "${id}" is duplicated`,
    errors,
  );
  p.cinematics.forEach((c, i) => {
    checkCinematic(c, `/cinematics/${i}`, scenes.get(c.scene), p.kind, look, errors);
  });
}

function checkNodes(p: Project, look: Lookups, errors: string[]): void {
  if (p.progress === undefined) return;
  if (p.schemaVersion === 1) errors.push('/progress needs schemaVersion 2');
  checkProgress(
    p.progress,
    look,
    (scene, name) => p.scenes.find((s) => s.id === scene)?.entities.some((e) => (e as { name?: string }).name === name) === true,
    errors,
  );
}

/** A project by its names, for the checks that look something up. */
class Index implements Lookups {
  readonly assets: Map<string, Asset>;
  readonly characters: Set<string>;
  readonly dialogues: Map<string, StoryDialogue>;
  readonly scenes: Set<string>;
  readonly cinematics: Set<string>;
  readonly nodes: Set<string>;
  /** Nothing in a project of version 1, which declares nothing. */
  readonly variables: Map<string, VariableKind> | undefined;
  private readonly passages: (d: StoryDialogue) => ReadonlySet<string>;

  constructor(p: Project, errors: string[], passages: (d: StoryDialogue) => ReadonlySet<string> = passagesOf) {
    this.assets = indexAssets(p, errors);
    const { characters, dialogues } = indexStory(p.story ?? {}, errors);
    this.characters = characters;
    this.dialogues = dialogues;
    this.scenes = new Set(p.scenes.map((s) => s.id));
    this.cinematics = new Set((p.cinematics ?? []).map((c) => c.id));
    this.nodes = new Set((p.progress ?? []).map((n) => n.id));
    if (p.schemaVersion > 1) this.variables = new Map((p.variables ?? []).flatMap((v) => (v.id === undefined ? [] : [[v.id, v.type]])));
    this.passages = passages;
  }

  asset(id: string): AssetFacts | undefined {
    const a = this.assets.get(id);
    return a && new Facts(a);
  }

  character(id: string): boolean {
    return this.characters.has(id);
  }

  scene(id: string): boolean {
    return this.scenes.has(id);
  }

  cinematic(id: string): boolean {
    return this.cinematics.has(id);
  }

  node(id: string): boolean {
    return this.nodes.has(id);
  }

  passage(dialogue: string, passage?: string): 'there' | 'no dialogue' | 'no passage' {
    const d = this.dialogues.get(dialogue);
    if (!d) return 'no dialogue';
    return passage === undefined || this.passages(d).has(passage) ? 'there' : 'no passage';
  }

  variable(name: string): VariableKind | undefined {
    return this.variables ? this.variables.get(name) : 'any';
  }

  similar(name: string): string | undefined {
    return closest(name, this.variables?.keys() ?? []);
  }
}

function checkPrefab(prefab: Prefab, path: string, look: Lookups, errors: string[]): void {
  const c = prefab.components as Record<string, Obj | undefined>;
  if (c.Camera2D?.follow !== undefined || c.Camera3D?.follow !== undefined)
    errors.push(`${path}/components a prefab's camera cannot follow an entity (entity ids belong to scenes)`);
  // A prefab is checked as a one-entity scene.
  const entity: Entity = { id: 1, components: prefab.components };
  checkComponents(`prefab "${prefab.id}"`, entity, `${path}/components`, look, new Map([[1, entity]]), errors);
}

/** One scene. `components` checks what a thing is made of: whoever remembers what was fine before leaves some out. */
/** Every mesh that bends must find its bones: below the thing that it hangs from, and not below another one that something bent hangs from. */
function checkBodies(scene: Scene, path: string, look: Lookups, byId: ReadonlyMap<number, Entity>, errors: string[]): void {
  const bodies: { at: number; figure: number; joints: string[] }[] = [];
  scene.entities.forEach((e, at) => {
    const mesh = (e.components.MeshRenderer as { mesh?: string } | undefined)?.mesh;
    const joints = mesh === undefined ? '' : (look.asset(mesh)?.joints() ?? '');
    if (joints) bodies.push({ at, figure: e.parent ?? e.id, joints: JSON.parse(joints) as string[] });
  });
  if (bodies.length === 0) return;
  const below = new Map(bodies.map((b) => [b.figure, new Set<string>()]));
  const nearest = new Map<number, number | undefined>();
  const figureOf = (e: Entity): number | undefined => {
    const way: number[] = [];
    let found: number | undefined;
    for (let at: Entity | undefined = e; at; ) {
      if (nearest.has(at.id)) {
        found = nearest.get(at.id);
        break;
      }
      way.push(at.id);
      if (at.parent === undefined) break;
      if (below.has(at.parent)) {
        found = at.parent;
        break;
      }
      at = byId.get(at.parent);
    }
    for (const id of way) nearest.set(id, found);
    return found;
  };
  for (const e of scene.entities) {
    const figure = figureOf(e);
    if (figure !== undefined) below.get(figure)?.add((e as { name?: string }).name ?? '');
  }
  for (const { at, figure, joints } of bodies) {
    const missing = joints.find((j) => !below.get(figure)?.has(j));
    if (missing !== undefined)
      errors.push(`${path}/entities/${at}/components/MeshRenderer/mesh bends with the bone "${missing}", which is not below the same figure`);
  }
}

function checkScene(
  scene: Scene,
  path: string,
  look: Lookups,
  components: (e: Entity, path: string, byId: ReadonlyMap<number, Entity>) => void,
  errors: string[],
): void {
  const env = scene.environment;
  if (env && (env.fogFar ?? 40) <= (env.fogNear ?? 10)) errors.push(`${path}/environment fogFar must be greater than fogNear`);
  const nav = scene.navigation;
  if (nav) {
    const [x0 = 0, z0 = 0, x1 = 1, z1 = 1] = nav.area ?? [];
    if (x1 <= x0 || z1 <= z0) errors.push(`${path}/navigation/area must be [x, z, x, z], the smaller corner first`);
    const corners = nav.vertices.length / 3;
    if (!Number.isInteger(corners)) errors.push(`${path}/navigation/vertices must hold three numbers for each corner`);
    const wrong = nav.polygons.findIndex((p) => p.some((v) => v >= corners));
    if (wrong >= 0) errors.push(`${path}/navigation/polygons/${wrong} names a corner that is not there`);
  }
  checkSoundRef(scene.sound?.music, `${path}/sound/music`, look, errors);
  checkSoundRef(scene.sound?.ambience, `${path}/sound/ambience`, look, errors);
  const byId = new Map<number, Entity>();
  let parents = false;
  for (const e of scene.entities) {
    if (byId.has(e.id)) errors.push(`scene "${scene.id}": entity id ${e.id} is duplicated`);
    byId.set(e.id, e);
    parents ||= e.parent !== undefined;
  }
  const cyclic = parents ? inParentCycle(byId) : new Set<number>();
  scene.entities.forEach((e, ei) => {
    components(e, `${path}/entities/${ei}/components`, byId);
    if (e.parent === undefined) return;
    const parent = byId.get(e.parent);
    if (!parent) {
      errors.push(`scene "${scene.id}": entity ${e.id} has missing parent ${e.parent}`);
      return;
    }
    const c = e.components;
    const pc = parent.components;
    if ((c.Transform2D !== undefined && pc.Transform2D === undefined) || (c.Transform3D !== undefined && pc.Transform3D === undefined))
      errors.push(`scene "${scene.id}": entity ${e.id} and its parent ${e.parent} must use the same transform kind`);
    if (cyclic.has(e.id)) errors.push(`scene "${scene.id}": entity ${e.id} is part of a parent cycle`);
  });
  if (cyclic.size === 0) checkBodies(scene, path, look, byId, errors);
}

/** A language: its texts show variables that there are, and its voices are sounds. Which text is gone, and which has none, is no mistake: it is work to do. */
function checkTranslation(t: Translation, path: string, look: Lookups, errors: string[]): void {
  for (const [key, line] of Object.entries(t.lines)) {
    // What is in brackets in a text of a script may also be a value that the script gives.
    if (line.text !== undefined && !key.startsWith('@text/')) checkText(line.text, `${path}/lines/${key}/text`, look, errors);
    checkSoundRef(line.voice, `${path}/lines/${key}/voice`, look, errors);
  }
}

/** Every language once, the one of the project included. */
function checkLanguages(p: Project, errors: string[]): void {
  const seen = new Set(p.language === undefined ? [] : [p.language]);
  p.translations?.forEach(({ id }, i) => {
    if (seen.has(id)) errors.push(`/translations/${i}/id ${id === p.language ? `the project itself is in "${id}"` : `the language "${id}" is there twice`}`);
    seen.add(id);
  });
}

/** The checks between the parts of a list: every id once. */
function twice(ids: readonly string[], say: (id: string, i: number) => string, errors: string[]): void {
  const seen = new Set<string>();
  ids.forEach((id, i) => {
    if (seen.has(id)) errors.push(say(id, i));
    seen.add(id);
  });
}

/** The newest version of the project format; the engine reads it and the ones before it. */
export const SCHEMA_VERSION = 2;

/** What is said about a project of a format that this program does not know yet. */
export const madeByNewer = (version: number): string =>
  `is ${version}: the project was made by a newer version of retro32 than this one, which reads versions 1 to ${SCHEMA_VERSION}`;

export function validateProjectWith(schema: SchemaCheck, data: unknown): string[] {
  if (isDeeperThan((data as { story?: unknown } | null)?.story, MAX_STORY_DEPTH)) return ['/story is nested too deeply'];
  const version = (data as { schemaVersion?: unknown } | null)?.schemaVersion;
  if (typeof version === 'number' && version > SCHEMA_VERSION) return [`/schemaVersion ${madeByNewer(version)}`];
  const schemaErrors = schema(data);
  if (schemaErrors) return schemaErrors;
  const p = data as Project;
  const errors: string[] = [];
  checkNumbers(data, '', errors);
  checkSettings(p, errors);
  checkDeclarations(p, errors);
  const look = new Index(p, errors);
  p.assets?.forEach((a, i) => {
    checkAsset(a, `/assets/${i}`, look, errors);
  });
  p.story?.characters?.forEach((c, i) => {
    checkCharacter(c, `/story/characters/${i}`, look, errors);
  });
  const story = new DialogueChecker(look, errors);
  p.story?.dialogues?.forEach((d, i) => {
    story.check(d, `/story/dialogues/${i}`);
  });
  if (p.schemaVersion === 1 && story.sets.size > MAX_VARIABLES) errors.push(tooManyVariables(story.sets.size));
  const prefabs = p.prefabs ?? [];
  twice(
    prefabs.map((f) => f.id),
    (id, i) => `/prefabs/${i}/id prefab id "${id}" is duplicated`,
    errors,
  );
  prefabs.forEach((prefab, i) => {
    checkPrefab(prefab, `/prefabs/${i}`, look, errors);
  });
  twice(
    p.scenes.map((s) => s.id),
    (id) => `scene id "${id}" is duplicated`,
    errors,
  );
  p.scenes.forEach((scene, si) => {
    checkScene(scene, `/scenes/${si}`, look, (e, path, byId) => checkComponents(`scene "${scene.id}"`, e, path, look, byId, errors), errors);
  });
  checkCinematics(p, look, errors);
  checkNodes(p, look, errors);
  checkLanguages(p, errors);
  p.translations?.forEach((t, i) => {
    checkTranslation(t, `/translations/${i}`, look, errors);
  });
  if (!look.scenes.has(p.entryScene)) errors.push(`entryScene "${p.entryScene}" does not exist`);
  return errors;
}

const tooManyVariables = (n: number): string => `/story sets ${n} variables, but a game has at most ${MAX_VARIABLES}`;

/** The most items that the schema allows in the lists that a project grows in. A test holds them against the schema. */
export const LIST_LIMITS = {
  scenes: 256,
  entities: 10_000,
  assets: 4096,
  prefabs: 64,
  characters: 64,
  dialogues: 256,
  cinematics: 64,
  translations: 32,
} as const;

/** What a part asked about the rest of the project, and what the answer was. The part is still fine when every answer is the same. */
type Answers = Map<string, { ask: (look: Lookups) => unknown; answer: unknown }>;

/** Lets a check look things up, and remembers what it asked. */
class Noting implements Lookups {
  readonly answers: Answers = new Map();
  private readonly look: Lookups;

  constructor(look: Lookups) {
    this.look = look;
  }

  private note<T>(key: string, ask: (look: Lookups) => T): T {
    const answer = ask(this.look);
    this.answers.set(key, { ask, answer });
    return answer;
  }

  asset(id: string): AssetFacts | undefined {
    const kind = this.note(`asset ${id}`, (l) => l.asset(id)?.kind);
    if (kind === undefined) return undefined;
    return {
      kind,
      // For messages only, and with a message there is nothing to remember.
      frames: this.look.asset(id)?.frames ?? 0,
      hasFrame: (n) => this.note(`frame ${id}/${n}`, (l) => l.asset(id)?.hasFrame(n) === true),
      hasClip: (name) => this.note(`clip ${id}/${name}`, (l) => l.asset(id)?.hasClip(name) === true),
      hasPalette: (name) => this.note(`palette ${id}/${name}`, (l) => l.asset(id)?.hasPalette(name) === true),
      joints: () => this.note(`joints ${id}`, (l) => l.asset(id)?.joints() ?? ''),
      move: (name) => this.note(`move ${id}/${name}`, (l) => l.asset(id)?.move(name)),
      moved: () => this.note(`moved ${id}`, (l) => l.asset(id)?.moved() ?? ''),
      hasFont: () => this.note(`font ${id}`, (l) => l.asset(id)?.hasFont() === true),
    };
  }

  character(id: string): boolean {
    return this.note(`character ${id}`, (l) => l.character(id));
  }

  scene(id: string): boolean {
    return this.note(`scene ${id}`, (l) => l.scene(id));
  }

  cinematic(id: string): boolean {
    return this.note(`cinematic ${id}`, (l) => l.cinematic(id));
  }

  node(id: string): boolean {
    return this.note(`node ${id}`, (l) => l.node(id));
  }

  passage(dialogue: string, passage?: string): 'there' | 'no dialogue' | 'no passage' {
    return this.note(`passage ${dialogue}/${passage ?? ''}`, (l) => l.passage(dialogue, passage));
  }

  variable(name: string): VariableKind | undefined {
    return this.note(`variable ${name}`, (l) => l.variable(name));
  }

  similar(name: string): string | undefined {
    return this.look.similar(name);
  }
}

/** Whether everything that was asked would be answered the same way now. */
function sameAnswers(answers: Answers, look: Lookups): boolean {
  for (const { ask, answer } of answers.values()) if (ask(look) !== answer) return false;
  return true;
}

/**
 * The rules, for somebody who checks the same project again and again while it is worked on.
 *
 * `validate` checks everything. `recheck` gives the same answer, but looks only at what is new: a part (an entity, an asset, a dialogue, a
 * prefab, a scene) that is the very object that was fine before, and is frozen, so that it cannot have changed, is not read again; only what
 * it asked about the rest of the project is asked again. The schema is not taken apart for this: the project is, by leaving the known parts
 * out of its lists, which gives a small project that is valid exactly when the large one is. When anything is wrong, everything is checked,
 * so that the messages are those of `validate`.
 */
export class ProjectRules {
  private readonly schema: SchemaCheck;
  /** Parts that the schema accepts and whose numbers fit. */
  private readonly formed = new WeakSet<object>();
  /** Parts that were fine, with what they depend on. */
  private readonly fine = new WeakMap<object, Answers>();
  private readonly passages = new WeakMap<object, ReadonlySet<string>>();
  private readonly sets = new WeakMap<object, ReadonlySet<string>>();
  private readonly lines = new WeakMap<object, readonly string[]>();

  constructor(schema: SchemaCheck) {
    this.schema = schema;
  }

  readonly validate = (data: unknown): string[] => validateProjectWith(this.schema, data);

  readonly recheck = (data: unknown): string[] => (this.isFine(data) ? [] : this.validate(data));

  private isFine(data: unknown): boolean {
    const parts = this.newParts(data);
    if (!parts) return false;
    const errors: string[] = [];
    if (isDeeperThan((parts.reduced as { story?: unknown }).story, MAX_STORY_DEPTH) || this.schema(parts.reduced)) return false;
    checkNumbers(parts.reduced, '', errors);
    if (errors.length > 0 || !this.rulesHold(data as Project)) return false;
    for (const part of parts.fresh) if (Object.isFrozen(part)) this.formed.add(part);
    return true;
  }

  /** The project without the parts that are known to be well formed, and the parts that are not known. Nothing when it is no project at all or a list is too long. */
  private newParts(data: unknown): { reduced: Obj; fresh: object[] } | undefined {
    const isObj = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);
    if (!isObj(data)) return undefined;
    const fresh: object[] = [];
    let fits = true;
    const unknown = (list: unknown, name: keyof typeof LIST_LIMITS): unknown => {
      if (!Array.isArray(list)) return list;
      if (list.length > LIST_LIMITS[name]) fits = false;
      const left = list.filter((x) => !(isObj(x) && this.formed.has(x)));
      for (const x of left) if (isObj(x)) fresh.push(x);
      return left;
    };
    const { scenes, assets, prefabs, story, cinematics, translations } = data;
    const reduced: Obj = { ...data };
    if (Array.isArray(scenes)) {
      const left = (unknown(scenes, 'scenes') as unknown[]).map((s) => (isObj(s) && 'entities' in s ? { ...s, entities: unknown(s.entities, 'entities') } : s));
      // A project has at least one scene, also one that is known.
      reduced.scenes = left.length > 0 || scenes.length === 0 ? left : [{ ...(scenes[0] as Obj), entities: [] }];
    }
    if (assets !== undefined) reduced.assets = unknown(assets, 'assets');
    if (prefabs !== undefined) reduced.prefabs = unknown(prefabs, 'prefabs');
    if (cinematics !== undefined) reduced.cinematics = unknown(cinematics, 'cinematics');
    if (translations !== undefined) reduced.translations = unknown(translations, 'translations');
    if (isObj(story))
      reduced.story = {
        ...story,
        ...('characters' in story ? { characters: unknown(story.characters, 'characters') } : {}),
        ...('dialogues' in story ? { dialogues: unknown(story.dialogues, 'dialogues') } : {}),
      };
    return fits ? { reduced, fresh } : undefined;
  }

  /** Whether the rules between the parts hold. */
  private rulesHold(p: Project): boolean {
    const errors: string[] = [];
    checkSettings(p, errors);
    checkDeclarations(p, errors);
    const look = new Index(p, errors, (d) => this.remember(this.passages, d, () => passagesOf(d)));
    if (errors.length > 0) return false;
    const holds = (part: object, check: (look: Noting) => void): boolean => {
      const before = this.fine.get(part);
      if (before && sameAnswers(before, look)) return true;
      const noting = new Noting(look);
      check(noting);
      if (errors.length > 0) return false;
      if (Object.isFrozen(part)) this.fine.set(part, noting.answers);
      return true;
    };
    for (const a of p.assets ?? []) if (!holds(a, (l) => checkAsset(a, '', l, errors))) return false;
    for (const c of p.story?.characters ?? []) if (!holds(c, (l) => checkCharacter(c, '', l, errors))) return false;
    const sets = new Set<string>();
    const lines = new Set<string>();
    let lineCount = 0;
    for (const d of p.story?.dialogues ?? []) {
      const fine = holds(d, (l) => {
        const checker = new DialogueChecker(l, errors);
        checker.check(d, '');
        this.sets.set(d, checker.sets);
        this.lines.set(d, [...checker.lines.keys()]);
      });
      if (!fine) return false;
      for (const name of this.sets.get(d) ?? []) sets.add(name);
      for (const id of this.lines.get(d) ?? []) lines.add(id);
      lineCount += this.lines.get(d)?.length ?? 0;
    }
    if ((p.schemaVersion === 1 && sets.size > MAX_VARIABLES) || lines.size < lineCount) return false;
    twice(
      (p.prefabs ?? []).map((f) => f.id),
      (id) => id,
      errors,
    );
    twice(
      p.scenes.map((s) => s.id),
      (id) => id,
      errors,
    );
    if (errors.length > 0) return false;
    for (const f of p.prefabs ?? []) if (!holds(f, (l) => checkPrefab(f, '', l, errors))) return false;
    for (const scene of p.scenes) {
      const fine = holds(scene, (l) => {
        checkScene(
          scene,
          '',
          l,
          (e, _, byId) => {
            const c = e.components as Record<string, Obj | undefined>;
            // Whom a camera follows is a matter of the scene, which the things in it do not answer for.
            const follows = c.Camera2D?.follow !== undefined || c.Camera3D?.follow !== undefined;
            const before = follows ? undefined : this.fine.get(e);
            if (!before || !sameAnswers(before, look)) {
              const own = new Noting(look);
              checkComponents('', e, '', own, byId, errors);
              if (errors.length === 0 && !follows && Object.isFrozen(e)) this.fine.set(e, own.answers);
              for (const [key, x] of own.answers) l.answers.set(key, x);
            } else for (const [key, x] of before) l.answers.set(key, x);
          },
          errors,
        );
      });
      if (!fine) return false;
    }
    // There are few of them, and what they ask of their scenes is most of the work.
    checkCinematics(p, look, errors);
    checkNodes(p, look, errors);
    checkLanguages(p, errors);
    for (const t of p.translations ?? []) if (!holds(t, (l) => checkTranslation(t, '', l, errors))) return false;
    return errors.length === 0 && look.scenes.has(p.entryScene);
  }

  private remember<T>(where: WeakMap<object, T>, key: object, make: () => T): T {
    const known = where.get(key);
    if (known !== undefined) return known;
    const made = make();
    if (Object.isFrozen(key)) where.set(key, made);
    return made;
  }
}
