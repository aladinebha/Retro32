/**
 * Loose things: Jolt Physics, beside the core.
 *
 * The core knows what is loose and what is solid (`core/crates/engine/src/body.rs`); Jolt works out how the loose things
 * fall and roll, once in every step, after the scripts and before the core ends the step. It is the same single-threaded
 * WebAssembly everywhere, and it hears of everything in the same order, so a replay comes out the same.
 *
 * Whoever walks is moved by the core and not by Jolt: here they are pillars that push what is in their way.
 */
import { ScriptApiError, ScriptFailure } from './errors.ts';
import type { JoltBody, JoltModule, JoltVec } from './jolt-types.ts';

/** Taken before the lockdown, which leaves the scripts only what is the same in every browser; a square root is. */
const { sqrt } = Math;

/** So many loose things can be in a scene. */
export const MAX_BODIES = 1024;
/** Numbers of one of each in the core's answer. */
const SOLID = 8;
const BODY = 20;
const WALKER = 7;
/** Bodies in one message to the core. */
const AT_ONCE = 100;
/** Loose things are not thrown faster than this, in metres and in turns of one radian a second. */
const FASTEST = 40;
const SPIN = 30;
/** Somebody who gets further than this in one step has not walked. */
const LEAP = 0.6;
/** A blow that changes the speed by less than this is not told. */
const KNOCK = 1.2;
const GRAVITY = 14;
/** What falls this far below everything is left alone. */
const BOTTOM = -300;

const [STILL, LOOSE, WALKS] = [0, 1, 2];

interface Loose {
  /** Jolt's name for it. */
  body: JoltBody;
  mass: number;
  /** Where it was told to the core, so that nothing is told twice. */
  told: string;
}

export interface Told {
  clock: number;
  walkers: number[];
  anew?: boolean;
  gone?: number[];
  solids?: number[];
  bodies?: number[];
  next?: number;
}

export interface Knock {
  id: number;
  speed: number;
  x: number;
  y: number;
  z: number;
}

export class Bodies {
  private readonly jolt: JoltModule;
  private readonly ask: (request: object) => unknown;
  private readonly world;
  private readonly system;
  private readonly all;
  private readonly solids = new Map<number, JoltBody>();
  private readonly loose = new Map<number, Loose>();
  private readonly walkers = new Map<number, { body: JoltBody; x: number; y: number; z: number }>();
  private seen: number | undefined;
  /** What the scripts have asked for in this step. */
  private wishes: (() => void)[] = [];
  /** What was hit in the last step. */
  knocks: Knock[] = [];
  private readonly a: JoltVec;
  private readonly b: JoltVec;
  private readonly at;
  private readonly turn;

  /** `jolt` is the module that `jolt.js` gives; `ask` calls the core. */
  constructor(jolt: JoltModule, ask: (request: object) => unknown) {
    this.jolt = jolt;
    this.ask = ask;
    const settings = new jolt.JoltSettings();
    settings.mMaxBodies = 8192;
    settings.mMaxBodyPairs = 8192;
    settings.mMaxContactConstraints = 4096;
    settings.mMaxWorkerThreads = 0;
    const pairs = new jolt.ObjectLayerPairFilterTable(3);
    pairs.EnableCollision(STILL, LOOSE);
    pairs.EnableCollision(LOOSE, LOOSE);
    pairs.EnableCollision(LOOSE, WALKS);
    const [resting, moving] = [new jolt.BroadPhaseLayer(0), new jolt.BroadPhaseLayer(1)];
    const layers = new jolt.BroadPhaseLayerInterfaceTable(3, 2);
    layers.MapObjectToBroadPhaseLayer(STILL, resting);
    layers.MapObjectToBroadPhaseLayer(LOOSE, moving);
    layers.MapObjectToBroadPhaseLayer(WALKS, moving);
    settings.mObjectLayerPairFilter = pairs;
    settings.mBroadPhaseLayerInterface = layers;
    settings.mObjectVsBroadPhaseLayerFilter = new jolt.ObjectVsBroadPhaseLayerFilterTable(layers, 2, pairs, 3);
    this.world = new jolt.JoltInterface(settings);
    jolt.destroy(settings);
    this.system = this.world.GetPhysicsSystem();
    this.all = this.system.GetBodyInterface();
    this.a = new jolt.Vec3(0, -GRAVITY, 0);
    this.b = new jolt.Vec3(0, 0, 0);
    this.at = new jolt.RVec3(0, 0, 0);
    this.turn = new jolt.Quat(0, 0, 0, 1);
    this.system.SetGravity(this.a);
  }

