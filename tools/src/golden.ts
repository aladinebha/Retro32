/**
 * Golden-image tests: renders fixed frames of the renderer demo and of the
 * sample games in headless Chrome for each backend and compares them with
 * committed PNGs. The games page also replays every file in tests/replays
 * through the WebAssembly core and checks the state hashes recorded by the
 * native Rust test, and a short interactive run checks that keyboard, pointer
 * (touch overlay) and pause input reach the game.
 *
 *   pnpm golden            compare (exit 1 on failure)
 *   pnpm golden --update   rewrite the golden PNGs
 *
 * Env: CHROME_PATH (default: auto-detected, see chrome.ts), R32_REQUIRE_WEBGPU=1 to fail when
 * WebGPU cannot be initialised instead of reporting it as not verified.
 */
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PNG } from 'pngjs';
import puppeteer, { type Browser } from 'puppeteer-core';
import { chromePath } from './chrome.ts';
import { serve } from './serve.ts';

export const CASES = [
  { name: '2d-f0', mode: '2d', frame: 0 },
  { name: '2d-f200', mode: '2d', frame: 200 },
  { name: '2d-f600-flipped', mode: '2d', frame: 600 },
  { name: '3d-authentic-f0', mode: '3d', frame: 0, preset: 'authentic-3d-retro' },
  { name: '3d-authentic-f240', mode: '3d', frame: 240, preset: 'authentic-3d-retro' },
  { name: '3d-clean-f240', mode: '3d', frame: 240, preset: 'clean-3d-retro' },
  { name: 'hybrid-f120', mode: 'hybrid', frame: 120, preset: 'authentic-3d-retro' },
] as const;

/**
 * Each 3D style control changed on its own from the authentic preset (the
 * `3d-authentic-f240` case). Every change must visibly alter the image, and
 * both backends must still agree, so each control is proven on both paths.
 */
export const STYLE_TOGGLES = [
  { name: 'snap-off', overrides: { snap: 0 } },
  { name: 'affine-off', overrides: { affine: 0 } },
  { name: 'quantize-off', overrides: { colorBits: 0 } },
  { name: 'dither-off', overrides: { dither: false } },
  { name: 'fog-off', overrides: { fog: false } },
] as const;
const TOGGLE_BASE = { name: '3d-authentic-f240', mode: '3d', frame: 240, preset: 'authentic-3d-retro' } as const;
/** A style control must change at least this fraction of pixels (20x the golden allowance). */
export const MIN_TOGGLE_RATIO = 0.001;

/** Sample game frames: a replay run to `step`, then rendered at interpolation alpha 1. */
export const GAME_CASES = [
  { name: 'game-coin-run-s0', replay: 'coin-run-clear', step: 0 },
  { name: 'game-coin-run-s150', replay: 'coin-run-clear', step: 150 },
  { name: 'game-coin-run-s700-clear', replay: 'coin-run-clear', step: 700 },
  { name: 'game-gem-garden-s0', replay: 'gem-garden-clear', step: 0 },
  { name: 'game-gem-garden-s450', replay: 'gem-garden-clear', step: 450 },
  { name: 'game-gem-garden-s690-clear', replay: 'gem-garden-clear', step: 690 },
] as const;

const BACKENDS = ['webgl2', 'webgpu'] as const;
/** A pixel differs when any channel differs by more than this. */
export const CHANNEL_TOLERANCE = 2;
/**
 * A case passes when at most this fraction of pixels differ (0.005% = 15
 * pixels at 640x480). Re-runs on the same Chrome are pixel-identical; the
 * small allowance only absorbs SwiftShader noise. A 1-pixel sprite shift,
 * a missing sparkle or a wrong blend mode all exceed it.
 */
export const MAX_DIFF_RATIO = 0.00005;
/** WebGL2 and WebGPU output for the same case must agree this closely. */
export const MAX_CROSS_BACKEND_RATIO = 0.0005;

