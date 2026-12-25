/**
 * The shell page of the sample games: the part of the application that would
 * hold the editor and the user's files. It never runs game code. The game
 * lives in a sandboxed iframe on a different origin (the runtime origin; see
 * `docs/security-model.md`), and this page and the frame talk through
 * `postMessage` only, each side checking every message against a fixed shape
 * and a rate limit. What the frame sends is shown as text, never as markup.
 */
import type { Diagnostic } from '@retro32/scripting';
import { LIMITS } from '@retro32/scripting/limits';
import { type LogEntry, RateLimit, tryParse } from '@retro32/scripting/messages';
import { type FromRuntime, fromRuntime, type ToRuntime } from '@retro32/scripting/shell-messages';

const params = new URLSearchParams(location.search);
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const stage = $<HTMLDivElement>('stage');
const gameSel = $<HTMLSelectElement>('game');
const backendSel = $<HTMLSelectElement>('backend');
const speedSel = $<HTMLSelectElement>('speed');
const pauseBtn = $<HTMLButtonElement>('pause');
const stepBtn = $<HTMLButtonElement>('step');
const restartBtn = $<HTMLButtonElement>('restart');
const reloadBtn = $<HTMLButtonElement>('reload');
const dumpBtn = $<HTMLButtonElement>('dump');
const controlsEl = $<HTMLDivElement>('controls');
const diagEl = $<HTMLPreElement>('diag');
const errorsEl = $<HTMLPreElement>('errors');
const logsEl = $<HTMLPreElement>('logs');
const logSummary = $<HTMLElement>('logsummary');
const dumpEl = $<HTMLPreElement>('dumpout');

const GAME_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const MAX_LOG_LINES = 300;

/** Parts of the diagnostics text, each from one kind of message. */
const view = {
  renderer: 'loading…',
  core: '',
  game: '',
  stats: undefined as Extract<FromRuntime, { type: 'stats' }>['stats'] | undefined,
  notes: [] as string[],
};
let runtimeOrigin = '';
let frame: HTMLIFrameElement | undefined;
let currentGame = 'coin-run';
let paused = false;
const logLines: string[] = [];
let droppedLogs = 0;
let dropped = 0;
const limiter = new RateLimit(LIMITS.messagesPerSecond, () => performance.now());
/** A running game reports statistics several times a second; silence for this long means the frame hung or crashed. */
const HEARTBEAT_MS = 5000;
/** The first message of a new frame, and the answer to a load, wait for the core and the scripts to load: they get longer. */
const LOAD_MS = 20_000;
let silenceLimit = LOAD_MS;
let lastHeard = performance.now();
/** True while the frame is expected to keep talking (mounted, loading or running; not stopped by an error). */
let expectReports = false;
/** The frame stopped reporting; Restart then replaces the frame instead of messaging it. */
let silent = false;
/** Set while a dump is outstanding: the frame sends one only when asked, and an unasked one is dropped. */
let dumpRequested = false;
/** The diagnostics are drawn at most this often, however many messages arrive. */
const DRAW_MS = 100;
let lastDraw = 0;
let drawTimer: ReturnType<typeof setTimeout> | undefined;
/** Characters of an error text kept in a note (what a refused message names can be long: a key name may be as long as the message). */
const NOTE_CHARS = 200;

function describe(d: Diagnostic): string {
  const where = d.file ? `${d.file}${d.line ? `:${d.line}${d.column ? `:${d.column}` : ''}` : ''}` : (d.script ?? '');
  const head = `${d.kind} error${where ? ` at ${where}` : ''}${d.callback ? ` in ${d.callback}` : ''}${d.entity !== undefined ? ` (entity ${d.entity})` : ''}`;
  return [head, d.message, ...(d.stack ? [d.stack] : [])].join('\n');
}

/** Shows the diagnostics, at most ten times a second: a frame that sends many messages costs this page one draw per tenth of a second. */
function render(): void {
  if (drawTimer !== undefined) return;
  drawTimer = setTimeout(draw, Math.max(0, lastDraw + DRAW_MS - performance.now()));
}

/** Makes the next heartbeat check wait for the frame to load a game. */
function awaitLoad(): void {
  expectReports = true;
  silent = false;
  silenceLimit = LOAD_MS;
  lastHeard = performance.now();
}

