/**
 * Cinematics: scenes that play by themselves. Their types, and the checks that the JSON Schema cannot express. The same rules are in the
 * engine's loader (`core/crates/engine/src/project/cinematics.rs`); the fixtures run both.
 *
 * All times are seconds. Those of tracks, shots and items count from the beginning of the cinematic, those of a shot's keys from the shot.
 */
import { type AssetFacts, checkPut, checkSoundRef, checkText, type Lookups, type StoryValue } from './story.ts';

export type Interpolation = 'smooth' | 'linear' | 'step';

export interface CameraKey {
  time: number;
  /** 2D: what is in the middle of the picture, how large it is, and how far the picture is turned. */
  centre?: number[];
  zoom?: number;
  rotation?: number;
  /** 3D: where the camera is, what it looks at, its angle of view in degrees, and how far it leans to one side. */
  eye?: number[];
  target?: number[];
  fovY?: number;
  roll?: number;
}

export interface Shot {
  time: number;
  name?: string;
  /** Seconds in which the picture goes over from the shot before; without it, a cut. */
  blend?: number;
  /** The places in the keys are seen from this thing. */
  follow?: number;
  shake?: { strength: number; speed?: number };
  interpolation?: Interpolation;
  keys: CameraKey[];
}

export interface MoveKey {
  time: number;
  position?: number[];
  /** An angle in 2D; the turns about x, y and z in 3D. In radians. */
  rotation?: number | number[];
  scale?: number[];
}

export interface ClipItem {
  time: number;
  clip: string;
  speed?: number;
  blend?: number;
}

export interface TextItem {
  /** A name that the line keeps while its words change. */
  id?: string;
  time: number;
  seconds: number;
  who?: string;
  text: string;
}

export interface SoundItem {
  time: number;
  /** Left out only for music and ambience: then there is silence. */
  sound?: string;
  as?: 'sound' | 'music' | 'ambience';
  volume?: number;
  fade?: number;
  entity?: number;
}

export interface ShowItem {
  time: number;
  visible: boolean;
}

/** The numbers and the colours of the look that a track can change. */
export const LOOK_NUMBERS = { glow: 4, grain: 1, vignette: 1, fade: 1, fogNear: 1e5, fogFar: 1e5 } as const;
export const LOOK_COLORS = ['fadeColor', 'clearColor', 'fogColor', 'light', 'sun', 'ambient', 'ground'] as const;
export type LookKey = { time: number } & Partial<Record<keyof typeof LOOK_NUMBERS, number>> & Partial<Record<(typeof LOOK_COLORS)[number], string>>;

export type EventItem =
  | { time: number; type: 'event'; name: string }
  | { time: number; type: 'set'; var: string; value: StoryValue }
  | { time: number; type: 'add'; var: string; value: number };

interface TrackBase {
  id: string;
  name?: string;
}

export type CameraTrack = TrackBase & { type: 'camera'; view?: '2d' | '3d'; back?: number; shots: Shot[] };
export type MoveTrack = TrackBase & { type: 'move'; entity: number; interpolation?: Interpolation; keys: MoveKey[] };
export type ClipTrack = TrackBase & { type: 'clip'; entity: number; items: ClipItem[] };
export type TextTrack = TrackBase & { type: 'text'; entity: number; speaker?: number; items: TextItem[] };
export type SoundTrack = TrackBase & { type: 'sound'; items: SoundItem[] };
export type ShowTrack = TrackBase & { type: 'show'; entity: number; items: ShowItem[] };
export type LookTrack = TrackBase & { type: 'look'; interpolation?: Interpolation; keys: LookKey[] };
export type EventTrack = TrackBase & { type: 'event'; items: EventItem[] };
export type Track = CameraTrack | MoveTrack | ClipTrack | TextTrack | SoundTrack | ShowTrack | LookTrack | EventTrack;

export const TRACK_TYPES = ['camera', 'move', 'clip', 'text', 'sound', 'show', 'look', 'event'] as const satisfies readonly Track['type'][];

export interface Cinematic {
  id: string;
  name?: string;
  scene: string;
  seconds: number;
  /** Plays when the game comes into the scene. */
  opens?: boolean;
  /** A variable that is set at the end; the cinematic does not open the scene again after that. */
  once?: string;
  skippable?: boolean;
  /** Something that is only seen after the first press. */
  skipHint?: number;
  /** What the game shows on the screen stays there. */
  hud?: boolean;
  bars?: number;
  next?: { scene: string; at?: string };
  markers?: { time: number; name: string }[];
  tracks: Track[];
}

export const MAX_CINEMATICS = 64;
export const MAX_TRACKS = 32;
export const MAX_TRACK_ITEMS = 500;
export const MAX_CINEMATIC_SECONDS = 600;

type Components = Readonly<Record<string, unknown>>;
export interface CinematicScene {
  id: string;
  entities: readonly { id: number; components: Components }[];
}

