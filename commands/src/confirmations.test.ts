import assert from 'node:assert/strict';
import { test } from 'node:test';
import { approvalText, Confirmations, SUMMARY_MAX } from './confirmations.ts';

const make = () => new Confirmations({ now: () => 1000 });

test('a short request is shown word for word', () => {
  assert.equal(approvalText(['delete scene "a" with 3 entities']), 'delete scene "a" with 3 entities');
  assert.equal(approvalText(['one', 'two']), 'one; two');
});

test('a request that is too long keeps a part of every reason and says how much it left out', () => {
  const names = [...Array(5)].map((_, i) => `scripts/${'a'.repeat(114)}-${i}.ts`).join(', ');
  const text = approvalText([
    `delete 5 files from the folder that this project no longer has: ${names}`,
    'replace what the folder holds with a project that loses content: removes 40 entities ("Work 0", "Work 1", "Work 2", …) from scene "main" (41 → 1)',
  ]);
  assert.ok(text.length <= SUMMARY_MAX, `${text.length}`);
  assert.match(text, /^2 things to approve/);
  assert.match(text, /delete 5 files/);
  assert.match(text, /loses content: removes 40 entities .* from scene "main" \(41 → 1\)/);
  assert.match(text, /\[\d+ more characters\]/);
});

test('one long reason ends with how much is missing', () => {
  const text = approvalText(['x'.repeat(5000)]);
  assert.equal(text.length <= SUMMARY_MAX, true);
  const m = /^(x+)… \[(\d+) more characters\]$/.exec(text);
  assert.ok(m, text.slice(-60));
  assert.equal((m[1] as string).length + Number(m[2]), 5000);
});

test('more reasons than fit are counted first and at the end', () => {
  const text = approvalText([...Array(200)].map((_, i) => `delete scene "level-${i}" with ${i} entities`));
  assert.ok(text.length <= SUMMARY_MAX);
  assert.match(text, /^200 things to approve: delete scene "level-0"/);
  const shown = (text.match(/delete scene/g) ?? []).length;
  assert.match(text, new RegExp(`and ${200 - shown} more that do not fit here$`));
});

test('an approval holds for the whole text, also for the part that was not shown', () => {
  const c = make();
  const long = (end: string) => [`${'x'.repeat(5000)}${end}`];
  const a = c.request('project.save', 'k', long('a'), 's');
  assert.equal(c.request('project.save', 'k', long('a'), 's').id, a.id, 'the same call finds its own request');
  assert.notEqual(c.request('project.save', 'k', long('b'), 's').id, a.id, 'another end is another request');
  c.decide(a.id, true);
  assert.equal(c.consume(a.id, 'project.save', 'k', 's', long('b')), 'changed since it was approved');
  assert.equal(c.consume(a.id, 'project.save', 'k', 's', long('a')), 'ok');
});

test('parameters that are cut say so', () => {
  const p = make().request('m', 'k', ['x'], 's', 'y'.repeat(1000));
  assert.match(p.params, /^y+… \[\d+ more characters\]$/);
});