function draw(): void {
  drawTimer = undefined;
  lastDraw = performance.now();
  const s = view.stats;
  diagEl.textContent = [
    view.renderer,
    view.core,
    view.game
      ? `game: ${view.game}${s ? ` | tick ${s.tick} | hash ${s.hash} | ${s.paused ? 'paused' : `running ${s.speed}×`} | ${s.fps.toFixed(0)} fps (browser rAF, not a benchmark)` : ''}`
      : 'no game loaded',
    s?.tainted ? 'scripts were reloaded by hand in this run: it cannot be reproduced from its inputs (test and replay runs never do this)' : '',
    s ? `last frame: ${s.steps} step(s) | dropped ${s.droppedMs.toFixed(0)} ms (overload cap) | canvas ${s.canvas}` : '',
    s
      ? `passes ${s.passes} | sprites ${s.sprites} | 3D draws ${s.draws3d} | packet ${s.packetBytes} B | cpu: steps ${s.stepMs.toFixed(2)} ms (scripts included), packet ${s.packetMs.toFixed(2)} ms, render ${s.renderMs.toFixed(2)} ms`
      : '',
    s ? `status: ${s.status}` : '',
    ...view.notes,
  ]
    .filter((l) => l !== '')
    .join('\n');
}

function showError(text: string | undefined): void {
  errorsEl.hidden = text === undefined;
  errorsEl.textContent = text ?? '';
}

function addLogs(logs: LogEntry[], extraDropped: number): void {
  for (const l of logs) logLines.push(`${l.level === 'info' ? '' : `[${l.level}] `}${l.text}`);
  if (logLines.length > MAX_LOG_LINES) logLines.splice(0, logLines.length - MAX_LOG_LINES);
  droppedLogs += extraDropped;
  logSummary.textContent = `Script log (${logLines.length} line(s)${droppedLogs > 0 ? `, ${droppedLogs} dropped` : ''})`;
  logsEl.textContent = logLines.join('\n');
  logsEl.scrollTop = logsEl.scrollHeight;
}

function send(m: ToRuntime): void {
  frame?.contentWindow?.postMessage(m, runtimeOrigin);
}

/** Counts a message that was refused, and removes the frame when it keeps sending them. */
function noteInvalid(what: string): void {
  dropped++;
  view.notes = [`dropped ${dropped} invalid message(s) from the runtime page (last: ${what.slice(0, NOTE_CHARS)})`];
  render();
  if (dropped > 20) cutOff('it sent too many invalid messages');
}

/** Removes the frame: the runtime page misbehaved and is not listened to any more. */
function cutOff(reason: string): void {
  frame?.remove();
  frame = undefined;
  showError(`The runtime page was removed: ${reason}.`);
}

function onRuntime(m: FromRuntime): void {
  lastHeard = performance.now();
  silent = false;
  switch (m.type) {
    case 'ready':
      view.renderer = m.diagnostics;
      break;
    case 'loaded':
      view.game = `${m.name} (${m.game}), ${m.scripts} script(s)`;
      view.core = `core ABI ${m.abi}, packet v${m.packetVersion}`;
      view.stats = undefined;
      controlsEl.textContent = m.controls;
      expectReports = true;
      silenceLimit = HEARTBEAT_MS;
      showError(undefined);
      paused = false;
      pauseBtn.textContent = 'Pause';
      reloadBtn.disabled = false;
      break;
    case 'stats':
      view.stats = m.stats;
      break;
    case 'logs':
      addLogs(m.logs, m.droppedLogs);
      return;
    case 'error':
      expectReports = false;
      showError(
        `${describe(m.diagnostic)}\n${m.terminated ? '(the game was ended: choose Restart)' : '(the game is stopped: fix the script and choose Reload scripts, or choose Restart)'}`,
      );
      break;
    case 'paused':
      paused = m.paused;
      pauseBtn.textContent = m.paused ? 'Resume' : 'Pause';
      break;
    case 'dump':
      if (!dumpRequested) {
        noteInvalid('an unrequested dump');
        return;
      }
      dumpRequested = false;
      dumpEl.textContent = m.text;
      return;
    case 'reloaded':
      view.notes = m.ok ? [`scripts reloaded (${m.scripts})`] : [`reload failed: ${m.message}`];
      if (m.ok) {
        showError(undefined);
        expectReports = true;
      }
      break;
  }
  render();
}

/**
 * The frame does not answer, so it cannot be asked to load a game: drop it and mount a new one for the current game.
 * The new frame waits a moment, so the browser can end the old frame's process first instead of putting the new frame
 * into it (a frame that is stuck in a loop keeps its process).
 */
function replaceSilentFrame(): void {
  silent = false;
  lastHeard = performance.now() + 2000;
  frame?.remove();
  frame = undefined;
  setTimeout(mountFrame, 1000);
}

