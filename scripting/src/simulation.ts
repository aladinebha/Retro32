/**
 * The simulation that runs inside the script Worker: the WebAssembly core,
 * the script host and the compiled game scripts, driven one frame request at
 * a time. The Worker entry (`worker.ts`) wraps it in messages; tests and the
 * headless tools use it directly.
 */
import { GameCore, type RecordInfo, type StepInput } from '@retro32/runtime';
import { Bodies, startJolt } from './bodies.ts';
import { Effects, type EffekseerModule } from './effects.ts';
import { type Diagnostic, ScriptApiError, ScriptFailure } from './errors.ts';
import { type BehaviorClass, ScriptHost } from './host.ts';
import { INSPECT_REPLY_CHARS, type InspectQuery } from './inspect.ts';
import { LIMITS, type Limits } from './limits.ts';
import { hasEffects, hasLooseThings } from './loose.ts';
import type { Beginning, EffekseerBundle, JoltBundle, LogEntry, RecordNews, ScriptBundle } from './messages.ts';
import { SourceMap } from './sourcemap.ts';

export interface SimulationOptions {
  /** The core's WebAssembly bytes. */
  wasm: BufferSource;
  /** Project file text. */
  project: string;
  /** Jolt Physics, for a game with loose things: where it is, or its text. */
  jolt?: JoltBundle | undefined;
  /** Effekseer, for a game with effects. */
  effekseer?: EffekseerBundle | undefined;
  /** Compiled scripts to load, by asset id. */
  scripts: readonly ScriptBundle[];
  /** Loads a compiled script module from its URL. In the Worker this is dynamic `import()`. */
  importModule(url: string): Promise<unknown>;
  /** Makes an address to import a script from that came as its text. */
  addressOf?(code: string): string;
  /** Monotonic milliseconds, read before scripts could replace it. */
  now(): number;
  /** Makes a script URL absolute, as it appears in stack traces. Defaults to the URL itself. */
  resolveUrl?(url: string): string;
  limits?: Partial<Limits>;
  /** What the game kept when it ended last (`FrameResult.record`). */
  record?: string | undefined;
  /** How the game begins. Default: from the start. */
  begin?: Beginning | undefined;
  /** Another game follows this one: when a script asks for it, the frame ends with that step, and nothing of a new game happens. */
  goesOver?: boolean | undefined;
  /** Called after the host exists and before any script is loaded: the place to lock down the global scope. */
  beforeScripts?(host: ScriptHost): void;
}

export interface FrameResult {
  tick: number;
  stepMs: number;
  packetMs: number;
  /** A copy of the packet that the caller owns (to transfer), if one was wanted. */
  packet: ArrayBuffer | undefined;
  /** The scene that the game is in, if it came there since the last frame. */
  scene: string | undefined;
  /** What is heard now (`sound-list.ts` of the runtime), if that has changed. */
  heard: number[] | undefined;
  /** What is to be kept when the game ends (`SimulationOptions.record`), if that has changed. */
  record: string | undefined;
  /** The game is over, and the player wants the one that follows. */
  finished: boolean;
  /** How fast the next steps should come (`world.pace`); 1 is as fast as the game is made. */
  pace: number;
  logs: LogEntry[];
  droppedLogs: number;
}

/** Turns anything thrown out of the host into a diagnostic. */
export function toDiagnostic(e: unknown): Diagnostic {
  if (e instanceof ScriptFailure) return e.diagnostic;
  if (e instanceof ScriptApiError) return { kind: 'api', message: e.message };
  const err = e instanceof Error ? e : new Error(String(e));
  return { kind: 'worker', message: `${err.name}: ${err.message}` };
}

/** What the core says to a record, short enough for a message: a damaged one can hold names of any length, and thousands of them. */
function news(info: RecordInfo): RecordNews {
  const cut = (s: string, max: number) => (s.length > max ? `${s.slice(0, max - 1)}…` : s);
  const { saved, problem, notes } = info;
  return {
    saved: saved && { scene: saved.scene, point: saved.point, steps: saved.steps },
    problem: problem && { id: problem.id, message: cut(problem.message, 500) },
    notes: notes.slice(0, 20).map((n) => cut(n, 300)),
  };
}

