/**
 * What is different between two states of a project, place by place, with what was there before and what is there after: the answer of a dry
 * run. A place is named the way a person would say it (scene "main", Player, Transform2D.position) and as a JSON Pointer. Things with an id
 * are followed by it, so an entity that moved up in its list because another was removed is not a change.
 *
 * Unchanged parts of a project are the same objects in both states, so they cost nothing to compare.
 */
import { type FileContent, type Files, mediaOf, sameContent } from './files.ts';
import { deepEqual, isRObject, type Json, type JsonObject, type RJson, type RObject } from './json.ts';

export interface Change {
  /** Where, for people. */
  place: string;
  /** Where, as a JSON Pointer in the project after the change (before it, for what was removed), or the path of a file. */
  path: string;
  /** What was there, as JSON text or as lines of a file. Left out when there was nothing. */
  before?: string;
  /** What is there after the change. Left out when it was removed. */
  after?: string;
}

/** Places that are listed at most. */
export const CHANGES_MAX = 40;
/** Characters of one before or after. */
const TEXT_MAX = 400;

const cut = (text: string): string => (text.length <= TEXT_MAX ? text : `${text.slice(0, TEXT_MAX)}… [${text.length - TEXT_MAX} more characters]`);
const shown = (v: RJson): string => cut(JSON.stringify(v));

const idOf = (v: RJson | undefined): string | number | undefined => (isRObject(v) && (typeof v.id === 'string' || typeof v.id === 'number') ? v.id : undefined);

/** The ids of a list whose items all have one, each once. */
function idsOf(items: readonly RJson[]): Map<string | number, number> | undefined {
  const ids = new Map<string | number, number>();
  for (const [i, x] of items.entries()) {
    const id = idOf(x);
    if (id === undefined || ids.has(id)) return undefined;
    ids.set(id, i);
  }
  return ids;
}

/** What to call the items of the lists of a project. */
const ITEMS: Readonly<Record<string, string>> = {
  scenes: 'scene',
  assets: 'asset',
  prefabs: 'prefab',
  characters: 'character',
  dialogues: 'dialogue',
  passages: 'passage',
  variables: 'variable',
  cinematics: 'cinematic',
  tracks: 'track',
  translations: 'translation',
};

/** Parts of a pointer that a person does not need to hear about: what comes after them says enough. */
const SILENT = new Set(['story', 'components', 'entities', 'steps']);

class Walk {
  readonly changes: Change[] = [];
  count = 0;
  private readonly max: number;

  constructor(max: number) {
    this.max = max;
  }

  add(change: Change): void {
    this.count++;
    if (this.changes.length < this.max) this.changes.push(change);
  }

  put(place: string, path: string, before: RJson | undefined, after: RJson | undefined): void {
    this.add({
      place: place || 'the project',
      path,
      ...(before === undefined ? {} : { before: shown(before) }),
      ...(after === undefined ? {} : { after: shown(after) }),
    });
  }

  compare(before: RJson, after: RJson, place: string, path: string, key: string): void {
    if (before === after) return;
    if (Array.isArray(before) && Array.isArray(after)) this.lists(before as readonly RJson[], after as readonly RJson[], place, path, key);
    else if (isRObject(before) && isRObject(after)) this.objects(before, after, place, path);
    else if (!deepEqual(before, after)) this.put(place, path, before, after);
  }

  private objects(before: RObject, after: RObject, place: string, path: string): void {
    for (const k of new Set([...Object.keys(before), ...Object.keys(after)])) {
      const a = before[k];
      const b = after[k];
      if (a === b) continue;
      const name = SILENT.has(k) || (k in ITEMS && Array.isArray(a ?? b)) ? place : joined(place, k);
      const at = `${path}/${k.replaceAll('~', '~0').replaceAll('/', '~1')}`;
      if (a === undefined || b === undefined) {
        // A list that is new or gone is told item by item, so that the first scene, asset or dialogue is not told as "a list".
        const items = (a ?? b) as RJson;
        if (Array.isArray(items) && k in ITEMS) this.compare(a ?? [], b ?? [], name, at, k);
        else this.put(joined(place, k), at, a, b);
      } else this.compare(a, b, name, at, k);
    }
  }

