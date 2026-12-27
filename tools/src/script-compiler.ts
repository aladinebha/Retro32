/**
 * Compiles a project's gameplay scripts (TypeScript) to the modules the
 * script Worker imports.
 *
 * Three jobs, in order:
 *  1. Type-check every script against the `retro32` API contract
 *     (`protocol/scripting/retro32.d.ts`) with only the ES2022 library: no DOM,
 *     no Node, so `fetch`, `window` or `process` are errors with a message.
 *  2. Reject what scripts may not use, with stable codes (`RETRO32-1001` ...):
 *     the clock, unseeded random numbers, math that differs between engines,
 *     code from strings, timers, imports of anything but `retro32` and other
 *     scripts of the project. This is advice
 *     given early, not the security boundary: the Worker removes the same
 *     things at run time and its Content Security Policy does not depend on
 *     scripts being well behaved.
 *  3. Bundle each script, with the scripts that it imports, into one ES module with a source map, with
 *     `import ... from "retro32"` bound to the API the host installs.
 *
 * Jobs 1 and 2 are `scripting/src/script-check.ts`, the same code the editor's
 * compile Worker runs in a browser; this file supplies TypeScript, the text of
 * its library files and the API declarations from disk, and does job 3 with
 * esbuild (the editor transpiles instead: `script-transpile.ts`, ADR 0014).
 *
 * Diagnostics have a file, line, column, code and message, in the order
 * `tsc` prints them, so editors and CI understand them.
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { declaredNames } from '@retro32/protocol/variables';
import { build, type Plugin } from 'esbuild';
import ts from 'typescript';
import {
  API_MODULE,
  type CheckEnv,
  CODES,
  type CompileDiagnostic,
  type CompiledScript,
  type CompileResult,
  checkOutputs,
  checkSources,
  compiledLibrary,
  formatDiagnostic,
  isLibrary,
  SCRIPT_FILE,
  SCRIPT_LIMITS,
  type ScriptSource,
  sortDiagnostics,
  typeCheck,
} from '../../scripting/src/script-check.ts';
import { resolveScript, withImports } from '../../scripting/src/script-imports.ts';

export { CODES, formatDiagnostic, SCRIPT_LIMITS };
export type { CompileDiagnostic, CompiledScript, CompileResult, ScriptSource };

const root = fileURLToPath(new URL('../../', import.meta.url));

export interface CompileOptions {
  /** Minify the output (smaller files, same source maps). */
  minify?: boolean;
  /** Skip the type check and the bans. For tests that need hostile code to reach the runtime; the build never sets it. */
  unchecked?: boolean;
}

/** The type check's view of this machine: the API declarations and the TypeScript library files from disk. */
export function nodeCheckEnv(): CheckEnv {
  const libDir = dirname(ts.getDefaultLibFilePath({}));
  return {
    api: readFileSync(`${root}protocol/scripting/retro32.d.ts`, 'utf8'),
    readLib: (name) => {
      // TypeScript asks for library files by name (`lib.es2022.d.ts`); nothing else is read.
      if (!/^lib\.[a-z0-9.]+\.d\.ts$/.test(name)) return undefined;
      try {
        return readFileSync(`${libDir}/${name}`, 'utf8');
      } catch {
        return undefined;
      }
    },
  };
}

/** Resolves `retro32` and the scripts of the project, from memory. Nothing is read from the disk. */
const modules = (texts: ReadonlyMap<string, string>): Plugin => ({
  name: 'retro32-api',
  setup(b) {
    b.onResolve({ filter: /.*/ }, (args) => {
      if (args.kind === 'entry-point') return { path: args.path, namespace: 'project' };
      if (args.path === 'retro32') return { path: 'retro32', namespace: 'retro32-api' };
      const path = resolveScript(args.importer, args.path);
      if (path !== undefined && texts.has(path)) return { path, namespace: 'project' };
      return { errors: [{ text: `a script can import "retro32" and other scripts of the project, not "${args.path}"` }] };
    });
    b.onLoad({ filter: /.*/, namespace: 'retro32-api' }, () => ({ contents: API_MODULE, loader: 'js' }));
    b.onLoad({ filter: /.*/, namespace: 'project' }, ({ path }) => ({ contents: texts.get(path) ?? '', loader: 'ts' }));
  },
});

