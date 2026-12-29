/**
 * The headless runner page: what a headless Chrome loads to run a game for the
 * command API (`tools/src/headless/sandbox-runner.ts` drives it).
 *
 * It does what the runtime page does for a person, minus the person: it loads
 * a game's project and compiled scripts from its own origin, starts the script
 * Worker (the same Worker file, the same lockdown, the same Content Security
 * Policies), and runs fixed steps when asked, with the inputs it is given and
 * as fast as the Worker answers. Nothing here keeps time: a step is a step,
 * so a run is the same run whenever it is made.
 *
 * Its door is `window.retro32Runner`, called by the driver through the
 * browser's debugging pipe. The game's scripts run in a Worker and cannot
 * reach this page, and nothing here reads from the network except the game's
 * own files from this origin. Failures of the game are results, not
 * exceptions: a call returns `{ ok: false, failure }` and the page stays
 * usable (for the logs, say) until it is closed.
 */
import { QUALITY, Renderer } from '@retro32/renderer';
import { DEVICES, type Device, GameScreen, type PointerSample, type ProjectFile, parseProject, SceneMap, type StepInput } from '@retro32/runtime';
import type { Diagnostic, InspectQuery } from '@retro32/scripting';
import { LIMITS } from '@retro32/scripting/limits';
import type { LogEntry, RecordNews } from '@retro32/scripting/messages';
import { WorkerFailure, WorkerPort } from '@retro32/scripting/worker-port';
import { artOf, effekseerFor, fetchBytes, fetchScripts, fetchText, GAME_ID, joltFor } from './game-files.ts';

/** Log lines kept between two reads of the log. */
const KEPT_LOGS = 2000;
/** Steps one `advance` call may run, however they are split into segments. */
const MAX_STEPS_PER_CALL = 5_000_000;

/** A run of identical steps. */
export interface Segment {
  steps: number;
  buttons: number;
  move: [number, number];
  look: [number, number];
  pointer?: PointerSample;
  device?: Device;
}

export interface OpenInfo {
  stepHz: number;
  abi: number;
  packetVersion: string;
  scripts: number;
  warnings: string[];
  /** What could be done with the saved game that was handed in. */
  save?: RecordNews;
}

export interface Failure {
  diagnostic: Diagnostic;
  /** The Worker was ended: nothing more can be read from this game. A script error leaves the Worker alive (the logs and the state can still be read). */
  terminated: boolean;
}

/**
 * What a call returns. A call that fails says why in `message` (and in `diagnostic` when the Worker reported it), and
 * `failure` says whether the game itself has failed: a question the core refused leaves it `undefined`.
 */
export type Outcome<T> = ({ ok: true } & T) | { ok: false; message: string; tick: number; diagnostic?: Diagnostic; failure?: Failure };

interface Session {
  id: string;
  project: ProjectFile;
  port: WorkerPort;
  /** Set when the Worker reported a failure on its own (not as the answer to a request). */
  asyncFailure: Failure | undefined;
}

let wasmBytes: ArrayBuffer | undefined;
let session: Session | undefined;
let screen: GameScreen | undefined;
/** The game whose art the screen has. */
let shown: Session | undefined;
let kept: LogEntry[] = [];
let droppedLogs = 0;

function onLog(logs: LogEntry[], dropped: number): void {
  kept.push(...logs);
  droppedLogs += dropped;
  if (kept.length > KEPT_LOGS) {
    droppedLogs += kept.length - KEPT_LOGS;
    kept = kept.slice(kept.length - KEPT_LOGS);
  }
}

function failureOf(s: Session | undefined): Failure | undefined {
  if (!s) return undefined;
  if (s.port.terminated) return { diagnostic: s.port.terminated, terminated: true };
  if (s.port.failure) return { diagnostic: s.port.failure, terminated: false };
  return s.asyncFailure;
}

function messageOf(e: unknown): string {
  if (e instanceof WorkerFailure) return e.diagnostic.message;
  return (e instanceof Error ? `${e.name}: ${e.message}` : String(e)).slice(0, 1900);
}

/** Runs a request against the current game and turns anything that goes wrong into a result. */
async function guard<T extends object>(run: (s: Session) => Promise<T>): Promise<Outcome<T>> {
  const s = session;
  if (!s) return { ok: false, message: 'no game is open', tick: 0 };
  try {
    return { ok: true, ...(await run(s)) };
  } catch (e) {
    const failure = failureOf(s);
    return {
      ok: false,
      message: messageOf(e),
      tick: s.port.tick,
      ...(e instanceof WorkerFailure ? { diagnostic: e.diagnostic } : {}),
      ...(failure ? { failure } : {}),
    };
  }
}

function closeSession(): void {
  const s = session;
  session = undefined;
  if (shown === s) shown = undefined;
  s?.port.dispose();
}

