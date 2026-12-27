/**
 * The script editor's plain logic, apart from the screen: which scripts a project has and who uses them, what a new
 * script is called and starts as, and where a compiler's line and column are in the text.
 */

import { type Files, type RObject, type ScriptDiagnostic, textFiles } from '@retro32/commands';
import type { VariableKind } from '@retro32/protocol/variables';
import { importsOf } from '@retro32/scripting/script-imports';
import { assetsOf, scenesOf } from './project-view.ts';
import { isShared } from './script-shared.ts';

/** The command layer's rule for a script's path (`scripts/` and a name, lower-case, with `.ts`). */
export const SCRIPT_PATH = /^scripts\/[a-z0-9][a-z0-9_-]*(\/[a-z0-9][a-z0-9_-]*){0,5}\.ts$/;

export const isScriptPath = (path: string): boolean => path.length <= 128 && SCRIPT_PATH.test(path);

/** The name shown for a script: its path without the folder and the ending. */
export const scriptName = (path: string): string => path.replace(/^scripts\//, '').replace(/\.ts$/, '');

/** A problem found by the compiler, as the command layer reports it (`line` and `column` count from 1; line 0 is the file as a whole). */
export interface Problem {
  code: string;
  line: number;
  column: number;
  message: string;
  /** It is in another file: a script that imports from this one. */
  file?: string;
  /** Not wrong, but hardly meant. */
  severity?: 'warning';
  /** What could help: plain pictures, drawn for what a story names. */
  about?: 'picture' | 'sound';
  /** A game variable that has to be declared, with its type when that is known. */
  variable?: { id: string; type?: VariableKind };
}

export interface ScriptEntry {
  path: string;
  name: string;
  /** The id of the script asset that names this file (what a `Script` component refers to), if there is one. */
  asset: string | undefined;
  chars: number;
  lines: number;
  /** Who uses it: entities' names (and `prefab …`) whose `Script` component refers to the asset. */
  users: readonly string[];
  /** The names of the scripts that import something from it. */
  importers: readonly string[];
  /** It is only code for other scripts: nothing in a scene can run it. */
  shared: boolean;
}

/** Who has a `Script` component, by the id of the asset it refers to: the names of the entities of all scenes and the prefabs. */
export function scriptUsers(project: RObject): Map<string, string[]> {
  const out = new Map<string, string[]>();
  const add = (asset: unknown, who: string): void => {
    if (typeof asset !== 'string') return;
    const list = out.get(asset) ?? [];
    list.push(who);
    out.set(asset, list);
  };
  const scriptOf = (components: { [name: string]: unknown } | undefined): unknown => (components?.Script as { script?: unknown } | undefined)?.script;
  for (const scene of scenesOf(project)) for (const e of scene.entities) add(scriptOf(e.components), e.name);
  const prefabs = (project.prefabs ?? []) as unknown as { name: string; components?: { [name: string]: unknown } }[];
  for (const p of prefabs) add(scriptOf(p.components), `prefab ${p.name}`);
  return out;
}

/** The lines of a text as a person counts them: a final line break ends a line, it does not start another. */
const lineCount = (text: string): number => (text === '' ? 0 : text.split('\n').length - (text.endsWith('\n') ? 1 : 0));

/** The files of the project that are scripts, by path. */
export const scriptTexts = (files: Files): [path: string, text: string][] =>
  [...textFiles(files)].filter(([path]) => isScriptPath(path)).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));

/** The project's scripts by path, with the asset that registers each and who uses it. */
export function scriptEntries(project: RObject, files: Files): ScriptEntry[] {
  const assetOf = new Map<string, string>();
  for (const a of assetsOf(project, 'script')) if (!assetOf.has(a.source)) assetOf.set(a.source, a.id);
  const users = scriptUsers(project);
  const scripts = scriptTexts(files);
  const importers = new Map<string, string[]>();
  for (const [path, text] of scripts) for (const from of importsOf(path, text)) importers.set(from, [...(importers.get(from) ?? []), scriptName(path)]);
  return scripts.map(([path, text]) => {
    const asset = assetOf.get(path);
    return {
      path,
      name: scriptName(path),
      asset,
      chars: text.length,
      lines: lineCount(text),
      users: asset === undefined ? [] : (users.get(asset) ?? []),
      importers: importers.get(path) ?? [],
      shared: isShared(text),
    };
  });
}

/** Line endings the way the editor shows them: one `\n`. */
export const normalizeText = (text: string): string => text.replace(/\r\n?/g, '\n');

// -- new scripts ---------------------------------------------------------------------------------------

/** Lower-case letters, digits and "-" for a name a person typed; `fallback` when nothing of it is left. */
export function slugFor(name: string, fallback = 'script'): string {
  return (
    name
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 56)
      .replace(/-+$/, '') || fallback
  );
}

