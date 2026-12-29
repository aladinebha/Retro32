/**
 * The page's side of the script Worker: a `SimulationPort` that runs the
 * game by messages.
 *
 * The page trusts the Worker no more than it trusts a script. Every message
 * is checked against `fromWorker` (exact shape, bounded sizes) and counted
 * against a rate limit; an answer that does not match a pending request, a
 * malformed message, or a flood ends the Worker. A request the Worker does
 * not answer within the watchdog time (an endless loop in a script, say)
 * ends it too. Ending a Worker is `terminate()`, which does not depend on
 * the Worker's cooperation, and the game then shows the reason.
 */
import type { PortFrame, SimulationPort, StepInput } from '@retro32/runtime';
import { inputNumbers } from '@retro32/runtime/engine';
import type { Diagnostic } from './errors.ts';
import type { InspectQuery } from './inspect.ts';
import { LIMITS } from './limits.ts';
import {
  type Beginning,
  type EffekseerBundle,
  type FromWorker,
  fromWorker,
  inspectQuery,
  type JoltBundle,
  type LogEntry,
  RateLimit,
  type RecordNews,
  type ScriptBundle,
  type ToWorker,
  tryParse,
} from './messages.ts';

/** The part of `Worker` this class uses, so tests can supply their own. */
export interface WorkerLike {
  postMessage(message: unknown, transfer?: Transferable[]): void;
  terminate(): void;
  onmessage: ((event: MessageEvent) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
  onmessageerror: ((event: MessageEvent) => void) | null;
}

export interface WorkerPortOptions {
  /** Starts a Worker. In the browser: `() => new Worker(url, { type: 'module' })`. */
  spawn(): WorkerLike;
  wasm: ArrayBuffer;
  project: string;
  scripts: ScriptBundle[];
  /** Jolt Physics, for a game with loose things (`hasLooseThings`). */
  jolt?: JoltBundle | undefined;
  /** Effekseer, for a game with effects (`hasEffects`). */
  effekseer?: EffekseerBundle | undefined;
  /** What the game kept when it ended last (`PortFrame.record`). */
  record?: string | undefined;
  /** How the game begins. Default: from the start. One that waits is ready to begin at once (`WorkerPort.begin`). */
  begin?: Beginning | undefined;
  /** Another game follows this one: `PortFrame.finished` says when it is wanted. */
  goesOver?: boolean | undefined;
  /** Time allowed for loading the game and for each request after that (ms). */
  initWatchdogMs?: number;
  watchdogMs?: number;
  /** Limits passed on to the Worker's script host (tests use small ones). */
  limits?: { watchdogMs?: number; stepBudgetMs?: number; callsPerStep?: number };
  /** Called for log lines and for failures that happen between requests. */
  onLog?(logs: LogEntry[], dropped: number): void;
  onFailure?(d: Diagnostic, terminated: boolean): void;
  /** Clock and timers, replaceable for tests. */
  now?(): number;
}

export interface ReadyInfo {
  stepHz: number;
  maxSteps: number;
  abi: number;
  packetVersion: string;
  scripts: number;
  warnings: string[];
  /** What can be done with the `record` that was handed in. */
  record?: RecordNews;
}

export class WorkerFailure extends Error {
  override name = 'WorkerFailure';
  readonly diagnostic: Diagnostic;
  constructor(diagnostic: Diagnostic) {
    super(diagnostic.message);
    this.diagnostic = diagnostic;
  }
}

interface Pending {
  type: 'frame' | 'query' | 'inspect' | 'reload' | 'init' | 'begin';
  resolve(m: FromWorker): void;
  reject(e: WorkerFailure): void;
  timer: ReturnType<typeof setTimeout>;
}

/** Protocol violations tolerated before the Worker is ended: none for shapes, a few for stray answers. */
const MAX_STRAY = 3;
/** Parts in which the time for an answer is counted. */
const WATCHDOG_PARTS = 4;

export class WorkerPort implements SimulationPort {
  stepHz = 60;
  maxStepsPerFrame = 5;
  tick = 0;
  /** What the Worker reported when it was ready. */
  info: ReadyInfo | undefined;
  /** Set when the Worker was terminated; the port cannot be used again. */
  terminated: Diagnostic | undefined;
  /** Set when a script failed; the Worker is alive and a reload may recover it. */
  failure: Diagnostic | undefined;

