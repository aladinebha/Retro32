/**
 * Builds the runtime origin's files: the runtime page, the script Worker, the
 * core's WebAssembly, and each game's project file with its compiled scripts.
 *
 *   <out>/run.html, run.css, run.js     the runtime page
 *   <out>/worker.js                     the script Worker
 *   <out>/sw.js                         the service worker that serves the game being edited (ADR 0013)
 *   <out>/retro32_ffi.wasm              the core (the shipped build, without rules)
 *   <out>/effekseer.js                  Effekseer, for games with effects
 *   <out>/jolt.js                       Jolt Physics, for games with loose things
 *   <out>/LICENSES.txt                  the licences of what is in these files
 *   <out>/game/<id>/project.json        a game
 *   <out>/game/<id>/scripts/<asset>.js  its compiled scripts, with `.js.map` next to each
 *
 * The test suites call it with other games (hostile ones) and, for the layers
 * beneath the lockdown, with `noLockdown`, which builds a Worker that leaves
 * its global scope alone. The shipped build never sets it.
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { type RObject, soundFilesOf } from '@retro32/commands';
import { artFiles, type ProjectFile } from '@retro32/runtime';
import { build, type Metafile, type Plugin } from 'esbuild';
import { buildEffekseer } from './effekseer-build.ts';
import { buildJolt } from './jolt-build.ts';
import { writeNotices } from './notices.ts';
import { type CompiledScript, compileScripts, formatDiagnostic, readProjectScripts } from './script-compiler.ts';

export const root = fileURLToPath(new URL('../../', import.meta.url));

/** Sample game projects shipped with the demo. */
export const GAMES = ['coin-run', 'gem-garden'] as const;

export interface GameFiles {
  id: string;
  /** Project file text. */
  project: string;
  scripts: CompiledScript[];
  /** The pictures and models its assets name. */
  pictures?: { source: string; bytes: Uint8Array }[];
  /** The sound files its assets name. */
  sounds?: { source: string; bytes: Uint8Array }[];
}

/** Compiles the scripts of a project under `examples/`, or another folder of games (and stops with every diagnostic if one does not compile). */
export async function compileExample(id: string, games = 'examples'): Promise<GameFiles> {
  const path = `${root}${games}/${id}/project.json`;
  const result = await compileScripts(readProjectScripts(path), { minify: true });
  if (result.diagnostics.length > 0) throw new Error(`${id}: scripts do not compile:\n${result.diagnostics.map(formatDiagnostic).join('\n')}`);
  const project = readFileSync(path, 'utf8');
  const { assets } = JSON.parse(project) as ProjectFile;
  const read = (source: string) => ({ source, bytes: new Uint8Array(readFileSync(`${root}${games}/${id}/${source}`)) });
  return { id, project, scripts: result.scripts, pictures: artFiles(assets).map(read), sounds: soundFilesOf({ assets } as unknown as RObject).map(read) };
}

/** The size of each output, and what the bundler put into them. */
export interface Bundled {
  sizes: Record<string, number>;
  built: Metafile[];
}

/** Bundles entry points into `out` (cleaned first unless `keep`). */
export async function bundle(
  out: string,
  entries: Record<string, string>,
  opts: { plugins?: Plugin[]; define?: Record<string, string>; wasm?: boolean; keep?: boolean } = {},
): Promise<Bundled> {
  if (!opts.keep) rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  const sizes: Record<string, number> = {};
  const built: Metafile[] = [];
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
      plugins: opts.plugins ?? [],
      define: opts.define ?? {},
    });
    const js = Object.entries(result.metafile.outputs).find(([k]) => k.endsWith(`${name}.js`));
    sizes[name] = js?.[1].bytes ?? 0;
    built.push(result.metafile);
  }
  return { sizes, built };
}

