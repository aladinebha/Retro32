/**
 * The runtime page: the part of a running game that lives in the runtime
 * origin. It draws (renderer and canvas), plays what is heard, reads input (keyboard,
 * gamepad, touch), keeps the fixed-step loop, and talks to the script Worker, where the
 * core and the game's scripts run.
 *
 * The page sits in a sandboxed iframe of the shell page (another origin, see
 * `docs/security-model.md`). The shell sends it a few commands (load, pause,
 * speed, reload scripts, ...) and receives statistics, log lines and errors.
 * The editor also hands over the project it is editing (`putGame`); the page
 * stores it for its service worker to serve, and `load` plays it (`edit-store.ts`).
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
import { type BackendPreference, type FrameStats, type Quality, Renderer } from '@retro32/renderer';
import {
  attachFingers,
  buttonActions,
  canvasFor,
  describeKeys,
  encodePng,
  expandInputs,
  type FrameInfo,
  fitCanvas,
  GameHost,
  GameScreen,
  InputMapper,
  PageSound,
  type ProjectFile,
  parseProject,
  pictureOnly,
  pictureSize,
  pointerUse,
  type ReplayFile,
  type ReplayTarget,
  replayStart,
  runReplay,
  SCREEN_GONE,
  type ScreenState,
  type SoundPlayer,
  type StepInput,
} from '@retro32/runtime';
import { savedPlace } from '@retro32/runtime/saves';
import type { Diagnostic } from '@retro32/scripting';
import { LIMITS } from '@retro32/scripting/limits';
import { type LogEntry, tryParse } from '@retro32/scripting/messages';
import { type FromRuntime, type ToRuntime, toRuntime } from '@retro32/scripting/shell-messages';
import { WorkerFailure, WorkerPort } from '@retro32/scripting/worker-port';
import { putEditGame } from './edit-store.ts';
import { artOf, effekseerFor, fetchBytes, fetchScripts, fetchSound, fetchText, GAME_ID, joltFor, mapOf } from './game-files.ts';
import { shortStatus } from './status.ts';

const params = new URLSearchParams(location.search);
const testMode = params.has('test');
const hooks = testMode || params.has('hooks');
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const stage = $<HTMLDivElement>('stage');
const pausedEl = $<HTMLDivElement>('paused');
const awayEl = $<HTMLDivElement>('away');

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

/** How a game is to begin: from the start, or with `goOn` where it was saved in `record`, which is what it kept when it ended last. */
interface Start {
  record?: string | undefined;
  goOn?: boolean | undefined;
}

let shellOrigin: string | undefined;
let screen: GameScreen;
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

/** What the game keeps goes to the shell at once, and after that at most four times a second: a script may save in every step. */
const RECORD_MS = 250;
let heldRecord: { game: string; record: string } | undefined;
let recordTimer: ReturnType<typeof setTimeout> | undefined;

function flushRecord(): void {
  if (heldRecord) send({ type: 'record', ...heldRecord });
  heldRecord = undefined;
}

