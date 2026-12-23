import assert from 'node:assert/strict';
import test from 'node:test';
import { type JsonObject, makeSession } from '@retro32/commands';
import { CallError, type EditorHost } from './host.ts';
import type { MemoryBackend } from './storage/backend.ts';
import { memoryLibrary, newHost, openHost } from './test-kit.ts';

const sleep = (ms: number) => new Promise((ok) => setTimeout(ok, ms));

/** Waits for something instead of for a time: a busy computer needs longer than a quiet one. */
async function until(holds: () => boolean, what: string): Promise<void> {
  for (let i = 0; !holds(); i++) {
    if (i > 1000) throw new Error(`in ten seconds there was ${what}`);
    await sleep(10);
  }
}

/** The questions of a save, once there is one. */
async function question(host: EditorHost) {
  await until(() => host.state.get().approvals.length > 0, 'no question');
  return host.state.get().approvals;
}

const saved = (host: EditorHost) => until(() => !host.state.get().dirty && !host.state.get().saving, 'no save');

test('a created project is saved, listed in the library, and opens again in a new host', async () => {
  const library = memoryLibrary();
  const { host, entry } = await newHost(library, { name: 'Coin Dash' });
  await host.call('project.create', { id: 'coin-dash', name: 'Coin Dash', kind: '2d' });
  assert.equal(host.state.get().open, true);
  await host.save();
  assert.equal(host.state.get().dirty, false);
  assert.ok(host.state.get().savedAt !== undefined);
  const listed = await library.list();
  assert.equal(listed.length, 1);
  assert.equal(listed[0]?.name, 'Coin Dash');
  assert.ok((listed[0]?.bytes ?? 0) > 100);

  const again = openHost(library, entry);
  const opened = await again.call('project.open');
  assert.equal(opened.id, 'coin-dash');
  assert.equal(opened.valid, true);
  assert.deepEqual(JSON.parse(JSON.stringify(again.project)), JSON.parse(JSON.stringify(host.project)));
});

test('every change goes through the command layer and is on the log; undo and redo are commands too', async () => {
  const library = memoryLibrary();
  const { host } = await newHost(library);
  await host.call('project.create', { id: 'log-test', name: 'Log test', kind: '2d' });
  const r0 = host.doc.revision;
  const made = await host.call('entity.create', { scene: 'main', name: 'Player', components: { Transform2D: { position: [10, 20] } } });
  assert.ok(typeof made.id === 'number');
  assert.equal(host.doc.revision, r0 + 1);
  assert.equal(host.state.get().undoLabel !== undefined, true);
  const before = JSON.stringify(host.project);
  await host.call('component.set', { scene: 'main', entity: made.id as number, name: 'Transform2D', value: { position: [50, 60] } });
  assert.notEqual(JSON.stringify(host.project), before);
  await host.call('history.undo');
  assert.equal(JSON.stringify(host.project), before);
  await host.call('history.redo');
  assert.notEqual(JSON.stringify(host.project), before);
  const methods = host.log.map((l) => l.method);
  assert.deepEqual(methods, ['project.create', 'entity.create', 'component.set', 'history.undo', 'history.redo']);
  assert.ok(host.log.every((l) => l.ok));
});

test('autosave saves after a quiet moment, and shows the project as saved', async () => {
  const library = memoryLibrary();
  const { host } = await newHost(library, { autosaveMs: 20 });
  await host.call('project.create', { id: 'auto-test', name: 'Auto', kind: '2d' });
  await host.save();
  await host.call('entity.create', { scene: 'main', name: 'One' });
  assert.equal(host.state.get().dirty, true);
  await saved(host);
  assert.equal(host.state.get().saveError, undefined);
  host.dispose();
});

/** A command that does not come from the person at the screen. */
const byAnother = (host: EditorHost, method: string, params: JsonObject): Promise<JsonObject> =>
  host.dispatcher.execute(method, params, makeSession('somebody-else', ['read', 'edit'], { label: 'agent' }));

test('what the person deletes is saved without a question, and Undo after the save brings it back', async () => {
  const library = memoryLibrary();
  const { host, entry } = await newHost(library, { autosaveMs: 15 });
  await host.call('project.create', { id: 'own-loss', name: 'Own loss', kind: '2d' });
  const e = await host.call('entity.create', { scene: 'main', name: 'Gone soon' });
  await host.call('script.write', { path: 'scripts/gone.ts', source: `// ${'x'.repeat(200)}\n` });
  await host.save();
  await host.call('entity.delete', { scene: 'main', id: e.id as number });
  await host.call('script.delete', { path: 'scripts/gone.ts' });
  await saved(host);
  assert.deepEqual([host.state.get().approvals.length, host.state.get().dirty, host.state.get().saveError], [0, false, undefined]);
  const names = async (): Promise<string[]> => {
    const stored = openHost(library, entry);
    await stored.call('project.open');
    return [...(stored.project.scenes as { entities: { name: string }[] }[]).flatMap((s) => s.entities.map((x) => x.name)), ...stored.files.keys()];
  };
  assert.deepEqual((await names()).includes('Gone soon') || (await names()).includes('scripts/gone.ts'), false);
  await host.call('history.undo', { steps: 2 });
  await saved(host);
  assert.deepEqual([(await names()).includes('Gone soon'), (await names()).includes('scripts/gone.ts')], [true, true]);
  host.dispose();
});