  private worker: WorkerLike;
  private opts: WorkerPortOptions;
  private pending = new Map<number, Pending>();
  private seq = 0;
  private limiter: RateLimit;
  private stray = 0;
  private logLimiter: RateLimit;
  private readonly now: () => number;

  private constructor(opts: WorkerPortOptions) {
    this.opts = opts;
    this.now = opts.now ?? (() => performance.now());
    this.limiter = new RateLimit(LIMITS.messagesPerSecond, this.now);
    this.logLimiter = new RateLimit(LIMITS.logLinesPerSecond, this.now);
    this.worker = opts.spawn();
    this.worker.onmessage = (ev) => this.receive(ev.data);
    this.worker.onerror = (ev) => {
      ev.preventDefault();
      this.terminate({ kind: 'worker', message: `the script Worker failed${ev.message ? `: ${ev.message}` : ''}` });
    };
    this.worker.onmessageerror = () => this.terminate({ kind: 'worker', message: 'the script Worker sent a message that could not be read' });
  }

  /** Starts a Worker, loads the game into it and resolves when the Worker says it is ready. */
  static async create(opts: WorkerPortOptions): Promise<WorkerPort> {
    const port = new WorkerPort(opts);
    try {
      // Seq 0 is the answer to `init`, which has no sequence number of its own.
      const ready = port.request(0, 'init', opts.initWatchdogMs ?? LIMITS.initWatchdogMs, () => {
        const { wasm, project, jolt, effekseer, scripts, limits, record, begin, goesOver } = opts;
        const msg: ToWorker = { type: 'init', wasm, project, jolt, effekseer, scripts, limits, record, begin, goesOver };
        port.worker.postMessage(msg, [opts.wasm]);
      });
      const m = await ready;
      if (m.type !== 'ready') throw new WorkerFailure({ kind: 'worker', message: `the Worker answered init with "${m.type}"` });
      const { type: _t, ...info } = m;
      port.info = info;
      port.stepHz = m.stepHz;
      port.maxStepsPerFrame = m.maxSteps;
      return port;
    } catch (e) {
      // The caller gets no port, so nobody else can end this Worker: a game that fails to load (a script
      // that throws while loading, say) would otherwise leave a live Worker, and its core, behind.
      port.dispose();
      throw e;
    }
  }

  // -- Requests ------------------------------------------------------------------

  private request(seq: number, type: Pending['type'], timeoutMs: number, send: () => void): Promise<FromWorker> {
    if (this.terminated) return Promise.reject(new WorkerFailure(this.terminated));
    return new Promise<FromWorker>((resolve, reject) => {
      // A phone that wakes up finds every timer due at once, before the Worker could answer. So the time is counted in parts, and a sleep costs one of them.
      let left = WATCHDOG_PARTS;
      const watch = (): ReturnType<typeof setTimeout> =>
        setTimeout(() => {
          const waiting = this.pending.get(seq);
          if (waiting && --left > 0) {
            waiting.timer = watch();
            return;
          }
          this.terminate({
            kind: 'timeout',
            message: `the scripts did not answer within ${timeoutMs} ms (an endless loop?); the Worker was ended`,
          });
        }, timeoutMs / WATCHDOG_PARTS);
      const timer = watch();
      this.pending.set(seq, { type, resolve, reject, timer });
      try {
        send();
      } catch (e) {
        clearTimeout(timer);
        this.pending.delete(seq);
        reject(new WorkerFailure({ kind: 'worker', message: `could not send to the Worker: ${e instanceof Error ? e.message : String(e)}` }));
      }
    });
  }

  private next(): number {
    this.seq = this.seq >= 0x7fff_fffe ? 1 : this.seq + 1;
    return this.seq;
  }

  /** Fine things are drawn only from so many times as far as the game says, 0.1 to 1 (`Quality.near`). */
  near = 1;

