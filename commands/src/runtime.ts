/**
 * The running game, as the commands see it: one game at a time, started from
 * the project document, stepped with inputs the caller names, and read through
 * the runner's inspection. This file holds what is not about one command:
 * starting and ending a run, stepping in chunks that record a state hash every
 * 60 ticks (so a run can be saved as a replay without running it twice),
 * keeping what a game saves, evaluating conditions against the game, and
 * taking and comparing snapshots.
 */

import { inLanguage } from '@retro32/protocol/texts';
import { declaredNames } from '@retro32/protocol/variables';
import { buttonActions, type Device, POINTER, pointerUse } from '@retro32/runtime';
import { type SavedPlace, savedPlace } from '@retro32/runtime/saves';
import type { InspectQuery } from '@retro32/scripting';
import { LIMITS } from '@retro32/scripting/limits';
import type { LogEntry } from '@retro32/scripting/messages';
import { withImports } from '@retro32/scripting/script-imports';
import { type Condition, type ConditionResult, evaluate, type StateView } from './conditions.ts';
import { CommandError } from './errors.ts';
import { type Files, textOf } from './files.ts';
import { deepEqual, isObject, type Json, type JsonObject, type RJson, type RObject } from './json.ts';
import { artFilesOf, artProblems } from './models.ts';
import { type Failure, type InputSegment, type RunFiles, type Runner, RunnerError, type RunSession, type Screenshot, sameInput } from './runner.ts';
import type { ScriptDiagnostic } from './types.ts';

/** A state hash is recorded at every multiple of this many ticks (the replay files do the same). */
export const HASH_EVERY = 60;
export const MAX_SNAPSHOTS = 8;
const MAX_SNAPSHOT_CHARS = 4_000_000;
const MAX_LOG_LINES = 500;

export type RunnerKind = 'sandbox' | 'trusted';

export interface CompileOutput {
  scripts: { id: string; code: string; map: string }[];
  diagnostics: ScriptDiagnostic[];
}

export interface RuntimeOptions {
  /** The runner of a kind. Throws a CommandError RUNNER_UNAVAILABLE if there is none. */
  runner(kind: RunnerKind): Runner;
  compile(sources: readonly { id: string; file: string; text: string }[]): Promise<CompileOutput>;
  /** The person who started the host allowed games to run in this process (no protection). */
  allowTrusted: boolean;
}

/** The inputs of a step as a person or an agent writes them. */
export interface Held {
  /** -127 to 127 on each axis. */
  move?: [number, number];
  look?: [number, number];
  /** Names of button actions. */
  buttons?: string[];
  /** The mouse or a finger is pressed on this pixel of the picture. */
  press?: [number, number];
  /** The mouse is on this pixel and not pressed. */
  pointer?: [number, number];
  /** What the player uses (`input.device` in scripts). Left out, it is the keyboard. */
  device?: Device;
}

/** What to do for some ticks: hold these inputs. */
export interface StepItem extends Held {
  ticks: number;
}

/** What a game can be played with, to check the inputs that a test holds. */
export interface PlayedWith {
  buttons: readonly string[];
  pointer: boolean;
}

/** What to say when a game without the pointer is given one. */
export const NO_POINTER =
  '`press` and `pointer` are for games that use the mouse and fingers: set settings.input.pointer to true, or bind an action to it with "pointer": true (a game with a DialoguePlayer takes them as it is)';

/** One run of equal inputs, in the form a replay file keeps. */
export interface LoggedInput extends Held {
  steps: number;
}

/** A project ready to run: its scripts compiled. Starting several games from it compiles once. */
export interface Prepared {
  readonly project: RObject;
  readonly sources: readonly { id: string; file: string; text: string }[];
  readonly scripts: readonly { id: string; code: string; map: string }[];
  readonly pictures: readonly { source: string; bytes: Uint8Array }[];
}

/** How a game starts. */
export interface StartOptions {
  runner: RunnerKind;
  seed?: number;
  /** The language that the game is in; without it, the one that the project is written in. */
  language?: string | undefined;
  /** What a game has kept (`Run.record`): this one goes on where that one was saved. Without it, a game begins from the start. */
  save?: JsonObject | undefined;
}