function sendRecord(game: string, record: string): void {
  heldRecord = { game, record };
  if (recordTimer !== undefined) return;
  flushRecord();
  recordTimer = setTimeout(() => {
    recordTimer = undefined;
    if (heldRecord) sendRecord(heldRecord.game, heldRecord.record);
  }, RECORD_MS);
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
        canvas: `${screen.canvas.width}x${screen.canvas.height}`,
        status: shortStatus(status, LIMITS.statusChars),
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

// -- Sound ----------------------------------------------------------------------------------------

const sound = new PageSound((text) => onLog([{ level: 'warn', text: text.slice(0, 500) }], 0));

// -- Sessions -------------------------------------------------------------------------------------

function resizeCanvas(canvas: HTMLCanvasElement): void {
  if (testMode) {
    canvas.width = 640;
    canvas.height = 480;
    return;
  }
  fitCanvas(canvas);
}

/** The graphics can be back before anybody has read that they were gone. */
const AWAY_MS = 400;
let awayTimer: ReturnType<typeof setTimeout> | undefined;

/** The picture waits for something that has to be loaded. */
let loading = false;

function holdOrGoOn(): void {
  session?.host.hold(screen.state !== 'shown' || loading);
}

function onWait(waiting: boolean): void {
  loading = waiting;
  holdOrGoOn();
  if (screen.state !== 'shown') return;
  awayEl.hidden = !waiting;
  awayEl.replaceChildren('Loading…');
}

/** The browser took the graphics away, or they are back: the game waits as long, and the page says why when it takes a while. */
function onState(state: ScreenState): void {
  holdOrGoOn();
  clearTimeout(awayTimer);
  awayEl.hidden = true;
  if (state === 'shown') return;
  const tell = (): void => {
    const again = document.createElement('button');
    again.type = 'button';
    again.textContent = 'Try again';
    again.addEventListener('click', () => screen.retry());
    awayEl.replaceChildren(state === 'away' ? 'The browser has lost the picture and is getting it back…' : SCREEN_GONE, ...(state === 'gone' ? [again] : []));
    awayEl.hidden = false;
  };
  if (state === 'gone') tell();
  else awayTimer = setTimeout(tell, AWAY_MS);
}

function closeSession(): void {
  const s = session;
  session = undefined;
  if (!s) return;
  s.host.stop();
  flushRecord();
  s.detachTouch?.();
  sound.close();
  s.port.dispose();
}

/** The mouse and the fingers on the canvas that is there now play the game. */
function touch(s: Session): void {
  s.detachTouch?.();
  s.detachTouch = attachFingers(stage, screen, s.mapper, s.project, { always: params.get('touch') === '1' });
}

/** Loads a game into a new Worker. In test mode the loop is not started. */
async function openSession(id: string, { record, goOn }: Start = {}, change?: (project: ProjectFile) => void): Promise<Session> {
  if (!GAME_ID.test(id)) throw new Error(`"${id}" is not a game id`);
  closeSession();
  last = undefined;
  lastStats = undefined;
  let projectText = await fetchText(`/game/${id}/project.json`);
  if (change) {
    const changed = parseProject(projectText);
    change(changed);
    projectText = JSON.stringify(changed);
  }
  const project = parseProject(projectText);
  const [scripts, map] = await Promise.all([fetchScripts(id, project, 1), mapOf(id, project)]);
  const scene = (goOn && record !== undefined && savedPlace(record)?.scene) || project.entryScene;
  const art = artOf(id, project, map, scene);
  await screen.show(art);
  let created: Session | undefined;
  const port = await WorkerPort.create({
    // The Worker gets its own copy of the core's bytes, which it takes over.
    wasm: wasmBytes.slice(0),
    jolt: joltFor(projectText),
    effekseer: effekseerFor(projectText),
    project: projectText,
    scripts,
    record,
    begin: goOn ? 'saved' : 'new',
    spawn: () => new Worker(new URL('./worker.js', import.meta.url), { type: 'module', name: `retro32:${id}` }),
    onLog,
    // Until the session exists, a failure also rejects `create()` below, and the caller reports it once.
    onFailure: (d, terminated) => {
      if (created) reportFailure(created, d, terminated);
    },
  });
  const mapper = new InputMapper(project.settings.input, { pointer: pointerUse(project) });
  const host = new GameHost(port, screen, mapper, {
    sound: sound.open(project, (source, part, signal) => fetchSound(id, source, part, signal), map, scene),
    onFrame,
    onPauseChange: (paused) => {
      pausedEl.style.display = paused ? 'block' : 'none';
      send({ type: 'paused', paused });
    },
    onRecord: (text) => {
      if (wanted?.game === id) wanted.record = text;
      sendRecord(id, text);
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
  resizeCanvas(screen.canvas);
  loading = false;
  holdOrGoOn();
  send({
    type: 'loaded',
    game: id,
    name: project.name.slice(0, 200),
    scripts: port.info?.scripts ?? 0,
    controls: `Controls: ${describeKeys(mapper.bindings)}. Gamepads use the standard mapping.`.slice(0, 1000),
    abi: port.info?.abi ?? 0,
    packetVersion: (port.info?.packetVersion ?? '').slice(0, 16),
    record: port.info?.record,
  });
  if (!testMode) {
    touch(s);
    host.start();
    screen.canvas.focus();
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
/** The game the shell asked for last, so Restart reopens that one even while it is still loading or failed to load. It has what the game saved since. */
let wanted: (Start & { game: string }) | undefined;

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
  const result = schedule(async () => {
    await onCommand(m);
    // Behind most commands is a press in the page around this one, and that is as good as one here.
    sound.wake();
  });
  if (!result) {
    console.debug(`retro32: dropped a "${m.type}" command, ${pendingCommands} commands are waiting`);
    return;
  }
  // With no session left (a game that failed to load), nothing runs any more: only a restart helps.
  result.catch((e: unknown) => reportFailure(session, diagnosticOf(e), session === undefined || session.port.terminated !== undefined));
}

// -- Playing by itself ------------------------------------------------------------------------------

/** A play that takes longer than this is ended: what was seen until then counts. */
const PLAY_MS = 45_000;

/**
 * Plays a game as fast as it goes, each play in a new game without sound, and hands over what was seen. The game has a canvas with its own pixels
 * meanwhile, so that its pictures are as they were drawn.
 */
async function tryOut({ game, plays }: Extract<ToRuntime, { type: 'tryOut' }>): Promise<void> {
  closeSession();
  if (!GAME_ID.test(game)) throw new Error(`"${game}" is not a game id`);
  const projectText = await fetchText(`/game/${game}/project.json`);
  const project = parseProject(projectText);
  const [scripts, map] = await Promise.all([fetchScripts(game, project, 1), mapOf(game, project)]);
  await screen.show(artOf(game, project, map));
  const [width, height] = canvasFor(project);
  for (const { name, save, holds, marks } of plays) {
    const seen: Extract<FromRuntime, { type: 'played' }>['marks'] = [];
    let failure: Diagnostic | undefined;
    let port: WorkerPort | undefined;
    let steps = 0;
    try {
      port = await WorkerPort.create({
        wasm: wasmBytes.slice(0),
        jolt: joltFor(projectText),
        effekseer: effekseerFor(projectText),
        project: projectText,
        scripts,
        record: save,
        begin: save === undefined ? 'new' : 'saved',
        spawn: () => new Worker(new URL('./worker.js', import.meta.url), { type: 'module', name: `retro32:${game}` }),
        onLog,
      });
      const end = performance.now() + PLAY_MS;
      const rest = holds.map((h) => ({ ...h }));
      for (const mark of marks) {
        while (steps < mark && performance.now() < end) {
          const inputs: StepInput[] = [];
          while (inputs.length < Math.min(LIMITS.stepsPerFrame, mark - steps) && rest[0]) {
            const { buttons, move, look, pointer, device } = rest[0];
            inputs.push({ buttons, move, look, ...(pointer && { pointer }), ...(device && { device }) } as StepInput);
            if (--rest[0].steps === 0) rest.shift();
          }
          if (inputs.length === 0) break;
          await port.advance(inputs, undefined);
          steps += inputs.length;
        }
        if (steps !== mark) break;
        const { packet } = await port.advance([], 1);
        if (!packet) throw new Error('the Worker sent no packet');
        Object.assign(screen.canvas, { width, height });
        const { pixels } = await screen.capture(packet);
        seen.push({
          step: mark,
          hash: await port.query('hash'),
          picture: encodePng(pictureOnly(pixels, screen.picture ?? { x: 0, y: 0, width, height }, pictureSize(project))),
        });
      }
    } catch (e) {
      failure = diagnosticOf(e);
      steps = port?.tick ?? 0;
    } finally {
      port?.dispose();
    }
    send({ type: 'played', game, name, steps, marks: seen, ...(failure ? { failure } : {}) });
  }
  resizeCanvas(screen.canvas);
}

async function onCommand(m: ToRuntime): Promise<void> {
  switch (m.type) {
    case 'load':
      wanted = { game: m.game, record: m.record, goOn: m.goOn };
      await openSession(m.game, wanted);
      return;
    case 'putGame':
      // Queued like the rest, so a `load` that follows finds the game stored.
      send({ type: 'gamePut', game: m.game, ...(await putEditGame(m)) });
      return;
    case 'restart':
      if (wanted) await openSession(wanted.game, wanted);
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
    case 'volume':
      sound.volume = m.value;
      return;
    case 'hotReload': {
      const r = await reloadScripts();
      send({ type: 'reloaded', ...r });
      return;
    }
    case 'dump':
      send({ type: 'dump', text: await dump() });
      return;
    case 'tryOut': {
      const message = await tryOut(m).then(
        () => '',
        (e: unknown) => diagnosticOf(e).message,
      );
      send({ type: 'tried', game: m.game, ok: message === '', message });
      return;
    }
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
  const { pixels, stats } = await screen.capture(f.packet);
  return { width: pixels.width, height: pixels.height, rgba: toBase64(pixels.data), stats, packetBytes: f.packet.byteLength };
}

function startOf(replay: ReplayFile): Start {
  const { record, begin } = replayStart(replay);
  return { record, goOn: begin === 'saved' };
}

let meter: AnalyserNode | undefined;
let metered: SoundPlayer | undefined;

function installHooks(): void {
  const w = window as unknown as Record<string, unknown>;
  w.retro32Play = {
    diagnostics: () => screen.renderer.diagnostics,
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
      const s = await openSession(gameId, startOf(replay));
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
    /** One scene of a game as it is after `steps` steps, with another look, another environment, another kind of project, or drawn with less work. */
    async look(gameId: string, scene: string, change: { look?: unknown; environment?: object; kind?: string; quality?: Partial<Quality> }, steps: number) {
      const s = await openSession(gameId, {}, (project) => {
        const p = project as unknown as {
          kind: string;
          entryScene: string;
          settings: { look?: unknown };
          scenes: { id: string; look?: unknown; environment?: object }[];
        };
        const at = p.scenes.find((x) => x.id === scene);
        if (!at) throw new Error(`there is no scene "${scene}"`);
        p.entryScene = scene;
        if (change.kind) p.kind = change.kind;
        delete at.look;
        if (change.look) at.look = change.look;
        at.environment = { ...at.environment, ...change.environment };
      });
      const nothing = expandInputs({ inputs: [{ steps }] } as ReplayFile, []);
      for (const input of nothing) await s.port.advance([input], undefined);
      const before = screen.quality;
      screen.quality = { ...before, ...change.quality };
      try {
        return await capture(s);
      } finally {
        screen.quality = before;
      }
    },
    /**
     * CPU time per fixed step and per packet build (measured in the Worker,
     * scripts included) and per renderer submission, while running `replay`.
     * GPU execution is not included, so these are not FPS figures.
     */
    async bench(gameId: string, replay: ReplayFile) {
      const s = await openSession(gameId, startOf(replay));
      const stepMs: number[] = [];
      const packetMs: number[] = [];
      const renderMs: number[] = [];
      const inputs = expandInputs(replay, buttonActions(s.project.settings.input));
      for (const input of inputs) {
        const f = await s.port.advance([input], 0.5);
        if (!f.packet) throw new Error('the Worker sent no packet');
        const res = await screen.render(f.packet);
        if (!res.ok) throw new Error(res.error);
        stepMs.push(f.stepMs);
        packetMs.push(f.packetMs);
        renderMs.push(res.stats.cpuMs);
      }
      await capture(s);
      return { steps: inputs.length, step: stat(stepMs), packet: stat(packetMs), render: stat(renderMs) };
    },
    /** What the page plays: the state of its loudspeaker, the voices it knows, the sounds that are ready, and how loud it is just now. */
    sound() {
      const { context, player, bank } = sound;
      if (!context || !player || !bank) return undefined;
      if (!meter) {
        meter = context.createAnalyser();
        meter.fftSize = 8192;
      }
      if (metered !== player) player.tap(meter);
      metered = player;
      const samples = new Float32Array(meter.fftSize);
      meter.getFloatTimeDomainData(samples);
      return {
        state: context.state,
        rate: context.sampleRate,
        playing: player.playing,
        ready: bank.size,
        bytes: bank.bytes,
        peak: samples.reduce((m, v) => Math.max(m, Math.abs(v)), 0),
      };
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
  const canvas = $<HTMLCanvasElement>('view');
  resizeCanvas(canvas);
  [screen, wasmBytes] = await Promise.all([
    GameScreen.create(canvas, {
      make: Renderer.create,
      backend: backendPref as BackendPreference,
      onWarning: (m) => console.warn(`retro32: ${m}`),
      onState,
      onWait,
      onCanvas: (fresh) => {
        resizeCanvas(fresh);
        if (session && !testMode) touch(session);
      },
    }),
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
    resizeCanvas(screen.canvas);
    session?.host.requestRedraw();
  });
  const d = screen.renderer.diagnostics;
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
    wanted = { game };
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