/** The clips that an entity can play: those of its movements and of its model's, or those of its pictures. */
export function clipsOf(components: Components, look: Pick<Lookups, 'asset'>): { has(name: string): boolean; own: string[]; sheet: string | undefined } {
  const player = components.AnimationPlayer as { clips?: object; model?: string } | undefined;
  if (player) {
    const model = player.model === undefined ? undefined : look.asset(player.model);
    return {
      has: (name) => Object.hasOwn(player.clips ?? {}, name) || model?.move(name) !== undefined,
      own: Object.keys(player.clips ?? {}),
      sheet: undefined,
    };
  }
  const animator = components.SpriteAnimator as { clips?: object } | undefined;
  const atlas = (components.SpriteRenderer as { atlas?: string } | undefined)?.atlas;
  if (!animator) return { has: () => false, own: [], sheet: undefined };
  const sheet: AssetFacts | undefined = atlas === undefined ? undefined : look.asset(atlas);
  return { has: (name) => Object.hasOwn(animator.clips ?? {}, name) || sheet?.hasClip(name) === true, own: Object.keys(animator.clips ?? {}), sheet: atlas };
}

const PLACES_2D = ['centre', 'zoom', 'rotation'] as const;
const PLACES_3D = ['eye', 'target', 'fovY', 'roll'] as const;

class Checker {
  private readonly c: Cinematic;
  private readonly look: Lookups;
  private readonly errors: string[];
  private readonly scene: CinematicScene;
  private readonly things: ReadonlyMap<number, Components>;
  private readonly kind: string;
  private readonly views = new Set<string>();

  constructor(c: Cinematic, scene: CinematicScene, kind: string, look: Lookups, errors: string[]) {
    this.c = c;
    this.scene = scene;
    this.kind = kind;
    this.look = look;
    this.errors = errors;
    this.things = new Map(scene.entities.map((e) => [e.id, e.components]));
  }

  thing(id: number, path: string): Components | undefined {
    const c = this.things.get(id);
    if (!c) this.errors.push(`${path} entity ${id} is not in scene "${this.scene.id}"`);
    return c;
  }

  /** Every item is later than the one before it, and within the cinematic. */
  private times(items: readonly { time: number }[], path: string, together = false): void {
    items.forEach(({ time }, i) => {
      const before = items[i - 1]?.time;
      if (time > this.c.seconds) this.errors.push(`${path}/${i}/time must be between 0 and ${this.c.seconds}`);
      if (before === undefined) return;
      if (together ? time < before : time <= before)
        this.errors.push(`${path}/${i}/time ${together ? 'must not be earlier than the one before it' : 'must be later than the one before it'}`);
    });
  }

  private text(id: number, path: string): void {
    const c = this.thing(id, path);
    if (c && c.Text2D === undefined) this.errors.push(`${path} must be an entity with Text2D`);
  }

  track(t: Track, path: string): void {
    if (t.type === 'camera') this.camera(t, path);
    else if (t.type === 'move') this.movement(t, path);
    else if (t.type === 'clip') this.clips(t, path);
    else if (t.type === 'text') this.words(t, path);
    else if (t.type === 'sound') this.sounds(t, path);
    else if (t.type === 'look') this.times(t.keys, `${path}/keys`);
    else this.times(t.items, `${path}/items`, t.type === 'event');
    if (t.type === 'show') this.thing(t.entity, `${path}/entity`);
    if (t.type === 'event')
      t.items.forEach((item, i) => {
        if (item.type !== 'event') checkPut(item, `${path}/items/${i}`, this.look, this.errors);
      });
  }

  private camera(t: CameraTrack, path: string): void {
    const view = t.view ?? (this.kind === '2d' ? '2d' : '3d');
    if (this.kind !== 'hybrid' && this.kind !== view) this.errors.push(`${path}/view the project has no such view`);
    if (this.views.has(view)) this.errors.push(`${path} is the second camera track for the same view`);
    this.views.add(view);
    this.times(t.shots, `${path}/shots`);
    const [must, foreign] = view === '2d' ? [['centre'], PLACES_3D] : [['eye', 'target'], PLACES_2D];
    t.shots.forEach((shot, i) => {
      const at = `${path}/shots/${i}`;
      const followed = shot.follow === undefined ? undefined : this.thing(shot.follow, `${at}/follow`);
      if (followed && followed[view === '2d' ? 'Transform2D' : 'Transform3D'] === undefined)
        this.errors.push(`${at}/follow must be an entity with a place in this view`);
      this.times(shot.keys, `${at}/keys`);
      shot.keys.forEach((key, k) => {
        const here = key as unknown as Components;
        for (const name of foreign)
          if (here[name] !== undefined) this.errors.push(`${at}/keys/${k} unknown property "${name}" in the ${view.toUpperCase()} view`);
        if (k === 0) for (const name of must) if (here[name] === undefined) this.errors.push(`${at}/keys/0 must have required property '${name}'`);
      });
    });
  }