export interface Run {
  readonly id: number;
  readonly session: RunSession;
  readonly kind: RunnerKind;
  /** What the game was started from (to tell whether the project has changed since). */
  readonly source: Prepared;
  readonly projectRevision: number;
  readonly projectId: string;
  readonly buttons: readonly string[];
  /** The game uses the mouse and fingers. */
  readonly pointer: boolean;
  readonly stepHz: number;
  readonly seed: number;
  readonly seedOverridden: boolean;
  readonly scripts: number;
  readonly startedAt: number;
  /** The language that it is in, when that is not the one of the project. */
  readonly language: string | undefined;
  /** What it began from, when it did not begin from the start. */
  readonly save: JsonObject | undefined;
  /** What it keeps when it ends, as the text that the core wrote; what it began from, as long as it has kept nothing itself. */
  record: string | undefined;
  tick: number;
  inputs: LoggedInput[];
  /** The segment that the last of `inputs` stands for. */
  lastInput: InputSegment | undefined;
  hashes: { step: number; hash: string }[];
  stepMs: number;
  wallMs: number;
  failure: Failure | undefined;
  logs: LogEntry[];
  droppedLogs: number;
}

export interface StepResult {
  tick: number;
  steps: number;
  complete: boolean;
  stoppedBecause: 'ticks' | 'condition' | 'failure' | 'time';
  /** With `until`: the results of the last evaluation. */
  until?: ConditionResult[];
  /** Where the game was saved last, if it was saved during this call. */
  saved?: SavedPlace;
  failure?: Failure;
  stepMs: number;
  wallMs: number;
}

export interface Snapshot {
  name: string;
  tick: number;
  scene: string;
  hash: string;
  worldHash: string;
  status: JsonObject;
  vars: JsonObject;
  entities: JsonObject[];
  chars: number;
  /** The part of the world it holds: a snapshot is only compared with one taken with the same filter. */
  filter: { tag?: string; has?: string; name?: string };
}

export class RuntimeController {
  private readonly opts: RuntimeOptions;
  private nextId = 1;
  private run: Run | undefined;
  /** What the game that was the current one last has kept. It outlives the game, as it does for somebody who plays. */
  private record: string | undefined;
  readonly snapshots = new Map<string, Snapshot>();

  constructor(opts: RuntimeOptions) {
    this.opts = opts;
  }

  get allowTrusted(): boolean {
    return this.opts.allowTrusted;
  }

  get current(): Run | undefined {
    return this.run;
  }

  /** What the current game, or the one that ended last, has kept: its saved game and the variables that always stay. */
  get kept(): { place: SavedPlace | undefined; record: JsonObject } | undefined {
    if (this.record === undefined) return undefined;
    return { place: savedPlace(this.record), record: parseReply(this.record) };
  }

  /** The running game, or a CommandError that says how to start one. */
  need(): Run {
    if (!this.run) throw new CommandError('INVALID_STATE', 'no game is running: start one with runtime.run');
    return this.run;
  }

  /** What a project can be played with: the names of its button actions, in the bit order the runner takes, and whether it uses the mouse and fingers. */
  playedWith(project: RObject): PlayedWith {
    const settings = (project.settings ?? {}) as { input?: Parameters<typeof buttonActions>[0] };
    return { buttons: buttonActions(settings.input), pointer: pointerUse(project as Parameters<typeof pointerUse>[0]) !== false };
  }

