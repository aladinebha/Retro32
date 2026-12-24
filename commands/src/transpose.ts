/**
 * Moves changes past each other. A change is a list of steps on places of the project (JSON Pointers), and a place in a list shifts when
 * something is put in or taken out in front of it. With that, a change can be undone that is not the last one: it is moved behind everything
 * that came later, and then it is the last one. That works as long as the later changes were made somewhere else; when they touched the same
 * place, or something inside it, there is nothing sensible to do and the answer is a conflict.
 *
 * Nothing here knows about projects. The arithmetic is checked by applying changes in both orders (`transpose.test.ts`).
 */
import type { Op } from './document.ts';
import { formatPointer, parsePointer } from './json.ts';

/** One thing that was done, and what takes it back. Both are about the same place. */
export interface Step {
  do: Op;
  undo: Op;
}

/** Two changes that cannot be put in the other order: the steps are the ones that meet. */
export class Conflict extends Error {
  readonly first: Step;
  readonly second: Step;
  constructor(first: Step, second: Step) {
    super(`"${first.do.path}" and "${second.do.path}" are the same place`);
    this.name = 'Conflict';
    this.first = first;
    this.second = second;
  }
}

/** What a step does to the places behind it in the same list. */
type Effect = 'insert' | 'remove' | 'replace';

/** The place of a step, taken apart. `gap` is true for what goes between two items of a list, false for what is about an item or a member. */
interface Place {
  segs: readonly string[];
  effect: Effect;
  gap: boolean;
}

const placeOf = (s: Step): Place => {
  const segs = parsePointer(s.do.path);
  if (s.do.op === 'insert') return { segs, effect: 'insert', gap: true };
  if (s.do.op === 'remove' && s.undo.op === 'insert') return { segs, effect: 'remove', gap: false };
  return { segs, effect: 'replace', gap: false };
};

const startsWith = (long: readonly string[], short: readonly string[], n = short.length): boolean => {
  if (long.length < n) return false;
  for (let i = 0; i < n; i++) if (long[i] !== short[i]) return false;
  return true;
};

const moved = (p: Place, depth: number, by: number): Place => {
  const segs = [...p.segs];
  segs[depth] = String(Number(segs[depth]) + by);
  return { ...p, segs };
};

/** Whether `f` works somewhere inside what `q` is about, so that `q` cannot move without taking the work of `f` with it. */
const holds = (q: Place, f: Place): boolean => !q.gap && startsWith(f.segs, q.segs);

/** The place `q` after the step `f`, when both are given for the same state; nothing when they meet. `behind` says who comes second at the same gap. */
function over(q: Place, f: Place, behind: boolean): Place | undefined {
  if (f.effect === 'replace') {
    if (holds(q, f)) return undefined;
    // In front of an item that was replaced there is still room; inside a value that was replaced there is not.
    return startsWith(q.segs, f.segs) && !(q.gap && q.segs.length === f.segs.length) ? undefined : q;
  }
  const depth = f.segs.length - 1;
  if (!startsWith(q.segs, f.segs, depth) || q.segs.length <= depth) return q.segs.length <= depth && holds(q, f) ? undefined : q;
  const here = Number(q.segs[depth]);
  const there = Number(f.segs[depth]);
  const gap = q.gap && q.segs.length === depth + 1;
  if (f.effect === 'insert') return here > there || (here === there && (behind || !gap)) ? moved(q, depth, 1) : q;
  if (!gap && here === there) return undefined;
  return here > there ? moved(q, depth, -1) : q;
}

/** The place `q`, which is given for the state after the step `e`, as it is without `e`; nothing when they meet. */
function without(q: Place, e: Place): Place | undefined {
  if (e.effect === 'replace') return over(q, e, true);
  const depth = e.segs.length - 1;
  if (!startsWith(q.segs, e.segs, depth) || q.segs.length <= depth) return q.segs.length <= depth && holds(q, e) ? undefined : q;
  const here = Number(q.segs[depth]);
  const there = Number(e.segs[depth]);
  const gap = q.gap && q.segs.length === depth + 1;
  if (e.effect === 'insert') {
    if (!gap && here === there) return undefined;
    return here > there ? moved(q, depth, -1) : q;
  }
  return here > there || (here === there && !gap) ? moved(q, depth, 1) : q;
}

const at = (s: Step, place: Place, was: Place): Step => {
  if (place === was) return s;
  const path = formatPointer(place.segs);
  return { do: { ...s.do, path } as Op, undo: { ...s.undo, path } as Op };
};

/** `e` and then `f`, in the other order: the `f` that can be done first and the `e` that then follows. */
function swap(e: Step, f: Step): [f: Step, e: Step] {
  if (e.do.op === 'file' || f.do.op === 'file') {
    if (e.do.op === f.do.op && e.do.path === f.do.path) throw new Conflict(e, f);
    return [f, e];
  }
  const pe = placeOf(e);
  const pf = placeOf(f);
  const first = without(pf, pe);
  if (!first) throw new Conflict(e, f);
  // At the same gap `f` stood behind what `e` had put in if its number was the higher one, and it stays behind it.
  const depth = pe.segs.length - 1;
  const second = over(pe, first, !(pf.gap && Number(pf.segs[depth]) > Number(pe.segs[depth])));
  if (!second) throw new Conflict(e, f);
  return [at(f, first, pf), at(e, second, pe)];
}

/** Moves the steps `e` behind the steps `f` that followed them. Throws a `Conflict` when they meet. */
export function moveBehind(e: readonly Step[], f: readonly Step[]): { before: Step[]; moved: Step[] } {
  let moving = [...e];
  const before: Step[] = [];
  for (const step of f) {
    let cur = step;
    const next: Step[] = new Array(moving.length);
    for (let i = moving.length - 1; i >= 0; i--) {
      const [first, second] = swap(moving[i] as Step, cur);
      cur = first;
      next[i] = second;
    }
    before.push(cur);
    moving = next;
  }
  return { before, moved: moving };
}

/** Two changes made to the same state: `waiting` as it has to be done after `done`, and `done` as it would have been after `waiting`. */
export function rebase(waiting: readonly Step[], done: readonly Step[]): { waiting: Step[]; done: Step[] } {
  let past = [...done];
  const out: Step[] = [];
  for (const step of waiting) {
    let cur = step;
    const next: Step[] = [];
    for (const f of past) {
      if (cur.do.op === 'file' || f.do.op === 'file') {
        if (cur.do.op === f.do.op && cur.do.path === f.do.path) throw new Conflict(cur, f);
        next.push(f);
        continue;
      }
      const pc = placeOf(cur);
      const pf = placeOf(f);
      const c = over(pc, pf, true);
      const g = over(pf, pc, false);
      if (!c || !g) throw new Conflict(cur, f);
      cur = at(cur, c, pc);
      next.push(at(f, g, pf));
    }
    out.push(cur);
    past = next;
  }
  return { waiting: out, done: past };
}

/** The steps that take these steps back, in the order to do them. */
export const reversed = (steps: readonly Step[]): Step[] => steps.map((s) => ({ do: s.undo, undo: s.do })).reverse();
