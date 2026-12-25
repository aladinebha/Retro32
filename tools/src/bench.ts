/**
 * CPU timing of the frame path in headless Chrome (software rendering): the
 * Phase 1 demo scenes and the two sample games (fixed step, packet build and
 * renderer submission, replaying the recorded runs). Writes dist/bench.json
 * and dist/bench.md. These numbers describe this machine and SwiftShader
 * only; they are not device or GPU measurements.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';
import { CHROME_ARGS, chromePath } from './chrome.ts';
import { gameOfReplay, testGames } from './golden.ts';
import { serveSite } from './site.ts';

const root = fileURLToPath(new URL('../../', import.meta.url));
const FRAMES = Number(process.env.R32_BENCH_FRAMES ?? 600);
const site = await serveSite({ shellDir: `${root}demo/dist`, runtimeDir: `${root}dist/runtime`, games: await testGames() });
const browser = await puppeteer.launch({ executablePath: chromePath(), headless: true, args: CHROME_ARGS });
interface Stat {
  mean: number;
  p50: number;
  p95: number;
  max: number;
}
const rows: { backend: string; mode: string; core: Stat; render: Stat }[] = [];
const GAME_REPLAYS = ['coin-run-clear', 'gem-garden-clear'];
const gameRows: { backend: string; replay: string; steps: number; step: Stat; packet: Stat; render: Stat }[] = [];
try {
  for (const backend of ['webgl2', 'webgpu']) {
    const page = await browser.newPage();
    await page.goto(`${site.shellOrigin}/?test=1&backend=${backend}`);
    await page.waitForFunction('window.retro32Ready === true || typeof window.retro32Error === "string"', { timeout: 60_000 });
    for (const mode of ['2d', '3d', 'hybrid']) {
      await page.evaluate(`window.retro32Bench(${JSON.stringify(mode)}, 60)`); // warm-up
      const r = (await page.evaluate(`window.retro32Bench(${JSON.stringify(mode)}, ${FRAMES})`)) as { core: Stat; render: Stat };
      rows.push({ backend, mode, core: r.core, render: r.render });
    }
    await page.close();
    const games = await browser.newPage();
    await games.goto(`${site.runtimeOrigin}/run.html?test=1&backend=${backend}`);
    await games.waitForFunction('window.retro32Ready === true || typeof window.retro32Error === "string"', { timeout: 60_000 });
    for (const name of GAME_REPLAYS) {
      const replay = JSON.parse(readFileSync(`${root}tests/replays/${name}.json`, 'utf8')) as { project: string };
      const args = `${JSON.stringify(gameOfReplay(replay.project))}, ${JSON.stringify(replay)}`;
      await games.evaluate(`window.retro32Play.bench(${args})`); // warm-up
      const r = (await games.evaluate(`window.retro32Play.bench(${args})`)) as { steps: number; step: Stat; packet: Stat; render: Stat };
      gameRows.push({ backend, replay: name, ...r });
    }
    await games.close();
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
    '',
    'Sample games: one row per recorded replay, one fixed step + one packet (alpha 0.5) + one rendered frame per replay step, after a warm-up run. The game runs in its script Worker; step and packet times are measured inside the Worker.',
    '"step" = one simulation step including the game scripts; "packet" = packet build + copy out; "render" as above. Message passing between page and Worker is not included.',
    '',
    '| backend | replay | steps | step mean | step p95 | packet mean | packet p95 | render mean | render p95 |',
    '|---|---|---:|---:|---:|---:|---:|---:|---:|',
    ...gameRows.map(
      (r) =>
        `| ${r.backend} | ${r.replay} | ${r.steps} | ${f(r.step.mean)} | ${f(r.step.p95)} | ${f(r.packet.mean)} | ${f(r.packet.p95)} | ${f(r.render.mean)} | ${f(r.render.p95)} |`,
    ),
  ].join('\n');
  writeFileSync(`${root}dist/bench.json`, `${JSON.stringify({ version, frames: FRAMES, rows, games: gameRows }, null, 2)}\n`);
  writeFileSync(`${root}dist/bench.md`, `${md}\n`);
  console.log(md);
} finally {
  await browser.close();
  await site.close();
}