  /** Compiles the scripts of a project. A script that does not compile is a VALIDATION_FAILED that lists the diagnostics. */
  async prepare(project: RObject, files: Files): Promise<Prepared> {
    const assets = (Array.isArray(project.assets) ? project.assets : []).filter(
      (a): a is RObject & { id: string; source: string } => isObject(a) && a.kind === 'script' && typeof a.id === 'string' && typeof a.source === 'string',
    );
    const declared = declaredNames(project);
    const sources = withImports(
      assets.map((a) => ({ id: a.id, file: a.source, text: textOf(files, a.source) ?? '', declared })),
      (file) => textOf(files, file),
    );
    const compiled = sources.length > 0 ? await this.opts.compile(sources) : { scripts: [], diagnostics: [] };
    if (compiled.diagnostics.length > 0) {
      const first = compiled.diagnostics[0] as ScriptDiagnostic;
      throw new CommandError(
        'VALIDATION_FAILED',
        `the scripts do not compile (${compiled.diagnostics.length} problem${compiled.diagnostics.length === 1 ? '' : 's'}), first: ${first.file}${first.line > 0 ? `:${first.line}:${first.column}` : ''} ${first.code}: ${first.message}`,
        {
          diagnostics: compiled.diagnostics.slice(0, 20) as unknown as Json[],
          total: compiled.diagnostics.length,
        },
      );
    }
    const problems = artProblems(project, files);
    if (problems.length > 0)
      throw new CommandError(
        'VALIDATION_FAILED',
        `the game cannot be shown (${problems.length} problem${problems.length === 1 ? '' : 's'} with what it is drawn with), first: ${problems[0]}`,
        {
          issues: problems.slice(0, 20),
          total: problems.length,
        },
      );
    const pictures = artFilesOf(project).flatMap((source) => {
      const bytes = files.get(source);
      return bytes instanceof Uint8Array ? [{ source, bytes }] : [];
    });
    return { project, sources, scripts: compiled.scripts, pictures };
  }

  /** Starts a game from a prepared project and returns it without making it the current one (the caller ends it with `release`). */
  async launch(prepared: Prepared, revision: number, o: StartOptions): Promise<Run> {
    const project = prepared.project;
    const settings = (project.settings ?? {}) as { simulation?: { fixedStepHz?: number; seed?: number }; input?: Parameters<typeof buttonActions>[0] };
    const seed = o.seed ?? settings.simulation?.seed ?? 0;
    const spoken = inLanguage(project, o.language);
    const text = JSON.stringify(
      o.seed === undefined
        ? spoken
        : { ...spoken, settings: { ...(project.settings as RObject), simulation: { ...(settings.simulation as RObject), seed: o.seed } } },
    );
    const record = o.save && JSON.stringify(o.save);
    if (record !== undefined && record.length > LIMITS.recordChars) throw unusable('it is longer than a saved game can be');
    const runner = this.opts.runner(o.runner);
    let session: RunSession;
    try {
      session = await runner.open({
        project: text,
        scripts: prepared.scripts,
        pictures: prepared.pictures,
        ...(record === undefined ? {} : { save: record }),
      } satisfies RunFiles);
    } catch (e) {
      throw fromRunnerError(e);
    }
    // A player whose saved game cannot be used gets a new game. Whoever asks for this one wants to know.
    const problem = session.info.save?.problem;
    if (problem) {
      await session.close().catch(() => undefined);
      throw unusable(problem.message, problem.id);
    }
    return {
      id: this.nextId++,
      session,
      kind: o.runner,
      source: prepared,
      projectRevision: revision,
      projectId: typeof project.id === 'string' ? project.id : '',
      buttons: buttonActions(settings.input),
      pointer: this.playedWith(project).pointer,
      stepHz: session.info.stepHz,
      seed,
      seedOverridden: o.seed !== undefined,
      scripts: session.info.scripts,
      startedAt: Date.now(),
      language: o.language,
      save: o.save,
      record,
      tick: 0,
      inputs: [],
      lastInput: undefined,
      hashes: [],
      stepMs: 0,
      wallMs: 0,
      failure: undefined,
      logs: [],
      droppedLogs: 0,
    };
  }

  /** Ends the current game, compiles the project and starts a new game that becomes the current one. */
  async start(project: RObject, files: Files, revision: number, o: StartOptions): Promise<Run> {
    await this.stop();
    const run = await this.launch(await this.prepare(project, files), revision, o);
    this.run = run;
    this.record = run.record;
    return run;
  }

  /** Ends a game that `launch` started. */
  async release(run: Run): Promise<void> {
    if (this.run === run) this.run = undefined;
    await run.session.close().catch(() => undefined);
  }

  /** True if the project or the scripts it runs are not what the game was started from (other files of the project do not matter). */
  stale(run: Run, project: RObject, files: Files): boolean {
    if (!deepEqual(run.source.project, project)) return true;
    return run.source.sources.some((s) => files.get(s.file) !== s.text);
  }

