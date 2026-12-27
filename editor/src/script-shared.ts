/**
 * What the scripts of a project have for each other: the names that a script exports, how another one writes where it takes them from, and the change
 * that adds a name to its imports. A plain reading of the text, as in `script-api.ts`: the compiler says what is wrong.
 */
import { SCRIPT_FILE } from '@retro32/scripting/script-imports';
import { tidy } from './script-api.ts';

export interface SharedName {
  name: string;
  kind: 'function' | 'constant' | 'class' | 'type';
  /** What follows the name, as far as the end of its line. */
  signature: string;
  doc: string;
}

const KINDS: Readonly<Record<string, SharedName['kind']>> = { function: 'function', const: 'constant', class: 'class', enum: 'constant' };

/** Whether a script is only for other scripts: it exports something, and no class that a thing of the game could run. */
export const isShared = (text: string): boolean =>
  /^export\b/m.test(text) && !/^export\s+default\b|^export\s*\{[^}]{0,2000}\bas\s+default\b|^(?:export )?class\s[^{]{0,200}\bextends\s+Behavior\b/m.test(text);

/** What other scripts can import from this one by name. */
export function sharedNames(text: string): SharedName[] {
  const out: SharedName[] = [];
  for (const m of text.matchAll(/^export (?:abstract )?(function|const|class|enum|interface|type) (\w+)(.*)$/gm)) {
    const [, word = '', name = '', rest = ''] = m;
    const above = text.slice(0, m.index).trimEnd();
    const doc = above.endsWith('*/') ? tidy(above.slice(above.lastIndexOf('/**')).split('\n')) : '';
    out.push({ name, kind: KINDS[word] ?? 'type', signature: rest.replace(/\s*[{;]?\s*$/, '').trim(), doc });
  }
  return out;
}

/** How a script names another one: `./moves` from `scripts/hero.ts`, `../moves` from `scripts/enemies/boss.ts`. */
export function specifierTo(from: string, to: string): string {
  const here = from.split('/').slice(0, -1);
  const there = to.replace(/\.ts$/, '').split('/');
  let same = 0;
  while (same < here.length && here[same] === there[same]) same++;
  const up = here.length - same;
  return `${up === 0 ? './' : '../'.repeat(up)}${there.slice(same).join('/')}`;
}

/** Where an import has to be written so that a script has `name` from another one. `undefined` when it has it. */
export function importChange(text: string, name: string, specifier: string): { at: number; insert: string } | undefined {
  let end = 0;
  for (const m of text.matchAll(/^import\b([^'"]{0,2000})(['"])([^'"\n]{1,200})\2;?[^\S\n]*(?:\n|$)/gm)) {
    end = m.index + m[0].length;
    const [, clause = '', , from = ''] = m;
    if (from.replace(/\.ts$/, '') !== specifier || /^\s*type\b/.test(clause)) continue;
    const open = clause.indexOf('{');
    const close = clause.lastIndexOf('}');
    if (open < 0 || close < 0) continue;
    const names = clause.slice(open + 1, close);
    if (
      names.split(',').some(
        (n) =>
          n
            .trim()
            .replace(/^type\s+/, '')
            .split(/\s/)[0] === name.replace(/^type /, ''),
      )
    )
      return undefined;
    const last = names.trimEnd();
    return {
      at: m.index + 'import'.length + open + 1 + last.length,
      insert: `${last === '' ? ' ' : last.endsWith(',') ? ' ' : ', '}${name}${last === '' && names === '' ? ' ' : ''}`,
    };
  }
  return { at: end, insert: `import { ${name} } from '${specifier}';\n` };
}

/** What an import in `path` can be from: the script API, and every other script. */
export const importable = (path: string, scripts: Iterable<string>): string[] => [
  'retro32',
  ...[...scripts].filter((s) => s !== path && SCRIPT_FILE.test(s)).map((s) => specifierTo(path, s)),
];
