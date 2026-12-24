import { dumpPacket } from '@retro32/protocol';
import { type BackendPreference, cube, plane, Renderer, STYLE_3D_PRESETS, type Style3DPresetName } from '@retro32/renderer';
import { checkerTexture, crateTexture, EXPECTED_ABI, heroAtlas, tilesAtlas } from '@retro32/runtime';
import { Core, DemoMode } from './core.ts';

const params = new URLSearchParams(location.search);
const testMode = params.has('test');
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const canvas = $<HTMLCanvasElement>('view');
const modeSel = $<HTMLSelectElement>('mode');
const backendSel = $<HTMLSelectElement>('backend');
const presetSel = $<HTMLSelectElement>('preset');
const snapIn = $<HTMLInputElement>('snap');
const affineIn = $<HTMLInputElement>('affine');
const bitsIn = $<HTMLInputElement>('bits');
const ditherIn = $<HTMLInputElement>('dither');
const fogIn = $<HTMLInputElement>('fog');
const playBtn = $<HTMLButtonElement>('play');
const stepBtn = $<HTMLButtonElement>('step');
const dumpBtn = $<HTMLButtonElement>('dump');
const diagEl = $<HTMLPreElement>('diag');
const dumpEl = $<HTMLPreElement>('dumpout');

const MODES = { '2d': DemoMode.TwoD, '3d': DemoMode.ThreeD, hybrid: DemoMode.Hybrid } as const;
type ModeName = keyof typeof MODES;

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

/** Test-only changes applied on top of a preset, one control at a time. */
interface StyleOverrides {
  snap?: number;
  affine?: number;
  colorBits?: number;
  dither?: boolean;
  fog?: boolean;
}

/** Scene-level preset values that have no slider: resolution, lighting, dither strength. */
let presetExtras = { internal: [320, 240] as [number, number], lighting: true, ditherStrength: 1 };

function applyPreset(core: Core, name: Style3DPresetName): void {
  const p = STYLE_3D_PRESETS[name];
  presetSel.value = name;
  presetExtras = { internal: [p.internalWidth, p.internalHeight], lighting: p.lighting === 'vertex', ditherStrength: p.ditherStrength };
  snapIn.value = String(p.vertexSnap);
  affineIn.value = String(p.affine);
  bitsIn.value = String(p.colorBits);
  ditherIn.checked = p.dither !== 'none';
  fogIn.checked = p.fog;
  applyStyle(core);
}

function applyStyle(core: Core): void {
  core.setStyle3D(Number(snapIn.value), Number(affineIn.value), Number(bitsIn.value), ditherIn.checked, presetExtras.ditherStrength);
  core.setScene3D(fogIn.checked, presetExtras.lighting, presetExtras.internal[0], presetExtras.internal[1]);
}