  has(id: number): boolean {
    return this.loose.has(id);
  }

  /** Whether it moves. */
  awake(id: number): boolean {
    const one = this.loose.get(id);
    return one !== undefined && this.all.IsActive(one.body.GetID());
  }

  /** Its speed, in metres a second. */
  velocity(id: number): { x: number; y: number; z: number } {
    const one = this.loose.get(id);
    if (!one) return { x: 0, y: 0, z: 0 };
    const v = one.body.GetLinearVelocity();
    return { x: v.GetX(), y: v.GetY(), z: v.GetZ() };
  }

  /** Makes it faster by this, and with `spin` it turns. What came in this very step is there when this is done. */
  push(id: number, x: number, y: number, z: number, spin?: readonly [number, number, number]): void {
    this.wishes.push(() => {
      const one = this.loose.get(id);
      if (!one) return;
      this.a.Set(x, y, z);
      if (spin) this.b.Set(...spin);
      else this.b.Set(0, 0, 0);
      const name = one.body.GetID();
      this.all.ActivateBody(name);
      this.all.AddLinearAndAngularVelocity(name, this.a, this.b);
    });
  }

  /** Everything loose around a point flies away from it: at the point itself with `speed`, and at the edge with nothing. `up` is how much of that lifts. */
  blast(x: number, y: number, z: number, radius: number, speed: number, up: number): void {
    this.wishes.push(() => {
      for (const one of this.loose.values()) {
        const p = one.body.GetCenterOfMassPosition();
        const [dx, dy, dz] = [p.GetX() - x, p.GetY() - y, p.GetZ() - z];
        const far = sqrt(dx * dx + dy * dy + dz * dz);
        if (far >= radius) continue;
        // What is heavy flies less far: 10 kg as it is said.
        const v = speed * (1 - far / radius) * Math.min(1.5, sqrt(10 / one.mass));
        const d = Math.max(far, 0.05);
        this.a.Set((dx / d) * v, (Math.max(0, dy) / d + up) * v, (dz / d) * v);
        // It turns about the line that lies across its way.
        this.b.Set((dz / d) * v * 0.8, 0, (-dx / d) * v * 0.8);
        const name = one.body.GetID();
        this.all.ActivateBody(name);
        this.all.AddLinearAndAngularVelocity(name, this.a, this.b);
      }
    });
  }

  /** One step of everything loose. */
  step(dt: number): void {
    this.hear(this.ask({ op: 'bodies', ...(this.seen === undefined ? {} : { seen: this.seen }) }) as Told, dt);
    for (const wish of this.wishes) wish();
    this.wishes = [];
    if (this.loose.size === 0) {
      this.knocks = [];
      return;
    }
    const before = new Map<Loose, [number, number, number]>();
    for (const one of this.loose.values()) {
      if (!one.body.IsActive()) continue;
      const v = one.body.GetLinearVelocity();
      before.set(one, [v.GetX(), v.GetY() - GRAVITY * dt, v.GetZ()]);
    }
    this.world.Step(dt, 1);
    this.knocks = [];
    let list: number[] = [];
    for (const [id, one] of this.loose) {
      const was = before.get(one);
      if (!was && !one.body.IsActive()) continue;
      const v = one.body.GetLinearVelocity();
      const [dx, dy, dz] = was ? [v.GetX() - was[0], v.GetY() - was[1], v.GetZ() - was[2]] : [v.GetX(), v.GetY(), v.GetZ()];
      const speed = sqrt(dx * dx + dy * dy + dz * dz);
      const p = one.body.GetPosition();
      const place = [p.GetX(), p.GetY(), p.GetZ()].map(short) as [number, number, number];
      const q = one.body.GetRotation();
      const turn = [q.GetX(), q.GetY(), q.GetZ(), q.GetW()].map(short);
      if (speed > KNOCK) this.knocks.push({ id, speed, x: place[0], y: place[1], z: place[2] });
      if (place[1] < BOTTOM) this.all.DeactivateBody(one.body.GetID());
      const told = `${place},${turn}`;
      if (told === one.told) continue;
      one.told = told;
      list.push(id, ...place, ...turn);
      if (list.length >= AT_ONCE * 8) {
        this.ask({ op: 'bodiesSet', at: list });
        list = [];
      }
    }
    if (list.length > 0) this.ask({ op: 'bodiesSet', at: list });
  }

