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
 *     code from strings, timers, imports other than `retro32`. This is advice
 *     given early, not the security boundary: the Worker removes the same
 *     things at run time and its Content Security Policy does not depend on
 *     scripts being well behaved.
 *  3. Bundle each script on its own into one ES module with a source map, with
 *     `import ... from "retro32"` bound to the API the host installs.
 *
 * Diagnostics have a file, line, column, code and message, in the order
 * `tsc` prints them, so editors and CI understand them.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { build, type Plugin } from 'esbuild';
import ts from 'typescript';

const root = fileURLToPath(new URL('../../', import.meta.url));

/** Same limits as the runtime (`scripting/src/limits.ts`), written out so the tools stay free of the Worker's code. */
export const SCRIPT_LIMITS = { sourceBytes: 256 * 1024, totalBytes: 1024 * 1024, scripts: 256 } as const;

export interface ScriptSource {
  /** Asset id in the project file. */
  id: string;
  /** Path as written in the project, such as `scripts/player.ts`. */
  file: string;
  text: string;
}

export interface CompileDiagnostic {
  /** `TS2304` for the TypeScript checker, `RETRO32-1xxx` for this tool's checks. */
  code: string;
  file: string;
  /** 1-based; 0 when the problem is about the file as a whole. */
  line: number;
  column: number;
  message: string;
}

export interface CompiledScript {
  id: string;
  file: string;
  /** ES module text; no source map comment. */
  code: string;
  /** Source map JSON text. */
  map: string;
}

export interface CompileResult {
  scripts: CompiledScript[];
  diagnostics: CompileDiagnostic[];
}

export interface CompileOptions {
  /** Minify the output (smaller files, same source maps). */
  minify?: boolean;
  /** Skip the type check and the bans. For tests that need hostile code to reach the runtime; the build never sets it. */
  unchecked?: boolean;
}

/** The codes. Messages say what to use instead. */
export const CODES = {
  banned: 'RETRO32-1001',
  bannedMath: 'RETRO32-1002',
  badImport: 'RETRO32-1003',
  powOperator: 'RETRO32-1004',
  topLevelAwait: 'RETRO32-1005',
  dynamicImport: 'RETRO32-1006',
  asyncCallback: 'RETRO32-1007',
  noDefaultExport: 'RETRO32-1008',
  size: 'RETRO32-1020',
  badPath: 'RETRO32-1021',
  bundle: 'RETRO32-1030',
} as const;

/** Globals scripts may not use, with what to do instead. */
const BANNED_GLOBALS: Readonly<Record<string, string>> = {
  Date: 'the clock is not available (it would make replays differ); use time.tick or time.seconds',
  Intl: 'locale data differs between browsers; format numbers yourself',
  eval: 'code cannot be built from strings',
  Function: 'code cannot be built from strings',
  WeakRef: 'garbage collection timing is not deterministic',
  FinalizationRegistry: 'garbage collection timing is not deterministic',
  SharedArrayBuffer: 'shared memory is not available',
  Atomics: 'shared memory is not available',
  WebAssembly: 'scripts cannot load code',
  globalThis: 'scripts use the retro32 module, not the global object',
  fetch: 'scripts have no network access',
  XMLHttpRequest: 'scripts have no network access',
  WebSocket: 'scripts have no network access',
  EventSource: 'scripts have no network access',
  importScripts: 'scripts cannot load code',
  indexedDB: 'scripts have no storage; keep game state in vars',
  caches: 'scripts have no storage; keep game state in vars',
  localStorage: 'scripts have no storage; keep game state in vars',
  sessionStorage: 'scripts have no storage; keep game state in vars',
  navigator: 'scripts cannot read the environment',
  location: 'scripts cannot read the environment',
  crypto: 'unseeded random numbers are not available; use rng',
  performance: 'the clock is not available; use time.tick or time.seconds',
  Worker: 'scripts cannot start threads',
  SharedWorker: 'scripts cannot start threads',
  BroadcastChannel: 'scripts cannot send messages',
  MessageChannel: 'scripts cannot send messages',
  postMessage: 'scripts cannot send messages',
  self: 'there is no worker scope for scripts',
  window: 'scripts do not run in a page',
  document: 'scripts do not run in a page',
  setTimeout: 'timers are not available; do the work in onUpdate, which runs every step',
  setInterval: 'timers are not available; do the work in onUpdate, which runs every step',
  setImmediate: 'timers are not available; do the work in onUpdate, which runs every step',
  clearTimeout: 'timers are not available',
  clearInterval: 'timers are not available',
  queueMicrotask: 'asynchronous work is not available; do the work in a callback',
  Promise:
    'asynchronous work is not available: callbacks run to completion inside one step, and a promise would settle after the frame, at a time that differs from run to run',
  requestAnimationFrame: 'the page draws; scripts run once per fixed step in onUpdate',
  structuredClone: 'not available in scripts',
  atob: 'not available in scripts',
  btoa: 'not available in scripts',
  TextEncoder: 'not available in scripts',
  TextDecoder: 'not available in scripts',
  require: 'scripts are ES modules that import only "retro32"',
  process: 'scripts cannot read the environment',
  Buffer: 'not available in scripts',
};