function mountFrame(): void {
  frame?.remove();
  const el = document.createElement('iframe');
  // Scripts and the origin the Worker needs; nothing else (no forms, popups, downloads, modals or top navigation).
  el.setAttribute('sandbox', 'allow-scripts allow-same-origin');
  el.setAttribute('allow', 'gamepad; autoplay');
  el.setAttribute('referrerpolicy', 'no-referrer');
  el.setAttribute('title', 'the running game');
  const q = new URLSearchParams({ game: currentGame, backend: backendSel.value });
  for (const k of ['touch', 'hooks']) if (params.has(k)) q.set(k, params.get(k) ?? '1');
  el.src = `${runtimeOrigin}/run.html?${q}`;
  el.addEventListener('load', () => el.focus());
  stage.append(el);
  frame = el;
  // A frame that never says anything (it crashed while starting) is noticed too, after a longer time.
  awaitLoad();
}

async function main(): Promise<void> {
  const res = await fetch('./config.json', { cache: 'no-store' });
  const cfg = (await res.json()) as { runtimeOrigin?: unknown };
  if (typeof cfg.runtimeOrigin !== 'string') throw new Error('config.json names no runtime origin');
  runtimeOrigin = new URL(cfg.runtimeOrigin).origin;
  // The sandbox only protects this page if the game is on another site than the page. Another port or scheme on the
  // same host is the same site (it shares a browser process and cookies with this page), so the hosts must differ.
  if (new URL(runtimeOrigin).hostname === location.hostname) {
    throw new Error("the runtime origin must be on another host than this page, so the game runs in another site and cannot reach this page's data");
  }

  const initial = params.get('game') ?? 'coin-run';
  currentGame = GAME_ID.test(initial) ? initial : 'coin-run';
  gameSel.value = [...gameSel.options].some((o) => o.value === currentGame) ? currentGame : 'coin-run';
  const backend = params.get('backend') ?? 'auto';
  backendSel.value = [...backendSel.options].some((o) => o.value === backend) ? backend : 'auto';

  window.addEventListener('message', (ev: MessageEvent) => {
    if (!frame || ev.source !== frame.contentWindow || ev.origin !== runtimeOrigin) return;
    if (!limiter.allow()) {
      cutOff(`it sent more than ${LIMITS.messagesPerSecond} messages in a second`);
      return;
    }
    const parsed = tryParse(fromRuntime, ev.data);
    if (!parsed.ok) {
      noteInvalid(parsed.error);
      return;
    }
    onRuntime(parsed.value);
  });

  // Buttons must not take keyboard focus from the game.
  for (const b of [pauseBtn, stepBtn, restartBtn, reloadBtn, dumpBtn]) b.addEventListener('mousedown', (e) => e.preventDefault());
  const refocus = () => frame?.focus();
  gameSel.addEventListener('change', () => {
    currentGame = gameSel.value;
    params.set('game', currentGame);
    history.replaceState(null, '', `?${params}`);
    logLines.length = 0;
    addLogs([], 0);
    showError(undefined);
    if (silent) {
      replaceSilentFrame();
      return;
    }
    awaitLoad();
    send({ type: 'load', game: currentGame });
    refocus();
  });
  backendSel.addEventListener('change', () => {
    params.set('backend', backendSel.value);
    history.replaceState(null, '', `?${params}`);
    mountFrame();
  });
  speedSel.addEventListener('change', () => {
    send({ type: 'speed', value: Number(speedSel.value) });
    refocus();
  });
  pauseBtn.addEventListener('click', () => send({ type: 'pause', paused: !paused }));
  stepBtn.addEventListener('click', () => send({ type: 'step' }));
  restartBtn.addEventListener('click', () => {
    showError(undefined);
    if (silent) {
      replaceSilentFrame();
      return;
    }
    awaitLoad();
    send({ type: 'restart' });
    refocus();
  });
  reloadBtn.addEventListener('click', () => {
    send({ type: 'hotReload' });
    refocus();
  });
  dumpBtn.addEventListener('click', () => {
    dumpRequested = true;
    send({ type: 'dump' });
  });
  setInterval(() => {
    if (!frame || !expectReports || silent || document.visibilityState !== 'visible') return;
    if (performance.now() - lastHeard < silenceLimit) return;
    silent = true;
    expectReports = false;
    showError(
      `The game frame has not reported for ${silenceLimit / 1000} seconds: it may have crashed or hung (this page is not affected). Choose Restart to load it again.`,
    );
  }, 1000);
  addLogs([], 0);
  mountFrame();
}

main().catch((e: unknown) => {
  diagEl.textContent = `error: ${e instanceof Error ? e.message : String(e)}`;
  console.error(e);
});
