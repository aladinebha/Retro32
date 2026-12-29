/**
 * The script host: implements the `retro32` module for gameplay scripts and
 * runs their behaviors in step with the core.
 *
 * It runs inside the Worker, next to the WebAssembly core, so every script
 * call is a direct, synchronous call into the core: no message round trips,
 * no stale snapshots, and the same order of effects on every run. Scripts
 * only ever see the objects built here (`Behavior`, `world`, `input`, ...);
 * the core bridge, the property table and the behavior registry stay in
 * closures and `#private` fields that script code cannot reach.
 *
 * One fixed step with scripts is: `stepBegin` in the core, trigger and
 * animation events delivered to behaviors in the order the core reports
 * them, `onUpdate` for every behavior by entity id, `stepEnd` in the core.
 * An exception or a limit violation stops the step and is reported with the
 * script file, line and column.
 */
import type { Device, StepInput } from '@retro32/runtime';
import { MATH_OPS, SET_ERRORS, TILE_NO_MAP } from '@retro32/runtime/engine';
import { sameHeard, splitSounds } from '@retro32/runtime/sound-list';
import type * as R32 from 'retro32';
import { type Bodies, vector } from './bodies.ts';
import { channels, type Effects } from './effects.ts';
import { type Diagnostic, ScriptApiError, ScriptFailure, ScriptLimitError } from './errors.ts';
import type { EventRecord } from './inspect.ts';
import { LIMITS, type Limits, PACE } from './limits.ts';
import { parseStack, type SourceMap } from './sourcemap.ts';

/** The part of the core a script host needs. `GameCore` provides it. */
export interface CoreBridge {
  readonly tick: number;
  stepBegin(input: StepInput): void;
  stepEnd(): boolean;
  scriptCall(request: string): string;
  scriptAlive(entity: number): boolean;
  scriptGet(entity: number, prop: number): number;
  scriptSet(entity: number, prop: number, value: number): number;
  scriptTile(entity: number, column: number, row: number): number;
  scriptSetTile(entity: number, column: number, row: number, tile: number): number;
  scriptMath(op: number, a?: number, b?: number): number;
  sounds(): Float64Array | undefined;
}

/** Events kept for inspection. */
const MAX_EVENT_LOG = 1000;

export type LogLevel = 'info' | 'warn' | 'error';

export interface HostOptions {
  log(level: LogLevel, text: string): void;
  /** Monotonic milliseconds. Captured before scripts load, because scripts cannot read a clock. */
  now(): number;
  limits?: Partial<Limits>;
}

type Callback =
  | 'onStart'
  | 'onUpdate'
  | 'onTriggerEnter'
  | 'onTriggerExit'
  | 'onAnimationEvent'
  | 'onSpriteFinished'
  | 'onAnimationFinished'
  | 'onDialogueEvent'
  | 'onDialogueEnd'
  | 'onCinematicEvent'
  | 'onCinematicEnd'
  | 'onDestroy';

/** A script class as exported by a compiled script module. */
export type BehaviorClass = new () => R32.Behavior;

interface BehaviorRec {
  id: number;
  script: string;
  inst: R32.Behavior;
  live: boolean;
}

/** Which prop of the core's table each field of a component accessor reads (the first one decides if the component exists). */
const ACCESSORS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  transform2D: {
    x: 'transform2d.position.x',
    y: 'transform2d.position.y',
    rotation: 'transform2d.rotation',
    scaleX: 'transform2d.scale.x',
    scaleY: 'transform2d.scale.y',
    worldX: 'world2d.position.x',
    worldY: 'world2d.position.y',
    worldRotation: 'world2d.rotation',
  },
  transform3D: {
    x: 'transform3d.position.x',
    y: 'transform3d.position.y',
    z: 'transform3d.position.z',
    yaw: 'transform3d.yaw',
    scaleX: 'transform3d.scale.x',
    scaleY: 'transform3d.scale.y',
    scaleZ: 'transform3d.scale.z',
    worldX: 'world3d.position.x',
    worldY: 'world3d.position.y',
    worldZ: 'world3d.position.z',
  },
  sprite: {
    frame: 'sprite.frame',
    layer: 'sprite.layer',
    order: 'sprite.order',
    tint: 'sprite.tint',
    flipX: 'sprite.flipX',
    flipY: 'sprite.flipY',
    visible: 'sprite.visible',
  },
  tilemap2D: {
    cellWidth: 'tilemap2d.cell.x',
    cellHeight: 'tilemap2d.cell.y',
    visible: 'tilemap2d.visible',
    solid: 'tilemap2d.solid',
    tint: 'tilemap2d.tint',
  },
  parallax2D: {
    factorX: 'parallax2d.factor.x',
    factorY: 'parallax2d.factor.y',
    scrollX: 'parallax2d.scroll.x',
    scrollY: 'parallax2d.scroll.y',
  },
  text2D: {
    layer: 'text2d.layer',
    order: 'text2d.order',
    tint: 'text2d.tint',
    shadow: 'text2d.shadow',
    visible: 'text2d.visible',
    speed: 'text2d.speed',
    width: 'text2d.width',
  },
  dialogue: { playing: 'dialogue.playing', freeze: 'dialogue.freeze' },
  sound: { playing: 'sound.playing', volume: 'sound.volume', pitch: 'sound.pitch' },
  animation: { playing: 'animation.playing', time: 'animation.time', speed: 'animation.speed', blend: 'animation.blend' },
  mesh: { tint: 'mesh.tint', visible: 'mesh.visible', glowStrength: 'mesh.glowStrength' },
  controller2D: {
    enabled: 'controller2d.enabled',
    velocityX: 'controller2d.velocity.x',
    velocityY: 'controller2d.velocity.y',
    grounded: 'controller2d.grounded',
    coyote: 'controller2d.coyote',
    facingLeft: 'controller2d.facingLeft',
    speed: 'controller2d.speed',
    acceleration: 'controller2d.acceleration',
    jumpSpeed: 'controller2d.jumpSpeed',
    gravity: 'controller2d.gravity',
    maxFallSpeed: 'controller2d.maxFallSpeed',
    coyoteTime: 'controller2d.coyoteTime',
  },
  controller3D: {
    enabled: 'controller3d.enabled',
    velocityX: 'controller3d.velocity.x',
    velocityY: 'controller3d.velocity.y',
    velocityZ: 'controller3d.velocity.z',
    grounded: 'controller3d.grounded',
    coyote: 'controller3d.coyote',
    yaw: 'controller3d.yaw',
    speed: 'controller3d.speed',
    acceleration: 'controller3d.acceleration',
    jumpSpeed: 'controller3d.jumpSpeed',
    gravity: 'controller3d.gravity',
    maxFallSpeed: 'controller3d.maxFallSpeed',
    turnSpeed: 'controller3d.turnSpeed',
    coyoteTime: 'controller3d.coyoteTime',
    stepHeight: 'controller3d.stepHeight',
  },
  camera2D: { zoom: 'camera2d.zoom', offsetX: 'camera2d.offset.x', offsetY: 'camera2d.offset.y' },
  camera3D: { fovY: 'camera3d.fovY', offsetX: 'camera3d.offset.x', offsetY: 'camera3d.offset.y', offsetZ: 'camera3d.offset.z' },
  light: {
    color: 'light.color',
    ambient: 'light.ambient',
    ground: 'light.ground',
    directionX: 'light.direction.x',
    directionY: 'light.direction.y',
    directionZ: 'light.direction.z',
    range: 'light.range',
    intensity: 'light.intensity',
  },
  particles: { playing: 'particles.playing', rate: 'particles.rate' },
  trail: { playing: 'trail.playing' },
  body3D: { mass: 'body3d.mass' },
};

/** The fields of `world.environment`. They belong to the scene, so they are read and written without an entity. */
const ENVIRONMENT: Record<keyof R32.EnvironmentApi, string> = {
  clearColor: 'environment.clearColor',
  fogColor: 'environment.fogColor',
  fogNear: 'environment.fogNear',
  fogFar: 'environment.fogFar',
  light: 'environment.light',
  wetness: 'environment.wetness',
};

/** The fields of `world.look`, which belong to the scene too. */
const LOOK: Record<keyof R32.LookApi, string> = {
  glow: 'look.glow',
  grain: 'look.grain',
  vignette: 'look.vignette',
  fade: 'look.fade',
  fadeColor: 'look.fadeColor',
};