/** `Math` members whose results can differ between engines, or that are not seeded. */
const BANNED_MATH: Readonly<Record<string, string>> = {
  random: 'use rng.float() (seeded, so replays match)',
  sin: 'use math.sin',
  cos: 'use math.cos',
  tan: 'use math.tan',
  atan2: 'use math.atan2',
  sqrt: 'use math.sqrt',
  asin: 'results differ between browsers',
  acos: 'results differ between browsers',
  atan: 'use math.atan2',
  sinh: 'results differ between browsers',
  cosh: 'results differ between browsers',
  tanh: 'results differ between browsers',
  asinh: 'results differ between browsers',
  acosh: 'results differ between browsers',
  atanh: 'results differ between browsers',
  exp: 'results differ between browsers',
  expm1: 'results differ between browsers',
  log: 'results differ between browsers',
  log2: 'results differ between browsers',
  log10: 'results differ between browsers',
  log1p: 'results differ between browsers',
  pow: 'results differ between browsers; multiply instead',
  cbrt: 'results differ between browsers',
  hypot: 'results differ between browsers; use math.sqrt(x * x + y * y)',
};

const CALLBACKS = new Set([
  'onStart',
  'onUpdate',
  'onTriggerEnter',
  'onTriggerExit',
  'onAnimationEvent',
  'onSpriteFinished',
  'onAnimationFinished',
  'onDestroy',
]);

/** Where the API module's values come from at run time: the host installs them before any script is imported. */
const API_MODULE = `const api = globalThis.__r32;
export const Behavior = api.Behavior;
export const world = api.world;
export const input = api.input;
export const time = api.time;
export const rng = api.rng;
export const math = api.math;
export const physics = api.physics;
export const vars = api.vars;
export const log = api.log;
`;

const SCRIPT_FILE = /^scripts\/[a-z0-9][a-z0-9_-]*(\/[a-z0-9][a-z0-9_-]*)*\.ts$/;
/** The asset id pattern of the project schema: ids become file names (`<id>.js`) and URL path segments. */
const SCRIPT_ID = /^[a-z0-9][a-z0-9_-]{0,63}$/;

function lineCol(file: ts.SourceFile, pos: number): { line: number; column: number } {
  const lc = file.getLineAndCharacterOfPosition(pos);
  return { line: lc.line + 1, column: lc.character + 1 };
}

/** The TypeScript host: the scripts, the API declarations and the ES2022 library only. */
function makeHost(files: Map<string, string>, options: ts.CompilerOptions): ts.CompilerHost {
  const base = ts.createCompilerHost(options, true);
  const cache = new Map<string, ts.SourceFile | undefined>();
  const virtual = (name: string) => files.get(name);
  return {
    ...base,
    getSourceFile(name, languageVersion) {
      const hit = cache.get(name);
      if (hit !== undefined || cache.has(name)) return hit;
      const text = virtual(name) ?? (name.includes('/typescript/lib/') ? base.readFile(name) : undefined);
      const sf = text === undefined ? undefined : ts.createSourceFile(name, text, languageVersion, true);
      cache.set(name, sf);
      return sf;
    },
    fileExists: (name) => files.has(name) || (name.includes('/typescript/lib/') && base.fileExists(name)),
    readFile: (name) => virtual(name) ?? (name.includes('/typescript/lib/') ? base.readFile(name) : undefined),
    writeFile: () => {},
    getCurrentDirectory: () => '/project',
    getDirectories: () => [],
    useCaseSensitiveFileNames: () => true,
    getCanonicalFileName: (n) => n,
  };
}

function isFromLibrary(program: ts.Program, symbol: ts.Symbol | undefined): boolean {
  const decls = symbol?.declarations ?? [];
  // A symbol with no declaration is built in (`globalThis`, `undefined`).
  return decls.every((d) => program.isSourceFileDefaultLibrary(d.getSourceFile()));
}

