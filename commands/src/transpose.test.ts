/** Changes that are moved past each other have to come to the same thing. The checks apply them in both orders, on projects made up at random. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Document, type Op } from './document.ts';
import { clone, type Json, type JsonObject, type RJson, type RObject } from './json.ts';
import { Conflict, moveBehind, rebase, reversed, type Step } from './transpose.ts';

const INFO = { method: 'x', summary: 'x' };
const docOf = (project: RJson): Document => {
  const doc = new Document({ now: () => 0, rules: { validate: () => [] } });
  doc.load(clone(project) as JsonObject, new Map(), INFO);
  return doc;
};

/** The project after these steps. The values to take back are checked too: a step that finds something else in its place was moved wrongly. */
function after(project: RJson, ...changes: (readonly Step[])[]): RJson {
  const doc = docOf(project);
  const tx = doc.begin();
  for (const steps of changes)
    for (const s of steps) {
      const before = tx.steps.length;
      if (s.do.op === 'insert') tx.insert(s.do.path, s.do.value);
      else if (s.do.op === 'remove') tx.remove(s.do.path);
      else if (s.do.op === 'set') tx.set(s.do.path, s.do.value);
      const made = tx.steps[before];
      if (made) assert.deepEqual({ ...made.undo, before: undefined }, { ...s.undo, before: undefined }, `${s.do.op} ${s.do.path} takes back something else`);
    }
  return clone(tx.project);
}

let seed = 1;
const random = (n: number): number => {
  seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff;
  return (seed >> 8) % n;
};

const start = (): JsonObject => ({
  list: [
    { id: 1, tags: ['a', 'b'], pos: { x: 1, y: 2 } },
    { id: 2, tags: [], pos: { x: 3, y: 4 } },
    { id: 3, tags: ['c'], pos: { x: 5, y: 6 } },
  ],
  more: { a: 1, b: { c: [1, 2, 3], d: { e: 0 } } },
});

let made = 0;
/** One to three steps that make sense in this project. */
function change(project: RJson, steps = 1 + random(3)): { steps: Step[]; project: RJson } {
  const doc = docOf(project);
  const tx = doc.begin();
  const places = (v: RJson, path: string): { path: string; list: boolean }[] => {
    if (v === null || typeof v !== 'object') return [];
    const list = Array.isArray(v);
    return [{ path, list }, ...Object.entries(v as RObject).flatMap(([k, x]) => places(x, `${path}/${k}`))];
  };
  for (let i = 0; i < steps; i++) {
    const all = places(tx.project, '');
    const at = all[random(all.length)] as { path: string; list: boolean };
    const keys = Object.keys(tx.get(at.path) as RObject);
    const value: Json = [++made, { id: ++made, tags: ['n'] }, [++made, ++made]][random(3)] as Json;
    const key = keys[random(Math.max(1, keys.length))];
    const what = random(3);
    if (at.list && (what === 0 || key === undefined)) tx.insert(`${at.path}/${random(keys.length + 1)}`, value);
    else if (key === undefined || (!at.list && what === 0)) tx.set(`${at.path}/n${random(4)}`, value);
    else if (what === 1 && at.path !== '') tx.remove(`${at.path}/${key}`);
    else tx.set(`${at.path}/${key}`, value);
  }
  return { steps: [...tx.steps], project: clone(tx.project) };
}

test('a change that is moved behind later ones gives the same project, and can then be taken back alone', () => {
  let moved = 0;
  let met = 0;
  for (let i = 0; i < 4000; i++) {
    const p0 = start();
    const e = change(p0);
    const f = change(e.project);
    try {
      const r = moveBehind(e.steps, f.steps);
      const without = after(p0, r.before);
      assert.deepEqual(after(p0, r.before, r.moved), f.project, 'both orders come to the same');
      assert.deepEqual(after(f.project, reversed(r.moved)), without, 'taking it back leaves the later change as if it were the only one');
      moved++;
    } catch (error) {
      if (!(error instanceof Conflict)) throw error;
      met++;
    }
  }
  assert.ok(moved > 1500 && met > 500, `moved ${moved}, met ${met}`);
});

test('two changes to the same project come to the same whichever is first, unless they meet', () => {
  let fine = 0;
  let met = 0;
  for (let i = 0; i < 4000; i++) {
    const p0 = start();
    const waiting = change(p0);
    const done = change(p0);
    try {
      const r = rebase(waiting.steps, done.steps);
      assert.deepEqual(after(done.project, r.waiting), after(waiting.project, r.done));
      fine++;
    } catch (error) {
      if (!(error instanceof Conflict)) throw error;
      met++;
    }
  }
  assert.ok(fine > 1500 && met > 500, `fine ${fine}, met ${met}`);
});

test('what meets and what does not', () => {
  const step = (d: Op, undo: Partial<Op> = {}): Step => ({ do: d, undo: { op: 'set', path: d.path, value: 0, ...undo } as Op });
  const set = (path: string) => step({ op: 'set', path, value: 1 });
  const put = (path: string) => step({ op: 'insert', path, value: 1 }, { op: 'remove' });
  const take = (path: string) => step({ op: 'remove', path }, { op: 'insert' });
  const file = (path: string) => step({ op: 'file', path, content: 'a' }, { op: 'file', content: 'b' } as Partial<Op>);
  const moved = (e: Step, f: Step): string => {
    try {
      const r = moveBehind([e], [f]);
      return `${r.before[0]?.do.path} ${r.moved[0]?.do.path}`;
    } catch (error) {
      if (error instanceof Conflict) return 'meet';
      throw error;
    }
  };
  assert.equal(moved(set('/a/1/x'), set('/a/1/y')), '/a/1/y /a/1/x');
  assert.equal(moved(set('/a/1/x'), set('/a/1/x')), 'meet');
  assert.equal(moved(set('/a/1/x'), set('/a/1')), 'meet', 'the later change replaced the whole');
  assert.equal(moved(set('/a/1'), set('/a/1/x')), 'meet', 'the later change was made inside');
  assert.equal(moved(set('/a/1/x'), put('/a/0')), '/a/0 /a/2/x', 'it went up by one');
  assert.equal(moved(set('/a/1/x'), take('/a/0')), '/a/0 /a/0/x');
  assert.equal(moved(set('/a/1/x'), take('/a/1')), 'meet', 'the thing is gone');
  assert.equal(moved(put('/a/1'), set('/a/1/x')), 'meet', 'work on the new thing would be lost');
  assert.equal(moved(put('/a/1'), set('/a/2/x')), '/a/1/x /a/1');
  assert.equal(moved(take('/a/1'), set('/a/1/x')), '/a/2/x /a/1');
  assert.equal(moved(put('/a/1'), put('/a/2')), '/a/1 /a/1');
  assert.equal(moved(put('/a/1'), put('/a/1')), '/a/1 /a/2');
  assert.equal(moved(set('/a'), put('/a/1')), 'meet');
  assert.equal(moved(set('/a/10/x'), take('/a/9')), '/a/9 /a/9/x', 'numbers, not letters');
  assert.equal(moved(set('/a~1b/x'), put('/a~1b/y')), '/a~1b/y /a~1b/x');
  assert.equal(moved(file('scripts/a.ts'), file('scripts/a.ts')), 'meet');
  assert.equal(moved(file('scripts/a.ts'), file('scripts/b.ts')), 'scripts/b.ts scripts/a.ts');
  assert.equal(moved(file('scripts/a.ts'), set('/a')), '/a scripts/a.ts');
});
