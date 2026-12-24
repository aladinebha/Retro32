/**
 * What was done to the open project, and what can be undone by whom.
 *
 * Everybody who works on a project (the person at the screen, each agent) has a name here, and undoes their own changes: the newest change
 * of theirs is moved behind what others did afterwards (`transpose.ts`) and then taken back, and what the others did stays. If somebody has
 * worked on the same place since, it cannot be undone, and the message says who and what. The person whose project it is may also undo in the
 * order in which things happened, whoever did them.
 *
 * What was undone waits to be repeated in a line of its own for everybody, so that one who goes on working does not take the redo of another
 * away. While it waits it is kept up to date with what happens to the project.
 */
import { CommandError } from './errors.ts';
import type { FileContent } from './files.ts';
import { Conflict, moveBehind, rebase, reversed, type Step } from './transpose.ts';

export interface Entry {
  /** Different for every change, and the same when it is undone and repeated. */
  readonly id: number;
  /** Who made it: the id of a session, and what it calls itself. */
  readonly by: string;
  readonly name?: string;
  readonly method: string;
  readonly summary: string;
  readonly steps: readonly Step[];
  /** Characters of the steps, for the limit. */
  readonly chars: number;
}

export interface HistoryLimits {
  entries: number;
  chars: number;
}

/** What an undo or a redo would do. Nothing has happened until it is given to `done`. */
export interface Plan {
  readonly steps: readonly Step[];
  readonly entries: readonly Entry[];
  /** @internal */
  readonly done: readonly Entry[];
  /** @internal */
  readonly waiting: readonly Entry[];
}

/** Who made a change, for messages: what the session calls itself, with the id that nobody can choose. */
export const nameOf = (e: { by: string; name?: string }): string => (e.name !== undefined && e.name !== e.by ? `${e.name} (${e.by})` : e.by);

/** Lines of redo that are kept: one for everybody who has undone something. Sessions are few, but they come and go. */
const LINES = 16;
/** How much moving one undo may take: steps of the change times steps that came after it. */
const MOST_MOVES = 2_000_000;

/** Bytes of a picture that count as one character: they are held once, by the project or by the history, and never copied. */
const BYTES_PER_CHAR = 16;
const weightOf = (content: FileContent | null): number =>
  content === null ? 0 : typeof content === 'string' ? content.length : Math.ceil(content.length / BYTES_PER_CHAR);

const charsOf = (steps: readonly Step[]): number =>
  steps.reduce((n, s) => {
    for (const op of [s.do, s.undo])
      n += 40 + op.path.length + (op.op === 'remove' ? 0 : op.op === 'file' ? weightOf(op.content) : JSON.stringify(op.value).length);
    return n;
  }, 0);

/** Where the last change of one is, or -1. */
function lastOf(entries: readonly Entry[], by: string): number {
  let i = entries.length - 1;
  while (i >= 0 && (entries[i] as Entry).by !== by) i--;
  return i;
}

export class History {
  /** What is in the project now and can still be undone, oldest first. */
  private entries: Entry[] = [];
  /** What each has undone, the one that a redo repeats last. */
  private readonly lines = new Map<string, Entry[]>();
  private chars = 0;
  private lastId = 0;
  /** The changes that were in the project when it was saved, or nothing if those cannot be told any more. */
  private saved: number[] | undefined = [];
  private readonly limits: HistoryLimits;

  constructor(limits: HistoryLimits) {
    this.limits = limits;
  }

  /** Starts again, with a project as it was read. */
  clear(): void {
    this.entries = [];
    this.lines.clear();
    this.chars = 0;
    this.saved = [];
  }

  markSaved(): void {
    this.saved = this.entries.map((e) => e.id);
  }

  /** Whether the project is as it was saved. */
  get asSaved(): boolean {
    const { saved, entries } = this;
    return saved !== undefined && saved.length === entries.length && saved.every((id, i) => id === (entries[i] as Entry).id);
  }

  /** How many changes can be undone: those of one, or everybody's. */
  depth(by?: string): number {
    return by === undefined ? this.entries.length : this.entries.filter((e) => e.by === by).length;
  }

  /** The change that the next undo takes back. */
  next(by?: string): Entry | undefined {
    return by === undefined ? this.entries.at(-1) : this.entries[lastOf(this.entries, by)];
  }

  /** What `by` can repeat. */
  waitingFor(by: string): readonly Entry[] {
    return this.lines.get(by) ?? [];
  }

  /** A new change. It ends the redo of the one who made it; the others keep theirs, but for what this change has made impossible. */
  add(change: { by: string; name?: string; method: string; summary: string; steps: readonly Step[] }): void {
    this.dropLine(change.by);
    this.follow(change.by, change.steps);
    const entry: Entry = { ...change, id: ++this.lastId, chars: charsOf(change.steps) };
    this.entries.push(entry);
    this.chars += entry.chars;
    this.trim();
  }