const root = fileURLToPath(new URL('../../', import.meta.url));
const goldenDir = `${root}tests/golden`;
const outDir = `${root}tests/golden/out`;

export interface Image {
  width: number;
  height: number;
  data: Uint8Array;
}

export function compareImages(a: Image, b: Image): { ratio: number; maxDelta: number; diff: Image } {
  if (a.width !== b.width || a.height !== b.height) return { ratio: 1, maxDelta: 255, diff: a };
  const diff = new Uint8Array(a.data.length);
  let bad = 0;
  let maxDelta = 0;
  for (let i = 0; i < a.data.length; i += 4) {
    let d = 0;
    for (let c = 0; c < 3; c++) d = Math.max(d, Math.abs(a.data[i + c]! - b.data[i + c]!));
    maxDelta = Math.max(maxDelta, d);
    const isBad = d > CHANNEL_TOLERANCE;
    if (isBad) bad++;
    const g = (a.data[i]! + a.data[i + 1]! + a.data[i + 2]!) / 12;
    diff[i] = isBad ? 255 : g;
    diff[i + 1] = isBad ? 0 : g;
    diff[i + 2] = isBad ? 0 : g;
    diff[i + 3] = 255;
  }
  return { ratio: bad / (a.width * a.height), maxDelta, diff: { width: a.width, height: a.height, data: diff } };
}

function writePng(path: string, img: Image): void {
  const png = new PNG({ width: img.width, height: img.height });
  png.data = Buffer.from(img.data);
  writeFileSync(path, PNG.sync.write(png));
}

function readPng(path: string): Image | undefined {
  try {
    const png = PNG.sync.read(readFileSync(path));
    return { width: png.width, height: png.height, data: new Uint8Array(png.data) };
  } catch {
    return undefined;
  }
}

/**
 * Software rendering flags for GPU-less CI machines. ANGLE must run on Vulkan
 * (SwiftShader) so WebGPU canvases can be presented; with
 * `--use-angle=swiftshader` the WebGPU device is destroyed on first canvas use.
 */
export const CHROME_ARGS = [
  '--enable-unsafe-webgpu',
  '--enable-features=Vulkan',
  '--use-vulkan=swiftshader',
  '--use-angle=vulkan',
  '--use-webgpu-adapter=swiftshader',
  '--enable-unsafe-swiftshader',
  '--disable-vulkan-fallback-to-gl-for-testing',
  '--ignore-gpu-blocklist',
  '--no-sandbox',
];

interface Rendered {
  width: number;
  height: number;
  rgba: string;
  stats: unknown;
  packetBytes: number;
}

/** Console output that fails a run: errors, page errors and any retro32 warning or GPU error. */
export function isFailureLog(type: string, text: string): boolean {
  if (type === 'error' || type === 'pageerror') return true;
  return text.startsWith('retro32:');
}

async function renderBackend(browser: Browser, url: string, backend: string) {
  const page = await browser.newPage();
  const logs: string[] = [];
  const failures: string[] = [];
  page.on('console', (m) => {
    logs.push(`${m.type()}: ${m.text()}`);
    if (isFailureLog(m.type(), m.text())) failures.push(`${m.type()}: ${m.text()}`);
  });
  page.on('pageerror', (e) => {
    const text = `pageerror: ${e instanceof Error ? e.message : String(e)}`;
    logs.push(text);
    failures.push(text);
  });
  await page.goto(`${url}?test=1&backend=${backend}`);
  await page.waitForFunction('window.retro32Ready === true || typeof window.retro32Error === "string"', { timeout: 60_000 });
  const error = await page.evaluate('window.retro32Error');
  if (typeof error === 'string') {
    await page.close();
    return { error, logs };
  }
  const diagnostics = await page.evaluate('window.retro32Test.diagnostics()');
  const capture = async (mode: string, frame: number, preset: string, overrides: object = {}): Promise<Image> => {
    const args = [JSON.stringify(mode), frame, JSON.stringify(preset), JSON.stringify(overrides)].join(', ');
    const r = (await page.evaluate(`window.retro32Test.render(${args})`)) as Rendered;
    return { width: r.width, height: r.height, data: new Uint8Array(Buffer.from(r.rgba, 'base64')) };
  };
  const images = new Map<string, Image>();
  for (const c of CASES) images.set(c.name, await capture(c.mode, c.frame, 'preset' in c ? c.preset : 'authentic-3d-retro'));
  const toggles = new Map<string, Image>();
  for (const t of STYLE_TOGGLES) toggles.set(t.name, await capture(TOGGLE_BASE.mode, TOGGLE_BASE.frame, TOGGLE_BASE.preset, t.overrides));
  await page.close();
  return { diagnostics, images, toggles, logs, failures };
}

