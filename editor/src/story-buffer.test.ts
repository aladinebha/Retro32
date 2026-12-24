import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Drafts, dropDrafts } from './drafts.ts';
import { StoryBuffer } from './story-buffer.ts';
import { memoryLibrary, newHost } from './test-kit.ts';

/** The browser's storage, or one that is full. */
class Keep {
  readonly all = new Map<string, string>();
  full = false;
  getItem(key: string): string | null {
    return this.all.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    if (this.full) throw new Error('full');
    this.all.set(key, value);
  }
  removeItem(key: string): void {
    this.all.delete(key);
  }
}

const TEXT = 'Mia: Hi.\n- Tea -> tea\n\n== tea\nMia: Here.\n';

async function kit(options: { keep?: Keep } = {}) {
  const keep = options.keep ?? new Keep();
  const { host } = await newHost(memoryLibrary());
  await host.call('project.create', { id: 'tale', name: 'Tale', kind: '2d' });
  await host.call('dialogue.write', { id: 'intro', text: TEXT });
  await host.call('dialogue.write', { id: 'other', text: 'Nobody is here.\n' });
  const buffer = new StoryBuffer(host, { debounceMs: 1, drafts: new Drafts('p1', keep) });
  const texts = async (id: string): Promise<unknown> => (await host.call('dialogue.read', { id })).text;
  const settled = async (): Promise<void> => {
    for (let i = 0; i < 100 && (buffer.state.get().checking || buffer.state.get().saving); i++) await new Promise((r) => setTimeout(r, 2));
  };
  return { host, buffer, keep, texts, settled };
}

test('a dialogue is shown as text, and typing goes into the project as it is typed', async () => {
  const { host, buffer, texts, settled } = await kit();
  assert.equal(await buffer.open('nowhere'), false);
  assert.equal(await buffer.open('intro'), true);
  assert.equal(buffer.state.get().text, `== start\n${TEXT}`);
  await settled();
  assert.deepEqual(buffer.state.get().problems, []);

  // A passage that is not written yet is added; the text on the screen stays as it was typed.
  const typed = 'Mia:Hi.\n- Tea -> tea\n- Cake -> cake\n== tea\nMia: Here.';
  buffer.type(typed);
  assert.equal(buffer.pending, true);
  await buffer.flush();
  const s = buffer.state.get();
  assert.deepEqual([s.text, s.dirty, s.refused, buffer.pending], [typed, false, false, false]);
  assert.deepEqual(
    s.problems.map((p) => [p.line, p.severity, p.message]),
    [[3, 'warning', 'the passage "cake" is not written yet: start it with == cake']],
  );
  assert.equal(await texts('intro'), '== start\nMia: Hi.\n- Tea -> tea\n- Cake -> cake\n\n== tea\nMia: Here.\n\n== cake\n# to be written\n');

  // Something else in the project changes: the text stays. The name changes: it is in the text.
  await host.call('scene.create', { id: 'next', name: 'Next' });
  assert.equal(buffer.state.get().text, typed);
  await host.call('dialogue.setCharacter', { id: 'mia', name: 'Maya' });
  assert.match(buffer.state.get().text, /^== start\nMaya: Hi\./);
  await host.call('history.undo', {});
  await host.call('history.undo', {});
  await host.call('history.undo', {});
  assert.equal(buffer.state.get().text, `== start\n${TEXT}`, 'undone');
});

test('a text with a mistake stays outside the project, is kept as a draft, and goes in when it is right', async () => {
  const { buffer, keep, texts, settled, host } = await kit();
  await buffer.open('intro');
  await settled();
  const wrong = 'Mia: Hi.\n[background gardn]\n[show mia]\n';
  buffer.type(wrong);
  await buffer.flush();
  let s = buffer.state.get();
  assert.deepEqual([s.dirty, s.refused, s.error], [true, true, undefined]);
  assert.deepEqual(
    s.problems.map((p) => [p.line, p.severity, p.about, p.message]),
    [[2, undefined, 'picture', 'there is no picture "gardn": bring it in first']],
  );
  assert.equal(await texts('intro'), `== start\n${TEXT}`, 'the project has what it had');
  assert.equal(buffer.pending, false, 'the page may be closed: the draft is kept');
  buffer.type(`${wrong}x`);
  assert.equal(buffer.pending, true, 'until something is typed');
  buffer.type(wrong);
  await buffer.flush();

  // Another dialogue, and back.
  assert.equal(await buffer.open('other'), true);
  assert.equal(buffer.state.get().text, '== start\nNobody is here.\n');
  assert.deepEqual(buffer.drafts.dialogues, ['intro']);
  assert.equal(await buffer.open('intro'), true);
  assert.equal(buffer.state.get().text, wrong);
  await settled();
  assert.equal(buffer.state.get().refused, true);
  assert.equal(await buffer.close(), true);

  // The page is loaded again.
  const again = new StoryBuffer(host, { debounceMs: 1, drafts: new Drafts('p1', keep) });
  await again.open('intro');
  assert.equal(again.state.get().text, wrong);
  assert.deepEqual(await again.drawPictures(), ['gardn', 'mia']);
  s = again.state.get();
  assert.deepEqual([s.dirty, s.refused, s.problems, again.drafts.dialogues, keep.all.size], [false, false, [], [], 0]);
  assert.equal(await texts('intro'), `== start\n${wrong}`);
  assert.deepEqual(await again.drawPictures(), [], 'nothing is missing any more');
  again.dispose();
  buffer.dispose();
});

test('without a place to keep drafts the page says that something is not saved', async () => {
  const keep = new Keep();
  keep.full = true;
  const { buffer } = await kit({ keep });
  await buffer.open('other');
  buffer.type('[show nobody-we-know]\n');
  await buffer.flush();
  assert.equal(buffer.state.get().refused, true);
  assert.equal(buffer.pending, true);
  buffer.type('Fine.\n');
  await buffer.flush();
  assert.equal(buffer.pending, false);
});

test('drafts belong to a project, follow a new name and go with the project', () => {
  const keep = new Keep();
  const a = new Drafts('a', keep);
  a.set('intro', 'one');
  a.rename('intro', 'opening');
  a.rename('nothing', 'else');
  assert.deepEqual([new Drafts('a', keep).get('opening'), new Drafts('b', keep).dialogues], ['one', []]);
  keep.all.set('retro32-drafts/c', '{"x": 3, "y": "text"');
  assert.deepEqual(new Drafts('c', keep).dialogues, []);
  dropDrafts('a', keep);
  assert.deepEqual(new Drafts('a', keep).dialogues, []);
  const nowhere = new Drafts('a', undefined);
  nowhere.set('intro', 'one');
  assert.deepEqual([nowhere.get('intro'), nowhere.safe], ['one', false]);
});

test('a text that names a variable nobody has declared waits as a draft, and goes into the project as soon as it is declared', async () => {
  const { host, buffer, settled, texts } = await kit();
  await buffer.open('intro');
  buffer.type('Mia: Hi.\n[set coins 3]\nMia: You have {coins}.\n');
  await buffer.flush();
  const { refused, problems } = buffer.state.get();
  assert.equal(refused, true);
  assert.deepEqual(
    problems.map((p) => [p.line, p.message, p.variable]),
    [[2, 'the project declares no variable "coins"', { id: 'coins', type: 'int' }]],
  );
  await host.call('variable.set', { id: 'coins', type: 'int' });
  await settled();
  assert.deepEqual([buffer.state.get().refused, buffer.state.get().problems, buffer.pending], [false, [], false]);
  assert.match(String(await texts('intro')), /\{coins\}/);
});
