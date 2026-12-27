/**
 * The ids of lines and choices. A translation and a recording are found by the id of the line, so the id stays while the words around it change,
 * while the line moves, and while its own words are improved. The text form of a story does not show the ids: when a dialogue is written again as
 * text, the old and the new lines are compared, and each new one takes the id of the old line that it is, and its recording.
 */
import { everyStep, type StoryDialogue, type StoryPassage, type StoryStep } from '@retro32/protocol/story';

/** A line that is said, or a choice. */
interface Line {
  id: string | undefined;
  kind: 'say' | 'choice';
  who: string | undefined;
  text: string;
  set(id: string): void;
}

function* linesOf(steps: readonly StoryStep[]): Generator<Line> {
  for (const step of steps) {
    if (step.type === 'say') yield { id: step.id, kind: 'say', who: step.who, text: step.text, set: (id) => put(step, id) };
    if (step.type === 'choose')
      for (const c of step.choices) {
        yield { id: c.id, kind: 'choice', who: undefined, text: c.text, set: (id) => put(c, id) };
        yield* linesOf(c.steps ?? []);
      }
    if (step.type === 'if') {
      yield* linesOf(step.then);
      yield* linesOf(step.else ?? []);
    }
  }
}

/** Puts the id where a reader expects it: before everything else but the type. */
function put(target: object, id: string): void {
  const o = target as { [key: string]: unknown };
  const { type, ...rest } = o;
  for (const key of Object.keys(o)) delete o[key];
  if (type !== undefined) o.type = type;
  o.id = id;
  for (const [key, value] of Object.entries(rest)) if (key !== 'id') o[key] = value;
}

const allLines = (passages: readonly StoryPassage[]): Line[] => passages.flatMap((p) => [...linesOf(p.steps)]);

/** The ids of dialogues that nobody can change any more are looked up once. */
const known = new WeakMap<object, readonly (string | undefined)[]>();

function idsOf(passages: readonly StoryPassage[]): readonly (string | undefined)[] {
  const ids = known.get(passages) ?? allLines(passages).map((l) => l.id);
  if (Object.isFrozen(passages)) known.set(passages, ids);
  return ids;
}

/** Every id of a dialogue's lines and choices. */
export const lineIds = (passages: readonly StoryPassage[]): string[] => idsOf(passages).flatMap((id) => id ?? []);

/** Whether there is a line or a choice without an id. */
export const lacksIds = (passages: readonly StoryPassage[]): boolean => idsOf(passages).includes(undefined);

const same = (a: Line, b: Line): boolean => a.kind === b.kind && a.who === b.who && a.text === b.text;

/** How alike two lines are, from 0 to 1: the share of the words that both have, in any order. Who says it counts as one word. */
function likeness(a: Line, b: Line): number {
  if (a.kind !== b.kind) return 0;
  const words = (l: Line): string[] => [`who ${l.who ?? ''}`, ...(l.text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [])];
  const left = words(a);
  const right = words(b);
  const count = new Map<string, number>();
  for (const w of left) count.set(w, (count.get(w) ?? 0) + 1);
  let both = 0;
  for (const w of right) {
    const n = count.get(w) ?? 0;
    if (n > 0) both++;
    count.set(w, n - 1);
  }
  return (2 * both) / (left.length + right.length);
}

/** Two lines are the same one with other words when they are more alike than this. */
const ALIKE = 0.5;
/** Longer stretches than this are not compared word by word, line against line. */
const MOST_COMPARED = 400;

/**
 * Gives every line and choice of `passages` an id. The ones that were there in `before` keep theirs: first the ones that did not change, in
 * order; then, between two of those, the ones with nearly the same words; then the ones that moved. `taken` has the ids of the other dialogues.
 * `passages` is changed.
 */
export function nameLines(
  dialogue: string,
  passages: readonly StoryPassage[],
  before: readonly StoryPassage[] = [],
  taken: ReadonlySet<string> = new Set(),
): void {
  const now = allLines(passages);
  const free = new Set(now.filter((l) => l.id === undefined));
  const used = new Set<string>(taken);
  for (const l of now) if (l.id !== undefined) used.add(l.id);
  const old = allLines(before).filter((l) => l.id !== undefined && !used.has(l.id));
  const give = (l: Line, id: string): void => {
    l.set(id);
    free.delete(l);
    used.add(id);
  };

  if (old.length > 0 && free.size > 0) {
    const fresh = now.filter((l) => free.has(l));
    let from = { old: 0, fresh: 0 };
    for (const at of [...common(old, fresh), { old: old.length, fresh: fresh.length }]) {
      alike(old.slice(from.old, at.old), fresh.slice(from.fresh, at.fresh), give);
      const [was, is] = [old[at.old], fresh[at.fresh]];
      if (was?.id && is) give(is, was.id);
      from = { old: at.old + 1, fresh: at.fresh + 1 };
    }
    // What stands somewhere else now, word for word.
    const left = new Map<string, Line[]>();
    const key = (l: Line): string => JSON.stringify([l.kind, l.who ?? '', l.text]);
    for (const l of old) if (l.id !== undefined && !used.has(l.id)) left.set(key(l), [...(left.get(key(l)) ?? []), l]);
    for (const l of [...free]) {
      const was = left.get(key(l))?.shift();
      if (was?.id !== undefined) give(l, was.id);
    }
  }
  for (const l of [...free]) give(l, newId(dialogue, l, used));
  keepVoices(before, passages);
}

