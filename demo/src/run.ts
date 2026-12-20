/**
 * The runtime page: the part of a running game that lives in the runtime
 * origin. It draws (renderer and canvas), reads input (keyboard, gamepad,
 * touch), keeps the fixed-step loop, and talks to the script Worker, where the
 * core and the game's scripts run.
 *
 * The page sits in a sandboxed iframe of the shell page (another origin, see
 * `docs/security-model.md`). The shell sends it a few commands (load, pause,
 * speed, reload scripts, ...) and receives statistics, log lines and errors.
 * Both directions are checked against `toRuntime` and `fromRuntime`, and only
 * the shell's window and origin are listened to. The Worker is treated the
 * same way: `WorkerPort` checks every message it sends.
 *
 * `?test=1` loads no game and starts no loop; automated tests drive the page
 * through `window.retro32Play`. `?hooks=1` adds the same hooks to a page that
 * runs normally. Neither gives anything to the game's scripts, which cannot
 * reach this page at all.
 */
import { dumpPacket } from '@retro32/protocol';
import { type BackendPreference, type FrameStats, Renderer } from '@retro32/renderer';
import {
  attachTouchControls,
  bindAssets,
  buttonActions,
  describeKeys,
  expandInputs,
  type FrameInfo,
  GameHost,
  InputMapper,
  type ProjectFile,
  parseProject,
  type ReplayFile,
  type ReplayTarget,
  runReplay,
} from '@retro32/runtime';
import type { Diagnostic } from '@retro32/scripting';
import { LIMITS } from '@retro32/scripting/limits';
import { type FromRuntime, type LogEntry, type ScriptBundle, type ToRuntime, toRuntime, tryParse } from '@retro32/scripting/messages';
import { WorkerFailure, WorkerPort } from '@retro32/scripting/worker-port';

const params = new URLSearchParams(location.search);
const testMode = params.has('test');
const hooks = testMode || params.has('hooks');
const GAME_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const ASSET_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const canvas = $<HTMLCanvasElement>('view');
const stage = $<HTMLDivElement>('stage');
const pausedEl = $<HTMLDivElement>('paused');

/** Largest file the page reads from its own origin (project files, scripts, source maps). */
const MAX_FILE_BYTES = 4 * 1024 * 1024;
/** Log lines kept for tests. */
const KEPT_LOGS = 500;

interface Session {
  id: string;
  project: ProjectFile;
  port: WorkerPort;
  host: GameHost;
  mapper: InputMapper;
  detachTouch: (() => void) | undefined;
  /** Counts hot reloads, so every reload fetches new script URLs. */
  version: number;
  /** True after a hot reload: the run can no longer be reproduced from its inputs. */
  tainted: boolean;
  /** The first failure of this session has been shown to the shell. */
  reported: boolean;
}

let shellOrigin: string | undefined;
let renderer: Renderer;
let wasmBytes: ArrayBuffer;
let session: Session | undefined;
const keptLogs: LogEntry[] = [];

// -- Talking to the shell ------------------------------------------------------------------

const framed = window.parent !== window;

function send(m: FromRuntime): void {
  if (framed && shellOrigin) window.parent.postMessage(m, shellOrigin);
}

function diagnosticOf(e: unknown): Diagnostic {
  if (e instanceof WorkerFailure) return e.diagnostic;
  const message = e instanceof Error ? `${e.name}: ${e.message}` : String(e);
  return { kind: 'load', message: message.slice(0, 1900) };
}

/** Shows a failure once per session, and stops the loop (its next frame would only fail again). */
function reportFailure(s: Session | undefined, d: Diagnostic, terminated: boolean): void {
  if (s) {
    if (s.reported) return;
    s.reported = true;
    s.host.stop();
  }
  send({ type: 'error', diagnostic: d, terminated });
  console.error(`retro32: ${d.kind}: ${d.message}`);
}

/** Log lines wait here and go to the shell at most ten times a second, however often the Worker writes. */
const pendingLogs: LogEntry[] = [];
let pendingDropped = 0;
let logTimer: ReturnType<typeof setTimeout> | undefined;

function flushLogs(): void {
  logTimer = undefined;
  if (pendingLogs.length === 0 && pendingDropped === 0) return;
  const logs = pendingLogs.splice(0);
  const droppedLogs = Math.min(pendingDropped, 0x7fff_ffff);
  pendingDropped = 0;
  send({ type: 'logs', logs, droppedLogs });
}

