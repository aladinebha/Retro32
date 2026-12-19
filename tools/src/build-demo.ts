// Bundles the demo pages into demo/dist (static files only): the Phase 1
// renderer demo (index.html, main.js) and the sample games page (play.html,
// play.js, games/<id>.json). Also builds a test-only copy of the renderer demo
// with a deliberately broken WebGPU shader into dist/test-pages/fault-webgpu,
// used by the golden runner to prove that a WebGPU pipeline failure falls
// back to WebGL2.
import { copyFileSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { build, type Plugin } from 'esbuild';

const root = fileURLToPath(new URL('../../', import.meta.url));
const wasm = `${root}dist/wasm/retro32_ffi.wasm`;
if (!existsSync(wasm)) throw new Error('dist/wasm/retro32_ffi.wasm is missing; run `pnpm build:wasm` first');

/** Sample game projects copied next to the games page. */
const GAMES = ['coin-run', 'gem-garden'] as const;

async function bundle(out: string, entries: Record<string, string>, plugins: Plugin[] = []): Promise<Record<string, number>> {
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  const sizes: Record<string, number> = {};
  for (const [name, entry] of Object.entries(entries)) {
    const result = await build({
      entryPoints: [`${root}${entry}`],
      bundle: true,
      format: 'esm',
      target: 'es2022',
      minify: true,
      sourcemap: 'linked',
      legalComments: 'none',
      outfile: `${out}/${name}.js`,
      loader: { '.wgsl': 'text', '.vert': 'text', '.frag': 'text' },
      metafile: true,
      logLevel: 'warning',
      plugins,
    });
    const js = Object.entries(result.metafile.outputs).find(([k]) => k.endsWith(`${name}.js`));
    sizes[name] = js?.[1].bytes ?? 0;
  }
  copyFileSync(wasm, `${out}/retro32_ffi.wasm`);
  return sizes;
}

const out = `${root}demo/dist`;
const sizes = await bundle(out, { main: 'demo/src/main.ts', play: 'demo/src/play.ts' });
copyFileSync(`${root}demo/index.html`, `${out}/index.html`);
copyFileSync(`${root}demo/play.html`, `${out}/play.html`);
mkdirSync(`${out}/games`, { recursive: true });
for (const id of GAMES) copyFileSync(`${root}examples/${id}/project.json`, `${out}/games/${id}.json`);
console.log(`demo: ${out} (main.js ${sizes['main']} bytes, play.js ${sizes['play']} bytes, games: ${GAMES.join(', ')})`);

const brokenWgsl: Plugin = {
  name: 'broken-scene3d-wgsl',
  setup(b) {
    b.onLoad({ filter: /scene3d\.wgsl$/ }, () => ({ contents: '@vertex fn vs() -> @builtin(position) vec4f { return undefined_symbol; }', loader: 'text' }));
  },
};
const faultOut = `${root}dist/test-pages/fault-webgpu`;
await bundle(faultOut, { main: 'demo/src/main.ts' }, [brokenWgsl]);
copyFileSync(`${root}demo/index.html`, `${faultOut}/index.html`);
console.log(`test page: ${root}dist/test-pages/fault-webgpu (scene3d.wgsl replaced with invalid WGSL)`);
