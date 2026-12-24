/** Fonts and texts through the commands: the built-in letters, letters of one's own, and what happens to them when a sheet is cut again. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { JsonObject } from '@retro32/commands';
import { LETTERS_FONT, type Sheet } from '@retro32/runtime';
import { type Rig, reader, rig } from './command-rig.ts';

const sheetOf = (r: Rig, id: string): Sheet => (r.doc.project.assets as unknown as (Sheet & { id: string })[]).find((a) => a.id === id) as Sheet;

/** Three letters of four by five pixels, an "I" that is one pixel wide, and an empty frame. */
const DRAWN = {
  id: 'mine',
  palette: { '#': '#fff' },
  frames: [
    ['.##.', '#..#', '####', '#..#', '#..#'],
    ['###.', '#..#', '###.', '#..#', '###.'],
    ['#...', '#...', '#...', '#...', '#...'],
    ['....', '....', '....', '....', '....'],
  ],
};

async function game(t: { after(fn: () => void): void }): Promise<Rig> {
  const r = rig(t);
  await r.call('project.create', { id: 'words', name: 'Words', kind: '2d' });
  return r;
}

test('the built-in letters are added with their characters, and a text can use them at once', async (t) => {
  const r = await game(t);
  const builtins = (await r.call('asset.builtins', {}, reader)).builtins as JsonObject[];
  assert.equal(builtins.find((b) => b.source === 'builtin:letters')?.characters, LETTERS_FONT.chars);
  await r.call('asset.add', { id: 'letters', kind: 'atlas', source: 'builtin:letters' });
  assert.deepEqual(sheetOf(r, 'letters').font, { ...LETTERS_FONT });
  await r.call('variable.set', { id: 'name', type: 'text' });
  await r.call('entity.create', { scene: 'main', name: 'Title', components: { Transform2D: {}, Text2D: { atlas: 'letters', text: 'Olá, {name}!' } } });
  const sheet = await r.call('sprite.get', { id: 'letters', limit: 1 }, reader);
  assert.equal(sheet.characters, LETTERS_FONT.chars);
  assert.deepEqual(
    (sheet.usedBy as JsonObject[]).map((u) => [u.scene, u.text]),
    [['main', true]],
  );
  // A grid of one's own is not the built-in one, so nobody knows which characters it shows.
  await r.call('asset.add', { id: 'own-cut', kind: 'atlas', source: 'builtin:letters', grid: { cell: [7, 12], columns: 16, frames: 4 } });
  assert.equal(sheetOf(r, 'own-cut').font, undefined);
});

test('letters that somebody drew become a font: every one is as wide as its drawing', async (t) => {
  const r = await game(t);
  await r.call('sprite.draw', DRAWN);
  const refused = await r.fail('entity.create', { scene: 'main', name: 'Word', components: { Transform2D: {}, Text2D: { atlas: 'mine', text: 'BIBI' } } });
  assert.match(refused.message, /is a sheet without a font: it does not say which characters its frames show/);
  const made = await r.call('sprite.setFont', { id: 'mine', chars: 'ABI ' });
  assert.deepEqual([made.characters, made.widths], [4, [4, 4, 1, 2]]);
  assert.deepEqual(sheetOf(r, 'mine').font, { chars: 'ABI ', widths: [4, 4, 1, 2], spacing: 1 });
  await r.call('entity.create', { scene: 'main', name: 'Word', components: { Transform2D: {}, Text2D: { atlas: 'mine', text: 'BIBI' } } });
  await r.call('sprite.setFont', { id: 'mine', chars: 'AB', widths: [5, 6], spacing: 0, lineHeight: 9 });
  assert.deepEqual(sheetOf(r, 'mine').font, { chars: 'AB', widths: [5, 6], spacing: 0, lineHeight: 9 });
  assert.match(
    (await r.fail('sprite.setFont', { id: 'mine', chars: null })).message,
    /"mine" keeps its letters while a text is written with it: entity \d+ ".*" of scene "main"/,
  );
  await r.call('entity.delete', { scene: 'main', id: ((await r.call('entity.list', { scene: 'main', name: 'Word' })).entities as { id: number }[])[0]?.id });
  await r.call('sprite.setFont', { id: 'mine', chars: null });
  assert.equal(sheetOf(r, 'mine').font, undefined);
});

test('mistakes with a font are refused with a sentence that says what is wrong', async (t) => {
  const r = await game(t);
  await r.call('sprite.draw', DRAWN);
  const cases: [JsonObject, RegExp][] = [
    [{ chars: 'ABCDE' }, /names 5 characters, and "mine" has frames for 4/],
    [{ chars: 'ABA' }, /has "A" twice, and a character is one frame/],
    [{ chars: 'AB', widths: [4] }, /has 1 entries for 2 characters/],
    [{ chars: null, spacing: 2 }, /with `chars` null, leave `spacing` out/],
  ];
  for (const [params, message] of cases) assert.match((await r.fail('sprite.setFont', { id: 'mine', ...params })).message, message);
  await r.call('asset.add', { id: 'floor', kind: 'texture', source: 'builtin:checker' });
  assert.match((await r.fail('sprite.setFont', { id: 'floor', chars: 'A' })).message, /is a texture, not a sprite sheet/);
});

test('when frames move, their characters move with them', async (t) => {
  const r = await game(t);
  await r.call('sprite.draw', DRAWN);
  await r.call('sprite.setFont', { id: 'mine', chars: 'ABI' });
  const rect = (i: number): number[] => [i * 4, 0, 4, 5];
  await r.call('sprite.slice', { id: 'mine', rects: [rect(2), rect(0), rect(1), rect(3)], was: [2, 0, 1, 3] });
  assert.deepEqual(sheetOf(r, 'mine').font, { chars: 'IAB', widths: [1, 4, 4], spacing: 1 });
  await r.call('sprite.slice', { id: 'mine', rects: [rect(2), rect(1)], was: [0, 2] });
  assert.deepEqual(sheetOf(r, 'mine').font, { chars: 'IB', widths: [1, 4], spacing: 1 });
  const between = await r.fail('sprite.slice', { id: 'mine', rects: [rect(2), rect(3), rect(1)], was: [0, null, 1] });
  assert.match(between.message, /"mine" is a font, and frame 1 would stand between its letters without a character: put it behind them/);
  const none = await r.fail('sprite.slice', { id: 'mine', rects: [rect(3)], was: [null] });
  assert.match(none.message, /would have no letters left: take its font away first/);
  // A cut that is smaller than the font is a project that is not valid.
  assert.match((await r.fail('sprite.slice', { id: 'mine', cell: [16, 5] })).message, /names 2 characters, but the sheet has frames for 1/);
});