const onLog = (logs: LogEntry[], dropped: number): void => {
  keptLogs.push(...logs);
  if (keptLogs.length > KEPT_LOGS) keptLogs.splice(0, keptLogs.length - KEPT_LOGS);
  for (const l of logs) {
    if (pendingLogs.length < LIMITS.logLinesPerFrame) pendingLogs.push(l);
    else pendingDropped++;
  }
  pendingDropped += dropped;
  if (logTimer === undefined && (pendingLogs.length > 0 || pendingDropped > 0)) logTimer = setTimeout(flushLogs, 100);
};

// -- Files ------------------------------------------------------------------------------------

async function fetchBytes(path: string): Promise<ArrayBuffer> {
  const res = await fetch(path, { cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer' });
  if (!res.ok) throw new Error(`failed to fetch ${path}: ${res.status}`);
  const bytes = await res.arrayBuffer();
  if (bytes.byteLength > 16 * 1024 * 1024) throw new Error(`${path} is larger than the page accepts`);
  return bytes;
}

async function fetchText(path: string): Promise<string> {
  const bytes = await fetchBytes(path);
  if (bytes.byteLength > MAX_FILE_BYTES) throw new Error(`${path} is larger than ${MAX_FILE_BYTES} bytes`);
  return new TextDecoder().decode(bytes);
}

/** Describes the compiled scripts of a game for the Worker. Each `version` has its own URLs, so a reload really loads the new code. */
async function fetchScripts(id: string, project: ProjectFile, version: number): Promise<ScriptBundle[]> {
  const out: ScriptBundle[] = [];
  for (const a of project.assets ?? []) {
    if (a.kind !== 'script') continue;
    if (!ASSET_ID.test(a.id)) throw new Error(`script asset id "${a.id}" is not a plain name`);
    const base = `/game/${id}/scripts/${a.id}.js`;
    const map = await fetchText(`${base}.map`).catch(() => undefined);
    out.push({ id: a.id, url: `${base}?v=${version}`, ...(map === undefined ? {} : { map }) });
  }
  return out;
}

// -- Frame statistics ---------------------------------------------------------------------------

let last: FrameInfo | undefined;
let lastStats: FrameStats | undefined;
let frames = 0;
let fps = 0;
let fpsStart = performance.now();
let lastPublish = 0;
let publishing = false;
let speed = 1;

async function publishStats(): Promise<void> {
  const s = session;
  if (!s || s.port.terminated || publishing) return;
  publishing = true;
  try {
    const [hash, status] = await Promise.all([s.port.query('hash'), s.port.query('status')]);
    const st = lastStats;
    send({
      type: 'stats',
      stats: {
        tick: s.port.tick,
        hash,
        paused: s.host.paused,
        tainted: s.tainted,
        fps,
        droppedMs: s.host.clock.droppedMs,
        steps: last?.steps ?? 0,
        packetBytes: last?.packetBytes ?? 0,
        stepMs: last?.stepMs ?? 0,
        packetMs: last?.packetMs ?? 0,
        renderMs: st?.cpuMs ?? 0,
        passes: st?.passes ?? 0,
        sprites: st?.sprites ?? 0,
        draws3d: st?.draws3d ?? 0,
        speed,
        canvas: `${canvas.width}x${canvas.height}`,
        status: status.slice(0, LIMITS.statusChars),
      },
    });
  } catch {
    // The Worker ended or failed; that was reported where it happened.
  } finally {
    publishing = false;
  }
}

const onFrame = (info: FrameInfo): void => {
  last = info;
  if (info.stats) lastStats = info.stats;
  frames++;
  const now = performance.now();
  if (now - fpsStart > 500) {
    fps = Math.min(100_000, (frames * 1000) / (now - fpsStart));
    frames = 0;
    fpsStart = now;
  }
  if (now - lastPublish > 250) {
    lastPublish = now;
    void publishStats();
  }
};

// -- Sessions -------------------------------------------------------------------------------------

function resizeCanvas(): void {
  if (testMode) {
    canvas.width = 640;
    canvas.height = 480;
    return;
  }
  const dpr = window.devicePixelRatio || 1;
  const rect = canvas.getBoundingClientRect();
  canvas.width = Math.max(1, Math.round(rect.width * dpr));
  canvas.height = Math.max(1, Math.round(rect.height * dpr));
}

function closeSession(): void {
  const s = session;
  session = undefined;
  if (!s) return;
  s.host.stop();
  s.detachTouch?.();
  s.port.dispose();
}

/** Loads a game into a new Worker. In test mode the loop is not started. */
async function openSession(id: string): Promise<Session> {
  if (!GAME_ID.test(id)) throw new Error(`"${id}" is not a game id`);
  closeSession();
  last = undefined;
  lastStats = undefined;
  const projectText = await fetchText(`/game/${id}/project.json`);
  const project = parseProject(projectText);
  const scripts = await fetchScripts(id, project, 1);
  let created: Session | undefined;
  const port = await WorkerPort.create({
    // The Worker gets its own copy of the core's bytes, which it takes over.
    wasm: wasmBytes.slice(0),
    project: projectText,
    scripts,
    spawn: () => new Worker(new URL('./worker.js', import.meta.url), { type: 'module', name: `retro32:${id}` }),
    onLog,
    // Until the session exists, a failure also rejects `create()` below, and the caller reports it once.
    onFailure: (d, terminated) => {
      if (created) reportFailure(created, d, terminated);
    },
  });
  renderer.resetSession();
  bindAssets(renderer, project.assets ?? []);
  const mapper = new InputMapper(project.settings.input);
  const host = new GameHost(port, renderer, mapper, {
    onFrame,
    onPauseChange: (paused) => {
      pausedEl.style.display = paused ? 'block' : 'none';
      send({ type: 'paused', paused });
    },
    onError: (e) => reportFailure(created, diagnosticOf(e), port.terminated !== undefined),
  });
  host.clock.timeScale = speed;
  const pauseKeys = mapper.bindings.buttons.find((b) => b.name === 'pause');
  pausedEl.textContent = pauseKeys && pauseKeys.keys.size > 0 ? `Paused (press ${[...pauseKeys.keys].join(' or ')} to resume)` : 'Paused';
  pausedEl.style.display = 'none';
  const s: Session = { id, project, port, host, mapper, detachTouch: undefined, version: 1, tainted: false, reported: false };
  created = s;
  // One session at a time: close one that another path (a test hook, say) opened while this game was loading.
  if (session) closeSession();
  session = s;
  resizeCanvas();
  send({
    type: 'loaded',
    game: id,
    name: project.name.slice(0, 200),
    scripts: port.info?.scripts ?? 0,
    controls: `Controls: ${describeKeys(mapper.bindings)}. Gamepads use the standard mapping.`.slice(0, 1000),
    abi: port.info?.abi ?? 0,
    packetVersion: (port.info?.packetVersion ?? '').slice(0, 16),
  });
  if (!testMode) {
    if (params.get('touch') === '1' || matchMedia('(pointer: coarse)').matches) s.detachTouch = attachTouchControls(stage, mapper);
    host.start();
    canvas.focus();
  }
  return s;
}

/**
 * Loads the current compiled scripts into the running game (see
 * `Simulation.reload`). The run is marked as changed by hand from then on.
 */
async function reloadScripts(): Promise<{ ok: boolean; message: string; scripts: number }> {
  const s = session;
  if (!s) return { ok: false, message: 'no game is loaded', scripts: 0 };
  if (s.port.terminated) return { ok: false, message: 'the script Worker was ended; restart the game instead', scripts: 0 };
  try {
    s.version++;
    const bundles = await fetchScripts(s.id, s.project, s.version);
    const scripts = await s.port.reload(bundles);
    s.tainted = true;
    s.reported = false;
    if (!testMode) s.host.start();
    return { ok: true, message: '', scripts };
  } catch (e) {
    const d = diagnosticOf(e);
    // A reload that could not load the new scripts changes nothing; one that stopped the game is a failure of the game.
    if (s.port.failure && !s.reported) reportFailure(s, s.port.failure, false);
    return { ok: false, message: d.message.slice(0, 1900), scripts: 0 };
  }
}

async function dump(): Promise<string> {
  const s = session;
  if (!s) throw new Error('no game is loaded');
  const f = await s.port.advance([], 1);
  if (!f.packet) throw new Error('the Worker sent no packet');
  return dumpPacket(f.packet).slice(0, 190_000);
}

/**
 * Commands run one after the other: loading a game awaits several things, and a second command that started in the
 * meantime (a game chosen and Restart pressed at once) would otherwise open a second Worker and lose track of the first.
 */
const MAX_PENDING_COMMANDS = 32;
let pendingCommands = 0;
let commandQueue: Promise<void> = Promise.resolve();
/** The game the shell asked for last, so Restart reopens that one even while it is still loading or failed to load. */
let wantedGame: string | undefined;

/** Runs `task` after the ones scheduled before it, and returns its result; `undefined` when too many are waiting. */
function schedule<T>(task: () => Promise<T>): Promise<T> | undefined {
  if (pendingCommands >= MAX_PENDING_COMMANDS) return undefined;
  pendingCommands++;
  const result = commandQueue.then(task);
  const done = (): void => {
    pendingCommands--;
  };
  commandQueue = result.then(done, done);
  return result;
}

function enqueue(m: ToRuntime): void {
  const result = schedule(() => onCommand(m));
  if (!result) {
    console.debug(`retro32: dropped a "${m.type}" command, ${pendingCommands} commands are waiting`);
    return;
  }
  // With no session left (a game that failed to load), nothing runs any more: only a restart helps.
  result.catch((e: unknown) => reportFailure(session, diagnosticOf(e), session === undefined || session.port.terminated !== undefined));
}

async function onCommand(m: ToRuntime): Promise<void> {
  switch (m.type) {
    case 'load':
      wantedGame = m.game;
      await openSession(m.game);
      return;
    case 'restart':
      if (wantedGame) await openSession(wantedGame);
      return;
    case 'pause':
      session?.host.setPaused(m.paused);
      return;
    case 'step':
      if (session) {
        session.host.setPaused(true);
        session.host.stepOnce();
      }
      return;
    case 'speed':
      speed = m.value;
      if (session) session.host.clock.timeScale = speed;
      return;
    case 'hotReload': {
      const r = await reloadScripts();
      send({ type: 'reloaded', ...r });
      return;
    }
    case 'dump':
      send({ type: 'dump', text: await dump() });
      return;
  }
}

// -- Test hooks ---------------------------------------------------------------------------------

function toBase64(px: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < px.length; i += 0x8000) bin += String.fromCharCode(...px.subarray(i, i + 0x8000));
  return btoa(bin);
}

const stat = (a: number[]) => {
  const s = [...a].sort((x, y) => x - y);
  return {
    mean: a.reduce((x, y) => x + y, 0) / Math.max(1, a.length),
    p50: s[Math.floor(s.length * 0.5)] ?? 0,
    p95: s[Math.floor(s.length * 0.95)] ?? 0,
    max: s[s.length - 1] ?? 0,
  };
};

/** Renders the current state (alpha 1) and returns the pixels. */
async function capture(s: Session) {
  const f = await s.port.advance([], 1);
  if (!f.packet) throw new Error('the Worker sent no packet');
  const res = await renderer.render(f.packet, { capture: true });
  if (!res.ok || !res.pixels) throw new Error(res.ok ? 'capture returned no pixels' : res.error);
  return { width: res.pixels.width, height: res.pixels.height, rgba: toBase64(res.pixels.data), stats: res.stats, packetBytes: f.packet.byteLength };
}

function installHooks(): void {
  const w = window as unknown as Record<string, unknown>;
  w.retro32Play = {
    diagnostics: () => renderer.diagnostics,
    logs: () => keptLogs.slice(),
    /** Current simulation state, for interactive (keyboard, pointer) tests. */
    async state() {
      const s = session;
      if (!s) return undefined;
      const failed = s.port.terminated ?? s.port.failure;
      if (s.port.terminated) return { tick: s.port.tick, failure: failed, terminated: true, paused: s.host.paused, tainted: s.tainted };
      const [hash, status] = await Promise.all([s.port.query('hash'), s.port.query('status')]);
      return {
        tick: s.port.tick,
        hash,
        status: JSON.parse(status) as Record<string, unknown>,
        paused: s.host.paused,
        droppedMs: s.host.clock.droppedMs,
        tainted: s.tainted,
        failure: failed,
        terminated: false,
      };
    },
    /** Loads a game in a fresh Worker, runs the replay on it and captures frames after the listed steps. */
    async replay(gameId: string, replay: ReplayFile, captureSteps: number[] = []) {
      const s = await openSession(gameId);
      const target: ReplayTarget = {
        stepHz: s.port.stepHz,
        step: async (input) => {
          await s.port.advance([input], undefined);
        },
        hash: () => s.port.query('hash'),
        status: async () => JSON.parse(await s.port.query('status')) as Record<string, unknown>,
      };
      const captures: Record<number, Awaited<ReturnType<typeof capture>>> = {};
      if (captureSteps.includes(0)) captures[0] = await capture(s);
      const result = await runReplay(
        target,
        replay,
        s.project,
        async (step) => {
          if (captureSteps.includes(step)) captures[step] = await capture(s);
        },
        replay.scripted?.hashes ?? [],
      );
      return { ...result, captures, status: await target.status(), scripts: s.port.info?.scripts ?? 0 };
    },
    /**
     * CPU time per fixed step and per packet build (measured in the Worker,
     * scripts included) and per renderer submission, while running `replay`.
     * GPU execution is not included, so these are not FPS figures.
     */
    async bench(gameId: string, replay: ReplayFile) {
      const s = await openSession(gameId);
      const stepMs: number[] = [];
      const packetMs: number[] = [];
      const renderMs: number[] = [];
      const inputs = expandInputs(replay, buttonActions(s.project.settings.input));
      for (const input of inputs) {
        const f = await s.port.advance([input], 0.5);
        if (!f.packet) throw new Error('the Worker sent no packet');
        const res = await renderer.render(f.packet);
        if (!res.ok) throw new Error(res.error);
        stepMs.push(f.stepMs);
        packetMs.push(f.packetMs);
        renderMs.push(res.stats.cpuMs);
      }
      await capture(s);
      return { steps: inputs.length, step: stat(stepMs), packet: stat(packetMs), render: stat(renderMs) };
    },
    open: async (gameId: string) => {
      await openSession(gameId);
    },
    reload: () => reloadScripts(),
  };
}

// -- Start-up ---------------------------------------------------------------------------------------

async function loadConfig(): Promise<string | undefined> {
  try {
    const res = await fetch('/config.json', { cache: 'no-store', credentials: 'omit' });
    const body = (await res.json()) as { shellOrigin?: unknown };
    return typeof body.shellOrigin === 'string' ? new URL(body.shellOrigin).origin : undefined;
  } catch {
    return undefined;
  }
}

async function main(): Promise<void> {
  shellOrigin = await loadConfig();
  const backendPref = params.get('backend') ?? 'auto';
  if (!['auto', 'webgpu', 'webgl2'].includes(backendPref)) throw new Error(`unknown backend "${backendPref}"`);
  resizeCanvas();
  [renderer, wasmBytes] = await Promise.all([
    Renderer.create(canvas, { backend: backendPref as BackendPreference, onWarning: (m) => console.warn(`retro32: ${m}`) }),
    fetchBytes('/retro32_ffi.wasm'),
  ]);
  window.addEventListener('message', (ev: MessageEvent) => {
    // Only the shell page that framed this one may give commands.
    if (!framed || ev.source !== window.parent || ev.origin !== shellOrigin) return;
    const parsed = tryParse(toRuntime, ev.data);
    if (!parsed.ok) {
      console.debug(`retro32: ignored an invalid message from the shell: ${parsed.error}`);
      return;
    }
    enqueue(parsed.value);
  });
  window.addEventListener('resize', () => {
    resizeCanvas();
    session?.host.requestRedraw();
  });
  const d = renderer.diagnostics;
  send({
    type: 'ready',
    backend: d.backend,
    diagnostics: [
      `backend: ${d.backend} (requested ${d.requested})${d.fallbackReason ? ` | fallback: ${d.fallbackReason}` : ''}`,
      ...d.notes,
      ...d.warnings.map((w) => `warning: ${w}`),
    ]
      .join('\n')
      .slice(0, 8000),
  });
  if (hooks) installHooks();
  const game = params.get('game');
  if (game && !testMode) {
    wantedGame = game;
    // Through the same queue as the shell's commands, which may already be arriving: one load at a time.
    await schedule(() => openSession(game));
  }
  (window as unknown as Record<string, unknown>).retro32Ready = true;
}

main().catch((e: unknown) => {
  const d = diagnosticOf(e);
  (window as unknown as Record<string, unknown>).retro32Error = d.message;
  send({ type: 'error', diagnostic: d, terminated: true });
  console.error(e);
});
