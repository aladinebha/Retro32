/**
 * What every compiler of gameplay scripts shares: the limits, the checks and the diagnostics.
 *
 * Two programs compile scripts: `tools/src/script-compiler.ts` (Node: the command line, the build, the headless runner)
 * and the editor's compile Worker (a browser). Both type-check a script against the `retro32` API contract
 * (`protocol/scripting/retro32.d.ts`) with only the ES2022 library (no DOM, no Node, so `fetch`, `window` or `process` are
 * errors with a message), and both reject what scripts may not use, with stable codes (`RETRO32-1001` ...): the clock,
 * unseeded random numbers, math that differs between engines, code from strings, timers, imports of anything but `retro32` and other scripts.
 * That is advice given early, not the security boundary: the Worker removes the same things at run time and its Content
 * Security Policy does not depend on scripts being well behaved.
 *
 * This file is the one copy of those checks. It does not import the TypeScript compiler: the caller passes the module in,
 * with the text of the API declarations and of the library files, so it runs wherever TypeScript does. Diagnostics have a
 * file, line, column, code and message, in the order `tsc` prints them, so editors and CI understand them.
 */

import { closest } from '@retro32/protocol/alike';
import type { DeclaredNames } from '@retro32/protocol/variables';
import type TS from 'typescript';
import { LIMITS } from './limits.ts';
import { resolveScript, SCRIPT_FILE } from './script-imports.ts';

/** The TypeScript compiler API, as the caller loaded it. */
export type TypeScript = typeof TS;

export const SCRIPT_LIMITS = {
  sourceBytes: 256 * 1024,
  compiledBytes: LIMITS.scriptBytes,
  totalBytes: LIMITS.totalScriptBytes,
  scripts: LIMITS.scripts,
} as const;

export interface ScriptSource {
  /** Asset id in the project file. */
  id: string;
  /** Path as written in the project, such as `scripts/player.ts`. */
  file: string;
  text: string;
  /** The game variables of the project it belongs to. A name in the text that is not among them is a mistake; without this no name is looked at. */
  declared?: DeclaredNames | undefined;
  /** It is here only because another one imports it: it is checked, and not compiled by itself. */
  helper?: boolean;
}

export interface CompileDiagnostic {
  /** `TS2304` for the TypeScript checker, `RETRO32-1xxx` for these checks. */
  code: string;
  file: string;
  /** 1-based; 0 when the problem is about the file as a whole. */
  line: number;
  column: number;
  message: string;
  /** `undeclaredVariable`: its name. */
  variable?: string;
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
  undeclaredVariable: 'RETRO32-1009',
  sharedState: 'RETRO32-1010',
  size: 'RETRO32-1020',
  badPath: 'RETRO32-1021',
  bundle: 'RETRO32-1030',
  checkerUnavailable: 'RETRO32-1040',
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
  require: 'write import { ... } from',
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
  'onDialogueEvent',
  'onDialogueEnd',
  'onCinematicEvent',
  'onCinematicEnd',
  'onDestroy',
]);

/** The names the `retro32` module exports; the host installs their values as `globalThis.__r32` before any script is imported. */
export const API_EXPORTS = [
  'Behavior',
  'world',
  'input',
  'time',
  'rng',
  'math',
  'physics',
  'audio',
  'vars',
  'saves',
  'progress',
  'texts',
  'cinematics',
  'log',
] as const;

/** Where the API module's values come from at run time (for a bundler that wants the module as text). */
export const API_MODULE = `const api = globalThis.__r32;\n${API_EXPORTS.map((n) => `export const ${n} = api.${n};`).join('\n')}\n`;

export { SCRIPT_FILE };
/** The asset id pattern of the project schema: ids become file names (`<id>.js`) and URL path segments. */
export const SCRIPT_ID = /^[a-z0-9][a-z0-9_-]{0,63}$/;

