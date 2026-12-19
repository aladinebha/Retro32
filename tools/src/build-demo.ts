// Bundles the Phase 1 demo into demo/dist (static files only).
import { copyFileSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = fileURLToPath(new URL('../../', import.meta.url));
const out = `${root}demo/dist`;
const wasm = `${root}dist/wasm/retro32_ffi.wasm`;
if (!existsSync(wasm)) throw new Error('dist/wasm/retro32_ffi.wasm is missing; run `pnpm build:wasm` first');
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
});
copyFileSync(`${root}demo/index.html`, `${out}/index.html`);
copyFileSync(wasm, `${out}/retro32_ffi.wasm`);
const bytes = result.metafile.outputs['demo/dist/main.js']?.bytes ?? 0;
console.log(`demo: ${out} (main.js ${bytes} bytes)`);