  /** What the core says has come, moved and gone. */
  private hear(first: Told, dt: number): void {
    if (first.anew) {
      for (const id of [...this.solids.keys()]) this.drop(this.solids, id);
      for (const id of [...this.loose.keys()]) this.dropLoose(id);
      for (const id of [...this.walkers.keys()]) this.dropWalker(id);
    }
    for (const id of first.gone ?? []) {
      this.drop(this.solids, id);
      this.dropLoose(id);
    }
    let many = 0;
    for (let told = first; ; ) {
      many += (told.solids?.length ?? 0) / SOLID;
      for (let i = 0; i < (told.solids?.length ?? 0); i += SOLID) this.solid((told.solids as number[]).slice(i, i + SOLID));
      for (let i = 0; i < (told.bodies?.length ?? 0); i += BODY) this.body((told.bodies as number[]).slice(i, i + BODY));
      if (told.next === undefined) break;
      told = this.ask({ op: 'bodies', ...(this.seen === undefined ? {} : { seen: this.seen }), from: told.next }) as Told;
    }
    this.seen = first.clock;
    if (many > 100) this.system.OptimizeBroadPhase();
    this.walk(first.walkers, dt);
  }

  private solid(n: readonly number[]): void {
    const [id, kind, x, y, z, hx, hy, hz] = n as [number, number, number, number, number, number, number, number];
    this.drop(this.solids, id);
    const { jolt } = this;
    this.a.Set(hx, hy, hz);
    const shape = kind === 1 ? new jolt.SphereShape(hx) : new jolt.BoxShape(this.a, Math.min(0.02, hx / 2, hy / 2, hz / 2));
    this.at.Set(x, y, z);
    this.turn.Set(0, 0, 0, 1);
    this.solids.set(id, this.make(shape, jolt.EMotionType_Static, STILL, 0.7, 0));
  }

  private body(n: readonly number[]): void {
    const [id = 0, , kind, hx = 0, hy = 0, hz = 0, ox = 0, oy = 0, oz = 0, mass = 1, friction = 0, bounce = 0, asleep] = n;
    const [x = 0, y = 0, z = 0, qx = 0, qy = 0, qz = 0, qw = 1] = n.slice(13);
    this.at.Set(x, y, z);
    this.turn.Set(qx, qy, qz, qw);
    const known = this.loose.get(id);
    if (known) {
      // The game has put it somewhere: there it is, and lies still, or falls when it is one that falls at once.
      const name = known.body.GetID();
      this.all.SetPositionAndRotation(name, this.at, this.turn, this.jolt.EActivation_Activate);
      this.a.Set(0, 0, 0);
      this.all.SetLinearAndAngularVelocity(name, this.a, this.a);
      if (asleep === 1) this.all.DeactivateBody(name);
      return;
    }
    if (this.loose.size >= MAX_BODIES) throw new ScriptFailure({ kind: 'limit', message: `a scene can have ${MAX_BODIES} loose things (Body3D) at once` });
    const { jolt } = this;
    const round = Math.min(0.02, hx / 3, hy / 3, hz / 3);
    this.a.Set(hx, hy, hz);
    let shape: unknown;
    const spent: unknown[] = [];
    if (ox === 0 && oy === 0 && oz === 0) {
      shape = kind === 1 ? new jolt.SphereShape(hx) : kind === 2 ? new jolt.CylinderShape(hy, hx, round) : new jolt.BoxShape(this.a, round);
    } else {
      const plain =
        kind === 1 ? new jolt.SphereShapeSettings(hx) : kind === 2 ? new jolt.CylinderShapeSettings(hy, hx, round) : new jolt.BoxShapeSettings(this.a, round);
      this.b.Set(ox, oy, oz);
      const same = new jolt.Quat(0, 0, 0, 1);
      const placed = new jolt.RotatedTranslatedShapeSettings(this.b, same, plain);
      shape = placed.Create().Get();
      spent.push(placed, same);
    }
    const quick = Math.min(hx, hy, hz) < 0.12;
    const made = this.make(shape, jolt.EMotionType_Dynamic, LOOSE, friction, bounce, { mass, quick, asleep: asleep === 1 });
    // They hold the shape until the body does.
    for (const thing of spent) jolt.destroy(thing);
    this.loose.set(id, { body: made, mass, told: '' });
  }