  private lists(before: readonly RJson[], after: readonly RJson[], place: string, path: string, key: string): void {
    const was = idsOf(before);
    const is = idsOf(after);
    if (was && is) {
      for (const [id, i] of was) if (!is.has(id)) this.put(joined(place, nameOf(key, before[i] as RJson, id)), `${path}/${i}`, before[i], undefined);
      for (const [id, i] of is) {
        const old = was.get(id);
        const name = joined(place, nameOf(key, after[i] as RJson, id));
        if (old === undefined) this.put(name, `${path}/${i}`, undefined, after[i]);
        else this.compare(before[old] as RJson, after[i] as RJson, name, `${path}/${i}`, key);
      }
      const kept = [...was.keys()].filter((id) => is.has(id));
      const now = [...is.keys()].filter((id) => was.has(id));
      if (kept.some((id, i) => id !== now[i])) this.put(joined(place, `order of the ${key}`), path, kept, now);
      return;
    }
    // Lists of plain values are one thing: [10, 20] became [10, 30]. Other lists are told by what is different between their equal ends.
    if ([...before, ...after].every((x) => x === null || typeof x !== 'object')) {
      if (!deepEqual(before, after)) this.put(place, path, before, after);
      return;
    }
    let head = 0;
    while (head < before.length && head < after.length && same(before[head], after[head])) head++;
    let tail = 0;
    while (tail < before.length - head && tail < after.length - head && same(before[before.length - 1 - tail], after[after.length - 1 - tail])) tail++;
    const gone = before.slice(head, before.length - tail);
    const came = after.slice(head, after.length - tail);
    for (let i = 0; i < Math.max(gone.length, came.length); i++) {
      const name = joined(place, `${key === 'steps' ? 'step' : 'item'} ${head + i + 1}`);
      const at = `${path}/${head + i}`;
      const a = gone[i];
      const b = came[i];
      if (a !== undefined && b !== undefined && gone.length === came.length) this.compare(a, b, name, at, key);
      else this.put(name, at, a, b);
    }
  }

  files(before: Files, after: Files): void {
    if (before === after) return;
    for (const path of new Set([...before.keys(), ...after.keys()])) {
      const a = before.get(path);
      const b = after.get(path);
      if (sameContent(a, b)) continue;
      const place = `file ${path}`;
      if (typeof (a ?? b) !== 'string') {
        const size = (content: FileContent): string => `${mediaOf(path).called} of ${content.length} bytes`;
        this.add({ place, path, ...(a === undefined ? {} : { before: size(a) }), ...(b === undefined ? {} : { after: size(b) }) });
      } else if (typeof a === 'string' && typeof b === 'string') this.add(lines(a, b, place, path));
      else this.add({ place, path, ...(typeof a === 'string' ? { before: cut(a) } : {}), ...(typeof b === 'string' ? { after: cut(b) } : {}) });
    }
  }
}

const same = (a: RJson | undefined, b: RJson | undefined): boolean => a === b || deepEqual(a, b);
const joined = (place: string, part: string): string => (place === '' ? part : `${place} › ${part}`);

function nameOf(key: string, item: RJson, id: string | number): string {
  if (key === 'entities') {
    const name = isRObject(item) && typeof item.name === 'string' ? item.name : '';
    return `${name || 'entity'} (${id})`;
  }
  return `${ITEMS[key] ?? key} "${id}"`;
}

/** The lines of a text that are different: from the first to the last one. */
function lines(before: string, after: string, place: string, path: string): Change {
  const a = before.split('\n');
  const b = after.split('\n');
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  let tail = 0;
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
  const old = a.slice(head, a.length - tail);
  const now = b.slice(head, b.length - tail);
  return {
    place: `${place} › line ${head + 1}`,
    path,
    ...(old.length > 0 ? { before: cut(old.join('\n')) } : {}),
    ...(now.length > 0 ? { after: cut(now.join('\n')) } : {}),
  };
}

export interface State {
  project: RObject;
  files: Files;
}

/** The places that are different, in the order of the project, and how many there are beyond the ones listed. */
export function changesBetween(before: State, after: State, max = CHANGES_MAX): { changes: Change[]; more: number } {
  const w = new Walk(max);
  w.compare(before.project, after.project, '', '', '');
  w.files(before.files, after.files);
  return { changes: w.changes, more: w.count - w.changes.length };
}

/** The same as plain JSON, for the result of a command. */
export const changesJson = (r: { changes: Change[]; more: number }): JsonObject => ({
  changes: r.changes as unknown as Json[],
  ...(r.more > 0 ? { moreChanges: r.more } : {}),
});
