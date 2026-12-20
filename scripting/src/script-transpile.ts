/**
 * Compiling scripts in a browser, without a bundler (ADR 0014).
 *
 * The Node tool bundles each script with esbuild: one ES module with the single `import ... from "retro32"` bound to the
 * API the host installs as `globalThis.__r32`. A script imports nothing else (a check enforces it), so a bundle is the
 * script transpiled to JavaScript with that one import turned into reads of `globalThis.__r32`. TypeScript's own transpiler
 * does the first part and a small transformer the second, which is what lets the editor compile in a page with the
 * TypeScript module it already needs for the type check.
 *
 * What differs from the Node tool: the output is not minified (a few bytes more, readable in a debugger), and `import` of the
 * API becomes `const { ... } = globalThis.__r32` where esbuild binds the names to a generated module. A test compiles the
 * example games both ways and plays every replay with each: the state hashes must be the same.
 */
import type TS from 'typescript';
import {
  API_EXPORTS,
  type CheckEnv,
  CODES,
  type CompileDiagnostic,
  type CompiledScript,
  type CompileResult,
  checkOutputs,
  checkSources,
  type ScriptSource,
  sortDiagnostics,
  type TypeScript,
  typeCheck,
} from './script-check.ts';

const API_MODULE_NAME = 'retro32';

/** Every export of the API module, as an object literal of reads from the host's object (for `import * as` and `export *`). */
function apiNamespace(f: TS.NodeFactory, api: () => TS.Expression): TS.ObjectLiteralExpression {
  return f.createObjectLiteralExpression(API_EXPORTS.map((n) => f.createPropertyAssignment(n, f.createPropertyAccessExpression(api(), n))));
}

/**
 * Replaces the statements that import from, or re-export from, `retro32` with reads of `globalThis.__r32`. Everything else is
 * left as it is. Names imported only as types (`import { type Entity }`) are dropped; a name that is a type without being marked
 * as one is bound to `undefined` and never read.
 */
function apiImports(ts: TypeScript, problems: CompileDiagnostic[], file: string): TS.TransformerFactory<TS.SourceFile> {
  return (context) => {
    const f = context.factory;
    const api = (): TS.Expression => f.createPropertyAccessExpression(f.createIdentifier('globalThis'), '__r32');
    let hiddenCount = 0;
    const constant = (name: string | TS.BindingName, value: TS.Expression, exported = false): TS.VariableStatement =>
      f.createVariableStatement(
        exported ? [f.createModifier(ts.SyntaxKind.ExportKeyword)] : undefined,
        f.createVariableDeclarationList([f.createVariableDeclaration(name, undefined, undefined, value)], ts.NodeFlags.Const),
      );
    const unsupported = (node: TS.Node, sf: TS.SourceFile, message: string): void => {
      const lc = sf.getLineAndCharacterOfPosition(node.getStart(sf));
      problems.push({ code: CODES.bundle, file, line: lc.line + 1, column: lc.character + 1, message });
    };

    const rewrite = (st: TS.Statement, sf: TS.SourceFile): TS.Statement[] | undefined => {
      if (ts.isImportDeclaration(st) && ts.isStringLiteral(st.moduleSpecifier) && st.moduleSpecifier.text === API_MODULE_NAME) {
        const clause = st.importClause;
        // `import "retro32"` has no effect, and an `import type` has no run-time part.
        if (!clause || clause.isTypeOnly) return [];
        if (clause.name) unsupported(clause.name, sf, 'the "retro32" module has no default export');
        const bindings = clause.namedBindings;
        if (!bindings) return [];
        if (ts.isNamespaceImport(bindings)) return [constant(bindings.name, apiNamespace(f, api))];
        const elements = bindings.elements.filter((e) => !e.isTypeOnly).map((e) => f.createBindingElement(undefined, e.propertyName, e.name));
        return elements.length === 0 ? [] : [constant(f.createObjectBindingPattern(elements), api())];
      }
      if (ts.isExportDeclaration(st) && st.moduleSpecifier && ts.isStringLiteral(st.moduleSpecifier) && st.moduleSpecifier.text === API_MODULE_NAME) {
        if (st.isTypeOnly) return [];
        // A re-export is a hidden constant that is exported under the wanted name, so it cannot clash with a name the script imports or declares.
        const out: TS.Statement[] = [];
        const reexport = (value: TS.Expression, exportedAs: TS.ModuleExportName): void => {
          if (ts.isIdentifier(exportedAs) && exportedAs.text === 'default') {
            out.push(f.createExportAssignment(undefined, false, value));
            return;
          }
          const hidden = `__retro32_api_${hiddenCount++}`;
          out.push(constant(hidden, value));
          out.push(f.createExportDeclaration(undefined, false, f.createNamedExports([f.createExportSpecifier(false, hidden, exportedAs)]), undefined));
        };
        const clause = st.exportClause;
        if (!clause)
          for (const n of API_EXPORTS) reexport(f.createPropertyAccessExpression(api(), n), f.createIdentifier(n)); // export * from
        else if (ts.isNamespaceExport(clause))
          reexport(apiNamespace(f, api), clause.name); // export * as ns from
        else
          for (const e of clause.elements) {
            if (!e.isTypeOnly) reexport(f.createPropertyAccessExpression(api(), (e.propertyName ?? e.name).text), e.name);
          }
        return out;
      }
      return undefined;
    };

    return (sf) => {
      const statements: TS.Statement[] = [];
      for (const st of sf.statements) {
        const replaced = rewrite(st, sf);
        if (replaced === undefined) statements.push(st);
        else for (const r of replaced) statements.push(ts.setTextRange(r, st));
      }
      return f.updateSourceFile(sf, statements);
    };
  };
}

