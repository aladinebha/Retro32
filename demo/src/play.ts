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
import { type FromRuntime, fromRuntime, type LogEntry, RateLimit, type ToRuntime, tryParse } from '@retro32/scripting/messages';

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
let lastHeard = performance.now();
/** True while a game is expected to keep reporting (loaded, not stopped by an error). */
let expectReports = false;
/** The frame stopped reporting; Restart then replaces the frame instead of messaging it. */
let silent = false;

function describe(d: Diagnostic): string {
  const where = d.file ? `${d.file}${d.line ? `:${d.line}${d.column ? `:${d.column}` : ''}` : ''}` : (d.script ?? '');
  const head = `${d.kind} error${where ? ` at ${where}` : ''}${d.callback ? ` in ${d.callback}` : ''}${d.entity !== undefined ? ` (entity ${d.entity})` : ''}`;
  return [head, d.message, ...(d.stack ? [d.stack] : [])].join('\n');
}

function render(): void {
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
  el.setAttribute('allow', 'gamepad');
  el.setAttribute('referrerpolicy', 'no-referrer');
  el.setAttribute('title', 'the running game');
  const q = new URLSearchParams({ game: currentGame, backend: backendSel.value });
  for (const k of ['touch', 'hooks']) if (params.has(k)) q.set(k, params.get(k) ?? '1');
  el.src = `${runtimeOrigin}/run.html?${q}`;
  el.addEventListener('load', () => el.focus());
  stage.append(el);
  frame = el;
}

async function main(): Promise<void> {
  const res = await fetch('./config.json', { cache: 'no-store' });
  const cfg = (await res.json()) as { runtimeOrigin?: unknown };
  if (typeof cfg.runtimeOrigin !== 'string') throw new Error('config.json names no runtime origin');
  runtimeOrigin = new URL(cfg.runtimeOrigin).origin;
  // The sandbox only protects this page if the game is on another origin than the page.
  if (runtimeOrigin === location.origin) throw new Error("the runtime origin must differ from this page's origin, so the game cannot reach it");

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
      dropped++;
      view.notes = [`dropped ${dropped} invalid message(s) from the runtime page (last: ${parsed.error})`];
      render();
      if (dropped > 20) cutOff('it sent too many invalid messages');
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
    send({ type: 'restart' });
    refocus();
  });
  reloadBtn.addEventListener('click', () => {
    send({ type: 'hotReload' });
    refocus();
  });
  dumpBtn.addEventListener('click', () => send({ type: 'dump' }));
  setInterval(() => {
    if (!frame || !expectReports || silent || document.visibilityState !== 'visible') return;
    if (performance.now() - lastHeard < HEARTBEAT_MS) return;
    silent = true;
    expectReports = false;
    showError(
      `The game frame has not reported for ${HEARTBEAT_MS / 1000} seconds: it may have crashed or hung (this page is not affected). Choose Restart to load it again.`,
    );
  }, 1000);
  addLogs([], 0);
  mountFrame();
}

main().catch((e: unknown) => {
  diagEl.textContent = `error: ${e instanceof Error ? e.message : String(e)}`;
  console.error(e);
});
