/**
 * Golden-image tests: renders fixed frames of the demo in headless Chrome for
 * each backend and compares them with committed PNGs.
 *
 *   pnpm golden            compare (exit 1 on failure)
 *   pnpm golden --update   rewrite the golden PNGs
 *
 * Env: CHROME_PATH (default: auto-detected, see chrome.ts), R32_REQUIRE_WEBGPU=1 to fail when
 * WebGPU cannot be initialised instead of reporting it as not verified.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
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
