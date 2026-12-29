/**
 * The script Worker: runs the game's WebAssembly core and its gameplay scripts
 * off the page's thread, in the runtime origin, under its own Content Security
 * Policy (no network, no `eval`, scripts only from `/game/`).
 *
 * Start-up order matters and is the security-relevant part of this file:
 *   1. capture everything the Worker itself still needs (messaging, the clock,
 *      the URL constructor, dynamic `import`) in closures;
 *   2. load the core and the project;
 *   3. lock down the global scope (see `lockdown.ts`), and refuse to go on if
 *      that was not complete;
 *   4. only then import the game scripts, which find nothing but the `retro32`
 *      API and the language itself.
 *
 * Every message from the page is checked against `toWorker` before use, and a
 * script cannot send messages: `postMessage` is not reachable from it.
 */
import type { SentNumbers, StepInput } from '@retro32/runtime';
import { DEVICES } from '@retro32/runtime/engine';
import { ScriptApiError, ScriptFailure, ScriptLimitError } from './errors.ts';
import { lockdown } from './lockdown.ts';
import { type FromWorker, INPUT_NUMBERS, toWorker, tryParse } from './messages.ts';
import { Simulation, toDiagnostic } from './simulation.ts';

interface WorkerScope {
  postMessage(message: unknown, transfer?: Transferable[]): void;
  addEventListener(type: string, listener: (event: never) => void): void;
}

/** Set by the test build (`R32_TEST_NO_LOCKDOWN`), which leaves the global scope alone to test the layers beneath; never in the shipped Worker. */
declare const R32_TEST_NO_LOCKDOWN: boolean | undefined;

const scope = globalThis as unknown as WorkerScope;
const post = scope.postMessage.bind(scope);
const now = performance.now.bind(performance);
const Url = URL;
const Text = Blob;
const addressOf = URL.createObjectURL.bind(URL);
const base = location.href;

let sim: Simulation | undefined;
/** Messages are handled one at a time, in order, although loading scripts is asynchronous. */
let queue: Promise<void> = Promise.resolve();

function send(message: FromWorker, transfer: Transferable[] = []): void {
  post(message, transfer);
}

function flushLogs(s: Simulation): void {
  const { logs, droppedLogs } = s.takeLogs();
  if (logs.length > 0 || droppedLogs > 0) send({ type: 'log', logs, droppedLogs });
}

function fail(seq: number, e: unknown): void {
  if (sim) flushLogs(sim);
  send({ type: 'error', seq, diagnostic: toDiagnostic(e) });
}

/** Input values arrive as nine integers per step: buttons, move x and y, look x and y, pointer x and y, whether it is there or pressed, and the device. */
function decodeInputs(flat: readonly number[]): StepInput[] {
  if (flat.length % INPUT_NUMBERS !== 0) {
    throw new ScriptFailure({ kind: 'worker', message: `frame inputs must be a multiple of ${INPUT_NUMBERS} numbers` });
  }
  const out: StepInput[] = [];
  for (let i = 0; i < flat.length; i += INPUT_NUMBERS) {
    const [b, mx, my, lx, ly, x, y, state, used] = flat.slice(i, i + INPUT_NUMBERS) as SentNumbers;
    for (const axis of [mx, my, lx, ly]) {
      if (axis < -127 || axis > 127) throw new ScriptFailure({ kind: 'worker', message: `axis value ${axis} is outside -127..127` });
    }
    if (state < 0 || state > 2) throw new ScriptFailure({ kind: 'worker', message: `pointer state ${state} is not 0, 1 or 2` });
    const device = DEVICES[used];
    if (!device) throw new ScriptFailure({ kind: 'worker', message: `there is no device ${used}` });
    out.push({ buttons: b >>> 0, move: [mx, my], look: [lx, ly], pointer: [x, y, state], device });
  }
  return out;
}