/** From where to where the numbers of the sound module go. The core holds the same ones. */
const SOUND_RANGES: Readonly<Record<string, readonly [number, number]>> = {
  volume: [0, 2],
  pitch: [0.25, 4],
  fade: [0, 60],
  near: [0, 1e5],
  far: [0.1, 1e6],
  seconds: [0.1, 8],
  amount: [0, 1],
};

/** What the core says about the input of a step. */
interface InputFrame {
  down: number;
  pressed: number;
  released: number;
  move: [number, number];
  look: [number, number];
  pointer: { x: number; y: number; here: boolean; down: boolean; pressed: boolean; released: boolean; world: [number, number] };
}

interface PropDef {
  name: string;
  type: 'f' | 'b' | 'i';
  write: boolean;
}

/** Construction context for `Behavior`: set by the host just before it creates an instance. */
let constructing: { entity: R32.Entity; props: R32.Props } | undefined;

class BehaviorBase {
  readonly entity: R32.Entity;
  readonly props: R32.Props;
  constructor() {
    if (constructing === undefined)
      throw new ScriptApiError('Behavior instances are created by the engine; attach the script to an entity instead of using new');
    this.entity = constructing.entity;
    this.props = constructing.props;
  }
}

function formatArg(v: unknown): string {
  switch (typeof v) {
    case 'string':
      return v;
    case 'function':
      return '[function]';
    case 'object': {
      if (v === null) return 'null';
      if (v instanceof Error) return `${v.name}: ${v.message}`;
      try {
        return JSON.stringify(v) ?? '[object]';
      } catch {
        return '[object]';
      }
    }
    default:
      return String(v);
  }
}

export class ScriptHost {
  /** Jolt, if the game has loose things. */
  loose: Bodies | undefined;
  /** Effekseer, if the game has effects. */
  effects: Effects | undefined;
  /** The module scripts import as `retro32`. */
  readonly api: typeof R32;
  /** The replacement for `console` in scripts. */
  readonly console: Readonly<Record<'log' | 'info' | 'warn' | 'error' | 'debug', (...args: unknown[]) => void>>;

  private core: CoreBridge;
  private opts: HostOptions;
  private limits: Limits;
  private props: PropDef[] = [];
  private propIndex = new Map<string, number>();
  private buttons: string[] = [];
  private stepHz = 60;
  private dt = 1 / 60;
  private classes = new Map<string, BehaviorClass>();
  private maps = new Map<string, { script: string; map: SourceMap | undefined }>();
  private behaviors = new Map<number, BehaviorRec>();
  private order: BehaviorRec[] = [];
  private entities = new Map<number, EntityLike>();
  /** Handles of dead entities are dropped from `entities` when it reaches this size; the size is then set from what is left. */
  private pruneAt = 1024;
  private pendingStarts: BehaviorRec[] = [];
  private flushing = false;
  private dirty = false;
  private current: { rec: BehaviorRec | undefined; name: string } | undefined;
  private calls = 0;
  private stepStart = 0;
  private inputCache: InputFrame | undefined;
  /** What the player used last (`input.device`). */
  private device: Device = 'keyboard';
  /** The project gives the mouse and fingers to the game. */
  private usesPointer = false;
  /** Set once an error stopped the game; further calls are refused. */
  private halted = false;
  /** True between the core's `stepBegin` and `stepEnd`. */
  private inStep = false;
  /** Callbacks and API calls of the current step, for diagnostics. */
  private stats = { slow: 0 };
  /** The last events the core reported, oldest first (for inspection; scripts cannot read it). */
  private eventLog: EventRecord[] = [];
  /** The highest tick of an event that was dropped from `eventLog`, or -1. */
  private eventsLostThrough = -1;
  /** The ids of the project's sounds, by their numbers in the core. */
  private soundNames = new Map<number, string>();
  /** What was heard after the last step, and whether the page knows it. */
  private heard: number[] = [];
  private heardIsNews = false;
  /** A script has asked for the game that follows, and the page does not know it yet. */
  finished = false;
  /** How fast the game goes at the moment, and for how many more steps (`world.pace`). Only the page's clock needs it, so it is no part of the state. */
  private paced = { rate: 1, steps: 0 };

  constructor(core: CoreBridge, opts: HostOptions) {
    this.core = core;
    this.opts = opts;
    this.limits = { ...LIMITS, ...opts.limits };
    this.readTables();
    this.console = Object.freeze({
      log: (...a: unknown[]) => this.writeLog('info', a),
      info: (...a: unknown[]) => this.writeLog('info', a),
      debug: (...a: unknown[]) => this.writeLog('info', a),
      warn: (...a: unknown[]) => this.writeLog('warn', a),
      error: (...a: unknown[]) => this.writeLog('error', a),
    });
    this.api = this.buildApi();
  }

  // -- Setup -----------------------------------------------------------------

  private readTables(): void {
    const props = this.rawCall({ op: 'props' }) as { props: [string, 'f' | 'b' | 'i', 0 | 1][] };
    this.props = props.props.map(([name, type, write]) => ({ name, type, write: write === 1 }));
    this.props.forEach((p, i) => {
      this.propIndex.set(p.name, i);
    });
    for (const [component, fields] of Object.entries({ ...ACCESSORS, environment: ENVIRONMENT, look: LOOK, burst: { burst: 'particles.burst' } })) {
      for (const [field, name] of Object.entries(fields)) {
        if (!this.propIndex.has(name))
          throw new Error(`the core has no property "${name}" (script accessor ${component}.${field}); the script host and the core are out of step`);
      }
    }
    const project = this.rawCall({ op: 'project' }) as { stepHz: number; buttons: string[]; pointer: boolean };
    this.stepHz = project.stepHz;
    this.dt = Math.fround(1 / project.stepHz);
    this.buttons = project.buttons;
    this.usesPointer = project.pointer;
    const { names } = this.rawCall({ op: 'soundNames' }) as { names: Record<string, string> };
    this.soundNames = new Map(Object.entries(names).map(([number, id]) => [Number(number), id]));
  }

  /** Registers the compiled script classes by asset id, replacing earlier ones. */
  setScripts(classes: ReadonlyMap<string, BehaviorClass>): void {
    this.classes = new Map(classes);
  }

  /** Tells the host which URL a script runs from, so error stacks can be mapped to source files. */
  registerSource(url: string, script: string, map: SourceMap | undefined): void {
    this.maps.set(url.replace(/\?.*$/, ''), { script, map });
  }

  // -- Calls into the core -----------------------------------------------------

  private count(): void {
    if (this.halted) throw new ScriptLimitError('the game was stopped by an earlier error');
    if (this.current === undefined) {
      throw new ScriptApiError(
        'the retro32 API can only be used while the engine runs your script (in onStart, onUpdate and the other callbacks), not while the file loads or later',
      );
    }
    if (++this.calls > this.limits.callsPerStep) {
      throw new ScriptLimitError(`more than ${this.limits.callsPerStep} engine calls in one step; look for a loop that calls the API for every entity`);
    }
  }

  /** A request with no context checks, for setup. */
  private rawCall(req: Record<string, unknown>): Record<string, unknown> {
    const text = this.core.scriptCall(JSON.stringify(req));
    const reply = JSON.parse(text) as Record<string, unknown>;
    if (text.startsWith('{"e":')) throw new ScriptApiError(String(reply.m), Number(reply.e));
    return reply;
  }

  /** For Jolt (`bodies.ts`), whose questions are not calls of a script. */
  ask(request: object): unknown {
    return this.rawCall(request as Record<string, unknown>);
  }

  private call(req: Record<string, unknown>): Record<string, unknown> {
    this.count();
    return this.rawCall(req);
  }

  private read(id: number, prop: number): number {
    this.count();
    const v = this.core.scriptGet(id, prop);
    if (Number.isNaN(v)) throw new ScriptApiError(`entity ${id} is no longer alive`);
    return v;
  }