/** Starts a game: from the start, or where it was saved in the record `save`. */
async function open(id: string, save?: string): Promise<Outcome<{ info: OpenInfo }>> {
  if (!GAME_ID.test(id)) return { ok: false, message: `"${id}" is not a game id`, tick: 0 };
  closeSession();
  kept = [];
  droppedLogs = 0;
  try {
    wasmBytes ??= await fetchBytes('/retro32_ffi.wasm');
    const projectText = await fetchText(`/game/${id}/project.json`);
    const project = parseProject(projectText);
    const scripts = await fetchScripts(id, project, 1);
    let created: Session | undefined;
    const port = await WorkerPort.create({
      // The Worker gets its own copy of the core's bytes, which it takes over.
      wasm: wasmBytes.slice(0),
      jolt: joltFor(projectText),
      effekseer: effekseerFor(projectText),
      project: projectText,
      scripts,
      ...(save === undefined ? {} : { record: save, begin: 'saved' }),
      spawn: () => new Worker(new URL('./worker.js', import.meta.url), { type: 'module', name: `retro32:runner:${id}` }),
      onLog,
      onFailure: (diagnostic, terminated) => {
        if (created) created.asyncFailure ??= { diagnostic, terminated };
      },
    });
    created = { id, project, port, asyncFailure: undefined };
    session = created;
    const info = port.info;
    return {
      ok: true,
      info: {
        stepHz: port.stepHz,
        abi: info?.abi ?? 0,
        packetVersion: info?.packetVersion ?? '',
        scripts: info?.scripts ?? 0,
        warnings: info?.warnings ?? [],
        ...(info?.record ? { save: info.record } : {}),
      },
    };
  } catch (e) {
    return {
      ok: false,
      message: messageOf(e),
      tick: 0,
      ...(e instanceof WorkerFailure ? { diagnostic: e.diagnostic, failure: { diagnostic: e.diagnostic, terminated: true } } : {}),
    };
  }
}

/** A pixel of the picture, then 0, 1 or 2 for a pointer that is not there, is there or is pressed. */
function pointerOf(v: unknown): PointerSample {
  const [x, y, state] = Array.isArray(v) && v.length === 3 ? (v as unknown[]) : [];
  const pixel = (n: unknown): n is number => Number.isInteger(n) && (n as number) >= 0 && (n as number) <= 4095;
  if (!pixel(x) || !pixel(y) || (state !== 0 && state !== 1 && state !== 2)) throw new Error('a segment has an invalid pointer');
  return [x, y, state];
}

function checkSegments(segments: unknown): Segment[] {
  if (!Array.isArray(segments) || segments.length > 100_000) throw new Error('segments must be a list of at most 100000 items');
  let total = 0;
  const out: Segment[] = [];
  for (const s of segments as Record<string, unknown>[]) {
    const steps = s.steps;
    if (typeof steps !== 'number' || !Number.isInteger(steps) || steps < 0 || steps > MAX_STEPS_PER_CALL)
      throw new Error('a segment has an invalid steps count');
    total += steps;
    if (total > MAX_STEPS_PER_CALL) throw new Error(`a call may run at most ${MAX_STEPS_PER_CALL} steps`);
    const { buttons, move, look, pointer, device } = s;
    const axis = (v: unknown): [number, number] => {
      if (!Array.isArray(v) || v.length !== 2 || !v.every((x) => Number.isInteger(x) && x >= -127 && x <= 127))
        throw new Error('a segment has an invalid axis');
      return [v[0] as number, v[1] as number];
    };
    if (typeof buttons !== 'number' || !Number.isInteger(buttons) || buttons < 0 || buttons > 0xffff_ffff) throw new Error('a segment has invalid buttons');
    const segment: Segment = { steps, buttons, move: axis(move), look: axis(look) };
    if (pointer !== undefined) segment.pointer = pointerOf(pointer);
    if (device !== undefined) {
      if (!DEVICES.includes(device as Device)) throw new Error('a segment has an invalid device');
      segment.device = device as Device;
    }
    out.push(segment);
  }
  return out;
}

/**
 * Runs the segments one after the other, `LIMITS.stepsPerFrame` steps per request to the Worker. Stops early, between
 * requests, when `maxWallMs` has passed (`complete` is then false). A game that fails while running is a result:
 * `failure` says how, and `steps` how many steps ran before it.
 */