/** Puts the licence texts of everything that was bundled beside it, and says how large the outputs are. */
function finish(out: string, parts: readonly Bundled[]): Record<string, number> {
  writeNotices(
    out,
    parts.flatMap((p) => p.built),
  );
  return Object.assign({}, ...parts.map((p) => p.sizes)) as Record<string, number>;
}

/** Writes a game's project file and compiled scripts. Old script files of that game are removed first. */
export function writeGame(out: string, game: GameFiles): void {
  const dir = `${out}/game/${game.id}`;
  rmSync(`${dir}/scripts`, { recursive: true, force: true });
  mkdirSync(`${dir}/scripts`, { recursive: true });
  writeFileSync(`${dir}/project.json`, game.project);
  for (const s of game.scripts) {
    writeFileSync(`${dir}/scripts/${s.id}.js`, s.code);
    writeFileSync(`${dir}/scripts/${s.id}.js.map`, s.map);
  }
  rmSync(`${dir}/assets`, { recursive: true, force: true });
  for (const p of [...(game.pictures ?? []), ...(game.sounds ?? [])]) {
    mkdirSync(dirname(`${dir}/${p.source}`), { recursive: true });
    writeFileSync(`${dir}/${p.source}`, p.bytes);
  }
}

export interface RuntimeBuildOptions {
  games: readonly GameFiles[];
  /** Test only: a Worker that does not lock down its global scope. */
  noLockdown?: boolean;
  /** The core to ship. Default: the shipped build. */
  wasm?: string;
}

export async function buildRuntime(out: string, opts: RuntimeBuildOptions): Promise<Record<string, number>> {
  const wasm = opts.wasm ?? `${root}dist/wasm/retro32_ffi.wasm`;
  if (!existsSync(wasm)) throw new Error(`${wasm} is missing; run \`pnpm build:wasm\` first`);
  const parts = [
    await bundle(out, { run: 'demo/src/run.ts' }),
    await bundle(out, { worker: 'scripting/src/worker.ts' }, { keep: true, define: { R32_TEST_NO_LOCKDOWN: opts.noLockdown ? 'true' : 'false' } }),
    // The service worker that serves the game the editor is playing; the runtime page registers it only when asked to play one.
    await bundle(out, { sw: 'demo/src/sw.ts' }, { keep: true }),
    await buildJolt(out),
    await buildEffekseer(out),
  ];
  copyFileSync(`${root}demo/run.html`, `${out}/run.html`);
  copyFileSync(`${root}demo/run.css`, `${out}/run.css`);
  copyFileSync(wasm, `${out}/retro32_ffi.wasm`);
  for (const g of opts.games) writeGame(out, g);
  return finish(out, parts);
}

/**
 * Builds the files of the headless runner's origin: the runner page, the same script Worker as the runtime
 * origin's (built the same way, so the same bytes) and the same core. No games are built in: the runner's
 * server hands out the project of each run from memory.
 *
 *   <out>/runner.html, runner.js   the runner page
 *   <out>/worker.js                the script Worker
 *   <out>/retro32_ffi.wasm         the core
 *   <out>/effekseer.js             Effekseer, for games with effects
 *   <out>/jolt.js                  Jolt Physics, for games with loose things
 */
export async function buildRunner(out: string, opts: { wasm?: string } = {}): Promise<Record<string, number>> {
  const wasm = opts.wasm ?? `${root}dist/wasm/retro32_ffi.wasm`;
  if (!existsSync(wasm)) throw new Error(`${wasm} is missing; run \`pnpm build:wasm\` first`);
  const parts = [
    await bundle(out, { runner: 'demo/src/runner.ts' }),
    await bundle(out, { worker: 'scripting/src/worker.ts' }, { keep: true, define: { R32_TEST_NO_LOCKDOWN: 'false' } }),
    await buildJolt(out),
    await buildEffekseer(out),
  ];
  copyFileSync(`${root}demo/runner.html`, `${out}/runner.html`);
  copyFileSync(wasm, `${out}/retro32_ffi.wasm`);
  return finish(out, parts);
}