function lineCol(file: TS.SourceFile, pos: number): { line: number; column: number } {
  const lc = file.getLineAndCharacterOfPosition(pos);
  return { line: lc.line + 1, column: lc.character + 1 };
}

/** What the type check needs from the machine it runs on. */
export interface CheckEnv {
  /** The text of `protocol/scripting/retro32.d.ts`. */
  api: string;
  /** The text of a TypeScript library file by its name (`lib.es2022.d.ts`), or `undefined` when there is none. */
  readLib(name: string): string | undefined;
}

const LIB_DIR = '/lib';

/** The TypeScript host: the scripts, the API declarations and the ES2022 library, from memory. */
function makeHost(ts: TypeScript, env: CheckEnv, files: Map<string, string>): TS.CompilerHost {
  const cache = new Map<string, TS.SourceFile | undefined>();
  const read = (name: string): string | undefined => {
    const own = files.get(name);
    if (own !== undefined) return own;
    return name.startsWith(`${LIB_DIR}/`) ? env.readLib(name.slice(LIB_DIR.length + 1)) : undefined;
  };
  return {
    getSourceFile(name, languageVersion) {
      if (cache.has(name)) return cache.get(name);
      const text = read(name);
      const sf = text === undefined ? undefined : ts.createSourceFile(name, text, languageVersion, true);
      cache.set(name, sf);
      return sf;
    },
    getDefaultLibFileName: () => `${LIB_DIR}/lib.es2022.d.ts`,
    getDefaultLibLocation: () => LIB_DIR,
    writeFile: () => {},
    getCurrentDirectory: () => '/project',
    getDirectories: () => [],
    fileExists: (name) => read(name) !== undefined,
    readFile: read,
    getCanonicalFileName: (n) => n,
    useCaseSensitiveFileNames: () => true,
    getNewLine: () => '\n',
  };
}

function isFromLibrary(program: TS.Program, symbol: TS.Symbol | undefined): boolean {
  const decls = symbol?.declarations ?? [];
  // A symbol with no declaration is built in (`globalThis`, `undefined`).
  return decls.every((d) => program.isSourceFileDefaultLibrary(d.getSourceFile()));
}

/** Does this identifier refer to something that is not declared in a script (a lib global or an undeclared name)? */
function refersToGlobal(program: TS.Program, checker: TS.TypeChecker, id: TS.Identifier): boolean {
  const sym = checker.getSymbolAtLocation(id);
  if (!sym) return true;
  return isFromLibrary(program, sym);
}