/** Does this identifier refer to something that is not declared in a script (a lib global or an undeclared name)? */
function refersToGlobal(program: ts.Program, checker: ts.TypeChecker, id: ts.Identifier): boolean {
  const sym = checker.getSymbolAtLocation(id);
  if (!sym) return true;
  return isFromLibrary(program, sym);
}

/** True where the identifier names a property, a member, a label or a declaration rather than refers to a variable. */
function isNameOnly(id: ts.Identifier): boolean {
  const p = id.parent;
  if (ts.isPropertyAccessExpression(p) && p.name === id) return true;
  if (ts.isQualifiedName(p) && p.right === id) return true;
  if (ts.isPropertyAssignment(p) && p.name === id) return true;
  if (ts.isShorthandPropertyAssignment(p)) return false;
  if (
    (ts.isMethodDeclaration(p) ||
      ts.isPropertyDeclaration(p) ||
      ts.isPropertySignature(p) ||
      ts.isMethodSignature(p) ||
      ts.isGetAccessor(p) ||
      ts.isSetAccessor(p)) &&
    p.name === id
  )
    return true;
  if ((ts.isVariableDeclaration(p) || ts.isParameter(p) || ts.isFunctionDeclaration(p) || ts.isClassDeclaration(p) || ts.isBindingElement(p)) && p.name === id)
    return true;
  if (ts.isImportSpecifier(p) || ts.isExportSpecifier(p)) return true;
  if (ts.isEnumMember(p) && p.name === id) return true;
  if (ts.isLabeledStatement(p) || ts.isBreakOrContinueStatement(p)) return true;
  if (ts.isTypeReferenceNode(p)) return true; // type positions (`x: Function`) carry no run-time use
  return false;
}

function checkBans(program: ts.Program, checker: ts.TypeChecker, sf: ts.SourceFile, file: string, out: CompileDiagnostic[]): void {
  const add = (node: ts.Node, code: string, message: string) => {
    const { line, column } = lineCol(sf, node.getStart(sf));
    out.push({ code, file, line, column, message });
  };
  let defaultExport = false;
  const visit = (node: ts.Node): void => {
    if (ts.isIdentifier(node) && !isNameOnly(node)) {
      const hint = BANNED_GLOBALS[node.text];
      if (hint !== undefined && Object.hasOwn(BANNED_GLOBALS, node.text) && refersToGlobal(program, checker, node)) {
        add(node, CODES.banned, `${node.text} is not available in scripts: ${hint}`);
      }
    }
    if (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) {
      const target = node.expression;
      const name = ts.isPropertyAccessExpression(node)
        ? node.name.text
        : ts.isStringLiteralLike(node.argumentExpression)
          ? node.argumentExpression.text
          : undefined;
      if (
        ts.isIdentifier(target) &&
        target.text === 'Math' &&
        name !== undefined &&
        Object.hasOwn(BANNED_MATH, name) &&
        refersToGlobal(program, checker, target)
      ) {
        add(node, CODES.bannedMath, `Math.${name} is not available in scripts: ${BANNED_MATH[name]}`);
      }
    }
    if (
      ts.isBinaryExpression(node) &&
      (node.operatorToken.kind === ts.SyntaxKind.AsteriskAsteriskToken || node.operatorToken.kind === ts.SyntaxKind.AsteriskAsteriskEqualsToken)
    ) {
      add(node.operatorToken, CODES.powOperator, 'the ** operator is not available in scripts: results can differ between browsers; multiply instead');
    }
    if (ts.isAwaitExpression(node) || (ts.isForOfStatement(node) && node.awaitModifier)) {
      let fn: ts.Node | undefined = node.parent;
      while (fn && !ts.isFunctionLike(fn) && !ts.isClassStaticBlockDeclaration(fn)) fn = fn.parent;
      if (!fn) add(node, CODES.topLevelAwait, 'top-level await is not available: a script module must finish loading at once');
    }
    if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword)
      add(node, CODES.dynamicImport, 'import() is not available: scripts cannot load code');
    if (ts.isMetaProperty(node) && node.keywordToken === ts.SyntaxKind.ImportKeyword) add(node, CODES.dynamicImport, 'import.meta is not available in scripts');
    if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
      if (node.moduleSpecifier.text !== 'retro32') {
        add(
          node.moduleSpecifier,
          CODES.badImport,
          `a script can only import "retro32", not "${node.moduleSpecifier.text}": each script is one self-contained file`,
        );
      }
    }
    if (ts.isImportEqualsDeclaration(node)) add(node, CODES.badImport, 'a script can only import "retro32" with an import declaration');
    if (ts.isFunctionLike(node) && ts.canHaveModifiers(node) && ts.getModifiers(node)?.some((m) => m.kind === ts.SyntaxKind.AsyncKeyword)) {
      // Nothing in the engine is asynchronous, and an async function's continuation runs after the frame, at a time that differs from run to run.
      if (ts.isMethodDeclaration(node) && ts.isIdentifier(node.name) && CALLBACKS.has(node.name.text)) {
        add(node.name, CODES.asyncCallback, `${node.name.text} must not be async: callbacks run to completion inside one step`);
      } else {
        add(
          node,
          CODES.asyncCallback,
          'async functions are not available in scripts: callbacks run to completion inside one step, so there is nothing to wait for',
        );
      }
    }
    if (ts.isExportAssignment(node) && !node.isExportEquals) defaultExport = true;
    if ((ts.isClassDeclaration(node) || ts.isFunctionDeclaration(node)) && node.modifiers?.some((m) => m.kind === ts.SyntaxKind.DefaultKeyword))
      defaultExport = true;
    ts.forEachChild(node, visit);
  };
  visit(sf);
  if (!defaultExport)
    out.push({ code: CODES.noDefaultExport, file, line: 1, column: 1, message: 'a script must export a class that extends Behavior as its default export' });
}