  /** Ends the running game, if there is one. Snapshots stay (they belong to what was seen, not to the process), and so does what the game has kept. */
  async stop(): Promise<Run | undefined> {
    const run = this.run;
    this.run = undefined;
    if (run) await run.session.close().catch(() => undefined);
    return run;
  }

  /** Ends the game and the runners. */
  async close(): Promise<void> {
    await this.stop();
    for (const kind of ['sandbox', 'trusted'] as const) {
      try {
        await this.opts.runner(kind).close();
      } catch {
        // a runner that never started has nothing to close
      }
    }
  }

  /** The input of a step item as the runner takes it. Unknown action names are refused with the list of known ones. */
  toSegment(run: Run, item: StepItem, steps: number): InputSegment {
    let mask = 0;
    for (const name of item.buttons ?? []) {
      const bit = run.buttons.indexOf(name);
      if (bit < 0)
        throw new CommandError(
          'INVALID_PARAMS',
          `"${name}" is not a button action of this project; the actions are: ${run.buttons.join(', ') || 'none'} (settings.input.actions)`,
        );
      mask |= 1 << bit;
    }
    const at = item.press ?? item.pointer;
    if (at && !run.pointer) throw new CommandError('INVALID_PARAMS', NO_POINTER);
    const segment: InputSegment = { steps, buttons: mask >>> 0, move: item.move ?? [0, 0], look: item.look ?? [0, 0] };
    if (at) segment.pointer = [at[0], at[1], item.press ? POINTER.pressed : POINTER.there];
    if (item.device) segment.device = item.device;
    return segment;
  }

  /**
   * Runs the items in order. Steps are run in chunks that end at multiples of `HASH_EVERY` ticks, where the state hash is
   * recorded; with `until`, also every `every` ticks, where the conditions are evaluated (the call ends when all hold).
   */
  async step(run: Run, items: readonly StepItem[], o: { until?: Condition[]; every?: number; maxWallMs: number }): Promise<StepResult> {
    const started = performance.now();
    const view = this.view(run);
    const every = Math.max(1, o.every ?? 5);
    const before = JSON.stringify(savedPlace(run.record ?? ''));
    let steps = 0;
    let stepMs = 0;
    let stopped: StepResult['stoppedBecause'] = 'ticks';
    let until: ConditionResult[] | undefined;
    // Validate every item before the first step: a mistake in the last one must not leave the game half-way.
    for (const item of items) this.toSegment(run, item, 1);
    if (run.failure) return { tick: run.tick, steps: 0, complete: false, stoppedBecause: 'failure', failure: run.failure, stepMs: 0, wallMs: 0 };
    outer: for (const item of items) {
      let left = item.ticks;
      while (left > 0) {
        const budget = o.maxWallMs - (performance.now() - started);
        if (budget <= 0) {
          stopped = 'time';
          break outer;
        }
        const toBoundary = HASH_EVERY - (run.tick % HASH_EVERY);
        const chunk = Math.min(left, toBoundary, o.until ? every : left);
        const out = await this.guard(run, () => run.session.step([this.toSegment(run, item, chunk)], { maxWallMs: budget }));
        view.invalidate();
        run.tick = out.tick;
        run.stepMs += out.stepMs;
        run.wallMs += out.wallMs;
        stepMs += out.stepMs;
        steps += out.steps;
        left -= out.steps;
        if (out.record !== undefined) {
          run.record = out.record;
          if (this.run === run) this.record = out.record;
        }
        logInput(run, item, out.steps, this.toSegment(run, item, 1));
        if (out.steps > 0 && run.tick % HASH_EVERY === 0 && !run.hashes.some((h) => h.step === run.tick)) {
          run.hashes.push({ step: run.tick, hash: await this.guard(run, () => run.session.hash()) });
        }
        if (out.failure) {
          run.failure = out.failure;
          stopped = 'failure';
          break outer;
        }
        if (!out.complete) {
          stopped = 'time';
          break outer;
        }
        if (o.until && o.until.length > 0) {
          until = await Promise.all(o.until.map((c) => evaluate(c, view)));
          if (until.every((r) => r.passed)) {
            stopped = 'condition';
            break outer;
          }
        }
      }
    }
    const place = savedPlace(run.record ?? '');
    return {
      tick: run.tick,
      steps,
      complete: stopped === 'ticks' || stopped === 'condition',
      stoppedBecause: stopped,
      ...(until ? { until } : {}),
      ...(place && JSON.stringify(place) !== before ? { saved: place } : {}),
      ...(run.failure ? { failure: run.failure } : {}),
      stepMs: Math.round(stepMs * 100) / 100,
      wallMs: Math.round((performance.now() - started) * 100) / 100,
    };
  }