/** Starts Jolt for the loose things of the game. */
async function looseThings(host: ScriptHost, { jolt, addressOf, importModule }: SimulationOptions): Promise<Bodies> {
  const url = jolt?.url ?? (jolt?.code === undefined ? undefined : addressOf?.(jolt.code));
  if (url === undefined) throw new ScriptFailure({ kind: 'load', message: 'this game has loose things (Body3D), and Jolt Physics is missing (jolt.js)' });
  return new Bodies(await startJolt(await importModule(url)), (request) => host.ask(request));
}

/** Starts Effekseer with the effects of the game. */
async function effects({ project, effekseer, addressOf, importModule }: SimulationOptions, stepHz: number): Promise<Effects> {
  const url = effekseer?.url ?? (effekseer?.code === undefined ? undefined : addressOf?.(effekseer.code));
  if (url === undefined) throw new ScriptFailure({ kind: 'load', message: 'this game has effects, and Effekseer is missing (effekseer.js)' });
  try {
    return await Effects.start((await importModule(url)) as EffekseerModule, project, stepHz);
  } catch (e) {
    throw new ScriptFailure({ kind: 'load', message: e instanceof Error ? e.message : String(e) });
  }
}

export class Simulation {
  readonly core: GameCore;
  readonly host: ScriptHost;
  /** What can be done with the record that was handed in, if one was. */
  record: RecordNews | undefined;
  private begun = false;
  /** Nobody was told yet which scene the game is in. */
  private arrived = false;
  /** Set when a script failed; the game does not run any more. */
  failure: Diagnostic | undefined;
  private logs: LogEntry[] = [];
  private droppedLogs = 0;
  private opts: SimulationOptions;
  private limits: Limits;
  readonly warnings: string[] = [];
  scriptCount = 0;

  private constructor(core: GameCore, opts: SimulationOptions) {
    this.core = core;
    this.opts = opts;
    this.limits = { ...LIMITS, ...opts.limits };
    this.host = new ScriptHost(core, { log: (level, text) => this.log(level, text), now: opts.now, limits: opts.limits });
  }

  /** Loads the core and the project, locks down (via `beforeScripts`), loads the scripts and begins the game, unless it is to wait for `begin`. */
  static async create(opts: SimulationOptions): Promise<Simulation> {
    const core = await GameCore.fromBytes(opts.wasm);
    core.load(opts.project);
    const sim = new Simulation(core, opts);
    if (opts.record !== undefined) sim.record = news(core.readRecord(opts.record));
    // Before the lockdown: it takes what Jolt starts with away.
    if (hasLooseThings(opts.project)) sim.host.loose = await looseThings(sim.host, opts);
    if (hasEffects(opts.project)) sim.host.effects = await effects(opts, core.stepHz);
    opts.beforeScripts?.(sim.host);
    const classes = await sim.loadScripts(opts.scripts);
    sim.host.setScripts(classes);
    sim.scriptCount = classes.size;
    if (opts.begin !== 'wait') sim.begin(opts.begin === 'saved');
    return sim;
  }

  /** Begins the game: with `goOn` where it was saved, if it was, and else from the start. Returns whether it goes on. */
  begin(goOn: boolean): boolean {
    if (this.failure) throw new ScriptFailure(this.failure);
    if (this.begun) throw new ScriptFailure({ kind: 'worker', message: 'the game has begun already' });
    this.begun = true;
    this.arrived = true;
    // A core that has just loaded a game is at its start.
    const goesOn = this.record !== undefined && this.core.begin(goOn);
    try {
      this.host.start();
    } catch (e) {
      throw this.fail(e);
    }
    return goesOn;
  }

  private log(level: LogEntry['level'], text: string): void {
    if (this.logs.length >= LIMITS.logLinesPerFrame) {
      this.droppedLogs++;
      return;
    }
    this.logs.push({ level, text, tick: this.core.tick });
  }