test('a save that loses what somebody else took out asks the person; saying no keeps the changes unsaved, saying yes saves', async () => {
  const library = memoryLibrary();
  const { host, entry } = await newHost(library);
  await host.call('project.create', { id: 'loss-test', name: 'Loss', kind: '2d' });
  const a = await host.call('entity.create', { scene: 'main', name: 'Sentinel' });
  await host.save();
  await byAnother(host, 'entity.delete', { scene: 'main', id: a.id as number });
  // What the person does in between does not make the other change their own.
  await host.call('entity.create', { scene: 'main', name: 'Mine' });
  assert.equal(host.state.get().dirty, true);

  const refused = host.save();
  const asked = await question(host);
  assert.equal(asked.length, 1);
  assert.equal(asked[0]?.method, 'project.save');
  assert.match(asked[0]?.summary ?? '', /removes 1 entity \(.*Sentinel.*\) from scene "main"/);
  assert.equal(asked[0]?.origin, 'action');
  host.answer(asked[0]?.id as string, false);
  await assert.rejects(refused, (e: unknown) => e instanceof CallError && e.code === 'CONFIRMATION_REQUIRED' && e.data?.declined === true);
  assert.equal(host.state.get().dirty, true);
  assert.match(host.state.get().saveError ?? '', /needs your approval/);
  // nothing was written
  const stored = openHost(library, entry);
  await stored.call('project.open');
  assert.equal(stored.project.scenes && (stored.project.scenes as { entities: unknown[] }[])[0]?.entities.length, 2);

  const accepted = host.save();
  host.answer((await question(host))[0]?.id as string, true);
  await accepted;
  assert.equal(host.state.get().dirty, false);
  assert.equal(host.state.get().saveError, undefined);
  // Once that is stored, the person's own changes are their own again.
  const mine = (host.project.scenes as unknown as { entities: { id: number; name: string }[] }[])[0]?.entities.find((x) => x.name === 'Mine');
  await host.call('entity.delete', { scene: 'main', id: mine?.id as number });
  await host.save();
  assert.equal(host.state.get().dirty, false);
});

test('autosave never approves a save: the request waits, marked as coming from autosave', async () => {
  const library = memoryLibrary();
  const { host } = await newHost(library, { autosaveMs: 15 });
  await host.call('project.create', { id: 'auto-loss', name: 'Auto loss', kind: '2d' });
  const e = await host.call('entity.create', { scene: 'main', name: 'Gone soon' });
  await host.save();
  await byAnother(host, 'entity.delete', { scene: 'main', id: e.id as number });
  await host.call('entity.create', { scene: 'main', name: 'Mine' });
  const waiting = await question(host);
  assert.equal(waiting.length, 1);
  assert.equal(waiting[0]?.origin, 'autosave');
  assert.equal(host.state.get().dirty, true);
  host.answer(waiting[0]?.id as string, true);
  await saved(host);
  host.dispose();
});

test('a storage failure leaves the project unsaved, says why, and the next save works', async () => {
  const library = memoryLibrary();
  const { host, entry } = await newHost(library);
  await host.call('project.create', { id: 'fail-test', name: 'Fail', kind: '2d' });
  await host.save();
  await host.call('entity.create', { scene: 'main', name: 'More' });
  (library.backend(entry.id) as MemoryBackend).failNextCommit = 'the disk is full';
  await assert.rejects(host.save(), /disk is full/);
  assert.equal(host.state.get().dirty, true);
  assert.match(host.state.get().saveError ?? '', /disk is full/);
  await host.save();
  assert.equal(host.state.get().dirty, false);
  assert.equal(host.state.get().saveError, undefined);
});