  /** Runs a call against a game and turns what goes wrong into a CommandError; a game that cannot be used any more is dropped. */
  async guard<T>(run: Run, fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (e) {
      const err = fromRunnerError(e);
      if (e instanceof RunnerError && (e.code === 'RUNNER_FAILED' || e.code === 'CLOSED' || e.code === 'GAME_TERMINATED')) {
        if (this.run === run && e.code !== 'GAME_TERMINATED') this.run = undefined;
      }
      throw err;
    }
  }

  /** The game as conditions see it. Answers are kept until `invalidate()` so several conditions cost one question. */
  view(run: Run): StateView & { invalidate(): void } {
    const cache = new Map<string, Promise<unknown>>();
    const ask = async (q: InspectQuery): Promise<JsonObject> => parseReply(await this.guard(run, () => run.session.inspect(q)));
    const memo = <T>(key: string, make: () => Promise<T>): Promise<T> => {
      let v = cache.get(key) as Promise<T> | undefined;
      if (!v) {
        v = make();
        cache.set(key, v);
      }
      return v;
    };
    const both = (): Promise<{ status: JsonObject; vars: JsonObject }> =>
      memo('both', async () => {
        const r = await ask({ entities: false, status: true, vars: true });
        return { status: (isObject(r.status) ? r.status : {}) as JsonObject, vars: (isObject(r.vars) ? r.vars : {}) as JsonObject };
      });
    return {
      invalidate: () => {
        cache.clear();
      },
      tick: () => run.tick,
      failed: () => run.failure !== undefined,
      status: async () => (await both()).status,
      vars: async () => (await both()).vars,
      entities: (select, component) => {
        const q: InspectQuery = {
          limit: component ? 3 : 1,
          fields: component ? [component as never] : [],
          ...(select.id !== undefined ? { ids: [select.id] } : {}),
          ...(select.name !== undefined ? { name: select.name } : {}),
          ...(select.tag !== undefined ? { tag: select.tag } : {}),
          ...(select.has !== undefined ? { has: select.has as never } : {}),
        };
        return memo(`e${JSON.stringify(q)}`, async () => {
          const r = await ask(q);
          return { entities: (Array.isArray(r.entities) ? r.entities : []) as JsonObject[], total: typeof r.total === 'number' ? r.total : 0 };
        });
      },
      events: (since) =>
        memo(`v${since}`, async () => {
          const r = await ask({ entities: false, events: { since, limit: 200 } });
          return (Array.isArray(r.events) ? r.events : []) as JsonObject[];
        }),
      hash: (world) => memo(`h${world}`, () => this.guard(run, () => (world ? run.session.worldHash() : run.session.hash()))),
    };
  }

  /** The head of the game's state: tick, scene, hashes, memory, status and variables (no entities). */
  async glance(run: Run): Promise<JsonObject> {
    return parseReply(await this.guard(run, () => run.session.inspect({ entities: false, status: true, vars: true })));
  }

  /** Pulls the log lines the game wrote since the last call into the run's own buffer, and returns them. */
  async collectLogs(run: Run): Promise<void> {
    const got = await this.guard(run, () => run.session.logs());
    run.logs.push(...got.logs);
    run.droppedLogs += got.dropped;
    if (run.logs.length > MAX_LOG_LINES) {
      run.droppedLogs += run.logs.length - MAX_LOG_LINES;
      run.logs.splice(0, run.logs.length - MAX_LOG_LINES);
    }
  }

  async screenshot(run: Run): Promise<Screenshot> {
    return this.guard(run, () => run.session.screenshot());
  }

