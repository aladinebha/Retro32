/**
 * Jolt Physics as one file, `jolt.js`: a module with its WebAssembly in it. Only a game with loose things (`Body3D`) loads it, or brings it along when it is
 * published. The script Worker imports it before the scripts (`scripting/src/worker.ts`).
 */
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import type { Bundled } from './runtime-build.ts';

const root = fileURLToPath(new URL('../../', import.meta.url));

export async function buildJolt(out: string): Promise<Bundled> {
  const result = await build({
    stdin: { contents: "export { default } from 'jolt-physics/wasm-compat';", resolveDir: root, loader: 'js' },
    bundle: true,
    format: 'esm',
    target: 'es2022',
    minify: true,
    // Its WebAssembly is in a text of characters that would each become six.
    charset: 'utf8',
    legalComments: 'none',
    inject: [`${root}scripting/src/jolt-clock.ts`],
    // Asked for in Node only.
    external: ['node:*'],
    outfile: `${out}/jolt.js`,
    metafile: true,
    logLevel: 'warning',
  });
  const [file] = Object.values(result.metafile.outputs);
  return { sizes: { jolt: file?.bytes ?? 0 }, built: [result.metafile] };
}