/** The recordings stay with the lines that they belong to: the text form of a story does not show them. */
function keepVoices(before: readonly StoryPassage[], passages: readonly StoryPassage[]): void {
  const said = (list: readonly StoryPassage[]) => list.flatMap((p) => [...everyStep(p.steps)]).flatMap(({ step }) => (step.type === 'say' ? [step] : []));
  const voices = new Map(said(before).flatMap((s) => (s.id !== undefined && s.voice !== undefined ? [[s.id, s.voice]] : [])));
  if (voices.size === 0) return;
  for (const s of said(passages)) {
    const voice = s.id === undefined ? undefined : voices.get(s.id);
    if (voice !== undefined) s.voice ??= voice;
  }
}

/** The longest row of lines that are in both lists, in order, as pairs of places. */
function common(a: readonly Line[], b: readonly Line[]): { old: number; fresh: number }[] {
  const pairs: { old: number; fresh: number }[] = [];
  // What is the same at both ends does not need the table.
  let start = 0;
  while (start < a.length && start < b.length && same(a[start] as Line, b[start] as Line)) pairs.push({ old: start, fresh: start++ });
  let [endA, endB] = [a.length, b.length];
  const tail: { old: number; fresh: number }[] = [];
  while (endA > start && endB > start && same(a[endA - 1] as Line, b[endB - 1] as Line)) tail.unshift({ old: --endA, fresh: --endB });
  const [n, m] = [endA - start, endB - start];
  if (n > 0 && m > 0 && n * m <= 4_000_000) {
    const table = new Uint16Array((n + 1) * (m + 1));
    const at = (i: number, j: number): number => i * (m + 1) + j;
    for (let i = n - 1; i >= 0; i--)
      for (let j = m - 1; j >= 0; j--)
        table[at(i, j)] = same(a[start + i] as Line, b[start + j] as Line)
          ? (table[at(i + 1, j + 1)] as number) + 1
          : Math.max(table[at(i + 1, j)] as number, table[at(i, j + 1)] as number);
    for (let i = 0, j = 0; i < n && j < m; )
      if (same(a[start + i] as Line, b[start + j] as Line)) pairs.push({ old: start + i++, fresh: start + j++ });
      else if ((table[at(i + 1, j)] as number) >= (table[at(i, j + 1)] as number)) i++;
      else j++;
  }
  return [...pairs, ...tail];
}

/** The lines between two that did not change: the ones that are most alike belong together. */
function alike(old: readonly Line[], fresh: readonly Line[], give: (l: Line, id: string) => void): void {
  if (old.length === 0 || fresh.length === 0 || old.length * fresh.length > MOST_COMPARED * MOST_COMPARED) return;
  const pairs = old
    .flatMap((o, i) => fresh.map((f, j) => ({ i, j, o, f, like: likeness(o, f) })))
    .filter((p) => p.like > ALIKE)
    .sort((x, y) => y.like - x.like || Math.abs(x.i - x.j) - Math.abs(y.i - y.j) || x.i - y.i);
  const done = new Set<Line>();
  for (const { o, f } of pairs) {
    if (o.id === undefined || done.has(o) || done.has(f)) continue;
    done.add(o).add(f);
    give(f, o.id);
  }
}

const LETTERS = '0123456789abcdefghijklmnopqrstuvwxyz';

/** A new id, made from the words, so that the same story gets the same ids wherever it is converted. */
function newId(dialogue: string, line: Line, used: ReadonlySet<string>): string {
  for (let n = 0; ; n++) {
    let hash = 0x811c9dc5;
    for (const c of `${line.kind}\n${line.who ?? ''}\n${line.text}\n${n}`) hash = Math.imul(hash ^ (c.codePointAt(0) as number), 0x01000193) >>> 0;
    let own = '';
    for (let i = 0; i < 5; i++) {
      own += LETTERS[hash % 36];
      hash = Math.floor(hash / 36);
    }
    const id = `${dialogue}.${own}`;
    if (!used.has(id)) return id;
  }
}

/** Gives the lines of a whole story their ids, where they have none. `dialogues` is changed. */
export function nameStory(dialogues: readonly StoryDialogue[]): void {
  const used = new Set(dialogues.flatMap((d) => lineIds(d.passages)));
  for (const d of dialogues) {
    nameLines(d.id, d.passages, [], used);
    for (const id of lineIds(d.passages)) used.add(id);
  }
}
