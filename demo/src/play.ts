/**
 * Sample games page: runs a project through the core (WebAssembly) and the
 * renderer with the runtime's fixed-step host. With `?test=1` the loop does
 * not start; automated tests drive the page through `window.retro32Play`.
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
  GameCore,
  GameHost,
  InputMapper,
  LocalPort,
  type ProjectFile,
  parseProject,
  type ReplayFile,
  runReplay,
} from '@retro32/runtime';

const params = new URLSearchParams(location.search);
const testMode = params.has('test');
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const canvas = $<HTMLCanvasElement>('view');
const stage = $<HTMLDivElement>('stage');
const gameSel = $<HTMLSelectElement>('game');
const backendSel = $<HTMLSelectElement>('backend');
const speedSel = $<HTMLSelectElement>('speed');
const pauseBtn = $<HTMLButtonElement>('pause');
const stepBtn = $<HTMLButtonElement>('step');
const restartBtn = $<HTMLButtonElement>('restart');
const dumpBtn = $<HTMLButtonElement>('dump');
const pausedEl = $<HTMLDivElement>('paused');
const controlsEl = $<HTMLDivElement>('controls');
const diagEl = $<HTMLPreElement>('diag');
const dumpEl = $<HTMLPreElement>('dumpout');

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

async function main(): Promise<void> {
  const backendPref = (params.get('backend') ?? 'auto') as BackendPreference;
  backendSel.value = backendPref;
  resizeCanvas();
  const [core, renderer] = await Promise.all([
    GameCore.fromUrl(new URL('./retro32_ffi.wasm', import.meta.url).href),
    Renderer.create(canvas, { backend: backendPref, onWarning: (m) => console.warn(`retro32: ${m}`) }),
  ]);

  let project: ProjectFile | undefined;
  let projectText = '';
  let host: GameHost | undefined;
  let mapper: InputMapper | undefined;
  let detachTouch: (() => void) | undefined;
  let last: FrameInfo | undefined;
  let lastStats: FrameStats | undefined;
  let frames = 0;
  let fps = 0;
  let fpsStart = performance.now();
  let lastDiag = 0;
  let failure: string | undefined;

  const updateDiag = () => {
    const d = renderer.diagnostics;
    const s = lastStats;
    diagEl.textContent = [
      `backend: ${d.backend} (requested ${d.requested})${d.fallbackReason ? ` | fallback: ${d.fallbackReason}` : ''}`,
      ...d.notes,
      `core ABI ${core.abiVersion}, packet v${core.packetVersion} | canvas ${canvas.width}x${canvas.height}`,
      project
        ? `game: ${project.name} (${project.id}) | tick ${core.tick} | hash ${core.hash()} | ${host?.paused ? 'paused' : `running ${host?.clock.timeScale ?? 1}×`} | ${fps.toFixed(0)} fps (browser rAF, not a benchmark)`
        : 'no game loaded',
      last ? `last frame: ${last.steps} step(s), alpha ${last.alpha.toFixed(2)} | dropped ${host?.clock.droppedMs.toFixed(0) ?? 0} ms (overload cap)` : '',
      s
        ? `passes ${s.passes} | sprites ${s.sprites} (${s.spriteBatches} batches, ${s.spritesCulled} culled) | 3D draws ${s.draws3d} | packet ${last?.packetBytes ?? 0} B | cpu: steps ${last?.stepMs.toFixed(2)} ms, packet ${last?.packetMs.toFixed(2)} ms, render ${s.cpuMs.toFixed(2)} ms`
        : '',
      project ? `status: ${JSON.stringify(core.status())}` : '',
      ...(mapper?.bindings.warnings ?? []).map((w) => `input warning: ${w}`),
      ...d.warnings.map((w) => `warning: ${w}`),
      failure ? `error: ${failure}` : '',
    ]
      .filter((l) => l !== '')
      .join('\n');
  };

  const onFrame = (info: FrameInfo) => {
    last = info;
    if (info.stats) lastStats = info.stats;
    frames++;
    const now = performance.now();
    if (now - fpsStart > 500) {
      fps = (frames * 1000) / (now - fpsStart);
      frames = 0;
      fpsStart = now;
    }
    if (now - lastDiag > 250) {
      lastDiag = now;
      updateDiag();
    }
  };

  const onPauseChange = (paused: boolean) => {
    pauseBtn.textContent = paused ? 'Resume' : 'Pause';
    pausedEl.style.display = paused ? 'block' : 'none';
    updateDiag();
  };

  /** Loads project text into the core and the renderer; starts the loop unless in test mode. */
  const start = (text: string) => {
    host?.stop();
    detachTouch?.();
    detachTouch = undefined;
    failure = undefined;
    const p = parseProject(text);
    core.load(text);
    renderer.resetSession();
    bindAssets(renderer, p.assets);
    project = p;
    projectText = text;
    mapper = new InputMapper(p.settings.input);
    host = new GameHost(new LocalPort(core), renderer, mapper, {
      onFrame,
      onPauseChange,
      onError: (e) => {
        failure = e.message;
        console.error(e);
        updateDiag();
      },
    });
    host.clock.timeScale = Number(speedSel.value);
    const pauseKeys = mapper.bindings.buttons.find((b) => b.name === 'pause');
    pausedEl.textContent = pauseKeys && pauseKeys.keys.size > 0 ? `Paused (press ${[...pauseKeys.keys].join(' or ')} to resume)` : 'Paused';
    onPauseChange(false);
    controlsEl.textContent = `Controls: ${describeKeys(mapper.bindings)}. Gamepads use the standard mapping.`;
    if (!testMode) {
      if (params.get('touch') === '1' || matchMedia('(pointer: coarse)').matches) detachTouch = attachTouchControls(stage, mapper);
      host.start();
      canvas.focus();
    }
  };

  const loadGame = async (id: string) => {
    const res = await fetch(new URL(`./games/${id}.json`, import.meta.url));
    if (!res.ok) throw new Error(`failed to fetch game ${id}: ${res.status}`);
    start(await res.text());
  };

  // Buttons must not take keyboard focus from the game.
  for (const b of [pauseBtn, stepBtn, restartBtn, dumpBtn]) b.addEventListener('mousedown', (e) => e.preventDefault());
  gameSel.addEventListener('change', () => {
    params.set('game', gameSel.value);
    history.replaceState(null, '', `?${params}`);
    loadGame(gameSel.value).catch((e: unknown) => {
      failure = e instanceof Error ? e.message : String(e);
      updateDiag();
    });
  });
  backendSel.addEventListener('change', () => {
    params.set('backend', backendSel.value);
    params.set('game', gameSel.value);
    location.search = params.toString();
  });
  speedSel.addEventListener('change', () => {
    if (host) host.clock.timeScale = Number(speedSel.value);
    canvas.focus();
  });
  pauseBtn.addEventListener('click', () => host?.setPaused(!host.paused));
  stepBtn.addEventListener('click', () => {
    host?.setPaused(true);
    host?.stepOnce();
  });
  restartBtn.addEventListener('click', () => start(projectText));
  dumpBtn.addEventListener('click', () => {
    dumpEl.textContent = dumpPacket(core.packet(1));
  });
  window.addEventListener('resize', () => {
    resizeCanvas();
    host?.requestRedraw();
  });

  const initial = params.get('game') ?? 'coin-run';
  gameSel.value = [...gameSel.options].some((o) => o.value === initial) ? initial : 'coin-run';
  await loadGame(gameSel.value);
  updateDiag();

  /** Renders the current state (alpha 1) and returns the pixels. */
  const capture = async () => {
    const packet = core.packet(1);
    const res = await renderer.render(packet, { capture: true });
    if (!res.ok || !res.pixels) throw new Error(res.ok ? 'capture returned no pixels' : res.error);
    return { width: res.pixels.width, height: res.pixels.height, rgba: toBase64(res.pixels.data), stats: res.stats, packetBytes: packet.byteLength };
  };

  // Hooks for automated tests (golden frames, replay hashes, CPU timings).
  const w = window as unknown as Record<string, unknown>;
  w.retro32Play = {
    diagnostics: () => renderer.diagnostics,
    /** Current simulation state, for interactive (keyboard, pointer) tests. */
    state: () => ({ tick: core.tick, hash: core.hash(), status: core.status(), paused: host?.paused ?? false, droppedMs: host?.clock.droppedMs ?? 0 }),
    /** Loads `projectText`, runs the replay and captures frames after the listed steps. */
    async replay(text: string, replay: ReplayFile, captureSteps: number[] = []) {
      start(text);
      const captures: Record<number, Awaited<ReturnType<typeof capture>>> = {};
      if (captureSteps.includes(0)) captures[0] = await capture();
      const result = await runReplay(core, replay, parseProject(text), async (step) => {
        if (captureSteps.includes(step)) captures[step] = await capture();
      });
      return { ...result, captures, status: core.status() };
    },
    /**
     * CPU time per fixed step and per packet build while running `replay`
     * (WebAssembly in this browser), and renderer CPU time per frame. GPU
     * execution is not included, so these are not FPS figures.
     */
    async bench(text: string, replay: ReplayFile) {
      start(text);
      const stepMs: number[] = [];
      const packetMs: number[] = [];
      const renderMs: number[] = [];
      const inputs = expandInputs(replay, buttonActions(project?.settings.input));
      for (const input of inputs) {
        const t0 = performance.now();
        core.step(input);
        const t1 = performance.now();
        const packet = core.packet(0.5);
        const t2 = performance.now();
        const res = await renderer.render(packet);
        if (!res.ok) throw new Error(res.error);
        stepMs.push(t1 - t0);
        packetMs.push(t2 - t1);
        renderMs.push(res.stats.cpuMs);
      }
      await capture();
      return { steps: inputs.length, step: stat(stepMs), packet: stat(packetMs), render: stat(renderMs) };
    },
  };
  w.retro32Ready = true;
}

main().catch((e: unknown) => {
  const msg = e instanceof Error ? e.message : String(e);
  diagEl.textContent = `error: ${msg}`;
  (window as unknown as Record<string, unknown>).retro32Error = msg;
  console.error(e);
});