async function advance(
  segments: unknown,
  maxWallMs: number,
): Promise<Outcome<{ tick: number; steps: number; complete: boolean; stepMs: number; wallMs: number; record?: string; failure?: Failure }>> {
  let list: Segment[];
  try {
    list = checkSegments(segments);
  } catch (e) {
    return { ok: false, message: messageOf(e), tick: session?.port.tick ?? 0 };
  }
  const s = session;
  if (!s) return { ok: false, message: 'no game is open', tick: 0 };
  const started = performance.now();
  const startTick = s.port.tick;
  let steps = 0;
  let stepMs = 0;
  let complete = true;
  /** What the game keeps when it ends, as it was told last. */
  let record: string | undefined;
  let failure = failureOf(s);
  if (failure) return { ok: true, tick: startTick, steps, complete: false, stepMs, wallMs: 0, failure };
  try {
    outer: for (const seg of list) {
      const input: StepInput = {
        buttons: seg.buttons,
        move: seg.move,
        look: seg.look,
        ...(seg.pointer && { pointer: seg.pointer }),
        ...(seg.device && { device: seg.device }),
      };
      for (let left = seg.steps; left > 0; ) {
        if (performance.now() - started > maxWallMs) {
          complete = false;
          break outer;
        }
        const n = Math.min(left, LIMITS.stepsPerFrame);
        const f = await s.port.advance(new Array<StepInput>(n).fill(input), undefined);
        stepMs += f.stepMs;
        record = f.record ?? record;
        steps += n;
        left -= n;
      }
    }
  } catch (e) {
    if (!(e instanceof WorkerFailure)) throw e;
    complete = false;
    failure = failureOf(s) ?? { diagnostic: e.diagnostic, terminated: false };
    // The request that failed ran some of its steps; the core knows how many (an ended Worker cannot say).
    if (!s.port.terminated) {
      try {
        const reply = JSON.parse(await s.port.inspect({ entities: false })) as { tick?: unknown };
        if (typeof reply.tick === 'number') steps = reply.tick - startTick;
      } catch {
        // The count stays at the steps of the requests that were answered.
      }
    }
  }
  return {
    ok: true,
    tick: startTick + steps,
    steps,
    complete,
    stepMs,
    wallMs: performance.now() - started,
    ...(record === undefined ? {} : { record }),
    ...(failure ? { failure } : {}),
  };
}

function toBase64(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

/** Draws the game at its current state and returns it as a PNG. The screen is created on first use. */
async function screenshot(): Promise<Outcome<{ width: number; height: number; png: string; backend: string }>> {
  return guard(async (s) => {
    screen ??= await GameScreen.create(document.getElementById('view') as HTMLCanvasElement, {
      make: Renderer.create,
      onWarning: (m) => console.warn(`retro32: ${m}`),
    });
    // It is one picture to look at, so it may take its time.
    screen.quality = QUALITY.top;
    if (shown !== s) {
      // What the picture shows is found by drawing it; which scene the game is in does not matter for that.
      await screen.show(artOf(s.id, s.project, new SceneMap(s.project)));
      shown = s;
    }
    // Zero steps: this only builds the packet for the state as it is.
    const f = await s.port.advance([], 1);
    if (!f.packet) throw new Error('the Worker sent no packet');
    const { width, height, data } = (await screen.capture(f.packet)).pixels;
    const flat = document.createElement('canvas');
    flat.width = width;
    flat.height = height;
    const ctx = flat.getContext('2d');
    if (!ctx) throw new Error('no 2D canvas to encode the picture');
    ctx.putImageData(
      new ImageData(new Uint8ClampedArray(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer), width, height),
      0,
      0,
    );
    const blob = await new Promise<Blob>((ok, fail) => flat.toBlob((b) => (b ? ok(b) : fail(new Error('could not encode the picture'))), 'image/png'));
    return { width, height, png: toBase64(new Uint8Array(await blob.arrayBuffer())), backend: screen.renderer.diagnostics.backend };
  });
}

const api = {
  open,
  advance: (segments: unknown, maxWallMs: number) => advance(segments, maxWallMs),
  hash: () => guard(async (s) => ({ value: await s.port.query('hash') })),
  worldHash: () => guard(async (s) => ({ value: await s.port.query('worldHash') })),
  status: () => guard(async (s) => ({ value: await s.port.query('status') })),
  inspect: (query: InspectQuery) => guard(async (s) => ({ value: await s.port.inspect(query), tick: s.port.tick })),
  screenshot,
  /** Log lines written since the last call, and how many were dropped. */
  logs(): { logs: LogEntry[]; dropped: number } {
    const out = { logs: kept, dropped: droppedLogs };
    kept = [];
    droppedLogs = 0;
    return out;
  },
  failure: () => failureOf(session),
  tick: () => session?.port.tick ?? 0,
  close(): void {
    closeSession();
    kept = [];
    droppedLogs = 0;
  },
};

export type RunnerApi = typeof api;

(window as unknown as Record<string, unknown>).retro32Runner = api;
(window as unknown as Record<string, unknown>).retro32RunnerReady = true;