  async advance(inputs: readonly StepInput[], alpha: number | undefined): Promise<PortFrame> {
    if (this.failure) throw new WorkerFailure(this.failure);
    if (inputs.length > LIMITS.stepsPerFrame)
      throw new WorkerFailure({ kind: 'limit', message: `a frame asked for ${inputs.length} steps; the limit is ${LIMITS.stepsPerFrame}` });
    const seq = this.next();
    const flat: number[] = [];
    for (const i of inputs) flat.push(...inputNumbers(i));
    const m = await this.request(seq, 'frame', this.opts.watchdogMs ?? LIMITS.watchdogMs, () => {
      const msg: ToWorker = { type: 'frame', seq, inputs: flat, alpha, ...(this.near < 1 ? { near: this.near } : {}) };
      this.worker.postMessage(msg);
    });
    if (m.type !== 'frame') throw new WorkerFailure({ kind: 'worker', message: `the Worker answered a frame with "${m.type}"` });
    this.tick = m.tick;
    if (m.logs.length > 0 || m.droppedLogs > 0) this.opts.onLog?.(m.logs, m.droppedLogs);
    const { tick, scene, heard, record, finished, pace, stepMs, packetMs } = m;
    return { tick, packet: m.packet ? new Uint8Array(m.packet) : undefined, scene, heard, record, finished, pace, stepMs, packetMs };
  }

  /** Begins a game that waits (`WorkerPortOptions.begin`): where it was saved with `goOn`, and else from the start. Says whether it goes on. */
  async begin(goOn: boolean): Promise<boolean> {
    const seq = this.next();
    // Beginning makes the first scene and starts its scripts, like loading does.
    const m = await this.request(seq, 'begin', this.opts.initWatchdogMs ?? LIMITS.initWatchdogMs, () => {
      const msg: ToWorker = { type: 'begin', seq, goOn };
      this.worker.postMessage(msg);
    });
    if (m.type !== 'begun') throw new WorkerFailure({ kind: 'worker', message: `the Worker answered begin with "${m.type}"` });
    return m.goesOn;
  }

  async query(what: 'hash' | 'worldHash' | 'status'): Promise<string> {
    const seq = this.next();
    const m = await this.request(seq, 'query', this.opts.watchdogMs ?? LIMITS.watchdogMs, () => {
      const msg: ToWorker = { type: 'query', seq, what };
      this.worker.postMessage(msg);
    });
    if (m.type !== 'answer') throw new WorkerFailure({ kind: 'worker', message: `the Worker answered a query with "${m.type}"` });
    return m.value;
  }

  /**
   * Asks the running game what its world looks like (see `inspect.ts`). Reads only. A refused or failed question
   * is an error of the question: it does not stop the game.
   */
  async inspect(query: InspectQuery): Promise<string> {
    // A malformed question is the asker's mistake: it never reaches the Worker, which would take it for a broken page and end the game.
    const checked = tryParse(inspectQuery, query);
    if (!checked.ok) throw new WorkerFailure({ kind: 'api', message: `inspect: ${checked.error}` });
    const seq = this.next();
    const m = await this.request(seq, 'inspect', this.opts.watchdogMs ?? LIMITS.watchdogMs, () => {
      const msg: ToWorker = { type: 'inspect', seq, query };
      this.worker.postMessage(msg);
    });
    if (m.type !== 'answer') throw new WorkerFailure({ kind: 'worker', message: `the Worker answered an inspect request with "${m.type}"` });
    return m.value;
  }

  /** Swaps in new compiled scripts (see `Simulation.reload`). On success a failed game may run again. */
  async reload(scripts: ScriptBundle[]): Promise<number> {
    const seq = this.next();
    const m = await this.request(seq, 'reload', this.opts.initWatchdogMs ?? LIMITS.initWatchdogMs, () => {
      const msg: ToWorker = { type: 'reload', seq, scripts };
      this.worker.postMessage(msg);
    });
    if (m.type !== 'reloaded') throw new WorkerFailure({ kind: 'worker', message: `the Worker answered a reload with "${m.type}"` });
    this.failure = undefined;
    return m.scripts;
  }

  /** Ends the Worker. Safe to call at any time. */
  dispose(): void {
    if (this.terminated) return;
    this.terminate({ kind: 'worker', message: 'the game was closed' }, false);
  }