test('a project changed in storage by someone else asks before it is overwritten', async () => {
  const library = memoryLibrary();
  const { host, entry } = await newHost(library);
  await host.call('project.create', { id: 'two-tabs', name: 'Two tabs', kind: '2d' });
  await host.save();
  // another tab saves a different version
  const other = openHost(library, entry);
  await other.call('project.open');
  await other.call('entity.create', { scene: 'main', name: 'From the other tab' });
  await other.save();
  await host.call('entity.create', { scene: 'main', name: 'From this tab' });
  const saving = host.save();
  const asked = await question(host);
  assert.equal(asked.length, 1);
  assert.match(asked[0]?.summary ?? '', /overwrite changes made in this browser's storage since this project was opened or last saved/);
  host.answer(asked[0]?.id as string, false);
  await assert.rejects(saving);
});

test('a project that someone else removed is not put back without asking', async () => {
  const library = memoryLibrary();
  const { host, entry } = await newHost(library);
  await host.call('project.create', { id: 'removed', name: 'Removed', kind: '2d' });
  await host.save();
  // another tab removes the project: its files and its place in the library
  const files = library.backend(entry.id) as MemoryBackend;
  const stored = () => files.files;
  await library.remove(entry.id);
  files.files = undefined;
  assert.equal((await library.list()).length, 0);

  await host.call('entity.create', { scene: 'main', name: 'Typed after the removal' });
  const saving = host.save();
  const asked = await question(host);
  assert.equal(asked.length, 1);
  assert.match(asked[0]?.summary ?? '', /put the project back in this browser's storage: it was removed from there since it was opened or last saved/);
  host.answer(asked[0]?.id as string, false);
  await assert.rejects(saving, (e: unknown) => e instanceof CallError && e.data?.declined === true);
  assert.equal(stored(), undefined, 'saying no wrote nothing');
  assert.equal((await library.list()).length, 0, 'and the project did not come back in the library');
  assert.equal(host.state.get().dirty, true);

  const again = host.save();
  host.answer((await question(host))[0]?.id as string, true);
  await again;
  assert.equal(host.state.get().dirty, false);
  assert.ok(stored()?.has('project.json'));
  assert.equal((await library.list()).length, 1, 'saying yes brings it back, and it is listed again');
});

test('autosave does not put a removed project back: the question waits for a person', async () => {
  const library = memoryLibrary();
  const { host, entry } = await newHost(library, { autosaveMs: 15 });
  await host.call('project.create', { id: 'removed-auto', name: 'Removed auto', kind: '2d' });
  await host.save();
  const files = library.backend(entry.id) as MemoryBackend;
  await library.remove(entry.id);
  files.files = undefined;
  await host.call('entity.create', { scene: 'main', name: 'More' });
  const waiting = await question(host);
  assert.equal(waiting.length, 1);
  assert.equal(waiting[0]?.origin, 'autosave');
  assert.equal(files.files, undefined);
  assert.equal(host.state.get().dirty, true);
  host.dispose();
});

test('a question about saving that no longer fits the project goes away, and that is not a failed save', async () => {
  const library = memoryLibrary();
  const { host } = await newHost(library);
  await host.call('project.create', { id: 'stale', name: 'Stale', kind: '2d' });
  const a = await host.call('entity.create', { scene: 'main', name: 'Sentinel' });
  await host.save();
  await byAnother(host, 'entity.delete', { scene: 'main', id: a.id as number });
  const saving = host.save();
  assert.equal((await question(host)).length, 1);

  // Undo puts the project back as it is stored: the question was about a deletion that is no longer there
  await host.call('history.undo');
  assert.equal(host.state.get().approvals.length, 0, 'the card is withdrawn');
  await assert.rejects(saving, (e: unknown) => e instanceof CallError && e.data?.stale === true);
  assert.equal(host.state.get().saveError, undefined, 'it is not shown as an error');
  assert.equal(host.state.get().saving, false);

  // and the next save, which loses nothing, goes through without a question
  await host.save();
  assert.equal(host.state.get().dirty, false);
  assert.equal(host.state.get().approvals.length, 0);
});

test('a question about saving stays while nothing changes, and an unrelated command does not withdraw it', async () => {
  const library = memoryLibrary();
  const { host } = await newHost(library);
  await host.call('project.create', { id: 'stays', name: 'Stays', kind: '2d' });
  const a = await host.call('entity.create', { scene: 'main', name: 'Sentinel' });
  await host.save();
  await byAnother(host, 'entity.delete', { scene: 'main', id: a.id as number });
  const saving = host.save();
  const id = (await question(host))[0]?.id as string;
  await host.call('project.outline');
  await host.call('scene.list');
  assert.equal(host.state.get().approvals[0]?.id, id, 'reading changes nothing, so the question stands');
  host.answer(id, true);
  await saving;
  assert.equal(host.state.get().dirty, false);
});

test('the editor session cannot export and a project that is not open gives a clear error', async () => {
  const library = memoryLibrary();
  const { host } = await newHost(library);
  await assert.rejects(host.call('entity.list', { scene: 'main' }), (e: unknown) => e instanceof CallError && e.code === 'INVALID_STATE');
  assert.deepEqual([...host.session.scopes].sort(), ['edit', 'read', 'run']);
});
