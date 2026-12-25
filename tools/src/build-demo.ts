// Builds the demo for two web origins (static files only):
//
//   demo/dist/     the shell origin: the Phase 1 renderer demo (index.html, main.js) and the
//                  games page (play.html, play.js), which frames the runtime in a sandboxed iframe
//   dist/runtime/  the runtime origin: runtime page, script Worker, core and the games with their
//                  compiled scripts (see runtime-build.ts)
//   dist/headless/ the headless runner's origin: runner page, the same script Worker, core (no games:
//                  the runner's server hands out each run's project from memory)
//
// `--scripts` rebuilds only the games' compiled scripts in dist/runtime, which is what hot reload
// picks up. Also builds a test-only copy of the renderer demo with a deliberately broken WebGPU
// shader into dist/test-pages/fault-webgpu, used by the golden runner to prove that a WebGPU
// pipeline failure falls back to WebGL2.
import { copyFileSync, existsSync, mkdirSync } from 'node:fs';
import type { Plugin } from 'esbuild';
import { writeNotices } from './notices.ts';
import { buildRunner, buildRuntime, bundle, compileExample, GAMES, root, writeGame } from './runtime-build.ts';

const runtimeOut = `${root}dist/runtime`;

if (process.argv.includes('--scripts')) {
  if (!existsSync(`${runtimeOut}/run.js`)) throw new Error('dist/runtime is missing; run `pnpm build` first');
  for (const id of GAMES) {
    const game = await compileExample(id);
    writeGame(runtimeOut, game);
    console.log(`scripts: ${id} (${game.scripts.length} compiled into ${runtimeOut}/game/${id}/scripts)`);
  }
  process.exit(0);
}

const wasm = `${root}dist/wasm/retro32_ffi.wasm`;
if (!existsSync(wasm)) throw new Error('dist/wasm/retro32_ffi.wasm is missing; run `pnpm build:wasm` first');

const out = `${root}demo/dist`;
const { sizes, built } = await bundle(out, { main: 'demo/src/main.ts', play: 'demo/src/play.ts' });
writeNotices(out, built);
copyFileSync(wasm, `${out}/retro32_ffi.wasm`);
copyFileSync(`${root}demo/index.html`, `${out}/index.html`);
copyFileSync(`${root}demo/play.html`, `${out}/play.html`);
console.log(`shell: ${out} (main.js ${sizes['main']} bytes, play.js ${sizes['play']} bytes)`);

const games = await Promise.all(GAMES.map((id) => compileExample(id)));
const rt = await buildRuntime(runtimeOut, { games });
console.log(`runtime: ${runtimeOut} (run.js ${rt['run']} bytes, worker.js ${rt['worker']} bytes, games: ${GAMES.join(', ')})`);

const runnerOut = `${root}dist/headless`;
const hl = await buildRunner(runnerOut);
console.log(`headless runner: ${runnerOut} (runner.js ${hl['runner']} bytes, worker.js ${hl['worker']} bytes)`);

const brokenWgsl: Plugin = {
  name: 'broken-scene3d-wgsl',
  setup(b) {
    b.onLoad({ filter: /scene3d\.wgsl$/ }, () => ({ contents: '@vertex fn vs() -> @builtin(position) vec4f { return undefined_symbol; }', loader: 'text' }));
  },
};
const faultOut = `${root}dist/test-pages/fault-webgpu`;
await bundle(faultOut, { main: 'demo/src/main.ts' }, { plugins: [brokenWgsl] });
copyFileSync(wasm, `${faultOut}/retro32_ffi.wasm`);
copyFileSync(`${root}demo/index.html`, `${faultOut}/index.html`);
mkdirSync(faultOut, { recursive: true });
console.log(`test page: ${faultOut} (scene3d.wgsl replaced with invalid WGSL)`);