/** True where the identifier names a property, a member, a label or a declaration rather than refers to a variable. */
function isNameOnly(ts: TypeScript, id: TS.Identifier): boolean {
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

/** The names that `vars` of the `retro32` module goes by in a script. */
function varsNames(ts: TypeScript, sf: TS.SourceFile): ReadonlySet<string> {
  const names = new Set<string>();
  for (const s of sf.statements) {
    if (!ts.isImportDeclaration(s) || !ts.isStringLiteral(s.moduleSpecifier) || s.moduleSpecifier.text !== 'retro32') continue;
    const bindings = s.importClause?.namedBindings;
    if (bindings && ts.isNamedImports(bindings)) for (const e of bindings.elements) if ((e.propertyName ?? e.name).text === 'vars') names.add(e.name.text);
  }
  return names;
}

/** Every variable that a script names in quotes has to be declared. A name that it makes up is looked at when the game runs. */
function checkVariables(ts: TypeScript, sf: TS.SourceFile, { file, declared }: ScriptSource, out: CompileDiagnostic[]): void {
  if (!declared) return;
  const names = new Set(declared.names);
  const own = varsNames(ts, sf);
  const visit = (node: TS.Node): void => {
    ts.forEachChild(node, visit);
    if (!ts.isCallExpression(node) || !ts.isPropertyAccessExpression(node.expression)) return;
    const { expression: target, name: method } = node.expression;
    const [name] = node.arguments;
    if (!ts.isIdentifier(target) || !own.has(target.text) || !['get', 'set', 'delete'].includes(method.text)) return;
    if (!name || !ts.isStringLiteralLike(name) || names.has(name.text) || declared.begins.some((b) => name.text.startsWith(b))) return;
    const meant = closest(name.text, names);
    out.push({
      code: CODES.undeclaredVariable,
      file,
      ...lineCol(sf, name.getStart(sf)),
      variable: name.text,
      message: `the project declares no variable "${name.text}"${meant === undefined ? '' : `: did you mean "${meant}"?`}`,
    });
  };
  visit(sf);
}

/** What is wrong with an import, if something is. */
function importProblem(specifier: string, file: string, files: ReadonlySet<string>): string | undefined {
  if (specifier === 'retro32') return undefined;
  if (!specifier.startsWith('.')) return `a script can import "retro32" and other scripts of the project (from './name'), not "${specifier}"`;
  const path = resolveScript(file, specifier);
  if (path === file) return 'a script cannot import itself';
  if (path !== undefined && files.has(path)) return undefined;
  const meant = path === undefined ? undefined : closest(path, files);
  return `there is no script "${path ?? specifier}" to import${meant === undefined ? '' : `: did you mean "${meant}"?`}`;
}

/** Whether a statement of a script imports from another one, or hands on what is in it, when the game runs: types are gone by then. */
export function importedFile(ts: TypeScript, st: TS.Statement, file: string): string | undefined {
  if (ts.isImportDeclaration(st) && ts.isStringLiteral(st.moduleSpecifier)) {
    const clause = st.importClause;
    const bindings = clause?.namedBindings;
    if (clause?.isTypeOnly) return undefined;
    if (clause && !clause.name && bindings && ts.isNamedImports(bindings) && bindings.elements.length > 0 && bindings.elements.every((e) => e.isTypeOnly))
      return undefined;
    return resolveScript(file, st.moduleSpecifier.text);
  }
  if (ts.isExportDeclaration(st) && !st.isTypeOnly && st.moduleSpecifier && ts.isStringLiteral(st.moduleSpecifier))
    return resolveScript(file, st.moduleSpecifier.text);
  return undefined;
}

const isExported = (ts: TypeScript, st: TS.Statement): boolean =>
  ts.isExportDeclaration(st) ||
  ts.isExportAssignment(st) ||
  (ts.canHaveModifiers(st) && (ts.getModifiers(st)?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword) ?? false));

const exportsSomething = (ts: TypeScript, sf: TS.SourceFile): boolean => sf.statements.some((st) => isExported(ts, st));

/** A class for an entity that only lacks the word `default`, unless another script imports it. */
const hasBehavior = (ts: TypeScript, sf: TS.SourceFile): boolean =>
  sf.statements.some(
    (st) =>
      ts.isClassDeclaration(st) &&
      !st.modifiers?.some((m) => m.kind === ts.SyntaxKind.AbstractKeyword) &&
      st.heritageClauses?.some((h) => h.types.some((t) => ts.isIdentifier(t.expression) && t.expression.text === 'Behavior')),
  );

/** Whether a script is only code for others: it has no default export, so no entity can have it. */
export function isLibrary(ts: TypeScript, source: ScriptSource): boolean {
  const sf = ts.createSourceFile(source.file, source.text, ts.ScriptTarget.ES2022, true);
  return !sf.statements.some(
    (st) =>
      (ts.isExportAssignment(st) && !st.isExportEquals) ||
      (ts.canHaveModifiers(st) && ts.getModifiers(st)?.some((m) => m.kind === ts.SyntaxKind.DefaultKeyword)) ||
      (ts.isExportDeclaration(st) &&
        st.exportClause !== undefined &&
        ts.isNamedExports(st.exportClause) &&
        st.exportClause.elements.some((e) => e.name.text === 'default')),
  );
}

