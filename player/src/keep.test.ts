import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Keep, type KeepTrouble, type Store } from './keep.ts';

class Box implements Store {
  readonly all = new Map<string, string>();
  room = Number.POSITIVE_INFINITY;
  writes = 0;
  getItem = (k: string): string | null => this.all.get(k) ?? null;
  setItem = (k: string, v: string): void => {
    this.writes++;
    if (v.length > this.room) throw new DOMException('no room', 'QuotaExceededError');
    this.all.set(k, v);
  };
  removeItem = (k: string): void => void this.all.delete(k);
}

test('a game keeps its record under its own key and touches nothing else', () => {
  const box = new Box();
  box.setItem('other game', 'precious');
  const keep = new Keep('abc', () => box);
  assert.equal(keep.record, undefined);
  keep.keep('one');
  keep.flush();
  assert.deepEqual(
    [...box.all],
    [
      ['other game', 'precious'],
      ['retro32/abc/record', 'one'],
    ],
  );
  assert.equal(new Keep('abc', () => box).record, 'one');
  assert.equal(new Keep('abd', () => box).record, undefined);
});

test('that a game was finished is kept beside what it saved', () => {
  const box = new Box();
  const keep = new Keep('abc', () => box);
  assert.equal(keep.finished, false);
  keep.finish();
  assert.deepEqual([...box.all], [['retro32/abc/finished', 'yes']]);
  assert.deepEqual([new Keep('abc', () => box).finished, new Keep('abd', () => box).finished], [true, false]);
});

test('many saves in a moment are few writes, and the newest is kept', () => {
  const box = new Box();
  const keep = new Keep('abc', () => box);
  const before = box.writes;
  for (let i = 0; i < 100; i++) keep.keep(`${i}`);
  assert.equal(box.writes - before, 1);
  keep.flush();
  keep.flush();
  assert.equal(box.getItem('retro32/abc/record'), '99');
  assert.equal(box.writes - before, 2);
});

test('a browser that keeps nothing is noticed at once, and the record stays for as long as the page', () => {
  const refuse = (): Store => {
    throw new DOMException('no', 'SecurityError');
  };
  const forgets: Store = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
  for (const storage of [refuse, () => forgets]) {
    const keep = new Keep('abc', storage);
    assert.equal(keep.trouble, 'refused');
    keep.keep('one');
    keep.flush();
    assert.equal(keep.record, 'one');
  }
});

test('no room left is said once, and what was kept earlier is still there', () => {
  const box = new Box();
  box.setItem('retro32/abc/record', 'old');
  const said: KeepTrouble[] = [];
  const keep = new Keep(
    'abc',
    () => box,
    (t) => said.push(t),
  );
  box.room = 3;
  keep.keep('much too long');
  keep.flush();
  keep.keep('much too long again');
  keep.flush();
  assert.deepEqual(said, ['full']);
  assert.equal(box.getItem('retro32/abc/record'), 'old');
  box.room = 0;
  const later = new Keep('abc', () => box);
  assert.deepEqual([later.trouble, later.record], ['full', 'old']);
});

test('wishes come back, and nonsense in their place is left out', () => {
  const box = new Box();
  new Keep('abc', () => box).setWishes({ volume: 0.5, levels: { Music: 0 } });
  assert.deepEqual(new Keep('abc', () => box).wishes, { volume: 0.5, levels: { Music: 0 } });
  new Keep('abc', () => box).setWishes({ card: 'strong' });
  assert.deepEqual(new Keep('abc', () => box).wishes, { volume: 0.5, levels: { Music: 0 }, card: 'strong' });
  for (const text of ['{', 'null', '7', '{"card":"best","volume":9,"levels":{"Music":"loud"}}']) {
    box.setItem('retro32/abc/wishes', text);
    const { volume, levels, card } = new Keep('abc', () => box).wishes;
    assert.deepEqual([volume, levels ?? {}, card], [undefined, {}, undefined]);
  }
});

test('the picture that somebody chose comes back, also the one that fits by itself', () => {
  const box = new Box();
  for (const picture of ['low', 'fitting', 'top'] as const) {
    new Keep('abc', () => box).setWishes({ picture });
    assert.equal(new Keep('abc', () => box).wishes.picture, picture);
  }
  box.setItem('retro32/abc/wishes', '{"picture":"ultra"}');
  assert.equal(new Keep('abc', () => box).wishes.picture, undefined);
});