  /** Works out how to undo the last `steps` changes: of `own`, or of everybody when that is left out. */
  planUndo(steps: number, own?: string): Plan {
    let entries = this.entries;
    const out: Step[] = [];
    const taken: Entry[] = [];
    for (let n = 0; n < steps; n++) {
      const index = own === undefined ? entries.length - 1 : lastOf(entries, own);
      if (index < 0) break;
      const entry = entries[index] as Entry;
      const later: Entry[] = [];
      let moving = entry.steps;
      this.affordable(entry, entries.slice(index + 1));
      for (const f of entries.slice(index + 1)) {
        try {
          const r = moveBehind(moving, f.steps);
          moving = r.moved;
          later.push({ ...f, steps: r.before });
        } catch (e) {
          if (e instanceof Conflict) throw this.inTheWay(entry, f, 'undone');
          throw e;
        }
      }
      entries = [...entries.slice(0, index), ...later];
      out.push(...reversed(moving));
      taken.push({ ...entry, steps: moving });
    }
    return { steps: out, entries: taken, done: entries, waiting: taken };
  }

  /** Works out how to repeat what `by` has undone last. */
  planRedo(steps: number, by: string): Plan {
    const line = this.waitingFor(by);
    const n = Math.min(steps, line.length);
    const taken = line.slice(line.length - n).reverse();
    return { steps: taken.flatMap((e) => e.steps), entries: taken, done: [...this.entries, ...taken], waiting: line.slice(0, line.length - n) };
  }

  undone(plan: Plan, by: string): void {
    this.entries = [...plan.done];
    this.follow(by, plan.steps);
    const line = [...this.waitingFor(by), ...plan.waiting];
    this.dropLine(by, false);
    this.lines.set(by, line);
    if (this.lines.size > LINES) this.dropLine(this.lines.keys().next().value as string);
  }

  redone(plan: Plan, by: string): void {
    this.entries = [...plan.done];
    this.follow(by, plan.steps);
    if (plan.waiting.length > 0) this.lines.set(by, [...plan.waiting]);
    else this.lines.delete(by);
  }

  /** Brings what the others have waiting up to date with what `by` has just done. What met with it cannot be repeated any more, nor what was to come after it. */
  private follow(by: string, steps: readonly Step[]): void {
    for (const [who, line] of this.lines) {
      if (who === by) continue;
      const next: Entry[] = [];
      let done = steps;
      for (const e of [...line].reverse()) {
        try {
          if (e.steps.length * done.length > MOST_MOVES) break;
          const r = rebase(e.steps, done);
          next.unshift({ ...e, steps: r.waiting });
          done = r.done;
        } catch (error) {
          if (error instanceof Conflict) break;
          throw error;
        }
      }
      for (const e of line.slice(0, line.length - next.length)) this.chars -= e.chars;
      if (next.length > 0) this.lines.set(who, next);
      else this.lines.delete(who);
    }
  }

  private dropLine(by: string, forGood = true): void {
    if (forGood) for (const e of this.waitingFor(by)) this.chars -= e.chars;
    this.lines.delete(by);
  }

  private affordable(entry: Entry, later: readonly Entry[]): void {
    const steps = later.reduce((n, f) => n + f.steps.length, 0);
    if (entry.steps.length * steps > MOST_MOVES)
      throw new CommandError('LIMIT_EXCEEDED', `"${entry.summary}" cannot be undone any more: too much was changed after it; change it back with a command`);
  }

  private inTheWay(entry: Entry, later: Entry, what: string): CommandError {
    return new CommandError(
      'INVALID_STATE',
      `"${entry.summary}" cannot be ${what}: ${nameOf(later)} worked on the same place afterwards ("${later.summary}"), and that would be lost; change it back with a command instead`,
      { change: entry.summary, laterBy: nameOf(later), later: later.summary },
    );
  }

  /** Keeps to the limits. The oldest changes go first, and what waits for a redo only when there is nothing else. */
  private trim(): void {
    let dropped = 0;
    while (this.entries.length - dropped > 1 && (this.entries.length - dropped > this.limits.entries || this.chars > this.limits.chars)) {
      this.chars -= (this.entries[dropped] as Entry).chars;
      dropped++;
    }
    if (dropped > 0) {
      const gone = this.entries.splice(0, dropped);
      // The saved project had them too, if it is one of those that can still be told from here.
      if (this.saved) this.saved = gone.every((e, i) => e.id === this.saved?.[i]) ? this.saved.slice(gone.length) : undefined;
    }
    while (this.chars > this.limits.chars && this.lines.size > 0) this.dropLine(this.lines.keys().next().value as string);
  }
}

/** Where changes were made, for people: pointers cut to four parts, at most ten. */
export function touchedBy(steps: readonly Step[]): string[] {
  const seen = new Set<string>();
  for (const { do: op } of steps) {
    seen.add(op.op === 'file' ? op.path : `/${op.path.split('/').slice(1, 5).join('/')}`);
    if (seen.size >= 10) break;
  }
  return [...seen];
}