  /** Imports every script module and checks that its default export is a class. */
  private async loadScripts(bundles: readonly ScriptBundle[]): Promise<Map<string, BehaviorClass>> {
    const classes = new Map<string, BehaviorClass>();
    let total = 0;
    for (const b of bundles) {
      let map: SourceMap | undefined;
      if (b.map !== undefined) {
        try {
          map = new SourceMap(JSON.parse(b.map));
        } catch (e) {
          this.warnings.push(`script "${b.id}": ignoring its source map (${e instanceof Error ? e.message : String(e)})`);
        }
      }
      total += b.map?.length ?? 0;
      const url = b.url ?? this.opts.addressOf?.(b.code ?? '');
      if (url === undefined) throw new ScriptFailure({ kind: 'load', message: `script "${b.id}" came without an address`, script: b.id });
      this.host.registerSource(this.opts.resolveUrl?.(url) ?? url, b.id, map);
      let mod: { default?: unknown; library?: unknown };
      try {
        mod = (await this.opts.importModule(url)) as { default?: unknown; library?: unknown };
      } catch (e) {
        const err = e instanceof Error ? e : new Error(String(e));
        throw new ScriptFailure({ kind: 'load', message: `script "${b.id}" failed to load: ${err.name}: ${err.message}`, script: b.id });
      }
      // Code for other scripts, which have it in them already.
      if (mod.default === undefined && mod.library === true) continue;
      if (typeof mod.default !== 'function') {
        throw new ScriptFailure({ kind: 'load', message: `script "${b.id}" must export a class that extends Behavior as its default export`, script: b.id });
      }
      classes.set(b.id, mod.default as BehaviorClass);
    }
    if (total > this.limits.totalScriptBytes * 2) throw new ScriptFailure({ kind: 'load', message: 'source maps are too large' });
    return classes;
  }

  /**
   * Replaces the game's scripts with new ones, between steps. The world and
   * the game variables stay as they are; every behavior is destroyed and
   * created again from the new code, so script-private state starts over.
   * If a new script fails to load, nothing changes. A game stopped by an
   * error runs again if the new scripts start.
   */
  async reload(bundles: readonly ScriptBundle[]): Promise<number> {
    const classes = await this.loadScripts(bundles);
    this.host.setScripts(classes);
    this.scriptCount = classes.size;
    this.failure = undefined;
    this.host.resume();
    if (!this.begun) return classes.size;
    try {
      this.host.start();
    } catch (e) {
      throw this.fail(e);
    }
    return classes.size;
  }

  private near = 1;

  /** Runs `inputs.length` fixed steps with scripts, then builds a packet for `alpha` if one is wanted. */
  frame(inputs: readonly StepInput[], alpha: number | undefined, near = 1): FrameResult {
    if (this.failure) throw new ScriptFailure(this.failure);
    if (!this.begun) throw new ScriptFailure({ kind: 'worker', message: 'a frame was asked for before the game has begun' });
    const t0 = this.opts.now();
    try {
      for (const input of inputs) {
        if (this.host.step(input)) this.arrived = true;
        if (this.opts.goesOver && this.host.finished) break;
      }
    } catch (e) {
      throw this.fail(e);
    }
    const t1 = this.opts.now();
    let packet: ArrayBuffer | undefined;
    if (alpha !== undefined) {
      if (near !== this.near) this.core.setNear(near);
      this.near = near;
      const view = this.core.packet(alpha);
      const whole = this.host.effects?.addTo(view) ?? view;
      packet = (whole === view ? view.slice() : whole).buffer as ArrayBuffer;
    }
    const t2 = this.opts.now();
    const record = this.takeRecord();
    const scene = this.arrived ? String(this.core.status().scene) : undefined;
    this.arrived = false;
    const logs = this.logs;
    const droppedLogs = this.droppedLogs;
    this.logs = [];
    this.droppedLogs = 0;
    return {
      tick: this.core.tick,
      stepMs: t1 - t0,
      packetMs: t2 - t1,
      packet,
      scene,
      heard: this.host.takeHeard(),
      record,
      finished: this.host.takeFinished(),
      pace: this.host.pace,
      logs,
      droppedLogs,
    };
  }