/** TypeScript's "Cannot find name" family; for a banned name the friendlier ban message replaces it. */
const NAME_ERRORS = new Set([2304, 2552, 2580, 2584]);

function typeCheck(sources: readonly ScriptSource[], unchecked: boolean): CompileDiagnostic[] {
  if (unchecked) return [];
  const api = readFileSync(`${root}protocol/scripting/retro32.d.ts`, 'utf8');
  const apiName = '/api/retro32.d.ts';
  const files = new Map<string, string>([[apiName, api]]);
  const names = new Map<string, ScriptSource>();
  for (const s of sources) {
    const name = `/project/${s.file}`;
    files.set(name, s.text);
    names.set(name, s);
  }
  const options: ts.CompilerOptions = {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    lib: ['lib.es2022.d.ts'],
    types: [],
    strict: true,
    noUncheckedIndexedAccess: true,
    noImplicitReturns: true,
    noFallthroughCasesInSwitch: true,
    noEmit: true,
    isolatedModules: true,
    skipLibCheck: false,
    allowJs: false,
    noLib: false,
  };
  const program = ts.createProgram({ rootNames: [apiName, ...names.keys()], options, host: makeHost(files, options) });
  const checker = program.getTypeChecker();
  const out: CompileDiagnostic[] = [];
  const bannedNames = new Set(Object.keys(BANNED_GLOBALS));
  for (const [name, source] of names) {
    const sf = program.getSourceFile(name);
    if (!sf) continue;
    const mine: CompileDiagnostic[] = [];
    checkBans(program, checker, sf, source.file, mine);
    out.push(...mine);
    const seen = new Set(mine.map((d) => `${d.line}:${d.column}`));
    for (const d of [...program.getSyntacticDiagnostics(sf), ...program.getSemanticDiagnostics(sf)]) {
      if (d.start === undefined) continue;
      const { line, column } = lineCol(sf, d.start);
      const text = ts.flattenDiagnosticMessageText(d.messageText, '\n');
      // "Cannot find name 'fetch'" would repeat the friendlier ban message; "Cannot find module" repeats the import ban.
      if (NAME_ERRORS.has(d.code) && bannedNames.has(sf.text.slice(d.start, d.start + (d.length ?? 0)))) continue;
      if (d.code === 2307 && seen.has(`${line}:${column}`)) continue;
      if (d.code === 2307 || d.code === 2792) {
        if (mine.some((m) => m.code === CODES.badImport && m.line === line)) continue;
      }
      out.push({ code: `TS${d.code}`, file: source.file, line, column, message: text });
    }
  }
  for (const d of program.getGlobalDiagnostics())
    out.push({ code: `TS${d.code}`, file: '(project)', line: 0, column: 0, message: ts.flattenDiagnosticMessageText(d.messageText, '\n') });
  for (const d of program.getOptionsDiagnostics())
    out.push({ code: `TS${d.code}`, file: '(project)', line: 0, column: 0, message: ts.flattenDiagnosticMessageText(d.messageText, '\n') });
  return out;
}

const retro32Module: Plugin = {
  name: 'retro32-api',
  setup(b) {
    b.onResolve({ filter: /.*/ }, (args) => {
      if (args.kind === 'entry-point') return { path: args.path, namespace: 'script-entry' };
      if (args.path === 'retro32') return { path: 'retro32', namespace: 'retro32-api' };
      return { errors: [{ text: `a script can only import "retro32", not "${args.path}"` }] };
    });
    b.onLoad({ filter: /.*/, namespace: 'retro32-api' }, () => ({ contents: API_MODULE, loader: 'js' }));
  },
};