/** In a source map a file is called by its path in the project. */
function plainSources(map: string): string {
  const json = JSON.parse(map) as { sources: string[] };
  json.sources = json.sources.map((s) => s.replace(/^project:/, ''));
  return JSON.stringify(json);
}

async function bundle(
  source: ScriptSource,
  texts: ReadonlyMap<string, string>,
  minify: boolean,
): Promise<{ script?: CompiledScript; diagnostics: CompileDiagnostic[] }> {
  try {
    const result = await build({
      entryPoints: [source.file],
      bundle: true,
      format: 'esm',
      platform: 'neutral',
      target: 'es2022',
      sourcemap: 'external',
      write: false,
      outfile: `${source.id}.js`,
      minify,
      legalComments: 'none',
      logLevel: 'silent',
      charset: 'utf8',
      plugins: [modules(texts)],
    });
    const js = result.outputFiles.find((f) => f.path.endsWith('.js'));
    const map = result.outputFiles.find((f) => f.path.endsWith('.js.map'));
    if (!js || !map) return { diagnostics: [{ code: CODES.bundle, file: source.file, line: 0, column: 0, message: 'the bundler produced no output' }] };
    return { script: { id: source.id, file: source.file, code: js.text, map: plainSources(map.text) }, diagnostics: [] };
  } catch (e) {
    const errors = (e as { errors?: { text: string; location?: { line: number; column: number } | null }[] }).errors ?? [{ text: String(e) }];
    return {
      diagnostics: errors.map((er) => ({
        code: CODES.bundle,
        file: source.file,
        line: er.location?.line ?? 0,
        column: (er.location?.column ?? -1) + 1,
        message: er.text,
      })),
    };
  }
}

/** Compiles the scripts of one project. Returns the diagnostics; scripts are only returned when there are no errors. */
export async function compileScripts(sources: readonly ScriptSource[], options: CompileOptions = {}): Promise<CompileResult> {
  const diagnostics = checkSources(sources);
  if (diagnostics.length > 0) return { scripts: [], diagnostics };

  if (options.unchecked !== true) diagnostics.push(...typeCheck(ts, nodeCheckEnv(), sources));
  if (diagnostics.length > 0) return { scripts: [], diagnostics: sortDiagnostics(diagnostics) };

  const scripts: CompiledScript[] = [];
  const texts = new Map(sources.map((s) => [s.file, s.text]));
  for (const s of sources) {
    if (s.helper) continue;
    const library = options.unchecked !== true && isLibrary(ts, s);
    const r = library ? { script: compiledLibrary(s), diagnostics: [] } : await bundle(s, texts, options.minify === true);
    diagnostics.push(...r.diagnostics);
    if (r.script) scripts.push(r.script);
  }
  checkOutputs(scripts, diagnostics);
  if (diagnostics.length > 0) return { scripts: [], diagnostics: sortDiagnostics(diagnostics) };
  return { scripts, diagnostics: [] };
}

/** Reads the script assets of a project file (`assets` with kind `script`) and their sources from disk. */
export function readProjectScripts(projectPath: string): ScriptSource[] {
  const dir = projectPath.replace(/[^/\\]*$/, '');
  const project = JSON.parse(readFileSync(projectPath, 'utf8')) as {
    schemaVersion?: number;
    variables?: unknown;
    assets?: { id: string; kind: string; source: string }[];
  };
  const declared = declaredNames(project);
  // A path the compiler will refuse is not read: `../` or an absolute path in a project file would otherwise read any file.
  const read = (file: string): string => (SCRIPT_FILE.test(file) ? readFileSync(`${dir}${file}`, 'utf8') : '');
  const sources = (project.assets ?? []).filter((a) => a.kind === 'script').map((a) => ({ id: a.id, file: a.source, text: read(a.source), declared }));
  return withImports(sources, (file) => (existsSync(`${dir}${file}`) ? read(file) : undefined));
}