  private movement(t: MoveTrack, path: string): void {
    const c = this.thing(t.entity, `${path}/entity`);
    const deep = c?.Transform3D !== undefined;
    if (c && !deep && c.Transform2D === undefined) this.errors.push(`${path}/entity must be an entity with a transform`);
    this.times(t.keys, `${path}/keys`);
    if (!c) return;
    const count = deep ? 3 : 2;
    t.keys.forEach((key, i) => {
      for (const name of ['position', 'scale'] as const)
        if (key[name] && key[name].length !== count) this.errors.push(`${path}/keys/${i}/${name} must have exactly ${count} items`);
      if (key.rotation !== undefined && Array.isArray(key.rotation) !== deep)
        this.errors.push(`${path}/keys/${i}/rotation must be ${deep ? 'the three angles about x, y and z' : 'one angle'}`);
    });
  }

  private clips(t: ClipTrack, path: string): void {
    const c = this.thing(t.entity, `${path}/entity`);
    this.times(t.items, `${path}/items`);
    if (!c) return;
    const clips = clipsOf(c, this.look);
    t.items.forEach((item, i) => {
      if (!clips.has(item.clip)) this.errors.push(`${path}/items/${i}/clip entity ${t.entity} has no clip "${item.clip}"`);
    });
  }

  private words(t: TextTrack, path: string): void {
    this.text(t.entity, `${path}/entity`);
    if (t.speaker !== undefined) this.text(t.speaker, `${path}/speaker`);
    this.times(t.items, `${path}/items`);
    const ids = new Set<string>();
    t.items.forEach((item, i) => {
      const at = `${path}/items/${i}`;
      if (item.id !== undefined && ids.has(item.id)) this.errors.push(`${at}/id line id "${item.id}" is duplicated`);
      if (item.id !== undefined) ids.add(item.id);
      const before = t.items[i - 1];
      // The engine counts in 32 bits, so a line may begin a hair before the last one ends.
      if (before && item.time > before.time && item.time < before.time + before.seconds - 1e-4)
        this.errors.push(`${at}/time must not begin before the one before it ends`);
      checkText(item.text, `${at}/text`, this.look, this.errors);
      if (item.who !== undefined && !this.look.character(item.who)) this.errors.push(`${at}/who character "${item.who}" does not exist`);
    });
  }

  private sounds(t: SoundTrack, path: string): void {
    this.times(t.items, `${path}/items`);
    t.items.forEach((item, i) => {
      const at = `${path}/items/${i}`;
      if (item.sound === undefined && (item.as ?? 'sound') === 'sound') this.errors.push(`${at} must have required property 'sound'`);
      checkSoundRef(item.sound, `${at}/sound`, this.look, this.errors);
      if (item.entity !== undefined) this.thing(item.entity, `${at}/entity`);
    });
  }
}

/** One cinematic. `scene` is the one that it names, if that is there. */
export function checkCinematic(c: Cinematic, path: string, scene: CinematicScene | undefined, kind: string, look: Lookups, errors: string[]): void {
  if (c.once !== undefined) {
    const holds = look.variable(c.once);
    if (holds === undefined) errors.push(`${path}/once variable "${c.once}" is not declared`);
    else if (holds !== 'any' && holds !== 'bool') errors.push(`${path}/once must be a variable that is true or false`);
  }
  if (c.next && !look.scene(c.next.scene)) errors.push(`${path}/next/scene scene "${c.next.scene}" does not exist`);
  c.markers?.forEach((m, i) => {
    if (m.time > c.seconds) errors.push(`${path}/markers/${i}/time must be between 0 and ${c.seconds}`);
  });
  const ids = new Set<string>();
  c.tracks.forEach((t, i) => {
    if (ids.has(t.id)) errors.push(`${path}/tracks/${i}/id track id "${t.id}" is duplicated`);
    ids.add(t.id);
  });
  if (!scene) {
    errors.push(`${path}/scene scene "${c.scene}" does not exist`);
    return;
  }
  const checker = new Checker(c, scene, kind, look, errors);
  if (c.skipHint !== undefined) checker.thing(c.skipHint, `${path}/skipHint`);
  c.tracks.forEach((t, i) => {
    checker.track(t, `${path}/tracks/${i}`);
  });
}

/** Every item, key and shot of a track: they all have a time. */
export const itemsOf = (t: Track): readonly { time: number }[] => (t.type === 'camera' ? t.shots : 'keys' in t ? t.keys : t.items);

/** The entities that a cinematic names. */
export function* entitiesIn(c: Cinematic): Generator<number> {
  if (c.skipHint !== undefined) yield c.skipHint;
  for (const t of c.tracks) {
    if ('entity' in t) yield t.entity;
    if (t.type === 'text' && t.speaker !== undefined) yield t.speaker;
    if (t.type === 'camera') for (const s of t.shots) if (s.follow !== undefined) yield s.follow;
    if (t.type === 'sound') for (const s of t.items) if (s.entity !== undefined) yield s.entity;
  }
}