async function bundle(source: ScriptSource, minify: boolean): Promise<{ script?: CompiledScript; diagnostics: CompileDiagnostic[] }> {
  try {
    const result = await build({
      stdin: { contents: source.text, sourcefile: source.file, loader: 'ts' },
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
      plugins: [retro32Module],
    });
    const js = result.outputFiles.find((f) => f.path.endsWith('.js'));
    const map = result.outputFiles.find((f) => f.path.endsWith('.js.map'));
    if (!js || !map) return { diagnostics: [{ code: CODES.bundle, file: source.file, line: 0, column: 0, message: 'the bundler produced no output' }] };
    return { script: { id: source.id, file: source.file, code: js.text, map: map.text }, diagnostics: [] };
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
  const diagnostics: CompileDiagnostic[] = [];
  const problem = (file: string, message: string, code: string): void => {
    diagnostics.push({ code, file, line: 0, column: 0, message });
  };
  if (sources.length > SCRIPT_LIMITS.scripts)
    problem('(project)', `a project can have at most ${SCRIPT_LIMITS.scripts} scripts, found ${sources.length}`, CODES.size);
  let total = 0;
  for (const s of sources) {
    if (!SCRIPT_FILE.test(s.file))
      problem(s.file, `a script path looks like scripts/name.ts (lower-case letters, digits, "-", "_"), found "${s.file}"`, CODES.badPath);
    if (!SCRIPT_ID.test(s.id))
      problem(s.file, `a script asset id is lower-case letters, digits, "-" and "_", at most 64 characters, found "${s.id.slice(0, 80)}"`, CODES.badPath);
    const bytes = new TextEncoder().encode(s.text).length;
    total += bytes;
    if (bytes > SCRIPT_LIMITS.sourceBytes) problem(s.file, `the file is ${bytes} bytes; a script can be at most ${SCRIPT_LIMITS.sourceBytes}`, CODES.size);
  }
  if (total > SCRIPT_LIMITS.totalBytes)
    problem('(project)', `the scripts total ${total} bytes; a project can have at most ${SCRIPT_LIMITS.totalBytes}`, CODES.size);
  if (diagnostics.length > 0) return { scripts: [], diagnostics };

  diagnostics.push(...typeCheck(sources, options.unchecked === true));
  if (diagnostics.length > 0) return { scripts: [], diagnostics: sortDiagnostics(diagnostics) };

  const scripts: CompiledScript[] = [];
  let outBytes = 0;
  for (const s of sources) {
    const r = await bundle(s, options.minify === true);
    diagnostics.push(...r.diagnostics);
    if (r.script) {
      const bytes = new TextEncoder().encode(r.script.code).length;
      outBytes += bytes;
      if (bytes > SCRIPT_LIMITS.sourceBytes) problem(s.file, `the compiled script is ${bytes} bytes; the limit is ${SCRIPT_LIMITS.sourceBytes}`, CODES.size);
      scripts.push(r.script);
    }
  }
  if (outBytes > SCRIPT_LIMITS.totalBytes)
    problem('(project)', `the compiled scripts total ${outBytes} bytes; the limit is ${SCRIPT_LIMITS.totalBytes}`, CODES.size);
  if (diagnostics.length > 0) return { scripts: [], diagnostics: sortDiagnostics(diagnostics) };
  return { scripts, diagnostics: [] };
}

function sortDiagnostics(d: CompileDiagnostic[]): CompileDiagnostic[] {
  return d.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line || a.column - b.column || a.code.localeCompare(b.code));
}

/** `file:line:column - error CODE: message`, as `tsc` prints it. */
export function formatDiagnostic(d: CompileDiagnostic): string {
  return `${d.file}${d.line > 0 ? `:${d.line}:${d.column}` : ''} - error ${d.code}: ${d.message}`;
}

/** Reads the script assets of a project file (`assets` with kind `script`) and their sources from disk. */
export function readProjectScripts(projectPath: string): ScriptSource[] {
  const dir = projectPath.replace(/[^/\\]*$/, '');
  const project = JSON.parse(readFileSync(projectPath, 'utf8')) as { assets?: { id: string; kind: string; source: string }[] };
  // A path the compiler will refuse is not read: `../` or an absolute path in a project file would otherwise read any file.
  return (project.assets ?? [])
    .filter((a) => a.kind === 'script')
    .map((a) => ({ id: a.id, file: a.source, text: SCRIPT_FILE.test(a.source) ? readFileSync(`${dir}${a.source}`, 'utf8') : '' }));
}
