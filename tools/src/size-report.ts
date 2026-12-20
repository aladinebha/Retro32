/**
 * Reports raw, gzip and brotli sizes of the shipped artefacts and writes
 * dist/size-report.json and dist/size-report.md. Numbers are measured from
 * the files on disk; nothing is estimated.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { brotliCompressSync, constants, gzipSync } from 'node:zlib';

const root = fileURLToPath(new URL('../../', import.meta.url));
const files = [
  { name: 'core wasm, shipped (retro32_ffi.wasm)', path: 'dist/runtime/retro32_ffi.wasm' },
  { name: 'renderer demo bundle (main.js: renderer + protocol + demo)', path: 'demo/dist/main.js' },
  { name: 'renderer demo page (index.html)', path: 'demo/dist/index.html' },
  { name: 'shell page bundle (play.js: checked messages + page)', path: 'demo/dist/play.js' },
  { name: 'shell page (play.html)', path: 'demo/dist/play.html' },
  { name: 'runtime page bundle (run.js: renderer + runtime + Worker port)', path: 'dist/runtime/run.js' },
  { name: 'runtime page (run.html + run.css)', path: 'dist/runtime/run.html' },
  { name: 'script Worker bundle (worker.js: core wrapper + script host + lockdown)', path: 'dist/runtime/worker.js' },
  { name: 'Coin Run project (game/coin-run/project.json)', path: 'dist/runtime/game/coin-run/project.json' },
  { name: 'Coin Run scripts, player (game/coin-run/scripts/player-script.js)', path: 'dist/runtime/game/coin-run/scripts/player-script.js' },
  { name: 'Coin Run scripts, sparkle (game/coin-run/scripts/sparkle-script.js)', path: 'dist/runtime/game/coin-run/scripts/sparkle-script.js' },
  { name: 'Gem Garden project (game/gem-garden/project.json)', path: 'dist/runtime/game/gem-garden/project.json' },
  { name: 'Gem Garden scripts, player (game/gem-garden/scripts/player-script.js)', path: 'dist/runtime/game/gem-garden/scripts/player-script.js' },
  { name: 'core wasm with the Rust reference rules (test builds only, not shipped)', path: 'dist/wasm/retro32_ffi_reference.wasm' },
];
/** What each page downloads on first load (the games page starts with Coin Run). Source maps are not downloaded by the page and are not counted. */
const pages = [
  { name: 'renderer demo page total', paths: ['demo/dist/retro32_ffi.wasm', 'demo/dist/main.js', 'demo/dist/index.html'] },
  {
    name: 'games page total (shell + runtime + Worker + core + Coin Run)',
    paths: [
      'dist/runtime/retro32_ffi.wasm',
      'demo/dist/play.js',
      'demo/dist/play.html',
      'dist/runtime/run.js',
      'dist/runtime/run.html',
      'dist/runtime/worker.js',
      'dist/runtime/game/coin-run/project.json',
      'dist/runtime/game/coin-run/scripts/player-script.js',
      'dist/runtime/game/coin-run/scripts/sparkle-script.js',
    ],
  },
];
function measure(path: string) {
  const data = readFileSync(`${root}${path}`);
  return {
    path,
    raw: data.byteLength,
    gzip: gzipSync(data, { level: 9 }).byteLength,
    brotli: brotliCompressSync(data, { params: { [constants.BROTLI_PARAM_QUALITY]: 11 } }).byteLength,
  };
}
const rows = files.map(({ name, path }) => ({ name, ...measure(path) }));
const totals = pages.map((p) => {
  const parts = p.paths.map(measure);
  return {
    name: p.name,
    raw: parts.reduce((a, r) => a + r.raw, 0),
    gzip: parts.reduce((a, r) => a + r.gzip, 0),
    brotli: parts.reduce((a, r) => a + r.brotli, 0),
  };
});
const kb = (n: number) => `${(n / 1024).toFixed(1)} KiB`;
const md = [
  '| artefact | raw | gzip -9 | brotli -11 |',
  '|---|---:|---:|---:|',
  ...rows.map((r) => `| ${r.name} | ${kb(r.raw)} (${r.raw} B) | ${kb(r.gzip)} | ${kb(r.brotli)} |`),
  ...totals.map((t) => `| **${t.name}** | ${kb(t.raw)} | ${kb(t.gzip)} | ${kb(t.brotli)} |`),
].join('\n');
writeFileSync(`${root}dist/size-report.json`, `${JSON.stringify({ generated: new Date().toISOString(), rows, totals }, null, 2)}\n`);
writeFileSync(`${root}dist/size-report.md`, `${md}\n`);
console.log(md);
