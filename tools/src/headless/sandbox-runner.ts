/**
 * The sandboxed runner: a game runs in headless Chrome, on a page that only
 * this runner serves, in the same script Worker, under the same lockdown and
 * Content Security Policies, as in the games page. Chrome starts with
 *
 *   - a throwaway profile (puppeteer's own temporary directory, removed when
 *     the browser closes) and no remote debugging port: the driver talks to
 *     Chrome through a pipe, so nothing on the machine can connect to it;
 *   - a capped JavaScript heap (`--max-old-space-size`), so a script that
 *     allocates until it dies takes down its own page and not the machine;
 *   - a proxy that does not exist (`socks5://127.0.0.1:1`) with every address
 *     except this runner's own port on its bypass list, so a page that
 *     somehow got past its Content Security Policy still could not reach the
 *     internet or another local service;
 *   - Chrome's own sandbox, except where it cannot run (as root, in a
 *     container), which is stated at start-up.
 *
 * Each run gets its own browser context and page. The answers of the page are
 * checked like every other message that comes from where a game runs: nothing
 * is used before it has been checked against its shape and size.
 *
 * What this does not do: it does not limit the CPU of the Chrome processes, and it
 * cannot stop memory that is allocated faster than it is looked at. The heap cap
 * covers the JavaScript heap only; the memory behind typed arrays and array
 * buffers is not in it, so a watchdog reads the Worker's heap and backing-store
 * sizes (`Runtime.getHeapUsage`) every quarter of a second and ends a game that
 * holds more than `maxMemoryMb`. A game that allocates a few gigabytes within
 * one step can still get ahead of it, and Chrome as a whole is not capped (the
 * core's own memory has its maximum of 256 MiB). It has been tried on Chrome only.
 * See `docs/security-model.md`.
 */
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_CALL_MS,
  type Failure,
  type InputSegment,
  MAX_STEPS_PER_CALL,
  type RunFiles,
  type RunInfo,
  type Runner,
  RunnerError,
  type RunSession,
  type Screenshot,
  type StepOutcome,
  tooLargeToRun,
} from '@retro32/commands/runner';
import { type InspectQuery, LIMITS } from '@retro32/scripting';
import { bool, diagnostic, float, int, list, logEntry, optional, recordInfo, shape, text, tryParse } from '@retro32/scripting/messages';
import puppeteer, { type Browser, type BrowserContext, type Page } from 'puppeteer-core';
import { chromePath, SOFTWARE_GPU_ARGS } from '../chrome.ts';
import { type RunnerServer, startRunnerServer } from './runner-server.ts';

const root = fileURLToPath(new URL('../../../', import.meta.url));

export interface SandboxOptions {
  /** Where the runner's files are (`pnpm build` writes them). Default: `dist/headless`. */
  dir?: string;
  /** The Chrome to start. Default: `CHROME_PATH`, or the usual places. */
  chrome?: string;
  /** Cap of the JavaScript heap of the browser's processes, in MiB. Default 384. */
  maxHeapMb?: number;
  /**
   * What a game's script Worker may hold in all, in MiB: its JavaScript heap plus the memory behind its typed arrays and
   * array buffers, which the heap cap does not cover. It is looked at every `memoryCheckMs`, so a game that keeps allocating is
   * stopped; one that allocates gigabytes inside a single step can get ahead of the check. Default 512.
   */
  maxMemoryMb?: number;
  /** How often the memory of a running game is looked at, in ms. Default 250. */
  memoryCheckMs?: number;
  /** Start Chrome without its own sandbox. Default: only when running as root, where Chrome refuses to start with it. */
  noSandbox?: boolean;
  /** Extra Chrome flags, for tests. */
  extraArgs?: string[];
  /** Time the browser may take to start (ms). Default 30000. */
  launchMs?: number;
}

/** The flags Chrome starts with. Exported so the tests can look at them. */
export function chromeArgs(runnerPort: number, o: { maxHeapMb: number; noSandbox: boolean; extra?: string[] }): string[] {
  return [
    ...SOFTWARE_GPU_ARGS,
    // A proxy nobody listens on, and loopback addresses taken off the implicit bypass list: only the runner's own port is reachable.
    '--proxy-server=socks5://127.0.0.1:1',
    `--proxy-bypass-list=<-loopback>;127.0.0.1:${runnerPort}`,
    `--js-flags=--max-old-space-size=${o.maxHeapMb}`,
    '--disable-background-networking',
    '--disable-component-update',
    '--disable-domain-reliability',
    '--disable-sync',
    '--no-first-run',
    '--no-default-browser-check',
    '--mute-audio',
    ...(o.noSandbox ? ['--no-sandbox'] : []),
    ...(o.extra ?? []),
  ];
}