function watchConsole(page: Awaited<ReturnType<Browser['newPage']>>, logs: string[], failures: string[]): void {
  page.on('console', (m) => {
    logs.push(`${m.type()}: ${m.text()}`);
    if (isFailureLog(m.type(), m.text())) failures.push(`${m.type()}: ${m.text()}`);
  });
  page.on('pageerror', (e) => {
    const text = `pageerror: ${e instanceof Error ? e.message : String(e)}`;
    logs.push(text);
    failures.push(text);
  });
}

interface ReplayOutcome {
  steps: number;
  hashes: { step: number; hash: string }[];
  failures: string[];
  captures: Record<string, Rendered>;
}

/** Runs every replay on the games page (one backend) and captures the `GAME_CASES` frames. */
async function renderGames(browser: Browser, url: string, backend: string) {
  const page = await browser.newPage();
  const logs: string[] = [];
  const failures: string[] = [];
  watchConsole(page, logs, failures);
  await page.goto(`${url}play.html?test=1&backend=${backend}`);
  await page.waitForFunction('window.retro32Ready === true || typeof window.retro32Error === "string"', { timeout: 60_000 });
  const error = await page.evaluate('window.retro32Error');
  if (typeof error === 'string') {
    await page.close();
    return { error, logs };
  }
  const images = new Map<string, Image>();
  const replays: { name: string; ok: boolean; detail: string }[] = [];
  for (const file of readdirSync(`${root}tests/replays`)
    .filter((f) => f.endsWith('.json'))
    .sort()) {
    const name = file.replace(/\.json$/, '');
    const replay = JSON.parse(readFileSync(`${root}tests/replays/${file}`, 'utf8')) as { project: string };
    const text = readFileSync(`${root}${replay.project}`, 'utf8');
    const cases = GAME_CASES.filter((c) => c.replay === name);
    const args = [JSON.stringify(text), JSON.stringify(replay), JSON.stringify(cases.map((c) => c.step))].join(', ');
    const r = (await page.evaluate(`window.retro32Play.replay(${args})`)) as ReplayOutcome;
    replays.push({
      name,
      ok: r.failures.length === 0,
      detail:
        r.failures.length > 0
          ? r.failures.join('; ')
          : `${r.steps} steps; ${r.hashes.length} state hashes and all status checks match the native run (final ${r.hashes.at(-1)?.hash})`,
    });
    for (const c of cases) {
      const cap = r.captures[String(c.step)];
      if (cap) images.set(c.name, { width: cap.width, height: cap.height, data: new Uint8Array(Buffer.from(cap.rgba, 'base64')) });
    }
  }
  await page.close();
  return { images, replays, logs, failures };
}

interface PlayState {
  tick: number;
  paused: boolean;
  status: { player?: number[] };
}

/**
 * Drives the games page like a player (rAF loop running, default backend):
 * held keys, a jump, the pause key and a drag on the touch overlay's stick.
 */
