/**
 * Effekseer as one file, `effekseer.js`: a module with its WebAssembly in it. Only a game with effects loads it, or brings it along when it is published. The
 * script Worker imports it before the scripts (`scripting/src/worker.ts`).
 *
 * It is the runtime that DWANGO builds of Effekseer 1.7 for its own engine. Of that file only the part is taken that Emscripten made; what is written for
 * their engine stays out, and `scripting/src/effects.ts` takes its place.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import type { Bundled } from './runtime-build.ts';

const root = fileURLToPath(new URL('../../', import.meta.url));

export async function buildEffekseer(out: string): Promise<Bundled> {
  const script = createRequire(import.meta.url).resolve('@akashic-extension/effekseer-for-akashic-engine');
  const wasm = script.replace(/\.js$/, '.wasm');
  const result = await build({
    stdin: {
      contents: `export { default } from ${JSON.stringify(script)}; export { default as wasm } from ${JSON.stringify(wasm)};`,
      resolveDir: root,
      loader: 'js',
    },
    bundle: true,
    format: 'esm',
    target: 'es2022',
    minify: true,
    legalComments: 'none',
    loader: { '.wasm': 'base64' },
    inject: [`${root}scripting/src/effekseer-clock.ts`],
    // It looks where it runs, to find its WebAssembly, which it is given.
    define: { process: 'undefined', document: 'undefined', window: 'undefined', __filename: 'undefined', importScripts: 'Object', 'self.location.href': '""' },
    plugins: [
      {
        name: 'only-emscripten',
        setup(b) {
          b.onLoad({ filter: /effekseer-for-akashic-engine.Release.effekseer\.js$/ }, ({ path }) => {
            const text = readFileSync(path, 'utf8');
            const end = text.indexOf('var _createClass');
            if (end < 0) throw new Error(`${path} is not made as it was: where does the part of Emscripten end?`);
            // Under Node it would read files. It is given what it needs, there as in a page.
            const kept = text.slice(0, end).replace(/require\("(fs|path)"\)/g, 'undefined');
            return { contents: `${kept}\nexport default effekseer_native;`, loader: 'js' };
          });
        },
      },
    ],
    outfile: `${out}/effekseer.js`,
    metafile: true,
    logLevel: 'warning',
  });
  const [file] = Object.values(result.metafile.outputs);
  return { sizes: { effekseer: file?.bytes ?? 0 }, built: [result.metafile] };
}

let made: Promise<string> | undefined;

/** The address of a copy for Node: tests and the headless runner of scripts. */
export function effekseerForNode(): Promise<string> {
  made ??= (async () => {
    const cache = `${root}node_modules/.cache/retro32`;
    const own = fileURLToPath(import.meta.url);
    const key = createHash('sha256')
      .update(readFileSync(own))
      .update(readFileSync(`${root}scripting/src/effekseer-clock.ts`))
      .update(readFileSync(`${root}pnpm-lock.yaml`));
    const kept = `${cache}/effekseer-${key.digest('hex').slice(0, 16)}`;
    if (!existsSync(kept)) {
      const fresh = `${kept}.${process.pid}`;
      mkdirSync(fresh, { recursive: true });
      await buildEffekseer(fresh);
      try {
        renameSync(fresh, kept);
      } catch {
        // Another process was faster, with the same file.
        return pathToFileURL(`${fresh}/effekseer.js`).href;
      }
    }
    return pathToFileURL(`${kept}/effekseer.js`).href;
  })();
  return made;
}