// -- Checking what the page says ---------------------------------------------------------------------

const failureShape = shape({ diagnostic, terminated: bool });
const stepsMax = MAX_STEPS_PER_CALL;
const fail = shape({
  ok: bool,
  message: text(2000),
  tick: int(0, 0xffff_ffff),
  diagnostic: optional(diagnostic),
  failure: optional(failureShape),
});
const openOk = shape({
  ok: bool,
  info: shape({
    stepHz: int(1, 1000),
    abi: int(0, 1000),
    packetVersion: text(16),
    scripts: int(0, LIMITS.scripts),
    warnings: list(text(1000), 100),
    save: optional(recordInfo),
  }),
});
const stepOk = shape({
  ok: bool,
  tick: int(0, 0xffff_ffff),
  steps: int(0, stepsMax),
  complete: bool,
  stepMs: float(0, 1e12),
  wallMs: float(0, 1e12),
  record: optional(text(LIMITS.recordChars)),
  failure: optional(failureShape),
});
const textOk = shape({ ok: bool, value: text(), tick: optional(int(0, 0xffff_ffff)) });
const shotOk = shape({ ok: bool, width: int(1, 8192), height: int(1, 8192), png: text(24 * 1024 * 1024), backend: text(32) });
const logsReply = shape({ logs: list(logEntry, 2000), dropped: int(0, 0x7fff_ffff) });
const failureReply = optional(failureShape);

type Reply = { ok: boolean };

function check<T extends object>(what: string, check: (v: unknown, path: string) => T, value: unknown): T {
  const r = tryParse(check, value);
  if (!r.ok) throw new RunnerError('RUNNER_FAILED', `the runner page answered ${what} with something that is not valid (${r.error})`);
  return r.value;
}

// -- The runner ----------------------------------------------------------------------------------------

export class SandboxRunner implements Runner {
  readonly kind = 'sandbox';
  /** How Chrome was started, for the start-up message and the report. */
  readonly sandboxNote: string;
  private readonly server: RunnerServer;
  private readonly opts: Required<Pick<SandboxOptions, 'maxHeapMb' | 'launchMs' | 'maxMemoryMb' | 'memoryCheckMs'>> & SandboxOptions;
  private readonly noSandbox: boolean;
  private browser: Browser | undefined;
  private launching: Promise<Browser> | undefined;
  private readonly sessions = new Set<SandboxSession>();
  private closed = false;

  private constructor(server: RunnerServer, opts: SandboxOptions) {
    this.server = server;
    this.opts = { maxHeapMb: 384, launchMs: 30_000, maxMemoryMb: 512, memoryCheckMs: 250, ...opts };
    this.noSandbox = opts.noSandbox ?? process.getuid?.() === 0;
    this.sandboxNote = this.noSandbox
      ? "Chrome's own sandbox is off (it cannot run as root); the lockdown, the content security policies and the network block are what hold the game in"
      : "Chrome's own sandbox is on";
  }

  /** Starts the runner's server. Chrome starts with the first game. */
  static async create(opts: SandboxOptions = {}): Promise<SandboxRunner> {
    const dir = opts.dir ?? `${root}dist/headless`;
    if (!existsSync(`${dir}/runner.html`) || !existsSync(`${dir}/worker.js`) || !existsSync(`${dir}/retro32_ffi.wasm`)) {
      throw new RunnerError('RUNNER_UNAVAILABLE', `the runner's files are missing from ${dir}; run \`pnpm build\` first`);
    }
    try {
      opts.chrome ?? chromePath();
    } catch (e) {
      throw new RunnerError('RUNNER_UNAVAILABLE', e instanceof Error ? e.message : String(e));
    }
    return new SandboxRunner(await startRunnerServer(dir), opts);
  }

  /** What a game's Worker may hold, in bytes. */
  get memoryLimitBytes(): number {
    return this.opts.maxMemoryMb * 1048576;
  }

  /** How often the memory of a running game is looked at, in ms. */
  get memoryCheckMs(): number {
    return this.opts.memoryCheckMs;
  }

  /** The address of the runner's server (the tests look at what it was asked). */
  get origin(): string {
    return this.server.origin;
  }

  /** What the runner's server was asked, newest last. */
  get requests(): readonly string[] {
    return this.server.requests;
  }

