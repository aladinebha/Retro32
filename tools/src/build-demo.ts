// Bundles the Phase 1 demo into demo/dist (static files only). Also builds a
// test-only copy with a deliberately broken WebGPU shader into
// dist/test-pages/fault-webgpu, used by the golden runner to prove that a
// WebGPU pipeline failure falls back to WebGL2.
import { copyFileSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { build, type Plugin } from 'esbuild';

const root = fileURLToPath(new URL('../../', import.meta.url));
const wasm = `${root}dist/wasm/retro32_ffi.wasm`;
if (!existsSync(wasm)) throw new Error('dist/wasm/retro32_ffi.wasm is missing; run `pnpm build:wasm` first');

async function bundle(out: string, plugins: Plugin[] = []): Promise<number> {
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  const result = await build({
    entryPoints: [`${root}demo/src/main.ts`],
    bundle: true,
    format: 'esm',
    target: 'es2022',
    minify: true,
    sourcemap: 'linked',
    legalComments: 'none',
    outfile: `${out}/main.js`,
    loader: { '.wgsl': 'text', '.vert': 'text', '.frag': 'text' },
    metafile: true,
    logLevel: 'warning',
    plugins,
  });
  copyFileSync(`${root}demo/index.html`, `${out}/index.html`);
  copyFileSync(wasm, `${out}/retro32_ffi.wasm`);
  const js = Object.entries(result.metafile.outputs).find(([k]) => k.endsWith('main.js'));
  return js?.[1].bytes ?? 0;
}

const bytes = await bundle(`${root}demo/dist`);
console.log(`demo: ${root}demo/dist (main.js ${bytes} bytes)`);

const brokenWgsl: Plugin = {
  name: 'broken-scene3d-wgsl',
  setup(b) {
    b.onLoad({ filter: /scene3d\.wgsl$/ }, () => ({ contents: '@vertex fn vs() -> @builtin(position) vec4f { return undefined_symbol; }', loader: 'text' }));
  },
};
await bundle(`${root}dist/test-pages/fault-webgpu`, [brokenWgsl]);
console.log(`test page: ${root}dist/test-pages/fault-webgpu (scene3d.wgsl replaced with invalid WGSL)`);