/** What such a script is compiled to: a module that says so, and nothing to run. The others have its code in them. */
export const LIBRARY_CODE = 'export const library = true;\n';
export const compiledLibrary = ({ id, file }: ScriptSource): CompiledScript => ({
  id,
  file,
  code: LIBRARY_CODE,
  map: JSON.stringify({ version: 3, sources: [file], names: [], mappings: '' }),
});

/** Scripts that import each other in a circle: which of them is ready first would depend on who asks. */
function checkCircles(ts: TypeScript, scripts: ReadonlyMap<string, TS.SourceFile>, out: CompileDiagnostic[]): void {
  const done = new Set<string>();
  const visit = (file: string, way: readonly string[]): void => {
    const sf = scripts.get(file);
    if (!sf || done.has(file)) return;
    for (const st of sf.statements) {
      const next = importedFile(ts, st, file);
      if (next === undefined || next === file) continue;
      const at = [...way, file].indexOf(next);
      if (at < 0) visit(next, [...way, file]);
      else
        out.push({
          code: CODES.badImport,
          file,
          ...lineCol(sf, st.getStart(sf)),
          message: `these scripts import each other: ${[...way.slice(at), file, next].join(' imports ')}. Put what they share into a script of its own; "import type" is allowed`,
        });
    }
    done.add(file);
  };
  for (const file of [...scripts.keys()].sort()) visit(file, []);
}

interface Among {
  /** The files of all scripts that are checked together. */
  files: ReadonlySet<string>;
  /** Whether one of them imports this one. */
  imported: boolean;
}

function checkBans(
  ts: TypeScript,
  program: TS.Program,
  checker: TS.TypeChecker,
  sf: TS.SourceFile,
  file: string,
  { files, imported }: Among,
  out: CompileDiagnostic[],
): void {
  const add = (node: TS.Node, code: string, message: string) => {
    const { line, column } = lineCol(sf, node.getStart(sf));
    out.push({ code, file, line, column, message });
  };
  let defaultExport = false;
  const visit = (node: TS.Node): void => {
    if (ts.isIdentifier(node) && !isNameOnly(ts, node)) {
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
      let fn: TS.Node | undefined = node.parent;
      while (fn && !ts.isFunctionLike(fn) && !ts.isClassStaticBlockDeclaration(fn)) fn = fn.parent;
      if (!fn) add(node, CODES.topLevelAwait, 'top-level await is not available: a script module must finish loading at once');
    }
    if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword)
      add(node, CODES.dynamicImport, 'import() is not available: scripts cannot load code');
    if (ts.isMetaProperty(node) && node.keywordToken === ts.SyntaxKind.ImportKeyword) add(node, CODES.dynamicImport, 'import.meta is not available in scripts');
    if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
      const problem = importProblem(node.moduleSpecifier.text, file, files);
      if (problem !== undefined) add(node.moduleSpecifier, CODES.badImport, problem);
    }
    if (ts.isImportEqualsDeclaration(node)) add(node, CODES.badImport, 'a script imports with an import declaration: import { ... } from');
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
  if (imported)
    for (const st of sf.statements)
      if (
        ts.isVariableStatement(st) &&
        !(st.declarationList.flags & ts.NodeFlags.Const) &&
        !ts.getModifiers(st)?.some((m) => m.kind === ts.SyntaxKind.DeclareKeyword)
      )
        add(
          st.declarationList,
          CODES.sharedState,
          'other scripts import this one, and each of them has its own copy: what one writes here, the others do not see. Keep it in vars, or make it a const',
        );
  if (!defaultExport && !imported && (!exportsSomething(ts, sf) || hasBehavior(ts, sf)))
    out.push({ code: CODES.noDefaultExport, file, line: 1, column: 1, message: 'a script must export a class that extends Behavior as its default export' });
}