  private async ensureBrowser(): Promise<Browser> {
    if (this.closed) throw new RunnerError('CLOSED', 'the runner was closed');
    if (this.browser?.connected) return this.browser;
    this.launching ??= this.launch().finally(() => {
      this.launching = undefined;
    });
    return this.launching;
  }

  private async launch(): Promise<Browser> {
    let executablePath: string;
    try {
      executablePath = this.opts.chrome ?? chromePath();
    } catch (e) {
      throw new RunnerError('RUNNER_UNAVAILABLE', e instanceof Error ? e.message : String(e));
    }
    try {
      const browser = await puppeteer.launch({
        executablePath,
        headless: true,
        pipe: true,
        args: chromeArgs(this.server.port, { maxHeapMb: this.opts.maxHeapMb, noSandbox: this.noSandbox, extra: this.opts.extraArgs }),
        timeout: this.opts.launchMs,
        protocolTimeout: DEFAULT_CALL_MS * 3,
        // The host decides what a signal means; Chrome ends when the pipe to it closes.
        handleSIGINT: false,
        handleSIGTERM: false,
        handleSIGHUP: false,
        defaultViewport: { width: 640, height: 480 },
      });
      browser.on('disconnected', () => {
        if (this.browser === browser) this.browser = undefined;
        for (const s of this.sessions) s.browserLost();
      });
      this.browser = browser;
      return browser;
    } catch (e) {
      throw new RunnerError('RUNNER_UNAVAILABLE', `Chrome did not start: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  /** `opts.runId` picks the path the game's files are served under (tests that need a known path); otherwise it is random. */
  async open(files: RunFiles, opts: { runId?: string } = {}): Promise<RunSession> {
    const tooLarge = tooLargeToRun(files);
    if (tooLarge) throw new RunnerError('RUNNER_FAILED', tooLarge);
    const browser = await this.ensureBrowser();
    const id = this.server.add(files, opts.runId);
    let context: BrowserContext | undefined;
    try {
      context = await browser.createBrowserContext();
      const page = await context.newPage();
      const session = new SandboxSession(this, page, context, id);
      this.sessions.add(session);
      try {
        await session.start(this.server.origin, files.save);
      } catch (e) {
        await session.close();
        throw e;
      }
      return session;
    } catch (e) {
      this.server.remove(id);
      await context?.close().catch(() => undefined);
      throw e;
    }
  }

  /** The Chrome process and its profile directory, for the checks that it is gone after `close()`. */
  get processInfo(): { pid: number | undefined; userDataDir: string | undefined } | undefined {
    const proc = this.browser?.process();
    if (!proc) return undefined;
    const arg = proc.spawnargs.find((a) => a.startsWith('--user-data-dir='));
    return { pid: proc.pid, userDataDir: arg?.slice('--user-data-dir='.length) };
  }

  /**
   * A page in a fresh browser context of the same Chrome (same flags, same network block) that is not the runner
   * page and has no Content Security Policy, for tests of the layers beneath the policies. Closed afterwards.
   */
  async withProbePage<T>(fn: (page: Page) => Promise<T>): Promise<T> {
    const browser = await this.ensureBrowser();
    const context = await browser.createBrowserContext();
    try {
      return await fn(await context.newPage());
    } finally {
      await context.close().catch(() => undefined);
    }
  }

  /** @internal */
  forget(session: SandboxSession, id: string): void {
    this.sessions.delete(session);
    this.server.remove(id);
  }

  async close(): Promise<void> {
    this.closed = true;
    for (const s of [...this.sessions]) await s.close();
    const browser = this.browser ?? (await this.launching?.catch(() => undefined));
    this.browser = undefined;
    if (browser) {
      const proc = browser.process();
      await Promise.race([browser.close(), new Promise((r) => setTimeout(r, 5000))]).catch(() => undefined);
      // Only the Chrome this runner started.
      if (proc && proc.exitCode === null && proc.signalCode === null) proc.kill('SIGKILL');
    }
    await this.server.close();
  }
}

// -- One game --------------------------------------------------------------------------------------------

type Api = Record<string, (...args: never[]) => unknown>;

class SandboxSession implements RunSession {
  info!: RunInfo;
  private readonly runner: SandboxRunner;
  private readonly page: Page;
  private readonly context: BrowserContext;
  private readonly id: string;
  private ended: RunnerError | undefined;
  private queue: Promise<unknown> = Promise.resolve();
  private readonly seen: string[] = [];
  private readonly waiting = new Set<(e: RunnerError) => void>();
  private watchdog: ReturnType<typeof setInterval> | undefined;
  private looking = false;
  /** The most memory the game's Worker has been seen holding, in bytes (for the tests and the report). */
  peakMemoryBytes = 0;

  constructor(runner: SandboxRunner, page: Page, context: BrowserContext, id: string) {
    this.runner = runner;
    this.page = page;
    this.context = context;
    this.id = id;
    page.on('error', (e) => this.end(new RunnerError('RUNNER_FAILED', `the browser page crashed (${e.message}); the game's state is lost`)));
    page.on('pageerror', (e) => this.note(`page error: ${e instanceof Error ? e.message : String(e)}`));
    page.on('console', (m) => {
      if (m.type() === 'error' || m.type() === 'warn') this.note(`${m.type()}: ${m.text()}`);
    });
    page.on('requestfailed', (r) => this.note(`request failed: ${r.url().slice(0, 200)} (${r.failure()?.errorText ?? 'unknown'})`));
  }

  private note(line: string): void {
    this.seen.push(line.slice(0, 400));
    if (this.seen.length > 100) this.seen.splice(0, this.seen.length - 100);
  }

  blocked(): string[] {
    return [...this.seen];
  }

  /** @internal */
  browserLost(): void {
    this.end(new RunnerError('RUNNER_FAILED', 'the browser ended; the game is lost'));
  }

  private end(e: RunnerError): void {
    this.ended ??= e;
    // A crashed page never answers the call that was waiting for it: wake that call up.
    for (const wake of this.waiting) wake(this.ended);
    this.waiting.clear();
  }

  async start(origin: string, save: string | undefined): Promise<void> {
    await this.page.goto(`${origin}/runner.html`, { waitUntil: 'load', timeout: 30_000 });
    await this.page.waitForFunction('window.retro32RunnerReady === true', { timeout: 30_000 });
    const raw = await this.call('open', 60_000, this.id, ...(save === undefined ? [] : [save]));
    if (!(raw as Reply).ok) {
      const f = check('to open', fail, raw);
      throw new RunnerError('START_FAILED', f.message, f.diagnostic ?? { kind: 'load', message: f.message });
    }
    const ok = check('to open', openOk, raw);
    this.info = { runner: 'sandbox', ...ok.info };
    this.watchMemory();
  }

  /** Looks at what the game's Worker holds, and ends the game if that is more than the runner allows. */
  private watchMemory(): void {
    const limit = this.runner.memoryLimitBytes;
    this.watchdog = setInterval(() => {
      if (this.ended || this.looking) return;
      this.looking = true;
      void this.measure()
        .then((bytes) => {
          if (bytes === undefined) return;
          this.peakMemoryBytes = Math.max(this.peakMemoryBytes, bytes);
          if (bytes > limit && !this.ended) {
            const mb = Math.round(bytes / 1048576);
            this.end(
              new RunnerError(
                'RUNNER_FAILED',
                `the game's scripts hold ${mb} MB of memory, more than the ${Math.round(limit / 1048576)} MB a game may use, so it was stopped; the game's state is lost`,
              ),
            );
            void this.page.close().catch(() => undefined);
          }
        })
        .catch(() => undefined)
        .finally(() => {
          this.looking = false;
        });
    }, this.runner.memoryCheckMs);
    this.watchdog.unref();
  }

  /** Bytes the game's Workers hold (heap and the memory behind typed arrays), or undefined if they did not answer in time. */
  private async measure(): Promise<number | undefined> {
    let total = 0;
    for (const w of this.page.workers()) {
      const answer = await Promise.race([w.client.send('Runtime.getHeapUsage'), new Promise<undefined>((r) => setTimeout(() => r(undefined), 1000).unref())]);
      if (!answer) return undefined;
      total += answer.usedSize + answer.backingStorageSize;
    }
    return total;
  }

  /** Calls one function of the page and gives back what it returned. Calls go one at a time. */
  private call(fn: string, timeoutMs: number, ...args: unknown[]): Promise<unknown> {
    const run = async (): Promise<unknown> => {
      if (this.ended) throw this.ended;
      let timer: ReturnType<typeof setTimeout> | undefined;
      let wake: ((e: RunnerError) => void) | undefined;
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new RunnerError('RUNNER_FAILED', `the runner page did not answer within ${timeoutMs} ms`)), timeoutMs);
        wake = reject;
        this.waiting.add(reject);
      });
      try {
        return await Promise.race([
          this.page.evaluate(
            (name: string, a: unknown[]) => ((window as unknown as { retro32Runner: Api }).retro32Runner[name] as (...x: unknown[]) => unknown)(...a),
            fn,
            args,
          ),
          timeout,
        ]);
      } catch (e) {
        if (this.ended) throw this.ended;
        const err =
          e instanceof RunnerError
            ? e
            : new RunnerError('RUNNER_FAILED', `the runner page failed: ${e instanceof Error ? e.message : String(e)}`.slice(0, 1000));
        this.end(err);
        void this.page.close().catch(() => undefined);
        throw err;
      } finally {
        clearTimeout(timer);
        if (wake) this.waiting.delete(wake);
      }
    };
    const next = this.queue.then(run, run);
    this.queue = next.catch(() => undefined);
    return next;
  }

  async step(segments: readonly InputSegment[], opts: { maxWallMs?: number } = {}): Promise<StepOutcome> {
    const maxWallMs = Math.max(1, Math.min(opts.maxWallMs ?? DEFAULT_CALL_MS, 10 * 60_000));
    const raw = await this.call('advance', maxWallMs + 20_000, segments, maxWallMs);
    if (!(raw as Reply).ok) throw new RunnerError('INVALID', check('to a step', fail, raw).message);
    const r = check('to a step', stepOk, raw);
    const { ok: _, failure, ...outcome } = r;
    return failure ? { ...outcome, failure } : outcome;
  }

  private async read(fn: 'hash' | 'worldHash' | 'status'): Promise<string> {
    const raw = await this.call(fn, 30_000);
    return this.value(raw);
  }

  private value(raw: unknown): string {
    if (!(raw as Reply).ok) {
      const f = check('to a read', fail, raw);
      if (f.failure?.terminated) throw new RunnerError('GAME_TERMINATED', f.message, f.failure.diagnostic);
      throw new RunnerError('RUNNER_FAILED', f.message, f.diagnostic);
    }
    return check('to a read', textOk, raw).value;
  }

  hash(): Promise<string> {
    return this.read('hash');
  }

  worldHash(): Promise<string> {
    return this.read('worldHash');
  }

  status(): Promise<string> {
    return this.read('status');
  }

  async inspect(query: InspectQuery): Promise<string> {
    const raw = await this.call('inspect', 30_000, query);
    if (!(raw as Reply).ok) {
      const f = check('to an inspection', fail, raw);
      if (f.failure?.terminated) throw new RunnerError('GAME_TERMINATED', f.message, f.failure.diagnostic);
      // A question the core refused: the game is as it was.
      if (f.diagnostic?.kind === 'api') throw new RunnerError('INVALID', f.message, f.diagnostic);
      throw new RunnerError('RUNNER_FAILED', f.message, f.diagnostic);
    }
    return check('to an inspection', textOk, raw).value;
  }

  async logs(): Promise<{ logs: { level: 'info' | 'warn' | 'error'; text: string; tick?: number }[]; dropped: number }> {
    const raw = await this.call('logs', 30_000);
    const r = check('with the log', logsReply, raw);
    return { logs: r.logs, dropped: r.dropped };
  }

  async failure(): Promise<Failure | undefined> {
    const raw = await this.call('failure', 30_000);
    const r = tryParse(failureReply, raw ?? undefined);
    if (!r.ok) throw new RunnerError('RUNNER_FAILED', `the runner page answered with an invalid failure (${r.error})`);
    return r.value;
  }

  async screenshot(): Promise<Screenshot> {
    const raw = await this.call('screenshot', 120_000);
    if (!(raw as Reply).ok) {
      const f = check('to a screenshot', fail, raw);
      throw new RunnerError(f.failure?.terminated ? 'GAME_TERMINATED' : 'RUNNER_FAILED', f.message, f.diagnostic);
    }
    const r = check('to a screenshot', shotOk, raw);
    const png = new Uint8Array(Buffer.from(r.png, 'base64'));
    // A PNG starts with these eight bytes; anything else is not a picture.
    if (png.length < 8 || ![0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((b, i) => png[i] === b)) {
      throw new RunnerError('RUNNER_FAILED', 'the runner page sent something that is not a PNG');
    }
    return { width: r.width, height: r.height, png, backend: r.backend };
  }

  async close(): Promise<void> {
    if (this.watchdog) clearInterval(this.watchdog);
    if (!this.ended) {
      this.end(new RunnerError('CLOSED', 'the game was closed'));
      await this.page.evaluate(() => (window as unknown as { retro32Runner: { close(): void } }).retro32Runner.close()).catch(() => undefined);
    }
    await this.page.close().catch(() => undefined);
    await this.context.close().catch(() => undefined);
    this.runner.forget(this, this.id);
  }
}