async function handle(data: unknown): Promise<void> {
  const parsed = tryParse(toWorker, data);
  if (!parsed.ok) {
    send({ type: 'error', seq: 0, diagnostic: { kind: 'worker', message: `the Worker refused a message: ${parsed.error}` } });
    return;
  }
  const m = parsed.value;
  switch (m.type) {
    case 'init': {
      if (sim) {
        fail(0, new ScriptFailure({ kind: 'worker', message: 'the Worker is already running a game' }));
        return;
      }
      try {
        const created = await Simulation.create({
          wasm: m.wasm,
          project: m.project,
          jolt: m.jolt,
          effekseer: m.effekseer,
          scripts: m.scripts,
          limits: m.limits,
          record: m.record,
          begin: m.begin,
          goesOver: m.goesOver,
          now,
          importModule: (url) => import(url),
          addressOf: (code) => addressOf(new Text([code], { type: 'text/javascript' })),
          resolveUrl: (url) => new Url(url, base).href,
          beforeScripts(host) {
            if (typeof R32_TEST_NO_LOCKDOWN !== 'undefined' && R32_TEST_NO_LOCKDOWN) {
              (globalThis as Record<string, unknown>).__r32 = host.api;
              return;
            }
            const report = lockdown(globalThis as unknown as Record<string, unknown>, {
              console: host.console,
              expose: { __r32: host.api },
              // Reachable from a script without being exposed: the class of an entity, and of an error a call throws.
              freezeAlso: [...host.objectClasses(), ScriptApiError, ScriptLimitError, ScriptFailure],
            });
            if (report.failures.length > 0) {
              throw new ScriptFailure({
                kind: 'worker',
                message: `the script environment could not be locked down, so no script was run: ${report.failures.join('; ')}`,
              });
            }
          },
        });
        sim = created;
        send({
          type: 'ready',
          stepHz: created.core.stepHz,
          maxSteps: created.core.maxStepsPerFrame,
          abi: created.core.abiVersion,
          packetVersion: created.core.packetVersion,
          scripts: created.scriptCount,
          warnings: created.warnings.slice(0, 50),
          record: created.record,
        });
        flushLogs(created);
      } catch (e) {
        fail(0, e);
      }
      return;
    }
    case 'begin': {
      if (!sim) return fail(m.seq, new ScriptFailure({ kind: 'worker', message: 'begin before the game was loaded' }));
      try {
        send({ type: 'begun', seq: m.seq, goesOn: sim.begin(m.goOn) });
        flushLogs(sim);
      } catch (e) {
        fail(m.seq, e);
      }
      return;
    }
    case 'frame': {
      if (!sim) return fail(m.seq, new ScriptFailure({ kind: 'worker', message: 'frame requested before the game was loaded' }));
      try {
        const r = sim.frame(decodeInputs(m.inputs), m.alpha, m.near);
        send(
          {
            type: 'frame',
            seq: m.seq,
            tick: r.tick,
            stepMs: r.stepMs,
            packetMs: r.packetMs,
            scene: r.scene,
            packet: r.packet,
            heard: r.heard,
            record: r.record,
            finished: r.finished || undefined,
            pace: r.pace === 1 ? undefined : r.pace,
            logs: r.logs,
            droppedLogs: r.droppedLogs,
          },
          r.packet ? [r.packet] : [],
        );
      } catch (e) {
        fail(m.seq, e);
      }
      return;
    }
    case 'query': {
      if (!sim) return fail(m.seq, new ScriptFailure({ kind: 'worker', message: 'query before the game was loaded' }));
      try {
        const value = m.what === 'hash' ? sim.hash() : m.what === 'worldHash' ? sim.worldHash() : sim.status();
        send({ type: 'answer', seq: m.seq, value });
      } catch (e) {
        fail(m.seq, e);
      }
      return;
    }
    case 'inspect': {
      if (!sim) return fail(m.seq, new ScriptFailure({ kind: 'worker', message: 'inspect before the game was loaded' }));
      try {
        send({ type: 'answer', seq: m.seq, value: sim.inspect(m.query) });
      } catch (e) {
        fail(m.seq, e);
      }
      return;
    }
    case 'reload': {
      if (!sim) return fail(m.seq, new ScriptFailure({ kind: 'worker', message: 'reload before the game was loaded' }));
      try {
        const scripts = await sim.reload(m.scripts);
        send({ type: 'reloaded', seq: m.seq, scripts });
        flushLogs(sim);
      } catch (e) {
        fail(m.seq, e);
      }
      return;
    }
    case 'shutdown':
      sim = undefined;
      return;
  }
}

scope.addEventListener('message', (event: { data: unknown }) => {
  queue = queue.then(() => handle(event.data)).catch((e: unknown) => fail(0, e));
});

// A script that leaves a rejected promise or an error behind stops the game with a message instead of failing silently.
const unhandled = (e: unknown) => {
  const d = toDiagnostic(e);
  if (sim) sim.fail(new ScriptFailure(d));
  send({ type: 'error', seq: 0, diagnostic: d });
};
scope.addEventListener('unhandledrejection', (event: { reason: unknown; preventDefault(): void }) => {
  event.preventDefault();
  unhandled(event.reason instanceof Error ? event.reason : new Error(`unhandled promise rejection: ${String(event.reason)}`));
});
scope.addEventListener('error', (event: { error: unknown; message: string; preventDefault(): void }) => {
  event.preventDefault();
  unhandled(event.error instanceof Error ? event.error : new Error(event.message));
});