  // -- Messages from the Worker ---------------------------------------------------------

  private receive(data: unknown): void {
    if (this.terminated) return;
    const parsed = tryParse(fromWorker, data);
    if (!parsed.ok) {
      this.terminate({ kind: 'worker', message: `the script Worker sent an invalid message and was ended (${parsed.error})` });
      return;
    }
    const m = parsed.value;
    // Answers to the page's own requests are paced by the page; only what nobody asked for is counted against the Worker.
    switch (m.type) {
      case 'log':
        if (this.flooding()) return;
        this.acceptLogs(m.logs, m.droppedLogs);
        return;
      case 'error': {
        // A reload that could not load the new scripts changes nothing: the game keeps running with the old ones.
        // A question about the world that the core refused (an `api` error) changes nothing about the game; any other
        // failure while answering, a trap in the core for one, means the game cannot be trusted any more.
        const asked = this.pending.get(m.seq)?.type;
        const harmless = (m.diagnostic.kind === 'load' && asked === 'reload') || (m.diagnostic.kind === 'api' && asked === 'inspect');
        if (!harmless) this.failure = m.diagnostic;
        const waiting = m.seq === 0 && !this.pending.has(0) ? [...this.pending.keys()] : [m.seq];
        let delivered = false;
        for (const key of waiting) delivered = this.settle(key, m) || delivered;
        if (!delivered) {
          if (this.flooding()) return;
          this.opts.onFailure?.(m.diagnostic, false);
        }
        return;
      }
      case 'ready':
        if (!this.settle(0, m) && !this.flooding()) this.strayMessage('ready');
        return;
      case 'frame':
      case 'answer':
      case 'reloaded':
      case 'begun':
        if (!this.settle(m.seq, m) && !this.flooding()) this.strayMessage(m.type);
        return;
    }
  }

  /** Counts one unrequested message; true (and the Worker is ended) when there were too many in the last second. */
  private flooding(): boolean {
    if (this.limiter.allow()) return false;
    this.terminate({
      kind: 'limit',
      message: `the script Worker sent more than ${LIMITS.messagesPerSecond} messages in a second that nobody asked for; it was ended`,
    });
    return true;
  }

  /** Delivers a message to the request it answers; false if nothing was waiting for it. */
  private settle(seq: number, m: FromWorker): boolean {
    const p = this.pending.get(seq);
    if (!p) return false;
    const expected = { frame: 'frame', query: 'answer', inspect: 'answer', reload: 'reloaded', init: 'ready', begin: 'begun' }[p.type];
    if (m.type !== 'error' && m.type !== expected) {
      // Ending the Worker rejects this request too, because it is still pending.
      this.terminate({
        kind: 'worker',
        message: `the script Worker answered ${p.type === 'inspect' || p.type === 'init' ? 'an' : 'a'} ${p.type} request with "${m.type}" and was ended`,
      });
      return true;
    }
    this.pending.delete(seq);
    clearTimeout(p.timer);
    if (m.type === 'error') p.reject(new WorkerFailure(m.diagnostic));
    else p.resolve(m);
    return true;
  }

  private strayMessage(type: string): void {
    if (++this.stray > MAX_STRAY) this.terminate({ kind: 'worker', message: `the script Worker sent unrequested "${type}" messages and was ended` });
  }

  private acceptLogs(logs: LogEntry[], dropped: number): void {
    const kept: LogEntry[] = [];
    let extra = dropped;
    for (const l of logs) {
      if (this.logLimiter.allow()) kept.push(l);
      else extra++;
    }
    this.opts.onLog?.(kept, extra);
  }

  private terminate(d: Diagnostic, report = true): void {
    if (this.terminated) return;
    this.terminated = d;
    this.worker.onmessage = null;
    this.worker.onerror = null;
    this.worker.onmessageerror = null;
    this.worker.terminate();
    const failure = new WorkerFailure(d);
    for (const [key, p] of this.pending) {
      clearTimeout(p.timer);
      p.reject(failure);
      this.pending.delete(key);
    }
    if (report) this.opts.onFailure?.(d, true);
  }
}