/** A class name for a slug: `enemy-slime` is `EnemySlime`. It never is `Behavior`, which the script imports. */
export function classNameFor(slug: string): string {
  const words = slug.split(/[^a-z0-9]+/).filter((w) => w !== '');
  const name = words.map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join('');
  const safe = /^[A-Za-z]/.test(name) ? name : `Script${name}`;
  return safe === 'Behavior' ? 'BehaviorScript' : safe;
}

/** What a new script starts as: it says that it ran, and shows where the work goes. */
export function scriptTemplate(className: string): string {
  return `import { Behavior, log } from 'retro32';

export default class ${className} extends Behavior<{
  /** A setting: change it in the Inspector. Pixels per second. */
  speed?: number;
}> {
  onStart(): void {
    log.info(\`\${this.entity.name} started\`);
  }

  onUpdate(dt: number): void {
    // Runs on every step of the game. dt is the length of a step in seconds.
    const speed = this.props.speed ?? 0;
    const place = this.entity.transform2D;
    if (place && speed !== 0) place.x += speed * dt;
  }
}
`;
}

/** What a new script for other scripts starts as. `file` is what the others write to import from it. */
export const sharedTemplate = (file: string): string => `import { math } from 'retro32';

// Code for several scripts. Nothing in the game runs it by itself.
// Another script takes from it what it needs:
//   import { distance } from './${file}';

export const NEAR = 32;

/** How far it is from one place to another. */
export function distance(from: { x: number; y: number }, to: { x: number; y: number }): number {
  const [x, y] = [to.x - from.x, to.y - from.y];
  return math.sqrt(x * x + y * y);
}
`;

/** The script of a save point. */
export const SAVE_POINT_SCRIPT = `import { Behavior, type Entity, saves } from 'retro32';

/** Saves the game when the player comes here. Whoever goes on later begins at this thing. */
export default class SavePoint extends Behavior {
  onTriggerEnter(other: Entity): void {
    if (other.hasTag('player')) saves.save(this.entity.name);
  }
}
`;

export interface NewScript {
  path: string;
  /** The id of the script asset to make for it. */
  asset: string;
  source: string;
}

/** The file, the asset and the text for a new script called `name`; names that are taken get a number. Without a text of its own it is the starting text. */
export function newScriptPlan(name: string, project: RObject, files: Files, text?: string): NewScript {
  const slug = slugFor(name);
  const assets = new Set(assetsOf(project).map((a) => a.id));
  let base = slug;
  for (let n = 2; files.has(`scripts/${base}.ts`) || assets.has(`${base}-script`); n++) base = `${slug.slice(0, 56 - String(n).length - 1)}-${n}`;
  return { path: `scripts/${base}.ts`, asset: `${base}-script`, source: text ?? scriptTemplate(classNameFor(base)) };
}

// -- where a problem is --------------------------------------------------------------------------------

/** The problems of a script by position, and after them those of the scripts that import from it. */
export function problemsOf(diagnostics: readonly ScriptDiagnostic[], path: string): Problem[] {
  return diagnostics
    .filter((d) => d.file === path || isScriptPath(d.file))
    .map(({ code, file, line, column, message, variable }) => ({
      code,
      line,
      column,
      message,
      ...(file === path ? {} : { file }),
      ...(variable === undefined ? {} : { variable: { id: variable } }),
    }))
    .sort((a, b) => (a.file ?? '').localeCompare(b.file ?? '') || a.line - b.line || a.column - b.column);
}

/**
 * The part of `text` a problem at `line` and `column` (counted from 1) is about: the word that starts there, the string
 * that starts there, or the one character. A problem at the very end (a missing brace) is shown on the character before it. `undefined` for a problem
 * about the file as a whole (line 0).
 */
export function rangeAt(text: string, line: number, column: number): { from: number; to: number } | undefined {
  if (line < 1 || text.length === 0) return undefined;
  let start = 0;
  let found = true;
  for (let n = 1; n < line && found; n++) {
    const next = text.indexOf('\n', start);
    if (next < 0) found = false;
    else start = next + 1;
  }
  if (!found) start = text.length;
  let end = text.indexOf('\n', start);
  if (end < 0) end = text.length;
  const from = Math.min(start + Math.max(column - 1, 0), end);
  let to = from;
  const quote = text.charAt(from);
  if (quote === "'" || quote === '"' || quote === '`') {
    // A string: all of it, as far as its end on this line.
    to = from + 1;
    while (to < end && text.charAt(to) !== quote) to += text.charAt(to) === '\\' ? 2 : 1;
    to = Math.min(to + 1, end);
  } else {
    while (to < end && /[\w$]/.test(text.charAt(to))) to++;
    if (to === from && to < end) to++;
  }
  if (to > from) return { from, to };
  // Nothing is there (the end of a line or of the text): the last character before it that is not a line break.
  let last = from - 1;
  while (last > 0 && text.charAt(last) === '\n') last--;
  return last >= 0 ? { from: last, to: last + 1 } : undefined;
}