/** TypeScript's "Cannot find name" family; for a banned name the friendlier ban message replaces it. */
const NAME_ERRORS = new Set([2304, 2552, 2580, 2584]);

/** The type check and the bans: every diagnostic for these scripts, unsorted. `sources` must already have passed `checkSources`. */
export function typeCheck(ts: TypeScript, env: CheckEnv, sources: readonly ScriptSource[]): CompileDiagnostic[] {
  const apiName = '/api/retro32.d.ts';
  const files = new Map<string, string>([[apiName, env.api]]);
  const names = new Map<string, ScriptSource>();
  for (const s of sources) {
    const name = `/project/${s.file}`;
    files.set(name, s.text);
    names.set(name, s);
  }
  const options: TS.CompilerOptions = {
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
    allowImportingTsExtensions: true,
    isolatedModules: true,
    skipLibCheck: false,
    allowJs: false,
    noLib: false,
  };
  const program = ts.createProgram({ rootNames: [apiName, ...names.keys()], options, host: makeHost(ts, env, files) });
  const checker = program.getTypeChecker();
  const out: CompileDiagnostic[] = [];
  const bannedNames = new Set(Object.keys(BANNED_GLOBALS));
  const parsed = new Map(
    [...names].flatMap(([name, { file }]) => {
      const sf = program.getSourceFile(name);
      return sf ? [[file, sf] as const] : [];
    }),
  );
  const imported = new Set([...parsed].flatMap(([file, sf]) => sf.statements.map((st) => importedFile(ts, st, file))));
  for (const [name, source] of names) {
    const sf = program.getSourceFile(name);
    if (!sf) continue;
    const mine: CompileDiagnostic[] = [];
    checkBans(ts, program, checker, sf, source.file, { files: new Set(parsed.keys()), imported: imported.has(source.file) }, mine);
    checkVariables(ts, sf, source, mine);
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
  checkCircles(ts, parsed, out);
  for (const d of program.getGlobalDiagnostics())
    out.push({ code: `TS${d.code}`, file: '(project)', line: 0, column: 0, message: ts.flattenDiagnosticMessageText(d.messageText, '\n') });
  for (const d of program.getOptionsDiagnostics())
    out.push({ code: `TS${d.code}`, file: '(project)', line: 0, column: 0, message: ts.flattenDiagnosticMessageText(d.messageText, '\n') });
  return out;
}

/** The number, path and size limits of a project's scripts, checked before anything is compiled. */
export function checkSources(sources: readonly ScriptSource[]): CompileDiagnostic[] {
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
  return diagnostics;
}

/** The sizes of what was compiled, against the same limits. Appends to `diagnostics`. */
export function checkOutputs(scripts: readonly CompiledScript[], diagnostics: CompileDiagnostic[]): void {
  let total = 0;
  for (const s of scripts) {
    const bytes = new TextEncoder().encode(s.code).length;
    total += bytes;
    if (bytes > SCRIPT_LIMITS.compiledBytes)
      diagnostics.push({
        code: CODES.size,
        file: s.file,
        line: 0,
        column: 0,
        message: `the compiled script is ${bytes} bytes; the limit is ${SCRIPT_LIMITS.compiledBytes}`,
      });
  }
  if (total > SCRIPT_LIMITS.totalBytes)
    diagnostics.push({
      code: CODES.size,
      file: '(project)',
      line: 0,
      column: 0,
      message: `the compiled scripts total ${total} bytes; the limit is ${SCRIPT_LIMITS.totalBytes}`,
    });
}

export function sortDiagnostics(d: CompileDiagnostic[]): CompileDiagnostic[] {
  return d.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line || a.column - b.column || a.code.localeCompare(b.code));
}

/** `file:line:column - error CODE: message`, as `tsc` prints it. */
export function formatDiagnostic(d: CompileDiagnostic): string {
  return `${d.file}${d.line > 0 ? `:${d.line}:${d.column}` : ''} - error ${d.code}: ${d.message}`;
}