async function interactiveChecks(browser: Browser, url: string): Promise<{ rows: string[]; failed: number }> {
  const rows: string[] = [];
  let failed = 0;
  const check = (name: string, ok: boolean, detail: string) => {
    if (!ok) failed++;
    rows.push(`| interactive | ${name} | ${ok ? 'pass' : 'FAIL'} | ${detail} |`);
  };
  const page = await browser.newPage();
  const logs: string[] = [];
  const failures: string[] = [];
  watchConsole(page, logs, failures);
  await page.setViewport({ width: 800, height: 700 });
  await page.goto(`${url}play.html?game=coin-run&touch=1`);
  await page.waitForFunction('window.retro32Ready === true || typeof window.retro32Error === "string"', { timeout: 60_000 });
  const error = await page.evaluate('window.retro32Error');
  if (typeof error === 'string') {
    check('games page starts', false, error);
    await page.close();
    return { rows, failed };
  }
  const state = async () => (await page.evaluate('window.retro32Play.state()')) as PlayState;
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const x = (s: PlayState) => s.status.player?.[0] ?? Number.NaN;
  const y = (s: PlayState) => s.status.player?.[1] ?? Number.NaN;

  const s0 = await state();
  await sleep(500);
  const s1 = await state();
  check('the fixed-step loop runs', s1.tick > s0.tick + 10, `tick ${s0.tick} -> ${s1.tick} in 500 ms (wall clock, headless)`);
  await page.keyboard.down('ArrowRight');
  await sleep(600);
  await page.keyboard.up('ArrowRight');
  const s2 = await state();
  check('holding ArrowRight moves the player right', x(s2) > x(s1) + 20, `x ${x(s1).toFixed(1)} -> ${x(s2).toFixed(1)}`);
  await sleep(300);
  const ground = await state();
  await page.keyboard.down('Space');
  await sleep(150);
  const s3 = await state();
  await page.keyboard.up('Space');
  check('Space makes the player jump', y(s3) < y(ground) - 5, `y ${y(ground).toFixed(1)} -> ${y(s3).toFixed(1)} after 150 ms (y grows downwards)`);
  await sleep(1000);
  await page.keyboard.press('KeyP');
  await sleep(100);
  const p0 = await state();
  await sleep(400);
  const p1 = await state();
  check('P pauses the simulation', p0.paused && p1.tick === p0.tick, `paused=${p0.paused}, tick ${p0.tick} -> ${p1.tick} over 400 ms`);
  await page.keyboard.press('KeyP');
  await sleep(300);
  const p2 = await state();
  check('P again resumes it', !p2.paused && p2.tick > p1.tick, `paused=${p2.paused}, tick ${p1.tick} -> ${p2.tick}`);
  const box = await (await page.$('#view'))?.boundingBox();
  if (box) {
    const before = await state();
    const sx = box.x + box.width * 0.2;
    const sy = box.y + box.height * 0.6;
    await page.mouse.move(sx, sy);
    await page.mouse.down();
    await page.mouse.move(sx + 60, sy, { steps: 4 });
    await sleep(600);
    await page.mouse.up();
    const after = await state();
    check('dragging the on-screen stick (pointer events) moves the player', x(after) > x(before) + 20, `x ${x(before).toFixed(1)} -> ${x(after).toFixed(1)}`);
  } else {
    check('dragging the on-screen stick (pointer events) moves the player', false, 'canvas not found');
  }
  check(
    'console clean during interactive play',
    failures.length === 0,
    failures.length > 0 ? failures.join(' / ').replaceAll('|', '/') : 'no errors or retro32 warnings',
  );
  await page.close();
  return { rows, failed };
}