async function main(): Promise<void> {
  const backendPref = (params.get('backend') ?? 'auto') as BackendPreference;
  backendSel.value = backendPref;
  const initialMode = (params.get('mode') ?? '2d') as ModeName;
  modeSel.value = initialMode in MODES ? initialMode : '2d';
  resizeCanvas();

  const [core, renderer] = await Promise.all([
    Core.load(new URL('./retro32_ffi.wasm', import.meta.url).href),
    Renderer.create(canvas, { backend: backendPref, onWarning: (m) => console.warn(`retro32: ${m}`) }),
  ]);

  // Resources travel on their own channel, separate from frame packets.
  const hero = heroAtlas();
  renderer.createAtlas(1, { image: hero, grid: { originX: 0, originY: 0, cellWidth: 32, cellHeight: 32, columns: 4, frames: 4 } });
  renderer.createAtlas(2, { image: tilesAtlas(), grid: { originX: 0, originY: 0, cellWidth: 16, cellHeight: 16, columns: 4, frames: 4 } });
  core.setAtlasGrid(1, 0, 0, 32, 32, 4, 4);
  core.setAtlasGrid(2, 0, 0, 16, 16, 4, 4);
  renderer.createMesh(1, cube());
  renderer.createMesh(2, plane(16, 16));
  renderer.createTexture(1, { image: crateTexture(), repeat: false });
  renderer.createTexture(2, { image: checkerTexture(), repeat: true });
  applyPreset(core, 'authentic-3d-retro');

  let frame = Number(params.get('frame') ?? 0) | 0;
  let playing = !testMode && params.get('autoplay') !== '0';
  let lastStats = '';
  let fps = 0;
  let frames = 0;
  let fpsStart = performance.now();

  const mode = () => MODES[modeSel.value as ModeName] ?? DemoMode.TwoD;

  const draw = async (capture = false) => {
    const packet = core.frame(mode(), frame);
    const res = await renderer.render(packet, { capture });
    if (!res.ok) throw new Error(`packet rejected: ${res.error}`);
    const s = res.stats;
    lastStats = `passes ${s.passes} | sprites ${s.sprites} (${s.spriteBatches} batches, ${s.spritesCulled} culled) | 3D draws ${s.draws3d} | packet ${packet.byteLength} B | cpu ${s.cpuMs.toFixed(2)} ms`;
    return { res, packet };
  };

  const updateDiag = () => {
    const d = renderer.diagnostics;
    diagEl.textContent = [
      `backend: ${d.backend} (requested ${d.requested})${d.fallbackReason ? ` | fallback: ${d.fallbackReason}` : ''}`,
      ...d.notes,
      `core ABI ${EXPECTED_ABI}, packet v${core.packetVersion} | canvas ${canvas.width}x${canvas.height}`,
      `frame ${frame} | ${playing ? `${fps.toFixed(0)} fps (browser rAF, not a benchmark)` : 'paused'}`,
      lastStats,
      ...d.warnings.map((w) => `warning: ${w}`),
    ].join('\n');
  };

  const tick = async () => {
    if (playing) {
      await draw();
      frame++;
      frames++;
      const now = performance.now();
      if (now - fpsStart > 500) {
        fps = (frames * 1000) / (now - fpsStart);
        frames = 0;
        fpsStart = now;
        updateDiag();
      }
    }
    requestAnimationFrame(tick);
  };

  modeSel.addEventListener('change', () => void draw().then(updateDiag));
  backendSel.addEventListener('change', () => {
    params.set('backend', backendSel.value);
    params.set('mode', modeSel.value);
    location.search = params.toString();
  });
  presetSel.addEventListener('change', () => {
    applyPreset(core, presetSel.value as Style3DPresetName);
    void draw().then(updateDiag);
  });
  for (const el of [snapIn, affineIn, bitsIn, ditherIn, fogIn]) {
    el.addEventListener('input', () => {
      applyStyle(core);
      if (!playing) void draw().then(updateDiag);
    });
  }
  playBtn.addEventListener('click', () => {
    playing = !playing;
    playBtn.textContent = playing ? 'Pause' : 'Play';
    updateDiag();
  });
  stepBtn.addEventListener('click', () => {
    playing = false;
    playBtn.textContent = 'Play';
    frame++;
    void draw().then(updateDiag);
  });
  dumpBtn.addEventListener('click', () => {
    dumpEl.textContent = dumpPacket(core.frame(mode(), frame));
  });
  window.addEventListener('resize', () => {
    resizeCanvas();
    if (!playing) void draw();
  });

  playBtn.textContent = playing ? 'Pause' : 'Play';
  await draw();
  updateDiag();

  // Hook for automated golden-image tests.
  const w = window as unknown as Record<string, unknown>;
  w.retro32Test = {
    diagnostics: () => renderer.diagnostics,
    async render(modeName: ModeName, f: number, preset: Style3DPresetName = 'authentic-3d-retro', overrides: StyleOverrides = {}) {
      modeSel.value = modeName;
      applyPreset(core, preset);
      if (overrides.snap !== undefined) snapIn.value = String(overrides.snap);
      if (overrides.affine !== undefined) affineIn.value = String(overrides.affine);
      if (overrides.colorBits !== undefined) bitsIn.value = String(overrides.colorBits);
      if (overrides.dither !== undefined) ditherIn.checked = overrides.dither;
      if (overrides.fog !== undefined) fogIn.checked = overrides.fog;
      applyStyle(core);
      frame = f;
      const { res, packet } = await draw(true);
      if (!res.ok || !res.pixels) throw new Error('capture failed');
      let bin = '';
      const px = res.pixels.data;
      for (let i = 0; i < px.length; i += 0x8000) bin += String.fromCharCode(...px.subarray(i, i + 0x8000));
      return { width: res.pixels.width, height: res.pixels.height, rgba: btoa(bin), stats: res.stats, packetBytes: packet.byteLength };
    },
  };
  /**
   * CPU-side timing of `frames` consecutive frames: core packet build, then
   * validation + batching + command submission. GPU execution is not
   * included (submission is asynchronous), so this is not an FPS figure.
   */
  w.retro32Bench = async (modeName: ModeName, frames: number) => {
    modeSel.value = modeName;
    applyPreset(core, 'authentic-3d-retro');
    const coreMs: number[] = [];
    const renderMs: number[] = [];
    for (let i = 0; i < frames; i++) {
      const t0 = performance.now();
      const packet = core.frame(mode(), i);
      const t1 = performance.now();
      const res = await renderer.render(packet);
      if (!res.ok) throw new Error(res.error);
      coreMs.push(t1 - t0);
      renderMs.push(res.stats.cpuMs);
    }
    // Wait for the GPU to drain so the next measurement starts clean.
    await renderer.render(core.frame(mode(), 0), { capture: true });
    const stat = (a: number[]) => {
      const s2 = [...a].sort((x, y) => x - y);
      return {
        mean: a.reduce((x, y) => x + y, 0) / a.length,
        p50: s2[Math.floor(s2.length * 0.5)]!,
        p95: s2[Math.floor(s2.length * 0.95)]!,
        max: s2[s2.length - 1]!,
      };
    };
    return { frames, core: stat(coreMs), render: stat(renderMs) };
  };
  /** Renders 3D frames at many internal resolutions and reports how many pass targets the backend keeps. */
  w.retro32TargetCacheProbe = async (count: number) => {
    modeSel.value = '3d';
    for (let i = 0; i < count; i++) {
      core.setScene3D(true, true, 64 + i * 16, 48 + i * 12);
      await draw();
    }
    const cached = renderer.cachedTargets;
    applyPreset(core, 'authentic-3d-retro');
    return cached;
  };
  w.retro32Ready = true;
  requestAnimationFrame(tick);
}

main().catch((e: unknown) => {
  const msg = e instanceof Error ? e.message : String(e);
  diagEl.textContent = `error: ${msg}`;
  (window as unknown as Record<string, unknown>).retro32Error = msg;
  console.error(e);
});
