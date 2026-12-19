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
  { name: 'core wasm (retro32_ffi.wasm)', path: 'demo/dist/retro32_ffi.wasm' },
  { name: 'renderer demo bundle (main.js: renderer + protocol + demo)', path: 'demo/dist/main.js' },
  { name: 'renderer demo page (index.html)', path: 'demo/dist/index.html' },
  { name: 'games bundle (play.js: renderer + protocol + runtime + page)', path: 'demo/dist/play.js' },
  { name: 'games page (play.html)', path: 'demo/dist/play.html' },
  { name: 'Coin Run project (games/coin-run.json)', path: 'demo/dist/games/coin-run.json' },
  { name: 'Gem Garden project (games/gem-garden.json)', path: 'demo/dist/games/gem-garden.json' },
];
/** What each page downloads on first load (the games page starts with Coin Run). */
const pages = [
  { name: 'renderer demo page total', paths: ['demo/dist/retro32_ffi.wasm', 'demo/dist/main.js', 'demo/dist/index.html'] },
  {
    name: 'games page total (with Coin Run)',
    paths: ['demo/dist/retro32_ffi.wasm', 'demo/dist/play.js', 'demo/dist/play.html', 'demo/dist/games/coin-run.json'],
  },
];
const rows = files.map(({ name, path }) => {
  const data = readFileSync(`${root}${path}`);
  return {
    name,
    path,
    raw: data.byteLength,
    gzip: gzipSync(data, { level: 9 }).byteLength,
    brotli: brotliCompressSync(data, { params: { [constants.BROTLI_PARAM_QUALITY]: 11 } }).byteLength,
  };
});
const totals = pages.map((p) => {
  const parts = rows.filter((r) => p.paths.includes(r.path));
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