/** Backend detection and fallback checks (no images involved). */
async function fallbackChecks(browser: Browser, url: string, faultUrl: string): Promise<{ rows: string[]; failed: number }> {
  const rows: string[] = [];
  let failed = 0;
  const probe = async (backend: string, hideWebGpu: boolean, base = url) => {
    const page = await browser.newPage();
    if (hideWebGpu) await page.evaluateOnNewDocument('Object.defineProperty(navigator, "gpu", { value: undefined, configurable: true })');
    await page.goto(`${base}?test=1&backend=${backend}`);
    await page.waitForFunction('window.retro32Ready === true || typeof window.retro32Error === "string"', { timeout: 60_000 });
    const result = (await page.evaluate('({ error: window.retro32Error, diag: window.retro32Test && window.retro32Test.diagnostics() })')) as {
      error?: string;
      diag?: { backend: string; warnings: string[] };
    };
    await page.close();
    return result;
  };
  const check = (name: string, ok: boolean, detail: string) => {
    if (!ok) failed++;
    rows.push(`| fallback | ${name} | ${ok ? 'pass' : 'FAIL'} | ${detail} |`);
  };
  const autoNoGpu = await probe('auto', true);
  check(
    'auto without WebGPU uses WebGL2 and warns',
    autoNoGpu.diag?.backend === 'webgl2' && (autoNoGpu.diag?.warnings.some((w) => w.includes('falling back to WebGL2')) ?? false),
    `backend=${autoNoGpu.diag?.backend}; warnings=${JSON.stringify(autoNoGpu.diag?.warnings)}`,
  );
  const forcedNoGpu = await probe('webgpu', true);
  check('webgpu requested without WebGPU fails loudly', typeof forcedNoGpu.error === 'string', `error=${forcedNoGpu.error}`);
  const broken = await probe('auto', false, faultUrl);
  check(
    'auto with a failing WebGPU pipeline uses WebGL2 and warns',
    broken.diag?.backend === 'webgl2' && (broken.diag?.warnings.some((w) => w.includes('pipeline setup failed')) ?? false),
    `backend=${broken.diag?.backend}; warnings=${JSON.stringify(broken.diag?.warnings?.map((w) => w.slice(0, 120)))}`,
  );
  const brokenForced = await probe('webgpu', false, faultUrl);
  check(
    'webgpu requested with a failing pipeline fails loudly',
    /pipeline setup failed/.test(brokenForced.error ?? ''),
    `error=${brokenForced.error?.slice(0, 160)}`,
  );
  for (const backend of ['webgl2', 'webgpu']) {
    const page = await browser.newPage();
    await page.goto(`${url}?test=1&backend=${backend}`);
    await page.waitForFunction('window.retro32Ready === true || typeof window.retro32Error === "string"', { timeout: 60_000 });
    const cached = (await page.evaluate('window.retro32TargetCacheProbe(12)')) as number;
    await page.close();
    if (cached > 4) failed++;
    rows.push(`| resources | ${backend}: 12 resolutions keep <= 4 cached targets | ${cached <= 4 ? 'pass' : 'FAIL'} | ${cached} cached |`);
  }
  const auto = await probe('auto', false);
  check(
    'auto with WebGPU available uses WebGPU',
    auto.diag?.backend === 'webgpu',
    `backend=${auto.diag?.backend}; warnings=${JSON.stringify(auto.diag?.warnings)}`,
  );
  return { rows, failed };
}

