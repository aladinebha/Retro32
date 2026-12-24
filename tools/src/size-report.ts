/**
 * Reports raw, gzip and brotli sizes of the shipped artefacts and writes
 * dist/size-report.json and dist/size-report.md. Numbers are measured from
 * the files on disk; nothing is estimated.
 */
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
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
/**
 * The files the editor's entry file loads before it can draw anything: itself and every chunk it imports with a static `import` (a dynamic `import()`
 * is lazy and is not followed). The build writes them as `import{...}from"./chunks/x.js"` and `import"./chunks/x.js"`.
 */
function staticClosure(entry: string): string[] {
  const seen = new Set<string>();
  const visit = (path: string): void => {
    if (seen.has(path)) return;
    seen.add(path);
    const text = readFileSync(`${root}${path}`, 'utf8');
    const dir = path.slice(0, path.lastIndexOf('/'));
    for (const m of text.matchAll(/(?:^|[;}\n])\s*(?:import|export)\s*(?:[^'"()]*?\bfrom\s*)?["'](\.{1,2}\/[^"']+\.js)["']/g)) {
      const rel = m[1] ?? '';
      visit(rel.startsWith('./') ? `${dir}/${rel.slice(2)}` : `${dir.slice(0, dir.lastIndexOf('/'))}/${rel.slice(3)}`);
    }
  };
  visit(entry);
  return [...seen];
}

// -- the editor -------------------------------------------------------------------------------------------------------------------------
const EDITOR = 'demo/dist/editor';
/** The one chunk of the editor build whose file name starts with `prefix` (the build adds a hash). */
function chunk(prefix: string): string {
  const hit = readdirSync(`${root}${EDITOR}/chunks`).filter((f) => f.startsWith(prefix) && f.endsWith('.js'));
  if (hit.length !== 1) throw new Error(`expected one ${prefix}*.js in ${EDITOR}/chunks, found ${hit.length}`);
  return `${EDITOR}/chunks/${hit[0]}`;
}
const union = (...lists: string[][]): string[] => [...new Set(lists.flat())];
const editorEntry = `${EDITOR}/editor.js`;
const editorInitial = staticClosure(editorEntry);
const viewport2d = chunk('viewport-controller-');
const viewport3d = chunk('viewport3d-controller-');
const codeEditor = chunk('code-editor-');
const openProject = chunk('open-project-');
const sheetEditor = chunk('sheet-editor-');
const editorPage = [`${EDITOR}/editor.css`, `${EDITOR}/index.html`];
const editorCore = `${EDITOR}/retro32_ffi.wasm`;
const editorFiles = [
  { name: 'editor entry (editor.js)', path: editorEntry },
  ...editorInitial.filter((p) => p !== editorEntry).map((p) => ({ name: `editor chunk imported at once (${p.split('/').pop()})`, path: p })),
  { name: 'editor styles (editor.css)', path: `${EDITOR}/editor.css` },
  { name: 'editor page (index.html)', path: `${EDITOR}/index.html` },
  { name: 'editor, lazy: opening any project (open-project, asked for as soon as the start page is shown)', path: openProject },
  { name: 'editor, lazy: opening a 2D project (viewport-controller)', path: viewport2d },
  { name: 'editor, lazy: opening a 3D project (viewport3d-controller)', path: viewport3d },
  { name: 'editor, lazy: Story and Code (the text editor, CodeMirror)', path: codeEditor },
  { name: 'editor, lazy: Animate, for a sheet (sheet-editor)', path: sheetEditor },
  { name: 'editor, lazy: the first Play (compile-worker.js, the TypeScript compiler)', path: `${EDITOR}/compile-worker.js` },
  { name: 'editor, lazy: the core, when a viewport opens (retro32_ffi.wasm)', path: editorCore },
  { name: 'editor service worker (sw.js)', path: `${EDITOR}/sw.js` },
];
const editorPages = [
  { name: 'editor initial JavaScript (the entry and the chunks it imports at once)', paths: editorInitial },
  { name: 'editor first load (initial JavaScript, styles and page)', paths: union(editorInitial, editorPage) },
  {
    name: 'editor with a 2D project open (first load, the 2D viewport and the core)',
    paths: union(editorInitial, editorPage, staticClosure(openProject), staticClosure(viewport2d), [editorCore]),
  },
  {
    name: 'editor with a 3D project open (first load, the 3D viewport and the core)',
    paths: union(editorInitial, editorPage, staticClosure(openProject), staticClosure(viewport3d), [editorCore]),
  },
];
/** What is loaded in addition when something opens: only what is not there yet. */
const beyond = (path: string, there: string[]): string[] => staticClosure(path).filter((p) => !there.includes(p));
const opened2d = union(editorInitial, staticClosure(openProject), staticClosure(viewport2d));
const opened3d = union(editorInitial, staticClosure(openProject), staticClosure(viewport3d));
/**
 * The budgets of the editor's JavaScript, with Brotli, in decimal kilobytes (the stricter reading): 90 KB before the start page is there, 450 KB with a
 * project open, and 60 KB for what a place adds. The text editor that Story and Code share is one library of about 145 KB and is held to 150.
 */
const budgets = [
  { name: 'the start page', paths: editorInitial, most: 90_000 },
  { name: 'a 2D project open', paths: opened2d, most: 450_000 },
  { name: 'a 3D project open', paths: opened3d, most: 450_000 },
  { name: 'Animate adds, for a sheet', paths: beyond(sheetEditor, opened2d), most: 60_000 },
  { name: 'Story and Code add, together (the text editor)', paths: beyond(codeEditor, opened2d), most: 150_000 },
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
const rows = [...files, ...editorFiles].map(({ name, path }) => ({ name, ...measure(path) }));
const totals = [...pages, ...editorPages].map((p) => {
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
console.log('\nJavaScript of the editor, with Brotli:');
for (const b of budgets) {
  const size = b.paths.reduce((n, p) => n + measure(p).brotli, 0);
  const met = size <= b.most;
  console.log(`  ${b.name}: ${size} B of at most ${b.most} B: ${met ? 'met' : 'NOT MET'}`);
  if (!met) process.exitCode = 1;
}