/** Transpiles one script to the module the Worker imports, with its source map. The script has already passed the checks. */
export function transpileScript(ts: TypeScript, source: ScriptSource): { script?: CompiledScript; diagnostics: CompileDiagnostic[] } {
  const diagnostics: CompileDiagnostic[] = [];
  const out = ts.transpileModule(source.text, {
    fileName: source.file,
    reportDiagnostics: true,
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.ESNext,
      isolatedModules: true,
      sourceMap: true,
      inlineSources: true,
      removeComments: true,
      newLine: ts.NewLineKind.LineFeed,
    },
    transformers: { before: [apiImports(ts, diagnostics, source.file)] },
  });
  for (const d of out.diagnostics ?? []) {
    const start = d.start ?? 0;
    const lc = d.file ? d.file.getLineAndCharacterOfPosition(start) : { line: -1, character: -1 };
    diagnostics.push({
      code: `TS${d.code}`,
      file: source.file,
      line: lc.line + 1,
      column: lc.character + 1,
      message: ts.flattenDiagnosticMessageText(d.messageText, '\n'),
    });
  }
  if (diagnostics.length > 0) return { diagnostics };
  if (out.sourceMapText === undefined)
    return { diagnostics: [{ code: CODES.bundle, file: source.file, line: 0, column: 0, message: 'the transpiler produced no source map' }] };
  // The map names the script by its project path, as the bundler's does, and the output has no comment pointing at it.
  const map = JSON.parse(out.sourceMapText) as { sources: string[]; file?: string; [key: string]: unknown };
  map.sources = [source.file];
  map.file = `${source.id}.js`;
  const code = out.outputText.replace(/\n?\/\/# sourceMappingURL=[^\n]*\n?$/, '\n');
  return { script: { id: source.id, file: source.file, code, map: JSON.stringify(map) }, diagnostics: [] };
}

/**
 * The diagnostics of these scripts without compiling them: the limits, the type check and the bans. What a script editor shows
 * while the person types.
 */
export function checkScripts(ts: TypeScript, env: CheckEnv, sources: readonly ScriptSource[]): CompileDiagnostic[] {
  const limits = checkSources(sources);
  if (limits.length > 0) return limits;
  return sortDiagnostics(typeCheck(ts, env, sources));
}

/** Compiles the scripts of one project in the page. As `compileScripts` of the Node tool: scripts are returned only when there are no diagnostics. */
export function compileInPage(ts: TypeScript, env: CheckEnv, sources: readonly ScriptSource[]): CompileResult {
  const diagnostics = checkScripts(ts, env, sources);
  if (diagnostics.length > 0) return { scripts: [], diagnostics };
  const scripts: CompiledScript[] = [];
  for (const s of sources) {
    const r = transpileScript(ts, s);
    diagnostics.push(...r.diagnostics);
    if (r.script) scripts.push(r.script);
  }
  checkOutputs(scripts, diagnostics);
  if (diagnostics.length > 0) return { scripts: [], diagnostics: sortDiagnostics(diagnostics) };
  return { scripts, diagnostics: [] };
}

/** Whether the TypeScript module given is one this code can use (the transpiler and the checker exist). */
export function isTypeScript(value: unknown): value is TypeScript {
  const ts = value as Partial<TypeScript> | undefined;
  return typeof ts?.transpileModule === 'function' && typeof ts.createProgram === 'function' && typeof ts.version === 'string';
}
