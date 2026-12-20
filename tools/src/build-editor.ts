/**
 * Builds the editor into `demo/dist/editor/`, which the shell origin serves at `/editor/` (see site.ts).
 *
 *   index.html, editor.js, editor.css   the page, its code (split: the heavier parts load when first used) and styles
 *   chunks/                             the lazily loaded parts of the code
 *   sw.js                               the service worker that makes the editor installable and usable offline
 *   manifest.webmanifest, icons/        the web app manifest and its icons
 *   examples/<id>.json                  the sample projects, as `{ id, name, kind, files }`, for "start from an example"
 *   retro32_ffi.wasm                    the core, for the editor's viewports (the same file the games page ships)
 *
 * The page's Content Security Policy forbids `eval` and `new Function`, so two things the Node tools do at run time are
 * done here instead: Ajv generates the project schema's validator as plain code (a virtual module), and the script
 * checker (a later slice) is bundled into a Worker. Run `pnpm build:demo` first (it empties `demo/dist`).
 */
import { createHash } from 'node:crypto';
import { copyFileSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Ajv2020 } from 'ajv/dist/2020.js';
import standalone from 'ajv/dist/standalone/index.js';
import { build, type Plugin } from 'esbuild';

const root = fileURLToPath(new URL('../../', import.meta.url));
const out = `${root}demo/dist/editor`;
/** The engine version the editor writes into new projects (the repository's own version, as the command line does). */
const version = (JSON.parse(readFileSync(`${root}package.json`, 'utf8')) as { version: string }).version;

/** The sample projects offered as starting points. */
export const EXAMPLES = ['coin-run', 'gem-garden', 'star-catcher', 'crystal-rush'] as const;

/** The project JSON schema's validator as ES module source: `export default validate`, with `validate.errors` after a failed call. */
export function schemaValidatorSource(): string {
  const schema = JSON.parse(readFileSync(`${root}protocol/project-schema/project.schema.json`, 'utf8'));
  // The same options `tools/src/project-validate.ts` compiles with at run time, plus code generation as source.
  const ajv = new Ajv2020({ allErrors: true, strict: true, strictTypes: false, strictRequired: false, code: { source: true, esm: true } });
  // Ajv is a CommonJS package whose export is the function, with the function again as its `default` member; the types describe it as a module with a default.
  return standalone.default(ajv, ajv.compile(schema));
}

/** Modules that exist only at build time: their source is made here and bundled like any other. */
function virtualModules(): Plugin {
  const sources: Record<string, () => string> = {
    'virtual:project-schema-validator': schemaValidatorSource,
    'virtual:project-schema': () => `export default ${readFileSync(`${root}protocol/project-schema/project.schema.json`, 'utf8')};`,
    'virtual:script-api': () => `export default ${JSON.stringify(readFileSync(`${root}protocol/scripting/retro32.d.ts`, 'utf8'))};`,
  };
  return {
    name: 'retro32-virtual',
    setup(b) {
      b.onResolve({ filter: /^virtual:/ }, (args) => {
        if (!(args.path in sources)) return { errors: [{ text: `unknown virtual module ${args.path}` }] };
        return { path: args.path, namespace: 'retro32-virtual' };
      });
      b.onLoad({ filter: /.*/, namespace: 'retro32-virtual' }, (args) => ({ contents: sources[args.path]?.() ?? '', loader: 'js', resolveDir: root }));
    },
  };
}

/** Every file below `dir`, as paths relative to it with `/` separators, sorted. */
function walk(dir: string, prefix = ''): string[] {
  const names = readdirSync(dir).sort();
  return names.flatMap((name) => {
    const rel = `${prefix}${name}`;
    return statSync(`${dir}/${name}`).isDirectory() ? walk(`${dir}/${name}`, `${rel}/`) : [rel];
  });
}

/** The files of an example project (project file, scripts, replays, tests) as text by project-relative path. */
export function exampleFiles(id: string): Record<string, string> {
  const dir = `${root}examples/${id}`;
  const files: Record<string, string> = {};
  for (const rel of walk(dir)) files[rel] = readFileSync(`${dir}/${rel}`, 'utf8');
  return files;
}

async function main(): Promise<void> {
  const wasm = `${root}dist/wasm/retro32_ffi.wasm`;
  if (!existsSync(wasm)) throw new Error('dist/wasm/retro32_ffi.wasm is missing; run `pnpm build:wasm` first');
  if (!existsSync(`${root}demo/dist`)) throw new Error('demo/dist is missing; run `pnpm build:demo` first');
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });

  const app = await build({
    entryPoints: { editor: `${root}editor/src/main.tsx` },
    outdir: out,
    bundle: true,
    splitting: true,
    format: 'esm',
    target: 'es2022',
    minify: true,
    sourcemap: 'linked',
    legalComments: 'none',
    chunkNames: 'chunks/[name]-[hash]',
    loader: { '.wgsl': 'text', '.vert': 'text', '.frag': 'text' },
    metafile: true,
    logLevel: 'warning',
    plugins: [virtualModules()],
    define: { __ENGINE_VERSION__: JSON.stringify(version) },
  });

  copyFileSync(`${root}editor/index.html`, `${out}/index.html`);
  copyFileSync(`${root}editor/manifest.webmanifest`, `${out}/manifest.webmanifest`);
  cpSync(`${root}editor/icons`, `${out}/icons`, { recursive: true });
  copyFileSync(wasm, `${out}/retro32_ffi.wasm`);

  mkdirSync(`${out}/examples`, { recursive: true });
  for (const id of EXAMPLES) {
    const files = exampleFiles(id);
    const project = JSON.parse(files['project.json'] ?? '{}') as { name?: string; kind?: string };
    writeFileSync(`${out}/examples/${id}.json`, JSON.stringify({ id, name: project.name ?? id, kind: project.kind ?? '2d', files }));
  }

  // The service worker keeps these files so the editor opens without a network. Its name changes with their content, so a
  // new build replaces the old copy and the old one is deleted. Source maps are not kept (they are for developers).
  const precache = walk(out).filter((p) => !p.endsWith('.map'));
  const hash = createHash('sha256');
  for (const p of precache)
    hash
      .update(p)
      .update('\0')
      .update(readFileSync(`${out}/${p}`))
      .update('\0');
  const buildId = hash.digest('hex').slice(0, 12);
  await build({
    entryPoints: { sw: `${root}editor/src/sw.ts` },
    outdir: out,
    bundle: true,
    format: 'iife',
    target: 'es2022',
    minify: true,
    legalComments: 'none',
    logLevel: 'warning',
    define: { __BUILD_ID__: JSON.stringify(buildId), __PRECACHE__: JSON.stringify(['./', ...precache.map((p) => `./${p}`)]) },
  });

  const size = (p: string): number => statSync(`${out}/${p}`).size;
  const initial = Object.entries(app.metafile.outputs).filter(([k]) => /chunks\/|editor\.js$/.test(k));
  console.log(
    `editor: ${out} (editor.js ${size('editor.js')} bytes, editor.css ${size('editor.css')} bytes, ${initial.length - 1} chunks, ${precache.length} files kept offline, build ${buildId})`,
  );
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