  /** Reads the whole world (or the part `filter` picks) into a snapshot. */
  async capture(run: Run, name: string, filter: { tag?: string; has?: string; name?: string } = {}): Promise<Snapshot> {
    const entities: JsonObject[] = [];
    let after: number | undefined;
    let head: JsonObject = {};
    let chars = 0;
    for (let page = 0; page < 200; page++) {
      const q: InspectQuery = {
        limit: 500,
        ...(page === 0 ? { status: true, vars: true } : {}),
        ...(after !== undefined ? { after } : {}),
        ...(filter.tag ? { tag: filter.tag } : {}),
        ...(filter.name ? { name: filter.name } : {}),
        ...(filter.has ? { has: filter.has as never } : {}),
      };
      const r = parseReply(await this.guard(run, () => run.session.inspect(q)));
      if (page === 0) head = r;
      const got = (Array.isArray(r.entities) ? r.entities : []) as JsonObject[];
      for (const e of got) {
        chars += JSON.stringify(e).length;
        if (chars > MAX_SNAPSHOT_CHARS)
          throw new CommandError(
            'LIMIT_EXCEEDED',
            `the world is larger than a snapshot may be (${MAX_SNAPSHOT_CHARS} characters); take it with a filter (tag, name or has)`,
          );
        entities.push(e);
      }
      if (typeof r.next !== 'number') break;
      after = r.next;
    }
    return {
      name,
      tick: run.tick,
      scene: typeof head.scene === 'string' ? head.scene : '',
      hash: String(head.hash ?? ''),
      worldHash: String(head.worldHash ?? ''),
      status: (isObject(head.status) ? head.status : {}) as JsonObject,
      vars: (isObject(head.vars) ? head.vars : {}) as JsonObject,
      entities,
      chars,
      filter: { ...filter },
    };
  }

  remember(snapshot: Snapshot): void {
    if (!this.snapshots.has(snapshot.name) && this.snapshots.size >= MAX_SNAPSHOTS) {
      throw new CommandError(
        'LIMIT_EXCEEDED',
        `at most ${MAX_SNAPSHOTS} snapshots are kept; replace one by using its name again (runtime.snapshot) or start over with runtime.stop`,
      );
    }
    this.snapshots.set(snapshot.name, snapshot);
  }
}

const unusable = (why: string, problem = 'damaged'): CommandError =>
  new CommandError('VALIDATION_FAILED', `the game cannot begin from this save: ${why}`, { problem });

function parseReply(text: string): JsonObject {
  const v = JSON.parse(text) as unknown;
  if (!isObject(v)) throw new CommandError('RUNNER_FAILED', 'the runner answered something that is not an object');
  return v;
}

function logInput(run: Run, item: StepItem, steps: number, seg: InputSegment): void {
  if (steps <= 0) return;
  const last = run.inputs[run.inputs.length - 1];
  const same = run.lastInput && sameInput(run.lastInput, seg);
  if (last && same) last.steps += steps;
  else {
    // In the order of the project's settings, so that equal inputs always give an equal file.
    const buttons = run.buttons.filter((_, i) => (seg.buttons & (1 << i)) !== 0);
    run.inputs.push({ steps, ...heldOf({ ...item, buttons }) });
  }
  run.lastInput = seg;
}

/** The inputs that are held, without those that are at rest: what a replay file keeps. */
export function heldOf(i: Held): Held {
  const off = (v?: [number, number]): boolean => !v || (v[0] === 0 && v[1] === 0);
  return {
    ...(off(i.move) ? {} : { move: [...(i.move as [number, number])] }),
    ...(off(i.look) ? {} : { look: [...(i.look as [number, number])] }),
    ...(i.buttons && i.buttons.length > 0 ? { buttons: [...i.buttons] } : {}),
    ...(i.press ? { press: [...i.press] } : i.pointer ? { pointer: [...i.pointer] } : {}),
    ...(i.device && i.device !== 'keyboard' ? { device: i.device } : {}),
  };
}

