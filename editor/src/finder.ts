/** What "Find or do" finds: the things, scenes, assets, dialogues, characters, scripts and lines of a project, and what can be done (`actions.ts`). */
import { progressOf, type RObject, storyOf } from '@retro32/commands';
import type { Action } from './actions.ts';
import type { Icon } from './icons.tsx';
import { assetsOf, scenesOf } from './project-view.ts';
import { scriptName } from './script-model.ts';
import { filmsIn } from './ui-state.ts';

export type FoundKind = 'thing' | 'scene' | 'asset' | 'dialogue' | 'part' | 'note' | 'character' | 'script' | 'prefab' | 'line' | 'action' | 'game' | 'film';

export interface Found {
  kind: FoundKind;
  /** Different for every entry of a list. */
  key: string;
  name: string;
  /** Where it is, or what it is. */
  where: string;
  /** Other words it is found by. */
  words?: string;
  keys?: string;
  /** What it is made of, for its icon. */
  components?: { readonly [name: string]: unknown };
  /** `atlas`, `sound`...: for the icon of an asset. */
  sort?: string;
  /** Where to go: the numbers and names of the thing, for whoever opens it. */
  at?: { scene?: string; entity?: number; id?: string; line?: number };
  action?: Action;
  /** Its icon, when what it is does not say which. */
  icon?: Icon;
}

export interface Group {
  title: string;
  entries: Found[];
}

const ASSET_WORD: Record<string, string> = { atlas: 'Sheet', texture: 'Texture', mesh: 'Shape', sound: 'Sound', script: 'Script' };

/** Letters without accents, in lower case. */
export const plain = (text: string): string =>
  text
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();

/** How well a text fits what is typed: 0 for not at all, more for better. Every word that is typed has to be in it. */
export function fits(name: string, words: string | undefined, typed: string): number {
  const wanted = plain(typed).split(/\s+/).filter(Boolean);
  if (wanted.length === 0) return 1;
  const own = plain(name);
  const more = plain(words ?? '');
  const whole = wanted.join(' ');
  let score = own === whole ? 100 : own.startsWith(whole) ? 60 : 0;
  for (const w of wanted) {
    const at = own.indexOf(w);
    if (at === 0) score += 20;
    else if (at > 0) score += /[\s_-]/.test(own[at - 1] ?? '') ? 14 : 8;
    else if (more.startsWith(w) || more.includes(` ${w}`)) score += 4;
    else if (more.includes(w)) score += 2;
    else return 0;
  }
  // Of two that fit alike the shorter name is meant.
  return score + 1 / (1 + own.length);
}

/** Everything of a project that has a name. */
export function namesOf(project: RObject, scriptFiles: readonly string[], notes: readonly string[] = []): Found[] {
  const out: Found[] = [];
  for (const s of scenesOf(project)) {
    out.push({ kind: 'scene', key: `scene/${s.id}`, name: s.name, where: 'Scene', at: { scene: s.id } });
    for (const e of s.entities)
      out.push({
        kind: 'thing',
        key: `thing/${s.id}/${e.id}`,
        name: e.name,
        where: `Thing in ${s.name}`,
        components: e.components,
        at: { scene: s.id, entity: e.id },
      });
  }
  for (const c of filmsIn(project)) out.push({ kind: 'film', key: `film/${c.id}`, name: c.name ?? c.id, where: 'Cinematic', words: c.id, at: { id: c.id } });
  const story = storyOf(project);
  for (const d of story.dialogues ?? []) out.push({ kind: 'dialogue', key: `dialogue/${d.id}`, name: d.id, where: 'Dialogue', at: { id: d.id } });
  for (const n of progressOf(project))
    out.push({
      kind: 'part',
      key: `part/${n.id}`,
      name: n.label ?? n.id,
      where: `${n.kind.slice(0, 1).toUpperCase()}${n.kind.slice(1)}`,
      words: n.id,
      at: { id: n.id },
    });
  for (const c of story.characters ?? []) {
    const name = (c as { name?: string }).name ?? c.id;
    out.push({ kind: 'character', key: `character/${c.id}`, name, where: 'Character', words: c.id, at: { id: c.id } });
  }
  for (const a of assetsOf(project))
    if (a.kind !== 'script')
      out.push({ kind: 'asset', key: `asset/${a.id}`, name: a.id, where: ASSET_WORD[a.kind] ?? 'Asset', words: a.source, sort: a.kind, at: { id: a.id } });
  for (const p of (project.prefabs ?? []) as unknown as readonly { id: string; name?: string }[])
    out.push({ kind: 'prefab', key: `prefab/${p.id}`, name: p.name ?? p.id, where: 'Prefab', words: p.id, at: { id: p.id } });
  for (const name of notes) out.push({ kind: 'note', key: `note/${name}`, name, where: 'Note', at: { id: name } });
  for (const path of scriptFiles) out.push({ kind: 'script', key: `script/${path}`, name: scriptName(path), where: 'Script', words: path, at: { id: path } });
  return out;
}

export const foundAction = (a: Action): Found => ({
  kind: 'action',
  key: `do/${a.id}`,
  name: a.title,
  where: a.where,
  action: a,
  ...(a.words === undefined ? {} : { words: a.words }),
  ...(a.keys === undefined ? {} : { keys: a.keys }),
});

const best = (entries: readonly Found[], typed: string, most: number): Found[] =>
  entries
    .map((e) => ({ e, s: fits(e.name, e.words, typed) }))
    .filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s)
    .slice(0, most)
    .map((x) => x.e);

/** The list for what is typed. With nothing typed it is what can be done, for whoever wants to know what there is. `linesWith` finds words in dialogues. */
export function find(names: readonly Found[], actions: readonly Action[], typed: string, linesWith?: (typed: string) => readonly Found[]): Group[] {
  const able = actions.filter((a) => a.id !== 'edit.find' && (a.when?.() ?? true)).map(foundAction);
  if (typed.trim() === '') return [{ title: 'Do', entries: able }];
  const groups: Group[] = [
    { title: 'Go to', entries: best(names, typed, 12) },
    { title: 'Do', entries: best(able, typed, 8) },
    { title: 'Lines with these words', entries: typed.trim().length >= 3 ? [...(linesWith?.(typed) ?? [])].slice(0, 6) : [] },
  ];
  // Whoever types the name of an action wants that first.
  const top = (g: Group | undefined): number => (g?.entries[0] ? fits(g.entries[0].name, g.entries[0].words, typed) : 0);
  if (top(groups[1]) > top(groups[0])) groups.unshift(...groups.splice(1, 1));
  return groups.filter((g) => g.entries.length > 0);
}

/** The lines of the dialogues that have what is typed in them. `textOf` writes a dialogue as text. */
export function linesIn(project: RObject, typed: string, textOf: (id: string) => string): Found[] {
  const wanted = plain(typed.trim());
  const out: Found[] = [];
  for (const d of storyOf(project).dialogues ?? []) {
    const lines = textOf(d.id).split('\n');
    for (let i = 0; i < lines.length && out.length < 6; i++) {
      const line = (lines[i] ?? '').trim();
      if (plain(line).includes(wanted))
        out.push({ kind: 'line', key: `line/${d.id}/${i}`, name: line, where: `Dialogue ${d.id}`, at: { id: d.id, line: i + 1 } });
    }
  }
  return out;
}
