/**
 * CPU timing of the frame path in headless Chrome (software rendering).
 * Writes dist/bench.json and dist/bench.md. These numbers describe this
 * machine and SwiftShader only; they are not device or GPU measurements.
 */
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';
import { chromePath } from './chrome.ts';
import { CHROME_ARGS } from './golden.ts';
import { serve } from './serve.ts';

const root = fileURLToPath(new URL('../../', import.meta.url));
const FRAMES = Number(process.env.R32_BENCH_FRAMES ?? 600);
const server = await serve(`${root}demo/dist`, 0);
const addr = server.address();
const port = typeof addr === 'object' && addr ? addr.port : 0;
const browser = await puppeteer.launch({ executablePath: chromePath(), headless: true, args: CHROME_ARGS });
interface Stat {
  mean: number;
  p50: number;
  p95: number;
  max: number;
}
const rows: { backend: string; mode: string; core: Stat; render: Stat }[] = [];
try {
  for (const backend of ['webgl2', 'webgpu']) {
    const page = await browser.newPage();
    await page.goto(`http://127.0.0.1:${port}/?test=1&backend=${backend}`);
    await page.waitForFunction('window.retro32Ready === true || typeof window.retro32Error === "string"', { timeout: 60_000 });
    for (const mode of ['2d', '3d', 'hybrid']) {
      await page.evaluate(`window.retro32Bench(${JSON.stringify(mode)}, 60)`); // warm-up
      const r = (await page.evaluate(`window.retro32Bench(${JSON.stringify(mode)}, ${FRAMES})`)) as { core: Stat; render: Stat };
      rows.push({ backend, mode, core: r.core, render: r.render });
    }
    await page.close();
  }
  const version = await browser.version();
  const f = (n: number) => n.toFixed(3);
  const md = [
    `Measured ${new Date().toISOString()} with ${version}, headless, SwiftShader (software). ${FRAMES} frames per row after a 60-frame warm-up.`,
    'Times are CPU milliseconds per frame. "core" = WASM packet build + copy out; "render" = validation + batching + uniform packing + command submission. GPU execution time is not included.',
    'Chrome limits performance.now() to 0.1 ms steps here, so p50/p95/max are quantised; the means over all frames are the more meaningful figures.',
    '',
    '| backend | mode | core mean | core p95 | render mean | render p50 | render p95 | render max |',
    '|---|---|---:|---:|---:|---:|---:|---:|',
    ...rows.map(
      (r) =>
        `| ${r.backend} | ${r.mode} | ${f(r.core.mean)} | ${f(r.core.p95)} | ${f(r.render.mean)} | ${f(r.render.p50)} | ${f(r.render.p95)} | ${f(r.render.max)} |`,
    ),
  ].join('\n');
  writeFileSync(`${root}dist/bench.json`, `${JSON.stringify({ version, frames: FRAMES, rows }, null, 2)}\n`);
  writeFileSync(`${root}dist/bench.md`, `${md}\n`);
  console.log(md);
} finally {
  await browser.close();
  server.close();
}