  private write(id: number, prop: number, value: unknown): void {
    this.count();
    const def = this.props[prop];
    if (!def) throw new ScriptApiError('unknown property');
    let n: number;
    if (def.type === 'b') {
      if (typeof value !== 'boolean') throw new ScriptApiError(`${def.name} must be set to true or false`);
      n = value ? 1 : 0;
    } else {
      if (typeof value !== 'number') throw new ScriptApiError(`${def.name} must be set to a number`);
      n = value;
    }
    const code = this.core.scriptSet(id, prop, n);
    if (code !== 0) {
      const why = SET_ERRORS[code] ?? `error ${code}`;
      throw new ScriptApiError(
        code === -1 ? `entity ${id} is no longer alive` : `cannot set ${def.name}: ${why}${code === -4 ? ` (got ${String(value)})` : ''}`,
        code,
      );
    }
  }

  private mathOp(op: number, a = 0, b = 0): number {
    this.count();
    return this.core.scriptMath(op, a, b);
  }

  // -- Entities --------------------------------------------------------------

  private entity(id: number): R32.Entity {
    let e = this.entities.get(id);
    if (!e) {
      if (this.entities.size >= this.pruneAt) this.prune();
      e = this.makeEntity(id);
      this.entities.set(id, e);
    }
    return e as R32.Entity;
  }

  /** How many entity handles are cached (for tests and diagnostics). */
  get cachedEntities(): number {
    return this.entities.size;
  }

  /**
   * Forgets the handles of entities that are gone, so a game that spawns and destroys entities all day does not
   * keep one object for each. Entity ids are never reused, so a forgotten handle cannot come back as another entity.
   */
  private prune(): void {
    for (const id of this.entities.keys()) {
      if (!this.core.scriptAlive(id)) this.entities.delete(id);
    }
    this.pruneAt = Math.max(1024, this.entities.size * 2);
  }

  private maybeEntity(id: number): R32.Entity | undefined {
    return id > 0 ? this.entity(id) : undefined;
  }

  /** Builds the `Entity` class and the component accessor classes once; entities are created from them. */
  private makeEntity!: (id: number) => EntityLike;
  private objectClassList: object[] = [];

  /**
   * The classes of the objects scripts are handed (entities and component accessors): a script reaches
   * them with `Object.getPrototypeOf(entity).constructor`. The lockdown freezes them with the language.
   */
  objectClasses(): readonly object[] {
    return this.objectClassList;
  }

