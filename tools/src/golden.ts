/**
 * Golden-image tests: renders fixed frames of the demo in headless Chrome for
 * each backend and compares them with committed PNGs.
 *
 *   pnpm golden            compare (exit 1 on failure)
 *   pnpm golden --update   rewrite the golden PNGs
 *
 * Env: CHROME_PATH (default: /usr/bin/google-chrome), R32_REQUIRE_WEBGPU=1 to fail when
 * WebGPU cannot be initialised instead of reporting it as not verified.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PNG } from 'pngjs';
import puppeteer, { type Browser } from 'puppeteer-core';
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

const BACKENDS = ['webgl2', 'webgpu'] as const;
/** A pixel differs when any channel differs by more than this. */
export const CHANNEL_TOLERANCE = 8;
/** A case passes when at most this fraction of pixels differ. */
export const MAX_DIFF_RATIO = 0.005;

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

async function renderBackend(browser: Browser, url: string, backend: string) {
  const page = await browser.newPage();
  const logs: string[] = [];
  page.on('console', (m) => logs.push(`${m.type()}: ${m.text()}`));
  page.on('pageerror', (e) => logs.push(`pageerror: ${e instanceof Error ? e.message : String(e)}`));
  await page.goto(`${url}?test=1&backend=${backend}`);
  await page.waitForFunction('window.retro32Ready === true || typeof window.retro32Error === "string"', { timeout: 60_000 });
  const error = await page.evaluate('window.retro32Error');
  if (typeof error === 'string') {
    await page.close();
    return { error, logs };
  }
  const diagnostics = await page.evaluate('window.retro32Test.diagnostics()');
  const images = new Map<string, Image>();
  for (const c of CASES) {
    const preset = 'preset' in c ? c.preset : 'authentic-3d-retro';
    const r = (await page.evaluate(`window.retro32Test.render(${JSON.stringify(c.mode)}, ${c.frame}, ${JSON.stringify(preset)})`)) as Rendered;
    images.set(c.name, { width: r.width, height: r.height, data: new Uint8Array(Buffer.from(r.rgba, 'base64')) });
  }
  await page.close();
  return { diagnostics, images, logs };
}

/** Backend detection and fallback checks (no images involved). */
async function fallbackChecks(browser: Browser, url: string): Promise<{ rows: string[]; failed: number }> {
  const rows: string[] = [];
  let failed = 0;
  const probe = async (backend: string, hideWebGpu: boolean) => {
    const page = await browser.newPage();
    if (hideWebGpu) await page.evaluateOnNewDocument('Object.defineProperty(navigator, "gpu", { value: undefined, configurable: true })');
    await page.goto(`${url}?test=1&backend=${backend}`);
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
  const browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome', headless: true, args: CHROME_ARGS });
  const report: string[] = [];
  let failed = 0;
  const results = new Map<string, Map<string, Image>>();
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
      for (const l of r.logs.filter((x) => !x.startsWith('debug'))) console.log(`  console ${l}`);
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
        report.push(`| ${backend} | ${name} | ${ok ? 'pass' : 'FAIL'} | ${(cmp.ratio * 100).toFixed(3)}% pixels differ, max channel delta ${cmp.maxDelta} |`);
      }
    }
    const fb = await fallbackChecks(browser, url);
    report.push(...fb.rows);
    failed += fb.failed;
    // Cross-backend agreement is informational: backends may differ in rasterisation rules.
    const gl = results.get('webgl2');
    const gpu = results.get('webgpu');
    if (gl && gpu) {
      for (const c of CASES) {
        const cmp = compareImages(gl.get(c.name)!, gpu.get(c.name)!);
        writePng(`${outDir}/cross-${c.name}-diff.png`, cmp.diff);
        report.push(`| webgl2 vs webgpu | ${c.name} | info | ${(cmp.ratio * 100).toFixed(3)}% pixels differ, max channel delta ${cmp.maxDelta} |`);
      }
    }
  } finally {
    await browser.close();
    server.close();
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
