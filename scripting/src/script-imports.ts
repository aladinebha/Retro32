/**
 * Imports between the scripts of a project: `import { hurt } from './fight'`. Which files belong together is found in the text, without a compiler, so
 * that whoever collects the scripts of a project (the editor's page, the commands, the build) knows which files to hand to it.
 *
 * Every compiled script holds its own copy of what it imports (ADR 0060).
 */
import type { ScriptSource } from './script-check.ts';

export const SCRIPT_FILE = /^scripts\/[a-z0-9][a-z0-9_-]*(\/[a-z0-9][a-z0-9_-]*)*\.ts$/;

/** `from './x'` and `import './x'`. What only looks like one (in a comment) brings a file along that nobody needs, and nothing else. */
const LOCAL = /\b(?:from|import)\s*(['"])(\.{1,2}\/[^'"\n]{1,200})\1/g;

/** The script file that an import in `from` means: `./fight` in `scripts/hero.ts` is `scripts/fight.ts`. `undefined` for anything that is not a script's path. */
export function resolveScript(from: string, specifier: string): string | undefined {
  if (!/^\.{1,2}\//.test(specifier)) return undefined;
  const parts = from.split('/').slice(0, -1);
  for (const part of specifier.split('/')) {
    if (part === '.') continue;
    if (part !== '..') parts.push(part);
    else if (parts.pop() === undefined) return undefined;
  }
  const path = parts.join('/').replace(/(?:\.ts)?$/, '.ts');
  return SCRIPT_FILE.test(path) ? path : undefined;
}

/** The script files that a script's text imports, whether they exist or not. */
export function importsOf(file: string, text: string): string[] {
  const found = new Set<string>();
  for (const m of text.matchAll(LOCAL)) {
    const path = resolveScript(file, m[2] as string);
    if (path !== undefined && path !== file) found.add(path);
  }
  return [...found];
}

/** These scripts and every script file that they import, also by way of others. The ones that come in this way are `helper`s: they are not loaded by themselves. */
export function withImports(sources: readonly ScriptSource[], read: (file: string) => string | undefined): ScriptSource[] {
  const all = [...sources];
  const known = new Set(all.map((s) => s.file));
  // The list grows while it is walked.
  for (const source of all) {
    for (const file of importsOf(source.file, source.text)) {
      if (known.has(file)) continue;
      known.add(file);
      const text = read(file);
      if (text === undefined) continue;
      const id = file.slice('scripts/'.length, -'.ts'.length).replaceAll('/', '-').slice(0, 64);
      all.push({ id, file, text, declared: source.declared, helper: true });
    }
  }
  return all;
}