  private make(
    shape: unknown,
    motion: number,
    layer: number,
    friction: number,
    bounce: number,
    weight?: { mass: number; quick: boolean; asleep: boolean },
  ): JoltBody {
    const { jolt } = this;
    const s = new jolt.BodyCreationSettings(shape, this.at, this.turn, motion, layer);
    s.mFriction = friction;
    s.mRestitution = bounce;
    if (weight) {
      s.mOverrideMassProperties = jolt.EOverrideMassProperties_CalculateInertia;
      s.mMassPropertiesOverride.mMass = weight.mass;
      s.mMaxLinearVelocity = FASTEST;
      s.mMaxAngularVelocity = SPIN;
      s.mAngularDamping = 0.35;
      if (weight.quick) s.mMotionQuality = jolt.EMotionQuality_LinearCast;
    }
    const body = this.all.CreateBody(s);
    jolt.destroy(s);
    if (!jolt.getPointer(body)) throw new ScriptFailure({ kind: 'limit', message: 'there are too many solid and loose things in this scene' });
    this.all.AddBody(body.GetID(), weight && !weight.asleep ? jolt.EActivation_Activate : jolt.EActivation_DontActivate);
    return body;
  }

  private walk(list: readonly number[], dt: number): void {
    const here = new Set<number>();
    for (let i = 0; i < list.length; i += WALKER) {
      const [id, x, y, z, hx, hy, hz] = list.slice(i, i + WALKER) as [number, number, number, number, number, number, number];
      here.add(id);
      this.at.Set(x, y, z);
      this.turn.Set(0, 0, 0, 1);
      const known = this.walkers.get(id);
      if (!known) {
        const wide = Math.max(hx, hz);
        const shape = new this.jolt.CapsuleShape(Math.max(0.01, hy - wide), wide);
        this.walkers.set(id, { body: this.make(shape, this.jolt.EMotionType_Kinematic, WALKS, 0.1, 0), x, y, z });
        continue;
      }
      const [dx, dy, dz] = [x - known.x, y - known.y, z - known.z];
      const name = known.body.GetID();
      const far = dx * dx + dy * dy + dz * dz;
      if (far > LEAP * LEAP) this.all.SetPositionAndRotation(name, this.at, this.turn, this.jolt.EActivation_Activate);
      // Somebody who stands is no news, once they have come to a stand.
      else if (far > 0 || known.body.IsActive()) this.all.MoveKinematic(name, this.at, this.turn, dt);
      [known.x, known.y, known.z] = [x, y, z];
    }
    for (const id of [...this.walkers.keys()]) if (!here.has(id)) this.dropWalker(id);
  }

  private drop(from: Map<number, JoltBody>, id: number): void {
    const body = from.get(id);
    if (!body) return;
    from.delete(id);
    this.end(body);
  }

  private dropLoose(id: number): void {
    const one = this.loose.get(id);
    if (!one) return;
    this.loose.delete(id);
    this.end(one.body);
  }

  private dropWalker(id: number): void {
    const one = this.walkers.get(id);
    if (!one) return;
    this.walkers.delete(id);
    this.end(one.body);
  }

  private end(body: JoltBody): void {
    const name = body.GetID();
    this.all.RemoveBody(name);
    this.all.DestroyBody(name);
  }
}

const short = (v: number): number => Math.round(v * 10_000) / 10_000;

/** Loads Jolt from the module that `jolt.js` is. */
export async function startJolt(module: unknown): Promise<JoltModule> {
  const make = (module as { default?: unknown }).default;
  if (typeof make !== 'function') throw new ScriptFailure({ kind: 'load', message: 'jolt.js is not Jolt Physics' });
  return (await make()) as JoltModule;
}

/** For the calls of scripts: three numbers that are numbers. */
export function vector(v: unknown, what: string): [number, number, number] {
  const { x, y, z } = (v ?? {}) as { x?: unknown; y?: unknown; z?: unknown };
  const ok = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && Math.abs(n) <= 1e6;
  if (!ok(x) || !ok(y) || !ok(z)) throw new ScriptApiError(`${what} needs { x, y, z }`);
  return [x, y, z];
}