async function main(): Promise<number> {
  const update = process.argv.includes('--update');
  const requireWebGpu = process.env.R32_REQUIRE_WEBGPU === '1';
  mkdirSync(outDir, { recursive: true });
  const server = await serve(`${root}demo/dist`, 0);
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  const url = `http://127.0.0.1:${port}/`;
  const faultServer = await serve(`${root}dist/test-pages/fault-webgpu`, 0);
  const faultAddr = faultServer.address();
  const faultUrl = `http://127.0.0.1:${typeof faultAddr === 'object' && faultAddr ? faultAddr.port : 0}/`;
  const browser = await puppeteer.launch({ executablePath: chromePath(), headless: true, args: CHROME_ARGS });
  const report: string[] = [];
  let failed = 0;
  const results = new Map<string, Map<string, Image>>();
  const toggleResults = new Map<string, Map<string, Image>>();
  const gameResults = new Map<string, Map<string, Image>>();
  try {
    console.log(`browser: ${await browser.version()}`);
    for (const backend of BACKENDS) {
      const r = await renderBackend(browser, url, backend);
      if ('error' in r) {
        const msg = `${backend}: NOT VERIFIED — initialisation failed: ${r.error}`;
        console.log(msg);
        report.push(`| ${backend} | all | not verified | ${r.error} |`);
        if (backend === 'webgl2' || requireWebGpu) failed++;
        continue;
      }
      console.log(`${backend}: ${JSON.stringify(r.diagnostics)}`);
      for (const l of r.logs.filter((x) => !x.startsWith('debug') && !x.includes('GPU stall due to ReadPixels'))) console.log(`  console ${l}`);
      for (const f of r.failures) {
        failed++;
        report.push(`| ${backend} | console | FAIL | ${f.replaceAll('|', '/')} |`);
      }
      if (r.failures.length === 0) report.push(`| ${backend} | console | pass | no errors or retro32 warnings |`);
      results.set(backend, r.images);
      mkdirSync(`${goldenDir}/${backend}`, { recursive: true });
      for (const [name, img] of r.images) {
        const goldenPath = `${goldenDir}/${backend}/${name}.png`;
        writePng(`${outDir}/${backend}-${name}.png`, img);
        if (update) {
          writePng(goldenPath, img);
          report.push(`| ${backend} | ${name} | updated | |`);
          continue;
        }
        const golden = readPng(goldenPath);
        if (!golden) {
          failed++;
          report.push(`| ${backend} | ${name} | FAIL | golden missing |`);
          continue;
        }
        const cmp = compareImages(img, golden);
        const ok = cmp.ratio <= MAX_DIFF_RATIO;
        if (!ok) {
          failed++;
          writePng(`${outDir}/${backend}-${name}-diff.png`, cmp.diff);
        }
        report.push(`| ${backend} | ${name} | ${ok ? 'pass' : 'FAIL'} | ${(cmp.ratio * 100).toFixed(4)}% pixels differ, max channel delta ${cmp.maxDelta} |`);
      }
      toggleResults.set(backend, r.toggles);
      const g = await renderGames(browser, url, backend);
      if ('error' in g) {
        failed++;
        report.push(`| ${backend} | games page | FAIL | ${g.error} |`);
        continue;
      }
      for (const f of g.failures) {
        failed++;
        report.push(`| ${backend} | games console | FAIL | ${f.replaceAll('|', '/')} |`);
      }
      if (g.failures.length === 0) report.push(`| ${backend} | games console | pass | no errors or retro32 warnings |`);
      for (const rr of g.replays) {
        if (!rr.ok) failed++;
        report.push(`| ${backend} | replay ${rr.name} (WebAssembly in Chrome) | ${rr.ok ? 'pass' : 'FAIL'} | ${rr.detail.replaceAll('|', '/')} |`);
      }
      gameResults.set(backend, g.images);
      for (const c of GAME_CASES) {
        const img = g.images.get(c.name);
        if (!img) {
          failed++;
          report.push(`| ${backend} | ${c.name} | FAIL | no capture |`);
          continue;
        }
        const goldenPath = `${goldenDir}/${backend}/${c.name}.png`;
        writePng(`${outDir}/${backend}-${c.name}.png`, img);
        if (update) {
          writePng(goldenPath, img);
          report.push(`| ${backend} | ${c.name} | updated | |`);
          continue;
        }
        const golden = readPng(goldenPath);
        if (!golden) {
          failed++;
          report.push(`| ${backend} | ${c.name} | FAIL | golden missing |`);
          continue;
        }
        const cmp = compareImages(img, golden);
        const ok = cmp.ratio <= MAX_DIFF_RATIO;
        if (!ok) {
          failed++;
          writePng(`${outDir}/${backend}-${c.name}-diff.png`, cmp.diff);
        }
        report.push(`| ${backend} | ${c.name} | ${ok ? 'pass' : 'FAIL'} | ${(cmp.ratio * 100).toFixed(4)}% pixels differ, max channel delta ${cmp.maxDelta} |`);
      }
      const base = r.images.get(TOGGLE_BASE.name);
      for (const [name, img] of r.toggles) {
        writePng(`${outDir}/${backend}-style-${name}.png`, img);
        const ratio = base ? compareImages(img, base).ratio : 0;
        const ok = ratio >= MIN_TOGGLE_RATIO;
        if (!ok) failed++;
        report.push(
          `| ${backend} | style ${name} | ${ok ? 'pass' : 'FAIL'} | ${(ratio * 100).toFixed(4)}% pixels change vs ${TOGGLE_BASE.name} (minimum ${(MIN_TOGGLE_RATIO * 100).toFixed(1)}%) |`,
        );
      }
    }
    const ia = await interactiveChecks(browser, url);
    report.push(...ia.rows);
    failed += ia.failed;
    const fb = await fallbackChecks(browser, url, faultUrl);
    report.push(...fb.rows);
    failed += fb.failed;
    // Both backends implement the same observable contract (master prompt section 13).
    const gl = results.get('webgl2');
    const gpu = results.get('webgpu');
    if (gl && gpu) {
      for (const c of CASES) {
        const cmp = compareImages(gl.get(c.name)!, gpu.get(c.name)!);
        writePng(`${outDir}/cross-${c.name}-diff.png`, cmp.diff);
        const ok = cmp.ratio <= MAX_CROSS_BACKEND_RATIO;
        if (!ok) failed++;
        report.push(
          `| webgl2 vs webgpu | ${c.name} | ${ok ? 'pass' : 'FAIL'} | ${(cmp.ratio * 100).toFixed(4)}% pixels differ, max channel delta ${cmp.maxDelta} |`,
        );
      }
    }
    const glGames = gameResults.get('webgl2');
    const gpuGames = gameResults.get('webgpu');
    if (glGames && gpuGames) {
      for (const c of GAME_CASES) {
        const a = glGames.get(c.name);
        const b = gpuGames.get(c.name);
        if (!a || !b) continue;
        const cmp = compareImages(a, b);
        writePng(`${outDir}/cross-${c.name}-diff.png`, cmp.diff);
        const ok = cmp.ratio <= MAX_CROSS_BACKEND_RATIO;
        if (!ok) failed++;
        report.push(
          `| webgl2 vs webgpu | ${c.name} | ${ok ? 'pass' : 'FAIL'} | ${(cmp.ratio * 100).toFixed(4)}% pixels differ, max channel delta ${cmp.maxDelta} |`,
        );
      }
    }
    const glToggles = toggleResults.get('webgl2');
    const gpuToggles = toggleResults.get('webgpu');
    if (glToggles && gpuToggles) {
      for (const t of STYLE_TOGGLES) {
        const cmp = compareImages(glToggles.get(t.name)!, gpuToggles.get(t.name)!);
        const ok = cmp.ratio <= MAX_CROSS_BACKEND_RATIO;
        if (!ok) failed++;
        report.push(
          `| webgl2 vs webgpu | style ${t.name} | ${ok ? 'pass' : 'FAIL'} | ${(cmp.ratio * 100).toFixed(4)}% pixels differ, max channel delta ${cmp.maxDelta} |`,
        );
      }
    }
  } finally {
    await browser.close();
    server.close();
    faultServer.close();
  }
  const table = ['| backend | case | result | detail |', '|---|---|---|---|', ...report].join('\n');
  writeFileSync(`${outDir}/report.md`, `${table}\n`);
  console.log(table);
  return failed;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const failed = await main();
  if (failed > 0) {
    console.error(`${failed} golden check(s) failed`);
    process.exit(1);
  }
}