export function fromRunnerError(e: unknown): CommandError {
  if (e instanceof CommandError) return e;
  if (e instanceof RunnerError) {
    const data: JsonObject = e.diagnostic ? { diagnostic: e.diagnostic as unknown as Json } : {};
    switch (e.code) {
      case 'RUNNER_UNAVAILABLE':
        return new CommandError('RUNNER_UNAVAILABLE', e.message, data);
      case 'START_FAILED':
        return new CommandError('RUNNER_FAILED', `the game could not start: ${e.message}`, data);
      case 'GAME_TERMINATED':
        return new CommandError('INVALID_STATE', `the game was ended (${e.message}) and cannot be read any more; start it again with runtime.run`, data);
      case 'CLOSED':
        return new CommandError('INVALID_STATE', 'the game is no longer running; start it again with runtime.run');
      case 'NOT_SUPPORTED':
        return new CommandError('NOT_SUPPORTED', e.message);
      case 'INVALID':
        return new CommandError('INVALID_PARAMS', e.message);
      default:
        return new CommandError('RUNNER_FAILED', e.message, data);
    }
  }
  return new CommandError('RUNNER_FAILED', `the runner failed: ${e instanceof Error ? e.message : String(e)}`.slice(0, 400));
}

/** What changed between two snapshots: the status and variables, and every entity that appeared, vanished or changed. */
export interface SnapshotDiff {
  status: { field: string; from: Json | null; to: Json | null }[];
  vars: { name: string; from: Json | null; to: Json | null }[];
  added: { id: number; name: string }[];
  removed: { id: number; name: string }[];
  changed: { id: number; name: string; changes: { path: string; from: Json | null; to: Json | null }[] }[];
  truncated: boolean;
}

const MAX_CHANGED = 200;
const MAX_FIELDS = 20;

function walk(path: string, a: RJson | undefined, b: RJson | undefined, out: { path: string; from: Json | null; to: Json | null }[]): void {
  if (out.length > MAX_FIELDS) return;
  if (deepEqual(a, b)) return;
  if (isObject(a) && isObject(b)) {
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) walk(`${path}/${k.replaceAll('~', '~0').replaceAll('/', '~1')}`, a[k], b[k], out);
    return;
  }
  if (Array.isArray(a) && Array.isArray(b) && a.length === b.length) {
    for (let i = 0; i < a.length; i++) walk(`${path}/${i}`, a[i], b[i], out);
    return;
  }
  out.push({ path, from: (a ?? null) as Json | null, to: (b ?? null) as Json | null });
}

function bag(a: JsonObject, b: JsonObject, skip: string[] = []): { key: string; from: Json | null; to: Json | null }[] {
  const out: { key: string; from: Json | null; to: Json | null }[] = [];
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (skip.includes(k) || deepEqual(a[k], b[k])) continue;
    out.push({ key: k, from: (a[k] ?? null) as Json | null, to: (b[k] ?? null) as Json | null });
  }
  return out;
}

export function diffSnapshots(a: Snapshot, b: Snapshot): SnapshotDiff {
  const before = new Map(a.entities.map((e) => [e.id as number, e]));
  const after = new Map(b.entities.map((e) => [e.id as number, e]));
  const out: SnapshotDiff = {
    status: bag(a.status, b.status, ['tick']).map((x) => ({ field: x.key, from: x.from, to: x.to })),
    vars: bag(a.vars, b.vars).map((x) => ({ name: x.key, from: x.from, to: x.to })),
    added: [],
    removed: [],
    changed: [],
    truncated: false,
  };
  for (const [id, e] of after) if (!before.has(id)) out.added.push({ id, name: String(e.name) });
  for (const [id, e] of before) {
    const now = after.get(id);
    if (!now) {
      out.removed.push({ id, name: String(e.name) });
      continue;
    }
    const changes: { path: string; from: Json | null; to: Json | null }[] = [];
    if (e.name !== now.name) changes.push({ path: '/name', from: e.name as Json, to: now.name as Json });
    if (e.parent !== now.parent) changes.push({ path: '/parent', from: (e.parent ?? null) as Json | null, to: (now.parent ?? null) as Json | null });
    if (!deepEqual(e.tags as RJson, now.tags as RJson))
      changes.push({ path: '/tags', from: (e.tags ?? null) as Json | null, to: (now.tags ?? null) as Json | null });
    walk('/components', e.components as RJson, now.components as RJson, changes);
    if (changes.length > 0) {
      if (out.changed.length >= MAX_CHANGED) out.truncated = true;
      else out.changed.push({ id, name: String(now.name), changes: changes.slice(0, MAX_FIELDS) });
      if (changes.length > MAX_FIELDS) out.truncated = true;
    }
  }
  return out;
}
