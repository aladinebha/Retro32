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
  { name: 'demo bundle (main.js: renderer + protocol + demo)', path: 'demo/dist/main.js' },
  { name: 'demo page (index.html)', path: 'demo/dist/index.html' },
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
const total = rows.reduce((a, r) => ({ raw: a.raw + r.raw, gzip: a.gzip + r.gzip, brotli: a.brotli + r.brotli }), { raw: 0, gzip: 0, brotli: 0 });
const kb = (n: number) => `${(n / 1024).toFixed(1)} KiB`;
const md = [
  '| artefact | raw | gzip -9 | brotli -11 |',
  '|---|---:|---:|---:|',
  ...rows.map((r) => `| ${r.name} | ${kb(r.raw)} (${r.raw} B) | ${kb(r.gzip)} | ${kb(r.brotli)} |`),
  `| **total** | ${kb(total.raw)} | ${kb(total.gzip)} | ${kb(total.brotli)} |`,
].join('\n');
writeFileSync(`${root}dist/size-report.json`, `${JSON.stringify({ generated: new Date().toISOString(), rows, total }, null, 2)}\n`);
writeFileSync(`${root}dist/size-report.md`, `${md}\n`);
console.log(md);