  /** What is to be kept, if that has changed. A game that wants to keep more than there is room for is told, and goes on. */
  private takeRecord(): string | undefined {
    try {
      return this.core.takeRecord();
    } catch (e) {
      if (!(e instanceof RangeError)) throw this.fail(e);
      this.log('error', `the game was not saved: ${e.message}`);
      return undefined;
    }
  }

  /** Records the failure, stops the scripts and finishes the interrupted step in the core so the last state can still be drawn. */
  fail(e: unknown): ScriptFailure {
    const d = toDiagnostic(e);
    this.failure ??= d;
    this.host.halt();
    return e instanceof ScriptFailure ? e : new ScriptFailure(d);
  }

  /** Logs written since the last frame (for failures, which end the frame early). */
  takeLogs(): { logs: LogEntry[]; droppedLogs: number } {
    const out = { logs: this.logs, droppedLogs: this.droppedLogs };
    this.logs = [];
    this.droppedLogs = 0;
    return out;
  }

  hash(): string {
    return this.core.hash();
  }

  /**
   * Answers an inspection (see `inspect.ts`) as JSON text of at most `INSPECT_REPLY_CHARS` characters: the entities the
   * core lists, then the game variables, the status, what is heard and the recent events if they were asked for and still fit (what
   * does not is named in `omitted`). Reads only; the state hash is the same before and after.
   */
  inspect(q: InspectQuery): string {
    const parts: string[] = [`"hash":"${this.core.hash()}"`, `"worldHash":"${this.core.worldHash()}"`, `"memoryBytes":${this.core.memoryBytes}`];
    let head = `{"tick":${this.core.tick}`;
    if (q.entities !== false) {
      const request: Record<string, unknown> = { op: 'inspect' };
      for (const key of ['ids', 'name', 'tag', 'has', 'fields', 'after', 'limit'] as const) if (q[key] !== undefined) request[key] = q[key];
      const reply = this.core.scriptCall(JSON.stringify(request));
      if (reply.startsWith('{"e":')) {
        const e = JSON.parse(reply) as { m?: string };
        throw new ScriptApiError(`inspect: ${e.m ?? 'the core refused the request'}`);
      }
      // The reply is one JSON object that starts with the tick; its other members become ours.
      head = reply.slice(0, -1);
    }
    const optional: [string, () => string][] = [];
    if (q.status) optional.push(['status', () => `"status":${this.status()}`]);
    if (q.vars) optional.push(['vars', () => `"vars":${this.vars()}`]);
    if (q.sounds) optional.push(['sounds', () => `"sounds":${this.core.scriptCall('{"op":"sounds"}')}`]);
    if (q.events) {
      const { since, limit } = q.events;
      optional.push([
        'events',
        () => {
          const r = this.host.eventsSince(since, limit ?? 100);
          return `"events":${JSON.stringify(r.events)}${r.more ? ',"eventsMore":true' : ''}${r.lost ? ',"eventsLost":true' : ''}`;
        },
      ]);
    }
    const omitted: string[] = [];
    let text = `${head},${parts.join(',')}`;
    for (const [name, make] of optional) {
      const piece = make();
      if (text.length + piece.length + 100 > INSPECT_REPLY_CHARS) omitted.push(name);
      else text += `,${piece}`;
    }
    if (omitted.length > 0) text += `,"omitted":${JSON.stringify(omitted)}`;
    return `${text}}`;
  }

  private vars(): string {
    const r = this.core.scriptCall('{"op":"vars"}');
    const v = JSON.parse(r) as { vars?: unknown };
    return JSON.stringify(v.vars ?? {});
  }

  worldHash(): string {
    return this.core.worldHash();
  }

  status(): string {
    return JSON.stringify(this.core.status());
  }
}