  private buildEntityClass(): void {
    const host = this;
    const accessorClasses = new Map<string, new (id: number) => object>();
    for (const [component, fields] of Object.entries(ACCESSORS)) {
      class Access {
        readonly id: number;
        constructor(id: number) {
          this.id = id;
        }
      }
      for (const [field, name] of Object.entries(fields)) {
        const idx = this.propIndex.get(name) as number;
        const def = this.props[idx] as PropDef;
        Object.defineProperty(Access.prototype, field, {
          enumerable: true,
          get(this: Access) {
            const v = host.read(this.id, idx);
            return def.type === 'b' ? v === 1 : v;
          },
          set: def.write
            ? function (this: Access, value: unknown) {
                host.write(this.id, idx, value);
              }
            : undefined,
        });
      }
      if (component === 'tilemap2D') Object.assign(Access.prototype, this.tileMethods());
      if (component === 'tilemap2D' || component === 'sprite')
        Object.defineProperty(Access.prototype, 'palette', this.paletteMember(component === 'tilemap2D'));
      if (component === 'body3D') Object.defineProperties(Access.prototype, Object.getOwnPropertyDescriptors(this.bodyMembers()));
      if (component === 'text2D') Object.defineProperties(Access.prototype, Object.getOwnPropertyDescriptors(this.textMembers()));
      if (component === 'dialogue') Object.defineProperties(Access.prototype, Object.getOwnPropertyDescriptors(this.dialogueMembers()));
      if (component === 'animation') Object.defineProperties(Access.prototype, Object.getOwnPropertyDescriptors(this.animationMembers()));
      Object.freeze(Access.prototype);
      accessorClasses.set(component, Access);
    }
    const probes = new Map<string, number>();
    for (const [component, fields] of Object.entries(ACCESSORS)) probes.set(component, this.propIndex.get(Object.values(fields)[0] as string) as number);

    class EntityImpl {
      readonly id: number;
      #access = new Map<string, object | null>();
      constructor(id: number) {
        this.id = id;
      }
      #component(name: string): object | undefined {
        let a = this.#access.get(name);
        if (a === undefined) {
          const alive = host.core.scriptAlive(this.id);
          host.count();
          const probe = alive ? host.core.scriptGet(this.id, probes.get(name) as number) : Number.NaN;
          const Cls = accessorClasses.get(name) as new (id: number) => object;
          a = Number.isNaN(probe) ? null : new Cls(this.id);
          if (alive) this.#access.set(name, a);
        }
        return a ?? undefined;
      }
      get alive(): boolean {
        host.count();
        return host.core.scriptAlive(this.id);
      }
      #info(): { name: string; parent: number; tags: string[] } | undefined {
        const r = host.call({ op: 'info', id: this.id }) as { alive: boolean; name: string; parent: number; tags: string[] };
        return r.alive ? r : undefined;
      }
      get name(): string {
        return this.#info()?.name ?? '';
      }
      get parent(): R32.Entity | undefined {
        const p = this.#info()?.parent ?? 0;
        return host.maybeEntity(p);
      }
      get tags(): readonly string[] {
        return Object.freeze([...(this.#info()?.tags ?? [])]);
      }
      hasTag(tag: string): boolean {
        if (typeof tag !== 'string') throw new ScriptApiError('hasTag needs a tag name');
        return (host.call({ op: 'hasTag', id: this.id, tag }) as { v: boolean }).v;
      }
      get transform2D() {
        return this.#component('transform2D');
      }
      get transform3D() {
        return this.#component('transform3D');
      }
      get sprite() {
        return this.#component('sprite');
      }
      get tilemap2D() {
        return this.#component('tilemap2D');
      }
      get parallax2D() {
        return this.#component('parallax2D');
      }
      get text2D() {
        return this.#component('text2D');
      }
      get dialogue() {
        return this.#component('dialogue');
      }
      get animation() {
        return this.#component('animation');
      }
      get mesh() {
        return this.#component('mesh');
      }
      get sound() {
        return this.#component('sound');
      }
      get controller2D() {
        return this.#component('controller2D');
      }
      get controller3D() {
        return this.#component('controller3D');
      }
      get camera2D() {
        return this.#component('camera2D');
      }
      get camera3D() {
        return this.#component('camera3D');
      }
      get light() {
        return this.#component('light');
      }
      get particles() {
        return this.#component('particles');
      }
      get trail() {
        return this.#component('trail');
      }
      get body3D() {
        return this.#component('body3D');
      }
      find(name: string): R32.Entity | undefined {
        if (typeof name !== 'string') throw new ScriptApiError('find needs a name');
        return host.maybeEntity((host.call({ op: 'find', name, under: this.id }) as { id: number }).id);
      }
      burst(count: number): boolean {
        if (!Number.isInteger(count) || count < 0 || count > 1000) throw new ScriptApiError('burst takes a whole number from 0 to 1000');
        const prop = host.propIndex.get('particles.burst') as number;
        if (this.particles === undefined) return false;
        host.write(this.id, prop, count);
        return true;
      }
      playSprite(clip: string): boolean {
        if (typeof clip !== 'string') throw new ScriptApiError('playSprite needs a clip name');
        return (host.call({ op: 'playSprite', id: this.id, clip }) as { v: boolean }).v;
      }
      playAnimation(clip: string): boolean {
        if (typeof clip !== 'string') throw new ScriptApiError('playAnimation needs a clip name');
        return (host.call({ op: 'playAnimation', id: this.id, clip }) as { v: boolean }).v;
      }
      teleport(x: number, y: number, z?: number): void {
        const position = z === undefined ? [x, y] : [x, y, z];
        host.call({ op: 'teleport', id: this.id, position });
      }
      destroy(): void {
        host.call({ op: 'despawn', id: this.id });
        host.dirty = true;
      }
      equals(other: R32.Entity | undefined): boolean {
        return other !== undefined && other !== null && other.id === this.id;
      }
    }
    Object.freeze(EntityImpl.prototype);
    this.objectClassList = [EntityImpl, ...accessorClasses.values()];
    this.makeEntity = (id) => new EntityImpl(id) as unknown as EntityLike;
  }

  /** What a loose thing can do. */
  private bodyMembers(): Pick<R32.Body3DAccess, 'push' | 'awake' | 'velocity'> {
    const host = this;
    type Self = { readonly id: number };
    return {
      push(this: Self, velocity: R32.Vec3, spin?: R32.Vec3) {
        host.count();
        const [x, y, z] = vector(velocity, 'body3D.push');
        host.loose?.push(this.id, x, y, z, spin === undefined ? undefined : vector(spin, 'the spin of body3D.push'));
      },
      get awake(): boolean {
        host.count();
        return host.loose?.awake((this as unknown as Self).id) ?? false;
      },
      get velocity(): R32.Vec3 {
        host.count();
        return host.loose?.velocity((this as unknown as Self).id) ?? { x: 0, y: 0, z: 0 };
      },
    };
  }

  /** What a tile map can do besides its fields: `this` is the accessor of one entity. */
  private tileMethods(): Pick<R32.Tilemap2DAccess, 'get' | 'set' | 'cellAt' | 'centerOf'> {
    const host = this;
    type Self = { readonly id: number; readonly cellWidth: number; readonly cellHeight: number };
    const cell = (column: unknown, row: unknown): void => {
      if (!Number.isInteger(column) || !Number.isInteger(row))
        throw new ScriptApiError(`a column and a row are whole numbers (got ${String(column)}, ${String(row)}); cellAt gives the cell at a point`);
    };
    const place = (id: number): [number, number] => [
      host.read(id, host.propIndex.get('world2d.position.x') as number),
      host.read(id, host.propIndex.get('world2d.position.y') as number),
    ];
    return {
      get(this: Self, column, row) {
        host.count();
        cell(column, row);
        const tile = host.core.scriptTile(this.id, column, row);
        if (tile === TILE_NO_MAP) throw new ScriptApiError(`entity ${this.id} is no longer alive`);
        return tile;
      },
      set(this: Self, column, row, tile) {
        host.count();
        cell(column, row);
        const code = host.core.scriptSetTile(this.id, column, row, typeof tile === 'number' ? tile : Number.NaN);
        if (code === 0) return;
        if (code === -1) throw new ScriptApiError(`entity ${this.id} is no longer alive`, code);
        const why = code === -4 ? `the sheet has no frame ${String(tile)} (-1 takes a tile out)` : (SET_ERRORS[code] ?? `error ${code}`);
        throw new ScriptApiError(`cannot set the tile in column ${column}, row ${row}: ${why}`, code);
      },
      cellAt(this: Self, x, y) {
        if (typeof x !== 'number' || typeof y !== 'number') throw new ScriptApiError('cellAt needs the x and y of a point');
        const [left, top] = place(this.id);
        return { column: Math.floor((x - left) / this.cellWidth), row: Math.floor((y - top) / this.cellHeight) };
      },
      centerOf(this: Self, column, row) {
        const [left, top] = place(this.id);
        return { x: left + (column + 0.5) * this.cellWidth, y: top + (row + 0.5) * this.cellHeight };
      },
    };
  }

  /** What a text has besides its fields. */
  private textMembers(): Pick<R32.Text2DAccess, 'text' | 'length' | 'shown' | 'done' | 'finish'> {
    const ask = (self: unknown, more: Record<string, unknown> = {}) => {
      const { id } = self as { readonly id: number };
      this.count();
      if (!this.core.scriptAlive(id)) throw new ScriptApiError(`entity ${id} is no longer alive`);
      return this.rawCall({ op: 'text', id, ...more }) as { text: string; length: number; shown: number };
    };
    return {
      get text() {
        return ask(this).text;
      },
      set text(value: string) {
        const words = typeof value === 'number' ? String(value) : value;
        if (typeof words !== 'string') throw new ScriptApiError('text must be set to a string');
        ask(this, { set: words });
      },
      get length() {
        return ask(this).length;
      },
      get shown() {
        return ask(this).shown;
      },
      get done() {
        const { length, shown } = ask(this);
        return shown >= length;
      },
      finish() {
        ask(this, { finish: true });
      },
    };
  }

  /** What a dialogue player has besides its fields. */
  private dialogueMembers(): Omit<R32.DialogueAccess, 'playing' | 'freeze'> {
    type State = Omit<R32.DialogueAccess, 'playing' | 'freeze' | 'play' | 'stop' | 'next' | 'choose'>;
    const ask = (self: unknown, more: Record<string, unknown> = {}): State => {
      const { id } = self as { readonly id: number };
      this.count();
      if (!this.core.scriptAlive(id)) throw new ScriptApiError(`entity ${id} is no longer alive`);
      return this.rawCall({ op: 'dialogue', id, ...more }) as unknown as State;
    };
    return {
      get moment() {
        return ask(this).moment;
      },
      get dialogue() {
        return ask(this).dialogue;
      },
      get passage() {
        return ask(this).passage;
      },
      get who() {
        return ask(this).who;
      },
      get line() {
        return ask(this).line;
      },
      get choices() {
        return Object.freeze(ask(this).choices);
      },
      get selected() {
        return ask(this).selected;
      },
      play(dialogue, passage) {
        for (const id of [dialogue, passage]) if (id !== undefined && typeof id !== 'string') throw new ScriptApiError('play needs the id of a dialogue');
        try {
          ask(this, { do: 'play', dialogue, passage });
        } catch (e) {
          if (!(e instanceof ScriptApiError) || e.code !== -3) throw e;
          throw new ScriptApiError(`there is no ${passage === undefined ? '' : `passage "${passage}" in a `}dialogue "${dialogue}"`, e.code);
        }
      },
      stop() {
        ask(this, { do: 'stop' });
      },
      next() {
        ask(this, { do: 'next' });
      },
      choose(index) {
        if (!Number.isInteger(index) || index < 0) throw new ScriptApiError('choose needs the number of a choice, from 0');
        ask(this, { do: 'choose', choice: index });
      },
    };
  }

  /** The palette that a sprite or a tile map wears, by its name. */
  private paletteMember(map: boolean): PropertyDescriptor {
    const ask = (self: unknown, more: Record<string, unknown> = {}): unknown => {
      const { id } = self as { readonly id: number };
      this.count();
      if (!this.core.scriptAlive(id)) throw new ScriptApiError(`entity ${id} is no longer alive`);
      return this.rawCall({ op: 'palette', id, map, ...more }).v;
    };
    return {
      enumerable: true,
      get() {
        return ask(this);
      },
      set(name: unknown) {
        if (typeof name !== 'string') throw new ScriptApiError('palette needs the name of a palette of the sheet, or "" for the colours of the picture');
        try {
          ask(this, { name });
        } catch (e) {
          throw e instanceof ScriptApiError ? new ScriptApiError(`cannot put on the palette "${name}": ${e.message}`, e.code) : e;
        }
      },
    };
  }

  /** What the player of keyframe clips has besides its fields. */
  private animationMembers(): Pick<R32.AnimationAccess, 'clip' | 'play' | 'stop'> {
    const ask = (self: unknown, op: string, more: Record<string, unknown> = {}): unknown => {
      const { id } = self as { readonly id: number };
      this.count();
      if (!this.core.scriptAlive(id)) throw new ScriptApiError(`entity ${id} is no longer alive`);
      return this.rawCall({ op, id, ...more }).v;
    };
    return {
      get clip() {
        return ask(this, 'clip') as string;
      },
      play(clip) {
        if (typeof clip !== 'string') throw new ScriptApiError('play needs a clip name');
        return ask(this, 'playAnimation', { clip, keep: true }) as boolean;
      },
      stop(clip) {
        if (typeof clip !== 'string') throw new ScriptApiError('stop needs a clip name');
        return ask(this, 'stopAnimation', { clip }) as boolean;
      },
    };
  }

  /** The sounds of the module: what `audio` can do. */
  private buildAudio(): R32.AudioApi {
    const host = this;
    /** A number of the options, or an error that names it: a missing one is fine, and one that is no number is a mistake. */
    const number = (what: string, value: unknown): number | undefined => {
      if (value === undefined) return undefined;
      const [min, max] = SOUND_RANGES[what] ?? [Number.NEGATIVE_INFINITY, Number.POSITIVE_INFINITY];
      if (typeof value !== 'number' || !Number.isFinite(value)) throw new ScriptApiError(`${what} must be a number (got ${String(value)})`);
      if (value < min || value > max) throw new ScriptApiError(`${what} must be from ${min} to ${max} (got ${value})`);
      return value;
    };
    /** Asks the core about a sound of the project. What it refuses is told with the call and the name. */
    const about = (what: string, name: unknown, req: Record<string, unknown>): Record<string, unknown> => {
      if (typeof name !== 'string') throw new ScriptApiError(`audio.${what} needs the id of a sound`);
      try {
        return host.call({ ...req, name });
      } catch (e) {
        if (e instanceof ScriptApiError && e.code !== 0) throw new ScriptApiError(`audio.${what}("${name}"): ${e.message}`, e.code);
        throw e;
      }
    };
    type State = { playing: boolean; volume?: number; pitch?: number; time?: number };
    class PlayingSound {
      readonly #id: number;
      constructor(id: number) {
        this.#id = id;
      }
      #ask(more: Record<string, unknown> = {}): State {
        return host.call({ op: 'voice', id: this.#id, ...more }) as State;
      }
      get playing(): boolean {
        return this.#ask().playing;
      }
      get time(): number {
        return this.#ask().time ?? 0;
      }
      get volume(): number {
        return this.#ask().volume ?? 0;
      }
      set volume(value: number) {
        this.#ask({ volume: number('volume', value) });
      }
      get pitch(): number {
        return this.#ask().pitch ?? 0;
      }
      set pitch(value: number) {
        this.#ask({ pitch: number('pitch', value) });
      }
      stop(fade = 0): void {
        this.#ask({ stop: number('fade', fade) });
      }
    }
    Object.freeze(PlayingSound.prototype);
    this.objectClassList.push(PlayingSound);

    const track = (of: 'music' | 'ambience', sound: unknown, { volume, fade }: R32.TrackOptions = {}): void => {
      const req = { op: 'track', of, volume: number('volume', volume), fade: number('fade', fade) };
      if (sound === undefined || sound === null) host.call(req);
      else about(of, sound, req);
    };
    return {
      play(sound, options = {}) {
        const { at, near, far, volume, pitch, loop, fade } = options;
        const req: Record<string, unknown> = {
          op: 'sound',
          volume: number('volume', volume),
          pitch: number('pitch', pitch),
          near: number('near', near),
          far: number('far', far),
          fade: number('fade', fade),
        };
        if (loop !== undefined) req.loop = loop === true;
        if (at !== undefined) {
          if (typeof at !== 'object' || at === null) throw new ScriptApiError('at is an entity or a point ({ x, y } or { x, y, z })');
          if ('id' in at) req.entity = at.id;
          else req.at = [number('at.x', at.x) ?? 0, number('at.y', at.y) ?? 0, ...('z' in at ? [number('at.z', at.z) ?? 0] : [])];
        }
        return new PlayingSound((about('play', sound, req) as { id: number }).id);
      },
      stop(sound, fade) {
        const req = { op: 'soundStop', fade: number('fade', fade) };
        if (sound === undefined) host.call(req);
        else about('stop', sound, req);
      },
      playing: (sound) => (about('playing', sound, { op: 'sounding' }) as { v: boolean }).v,
      music: (sound, options) => track('music', sound, options),
      ambience: (sound, options) => track('ambience', sound, options),
      volume(group, value, fade) {
        if (typeof group !== 'string') throw new ScriptApiError('audio.volume needs the name of a group: effects, music, ambience, voice or interface');
        return (host.call({ op: 'level', group, value: number('volume', value), fade: number('fade', fade) }) as { v: number }).v;
      },
      echo(seconds, amount) {
        const { seconds: s, amount: a } = host.call({ op: 'echo', seconds: number('seconds', seconds), amount: number('amount', amount) }) as {
          seconds: number;
          amount: number;
        };
        return { seconds: s, amount: a };
      },
    };
  }

  /** The saved game of the module: what `saves` can do. */
  private buildSaves(): R32.SavesApi {
    const host = this;
    return {
      save(point) {
        if (point === undefined) host.call({ op: 'save' });
        else host.callAt('saves.save', point, { op: 'save' });
      },
      load: () => (host.call({ op: 'load' }) as { v: boolean }).v,
      get exists() {
        return (host.call({ op: 'saved' }) as { v: boolean }).v;
      },
      forget() {
        host.call({ op: 'forget' });
      },
    };
  }

  /** The chapters, quests and endings of the module. */
  private buildProgress(): R32.ProgressApi {
    const state = (id: string): R32.ProgressState => {
      if (typeof id !== 'string') throw new ScriptApiError('progress.state takes the id of a chapter, a quest or an ending');
      try {
        return (this.call({ op: 'progress', id }) as { v: R32.ProgressState }).v;
      } catch (e) {
        if (e instanceof ScriptApiError && e.code !== 0) throw new ScriptApiError(`progress, "${id}": ${e.message}`, e.code);
        throw e;
      }
    };
    return { state, isDone: (id) => state(id) === 'done' };
  }

  private buildTexts(): R32.TextsApi {
    return {
      get: (name, values = {}) => {
        if (typeof name !== 'string') throw new ScriptApiError('texts.get takes the name of a text');
        let text: string;
        try {
          text = (this.call({ op: 'words', id: name }) as { v: string }).v;
        } catch (e) {
          if (e instanceof ScriptApiError && e.code !== 0) throw new ScriptApiError(`texts, "${name}": ${e.message}`, e.code);
          throw e;
        }
        return text.replace(/\{([A-Za-z_][A-Za-z0-9_]*)(?::(\d))?\}/g, (all, key: string, digits: string | undefined) => {
          if (!Object.hasOwn(values, key)) return all;
          const value = String(values[key]);
          return digits === undefined ? value : value.padStart(Number(digits), '0');
        });
      },
    };
  }

  private buildCinematics(): R32.CinematicsApi {
    const host = this;
    return {
      play(id) {
        if (typeof id !== 'string') throw new ScriptApiError('cinematics.play takes the id of a cinematic');
        try {
          return (host.call({ op: 'cinematic', play: id }) as { v: boolean }).v;
        } catch (e) {
          if (e instanceof ScriptApiError && e.code !== 0) throw new ScriptApiError(`cinematics.play("${id}"): ${e.message}`, e.code);
          throw e;
        }
      },
      skip: () => (host.call({ op: 'cinematic', skip: true }) as { v: boolean }).v,
      get playing() {
        return (host.call({ op: 'cinematic' }) as { v: R32.PlayingCinematic | null }).v ?? undefined;
      },
    };
  }

  /** A request that names a thing of a scene at which the player comes in. What the core refuses is told with the call and the name. */
  private callAt(what: string, at: unknown, req: Record<string, unknown>): void {
    if (typeof at !== 'string') throw new ScriptApiError(`${what} takes the name of a thing in the scene, such as a door`);
    try {
      this.call({ ...req, at });
    } catch (e) {
      if (e instanceof ScriptApiError && e.code !== 0) throw new ScriptApiError(`${what}, "${at}": ${e.message}`, e.code);
      throw e;
    }
  }

  // -- The retro32 module ------------------------------------------------------

  private buildApi(): typeof R32 {
    this.buildEntityClass();
    const host = this;
    /** Numbers of the scene, which are read and written without an entity. */
    const ofScene = <T extends object>(fields: Record<keyof T, string>): T => {
      const out = {} as T;
      for (const [field, name] of Object.entries<string>(fields)) {
        const prop = this.propIndex.get(name) as number;
        Object.defineProperty(out, field, { enumerable: true, get: () => host.read(0, prop), set: (value: unknown) => host.write(0, prop, value) });
      }
      return Object.freeze(out);
    };
    const world: R32.WorldApi = {
      get scene() {
        return (host.call({ op: 'project' }) as { scene: string }).scene;
      },
      get entered() {
        return (host.call({ op: 'entered' }) as { v: string }).v;
      },
      environment: ofScene<R32.EnvironmentApi>(ENVIRONMENT),
      look: ofScene<R32.LookApi>(LOOK),
      find(name) {
        if (typeof name !== 'string') throw new ScriptApiError('world.find needs an entity name');
        return host.maybeEntity((host.call({ op: 'find', name }) as { id: number }).id);
      },
      withTag(tag) {
        if (typeof tag !== 'string') throw new ScriptApiError('world.withTag needs a tag name');
        return (host.call({ op: 'withTag', tag }) as { ids: number[] }).ids.map((id) => host.entity(id));
      },
      get(id) {
        if (typeof id !== 'number') throw new ScriptApiError('world.get needs an entity number');
        if (!Number.isInteger(id) || id < 1 || id > 0xffff_ffff) return undefined;
        host.count();
        return host.core.scriptAlive(id) ? host.entity(id) : undefined;
      },
      spawn(prefab, options = {}) {
        if (typeof prefab !== 'string') throw new ScriptApiError('world.spawn needs a prefab id');
        const req: Record<string, unknown> = { op: 'spawn', prefab };
        const { x, y, z, name, parent } = options;
        if (z !== undefined) req.position = [x ?? 0, y ?? 0, z];
        else if (x !== undefined || y !== undefined) req.position = [x ?? 0, y ?? 0];
        if (name !== undefined) req.name = name;
        if (parent !== undefined) req.parent = parent.id;
        host.count();
        let reply: Record<string, unknown>;
        try {
          reply = host.rawCall(req);
        } catch (e) {
          if (e instanceof ScriptApiError && e.code === -4) {
            host.opts.log('warn', `world.spawn("${prefab}") ignored: ${e.message}`);
            return undefined;
          }
          throw e;
        }
        const id = reply.id as number;
        const e = host.entity(id);
        if (typeof reply.script === 'string') host.attach(id, reply.script, reply.props as R32.Props, true);
        return e;
      },
      loadScene(id, at) {
        if (typeof id !== 'string') throw new ScriptApiError('world.loadScene needs a scene id');
        if (at === undefined) host.call({ op: 'scene', id });
        else host.callAt(`world.loadScene("${id}")`, at, { op: 'scene', id });
      },
      shake(strength, seconds = 0.4) {
        host.call({ op: 'shake', strength, seconds });
      },
      effect(id, at, options = {}) {
        host.count();
        const place = vector(at, 'world.effect');
        const { effects } = host;
        if (!effects?.has(id)) throw new ScriptApiError(`world.effect: there is no effect "${id}" in this project`);
        const { yaw = 0, pitch = 0, roll = 0, size = 1, speed = 1, color } = options;
        for (const [n, least, most, what] of [
          [yaw, -1e4, 1e4, 'yaw'],
          [pitch, -1e4, 1e4, 'pitch'],
          [roll, -1e4, 1e4, 'roll'],
          [size, 0.001, 1000, 'size'],
          [speed, 0.01, 20, 'speed'],
        ] as const)
          if (typeof n !== 'number' || !(n >= least && n <= most)) throw new ScriptApiError(`world.effect: ${what} is a number from ${least} to ${most}`);
        const playing = effects.play(id, place, [pitch, yaw, roll], size, channels(color), speed);
        return Object.freeze({
          get exists() {
            host.count();
            return effects.exists(playing);
          },
          move(to: R32.Vec3, turned?: number) {
            host.count();
            effects.move(playing, vector(to, 'move of an effect'), typeof turned === 'number' ? [pitch, turned, roll] : undefined);
          },
          end() {
            host.count();
            effects.end(playing);
          },
          stop() {
            host.count();
            effects.stop(playing);
          },
        });
      },
      pace(rate, seconds = 0.4) {
        host.count();
        if (!(rate >= PACE.slowest && rate <= PACE.fastest))
          throw new ScriptApiError(`world.pace needs a rate from ${PACE.slowest} to ${PACE.fastest}, not ${rate}`);
        if (!(seconds >= 0 && seconds <= PACE.longest)) throw new ScriptApiError(`world.pace needs 0 to ${PACE.longest} seconds, not ${seconds}`);
        host.paced = { rate, steps: rate === 1 ? 0 : Math.max(1, Math.round((seconds * rate) / host.dt)) };
      },
      reloadScene() {
        host.call({ op: 'scene', reload: true });
      },
      newGame() {
        host.call({ op: 'newGame' });
      },
      nextGame() {
        host.call({ op: 'newGame' });
        host.finished = true;
      },
    };
    const button = (action: string): number => {
      const bit = host.buttons.indexOf(action);
      if (bit < 0) throw new ScriptApiError(`unknown input action "${String(action)}"; this project has ${host.buttons.map((b) => `"${b}"`).join(', ')}`);
      return bit;
    };
    const frame = () => {
      host.count();
      host.inputCache ??= host.rawCall({ op: 'input' }) as unknown as InputFrame;
      return host.inputCache;
    };
    const pointerFrame = () => {
      if (!host.usesPointer) {
        throw new ScriptApiError(
          'this project does not use the mouse and fingers: set "pointer": true in settings.input, or bind an action to the pointer with "pointer": true',
        );
      }
      return frame().pointer;
    };
    const pointer: R32.PointerApi = {
      get x() {
        return pointerFrame().x;
      },
      get y() {
        return pointerFrame().y;
      },
      get worldX() {
        return pointerFrame().world[0];
      },
      get worldY() {
        return pointerFrame().world[1];
      },
      get here() {
        return pointerFrame().here;
      },
      get down() {
        return pointerFrame().down;
      },
      get pressed() {
        return pointerFrame().pressed;
      },
      get released() {
        return pointerFrame().released;
      },
      over(entity) {
        pointerFrame();
        const id: unknown = (entity as R32.Entity | null | undefined)?.id;
        if (typeof id !== 'number') throw new ScriptApiError('input.pointer.over needs an entity, for example this.entity');
        return host.core.scriptAlive(id) && (host.call({ op: 'over', id }) as { v: boolean }).v;
      },
    };
    const input: R32.InputApi = {
      down: (a) => ((frame().down >>> button(a)) & 1) === 1,
      pressed: (a) => ((frame().pressed >>> button(a)) & 1) === 1,
      released: (a) => ((frame().released >>> button(a)) & 1) === 1,
      axis(a) {
        if (a !== 'move' && a !== 'look') throw new ScriptApiError('input.axis takes "move" or "look"');
        const [x, y] = frame()[a];
        return { x: Math.fround(x / 127), y: Math.fround(y / 127) };
      },
      pointer: Object.freeze(pointer),
      get device() {
        host.count();
        return host.device;
      },
    };
    const time: R32.TimeApi = {
      get tick() {
        return host.core.tick;
      },
      get dt() {
        return host.dt;
      },
      get seconds() {
        return host.core.tick * host.dt;
      },
      get stepHz() {
        return host.stepHz;
      },
    };
    const rng: R32.RngApi = {
      float: () => host.mathOp(MATH_OPS.rngFloat),
      int(limit) {
        if (typeof limit !== 'number' || !Number.isInteger(limit) || limit < 1 || limit > 0xffff_ffff)
          throw new ScriptApiError('rng.int needs a whole number from 1 to 4294967295');
        return host.mathOp(MATH_OPS.rngBelow, limit);
      },
      range: (min, max) => min + host.mathOp(MATH_OPS.rngFloat) * (max - min),
      chance: (p) => host.mathOp(MATH_OPS.rngFloat) < p,
      pick(items) {
        if (!Array.isArray(items) || items.length === 0) throw new ScriptApiError('rng.pick needs a non-empty array');
        return items[host.mathOp(MATH_OPS.rngBelow, items.length)] as never;
      },
      stir(value) {
        if (typeof value !== 'number' || !Number.isFinite(value)) throw new ScriptApiError('rng.stir needs a finite number, for example time.tick');
        host.mathOp(MATH_OPS.rngStir, value);
      },
    };
    const math: R32.MathApi = {
      PI: Math.PI,
      TAU: Math.PI * 2,
      sin: (x) => host.mathOp(MATH_OPS.sin, x),
      cos: (x) => host.mathOp(MATH_OPS.cos, x),
      tan: (x) => host.mathOp(MATH_OPS.tan, x),
      atan2: (y, x) => host.mathOp(MATH_OPS.atan2, y, x),
      sqrt: (x) => host.mathOp(MATH_OPS.sqrt, x),
      clamp: (x, min, max) => (x < min ? min : x > max ? max : x),
      lerp: (a, b, t) => a + (b - a) * t,
    };
    const rayRequest = (dim: 2 | 3, origin: object, direction: object, o: R32.RayOptions = {}): Record<string, unknown> => {
      const vec = (v: object) => {
        const p = v as Record<string, number>;
        return dim === 2 ? [p.x, p.y] : [p.x, p.y, p.z];
      };
      const req: Record<string, unknown> = { op: 'raycast', dim, origin: vec(origin), direction: vec(direction), max: o.maxDistance ?? 1000 };
      if (o.mask !== undefined) req.mask = o.mask;
      if (o.includeTriggers) req.triggers = true;
      if (o.ignore) req.ignore = o.ignore.id;
      return req;
    };
    const physics: R32.PhysicsApi = {
      raycast2D(origin, direction, options) {
        const r = host.call(rayRequest(2, origin, direction, options)) as { hit: { id: number; distance: number; point: number[]; normal: number[] } | null };
        if (!r.hit) return undefined;
        const { id, distance, point, normal } = r.hit;
        return {
          entity: host.entity(id),
          distance,
          point: { x: point[0] as number, y: point[1] as number },
          normal: { x: normal[0] as number, y: normal[1] as number },
        };
      },
      raycast3D(origin, direction, options) {
        const r = host.call(rayRequest(3, origin, direction, options)) as { hit: { id: number; distance: number; point: number[]; normal: number[] } | null };
        if (!r.hit) return undefined;
        const { id, distance, point, normal } = r.hit;
        const v3 = (a: number[]) => ({ x: a[0] as number, y: a[1] as number, z: a[2] as number });
        return { entity: host.entity(id), distance, point: v3(point), normal: v3(normal) };
      },
      blast(at, radius, speed, lift = 0.5) {
        host.count();
        const [x, y, z] = vector(at, 'blast');
        for (const [n, most, what] of [
          [radius, 100, 'radius'],
          [speed, 100, 'speed'],
          [lift, 10, 'lift'],
        ] as const)
          if (typeof n !== 'number' || !(n >= 0 && n <= most)) throw new ScriptApiError(`the ${what} of a blast is a number from 0 to ${most}`);
        host.loose?.blast(x, y, z, radius, speed, lift);
      },
      knocks() {
        host.count();
        const out: R32.Knock3D[] = [];
        for (const { id, speed, x, y, z } of host.loose?.knocks ?? []) {
          const entity = host.maybeEntity(id);
          if (entity) out.push({ entity, speed, x, y, z });
        }
        return out;
      },
      path3D(from, to) {
        const r = host.call({ op: 'path', from: [from.x, from.y, from.z], to: [to.x, to.y, to.z] }) as { points: number[][] | null; reaches: boolean };
        if (!r.points) return undefined;
        return { points: r.points.map((p) => ({ x: p[0] as number, y: p[1] as number, z: p[2] as number })), reaches: r.reaches };
      },
    };
    /** Asks the core about one variable. What it refuses is told with the call and the name. */
    const variable = (what: 'get' | 'set' | 'delete', name: string, req: Record<string, unknown>): Record<string, unknown> => {
      if (typeof name !== 'string') throw new ScriptApiError(`vars.${what} needs a name`);
      try {
        return host.call({ ...req, key: name });
      } catch (e) {
        if (e instanceof ScriptApiError && e.code !== 0) throw new ScriptApiError(`vars.${what}("${name}"): ${e.message}`, e.code);
        throw e;
      }
    };
    const vars: R32.VarsApi = {
      get(name) {
        const { v } = variable('get', name, { op: 'varGet' }) as { v: R32.VarValue | null };
        return v === null ? undefined : v;
      },
      set(name, value) {
        variable('set', name, { op: 'varSet', value });
      },
      delete(name) {
        return (variable('delete', name, { op: 'varDelete' }) as { v: boolean }).v;
      },
    };
    const log: R32.LogApi = {
      info: (...a) => host.writeLog('info', a),
      warn: (...a) => host.writeLog('warn', a),
      error: (...a) => host.writeLog('error', a),
    };
    const [audio, saves, progress, texts, cinematics] = [this.buildAudio(), this.buildSaves(), this.buildProgress(), this.buildTexts(), this.buildCinematics()];
    const api = {
      Behavior: BehaviorBase as unknown as typeof R32.Behavior,
      world,
      input,
      time,
      rng,
      math,
      physics,
      audio,
      vars,
      saves,
      progress,
      texts,
      cinematics,
      log,
    };
    for (const part of Object.values(api)) {
      if (typeof part === 'function') Object.freeze(part.prototype);
      Object.freeze(part);
    }
    return Object.freeze(api) as typeof R32;
  }

  private writeLog(level: LogLevel, args: unknown[]): void {
    let text = args.map(formatArg).join(' ');
    if (text.length > this.limits.logLineChars) text = `${text.slice(0, this.limits.logLineChars)}…`;
    this.opts.log(level, text);
  }

  // -- Behaviors ---------------------------------------------------------------

  /** Creates the behavior of entity `id` from script asset `script`. */
  private attach(id: number, script: string, props: R32.Props, queueStart: boolean): void {
    const Cls = this.classes.get(script);
    if (!Cls)
      throw this.failure({
        kind: 'load',
        message: `script "${script}" has no class for entity ${id}: it was not loaded, or it is only code for other scripts (no default export)`,
        script,
      });
    const entity = this.entity(id);
    let inst: R32.Behavior | undefined;
    const rec: BehaviorRec = { id, script, inst: undefined as unknown as R32.Behavior, live: true };
    const previous = this.current;
    this.current = { rec, name: 'constructor' };
    constructing = { entity, props: Object.freeze({ ...props }) };
    try {
      inst = new Cls();
    } catch (e) {
      throw this.fail(e, rec, 'constructor');
    } finally {
      constructing = undefined;
      this.current = previous;
    }
    if (!(inst instanceof BehaviorBase))
      throw this.failure({ kind: 'load', message: `the default export of script "${script}" must be a class that extends Behavior`, script });
    rec.inst = inst;
    this.behaviors.set(id, rec);
    this.order.push(rec);
    if (queueStart) this.pendingStarts.push(rec);
  }

  /** Creates the behaviors of every script attached in the current scene and starts them. */
  start(): void {
    this.destroyAll();
    this.entities.clear();
    this.beginStep();
    let from = 0;
    for (;;) {
      const r = this.rawCall({ op: 'scripts', from }) as { n: number; s: { id: number; script: string; props: R32.Props }[] };
      this.current = { rec: undefined, name: 'start' };
      try {
        for (const s of r.s) this.attach(s.id, s.script, s.props, false);
      } finally {
        this.current = undefined;
      }
      from += r.s.length;
      if (r.s.length === 0 || from >= r.n) break;
    }
    this.order.sort((a, b) => a.id - b.id);
    this.pendingStarts = [...this.order];
    this.flush();
    this.noteSounds(this.core.tick);
  }

  private beginStep(): void {
    this.stepStart = this.opts.now();
    this.calls = 0;
    this.inputCache = undefined;
  }

  /** Runs one fixed step with scripts. Returns true when the step loaded a scene. */
  step(input: StepInput): boolean {
    this.beginStep();
    if (this.paced.steps > 0) this.paced.steps--;
    this.core.stepBegin(input);
    this.device = input.device ?? 'keyboard';
    this.inStep = true;
    const waits = this.dispatchEvents();
    if (!waits) for (const rec of this.order.slice()) this.invoke(rec, 'onUpdate', this.dt);
    this.loose?.step(this.dt);
    this.effects?.step();
    this.inStep = false;
    const changed = this.core.stepEnd();
    // What began in this step has its tick, like the other events of it.
    this.noteSounds(this.core.tick - 1);
    if (changed) {
      this.paced.steps = 0;
      this.effects?.clear();
      this.start();
    }
    return changed;
  }

  /** How fast the next step should come: 1 is as fast as the game is made. */
  get pace(): number {
    return this.paced.steps > 0 ? this.paced.rate : 1;
  }

  /** Keeps what is heard now for the page, and what began for whoever asks what happened. */
  private noteSounds(tick: number): void {
    const list = this.core.sounds();
    if (!list) return;
    const { heard, began } = splitSounds(list);
    for (const [entity, sound] of began) this.record('sound', entity, this.soundNames.get(sound) ?? '', tick);
    this.heardIsNews ||= !sameHeard(heard, this.heard);
    this.heard = heard;
  }

  /** Whether a script has asked for the game that follows since the last time. */
  takeFinished(): boolean {
    const { finished } = this;
    this.finished = false;
    return finished;
  }

  /** What is heard now, for the page: nothing when it is the same as the last time. */
  takeHeard(): number[] | undefined {
    if (!this.heardIsNews) return undefined;
    this.heardIsNews = false;
    return this.heard;
  }

  /** After a failure: refuses further script calls and finishes an interrupted step in the core, so the world stays consistent and drawable. */
  halt(): void {
    this.halted = true;
    if (this.inStep) {
      this.inStep = false;
      try {
        this.core.stepEnd();
      } catch {
        // The core has no game; there is nothing to finish.
      }
    }
  }

  /** Allows script calls again after `halt` (hot reload recovers a failed game this way). */
  resume(): void {
    this.halted = false;
  }

  get stopped(): boolean {
    return this.halted;
  }

  /** Tells the scripts what happened. True while a cinematic plays: then they have nothing else to do in this step. */
  private dispatchEvents(): boolean {
    let from = 0;
    for (;;) {
      const r = this.rawCall({ op: 'events', from }) as { n: number; film?: boolean; ev: [string, number, (number | string)?, string?][] };
      for (const ev of r.ev) this.deliver(ev);
      from += r.ev.length;
      if (r.ev.length === 0 || from >= r.n) return r.film === true;
    }
  }

  /** Keeps what the core reported, bounded, so that tests and agents can ask what happened in the last steps. */
  private record(kind: EventRecord['kind'], a: number, b: number | string | undefined, tick = this.core.tick): void {
    this.eventLog.push(b === undefined ? { tick, kind, a } : { tick, kind, a, b });
    if (this.eventLog.length > MAX_EVENT_LOG + 200) {
      const dropped = this.eventLog.splice(0, this.eventLog.length - MAX_EVENT_LOG);
      this.eventsLostThrough = Math.max(this.eventsLostThrough, dropped[dropped.length - 1]?.tick ?? -1);
    }
  }

  /** Events at or after tick `since`, oldest first, at most `limit`. `lost` means older events than the log keeps may have been missed. */
  eventsSince(since: number, limit: number): { events: EventRecord[]; more: boolean; lost: boolean } {
    const matching = this.eventLog.filter((e) => e.tick >= since);
    return { events: matching.slice(0, limit), more: matching.length > limit, lost: this.eventsLostThrough >= since };
  }

  private deliver(ev: [string, number, (number | string)?, string?]): void {
    const [kind, a, b, c] = ev;
    this.record(kind as EventRecord['kind'], a, b);
    switch (kind) {
      case 'enter':
      case 'exit': {
        const name = kind === 'enter' ? 'onTriggerEnter' : 'onTriggerExit';
        const other = b as number;
        const first = this.behaviors.get(a);
        if (first) this.invoke(first, name, this.entity(other));
        const second = this.behaviors.get(other);
        if (second) this.invoke(second, name, this.entity(a));
        break;
      }
      case 'marker': {
        const rec = this.behaviors.get(a);
        if (rec) this.invoke(rec, 'onAnimationEvent', b as string);
        break;
      }
      case 'sprite': {
        const rec = this.behaviors.get(a);
        if (rec) this.invoke(rec, 'onSpriteFinished');
        break;
      }
      case 'animation': {
        const rec = this.behaviors.get(a);
        if (rec) this.invoke(rec, 'onAnimationFinished');
        break;
      }
      // What happens in a story is for everybody: a door may wait for it.
      case 'dialogue':
      case 'dialogueEnd': {
        const name = kind === 'dialogue' ? 'onDialogueEvent' : 'onDialogueEnd';
        for (const rec of this.order.slice()) this.invoke(rec, name, b as string, this.entity(a));
        break;
      }
      case 'cinematic':
        for (const rec of this.order.slice()) this.invoke(rec, 'onCinematicEvent', b as string, c);
        break;
      case 'cinematicEnd':
        for (const rec of this.order.slice()) this.invoke(rec, 'onCinematicEnd', b as string);
        break;
    }
  }

  private invoke(rec: BehaviorRec, name: Callback, ...args: unknown[]): void {
    if (!rec.live) return;
    const fn = (rec.inst as unknown as Record<string, unknown>)[name];
    if (typeof fn !== 'function') return;
    const t0 = this.opts.now();
    if (t0 - this.stepStart > this.limits.stepBudgetMs) {
      throw this.failure({
        kind: 'limit',
        message: `the step used more than ${this.limits.stepBudgetMs} ms of script time; stopped before ${rec.script}.${name}`,
        script: rec.script,
        callback: name,
        entity: rec.id,
      });
    }
    const previous = this.current;
    this.current = { rec, name };
    try {
      const result: unknown = Reflect.apply(fn, rec.inst, args);
      if (result instanceof Promise) throw new ScriptApiError(`${name} returned a promise; callbacks must be plain functions (async work is not available)`);
    } catch (e) {
      throw this.fail(e, rec, name);
    } finally {
      this.current = previous;
    }
    const took = this.opts.now() - t0;
    if (took > this.limits.slowCallbackMs) {
      this.stats.slow++;
      this.opts.log('warn', `${rec.script}.${name} took ${took.toFixed(1)} ms (entity ${rec.id})`);
    }
    this.flush();
  }

  /** After a callback: start behaviors spawned meanwhile and finish those whose entity is gone. */
  private flush(): void {
    if (this.flushing) return;
    this.flushing = true;
    try {
      let head = 0;
      for (;;) {
        const next = this.pendingStarts[head];
        if (next) {
          head++;
          this.invoke(next, 'onStart');
          continue;
        }
        this.pendingStarts = [];
        if (this.dirty) {
          this.dirty = false;
          this.sweep();
          if (this.pendingStarts.length > 0) {
            head = 0;
            continue;
          }
        }
        break;
      }
    } finally {
      this.flushing = false;
    }
  }

  private sweep(): void {
    for (const rec of this.order.slice()) {
      if (rec.live && !this.core.scriptAlive(rec.id)) this.finish(rec);
    }
    this.order = this.order.filter((r) => r.live);
  }

  /** Calls `onDestroy` for a behavior whose entity is gone and forgets it. */
  private finish(rec: BehaviorRec): void {
    const fn = (rec.inst as unknown as Record<string, unknown>).onDestroy;
    rec.live = false;
    this.behaviors.delete(rec.id);
    this.entities.delete(rec.id);
    if (typeof fn !== 'function') return;
    const previous = this.current;
    this.current = { rec, name: 'onDestroy' };
    try {
      Reflect.apply(fn, rec.inst, []);
    } catch (e) {
      throw this.fail(e, rec, 'onDestroy');
    } finally {
      this.current = previous;
    }
  }

  private destroyAll(): void {
    const old = this.order;
    this.order = [];
    this.pendingStarts = [];
    this.behaviors.clear();
    for (const rec of old) {
      if (rec.live) this.finish(rec);
    }
  }

  // -- Errors ------------------------------------------------------------------

  private failure(d: Diagnostic): ScriptFailure {
    return new ScriptFailure(d);
  }

  /** Turns anything a script threw into a diagnostic with a source position. */
  private fail(e: unknown, rec: BehaviorRec, callback: string): ScriptFailure {
    if (e instanceof ScriptFailure) return e;
    const err = e instanceof Error ? e : new Error(String(e));
    const kind = err instanceof ScriptLimitError ? 'limit' : err instanceof ScriptApiError ? 'api' : 'script';
    const d: Diagnostic = { kind, message: `${err.name === 'Error' ? '' : `${err.name}: `}${err.message}`, script: rec.script, callback, entity: rec.id };
    const mapped = this.mapStack(typeof err.stack === 'string' ? err.stack : '');
    if (mapped.top) {
      d.file = mapped.top.source;
      d.line = mapped.top.line;
      d.column = mapped.top.column;
    }
    if (mapped.text) d.stack = mapped.text;
    return new ScriptFailure(d);
  }

  /** Rewrites positions inside script modules to source files; frames elsewhere are dropped. */
  private mapStack(stack: string): { top: { source: string; line: number; column: number } | undefined; text: string } {
    let top: { source: string; line: number; column: number } | undefined;
    const lines: string[] = [];
    for (const f of parseStack(stack)) {
      const known = this.maps.get(f.url.replace(/\?.*$/, ''));
      if (!known) continue;
      const pos = known.map?.originalPosition(f.line, f.column);
      const where = pos ? `${pos.source}:${pos.line}:${pos.column}` : `${known.script}:${f.line}:${f.column}`;
      top ??= pos;
      lines.push(`at ${f.fn ? `${f.fn} (${where})` : where}`);
    }
    return { top, text: lines.join('\n') };
  }
}

/** What accessors of an entity look like inside the host (the public type is `Entity`). */
type EntityLike = object & { readonly id: number };
