import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { EditorApp } from './app-state.ts';
import { parseExample } from './examples.ts';
import type { MemoryBackend } from './storage/backend.ts';
import { memoryLibrary, openHost } from './test-kit.ts';

const root = fileURLToPath(new URL('../../', import.meta.url));

function appOver(library = memoryLibrary()) {
  const app = new EditorApp({ library, makeHost: (entry) => openHost(library, entry), now: () => Date.now() });
  return { app, library };
}

/** The sample project in `examples/<id>` as the build writes it. */
function example(id: string) {
  const files: Record<string, string> = {};
  const walk = (dir: string, prefix: string): void => {
    for (const name of readdirSync(dir).sort()) {
      if (statSync(`${dir}/${name}`).isDirectory()) walk(`${dir}/${name}`, `${prefix}${name}/`);
      else files[`${prefix}${name}`] = readFileSync(`${dir}/${name}`, 'utf8');
    }
  };
  walk(`${root}examples/${id}`, '');
  const project = JSON.parse(files['project.json'] ?? '{}') as { name: string; kind: string };
  return parseExample({ id, name: project.name, kind: project.kind, files });
}

test('creating a project saves it, lists it and leaves it open', async () => {
  const { app, library } = appOver();
  await app.refresh();
  assert.equal(app.state.get().loading, false);
  assert.equal(await app.create('Coin Dash', '2d'), true);
  const s = app.state.get();
  assert.equal(s.error, undefined);
  assert.equal(s.current?.host.project.name, 'Coin Dash');
  assert.equal(s.current?.host.state.get().dirty, false);
  assert.deepEqual(
    s.projects.map((p) => [p.name, p.kind]),
    [['Coin Dash', '2d']],
  );
  assert.ok((await library.list())[0]?.bytes ?? 0 > 100);
});

test('closing saves, and the project opens again with its changes', async () => {
  const { app } = appOver();
  await app.create('Round trip', '3d');
  const host = app.state.get().current?.host;
  assert.ok(host);
  await host.call('entity.create', { scene: 'main', name: 'Crate', components: { Transform3D: { position: [1, 2, 3] } } });
  assert.equal(host.state.get().dirty, true);
  assert.equal(await app.close(), true);
  assert.equal(app.state.get().current, undefined);
  const id = app.state.get().projects[0]?.id ?? '';
  assert.equal(await app.open(id), true);
  const entities = (app.state.get().current?.host.project.scenes as { entities: { name: string }[] }[])[0]?.entities.map((e) => e.name);
  assert.ok(entities?.includes('Crate'), JSON.stringify(entities));
  assert.equal(app.state.get().current?.host.doc.nextUndo, undefined);
});

test('leaving a project shows the library in one step: the list is current and nothing is busy, so that no button of it is dead for a moment', async () => {
  const { app } = appOver();
  await app.create('Seen from the library', '2d');
  const states: { current: boolean; busy: string | undefined; names: string[] }[] = [];
  app.state.subscribe(() => {
    const s = app.state.get();
    states.push({ current: s.current !== undefined, busy: s.busy, names: s.projects.map((p) => p.name) });
  });
  assert.equal(await app.close(), true);
  const shown = states.filter((s) => !s.current);
  assert.ok(shown.length > 0);
  for (const s of shown) {
    assert.equal(s.busy, undefined, 'the library was shown while busy');
    assert.deepEqual(s.names, ['Seen from the library']);
  }
});

test('a sample project is copied into the library and opens without problems; the copy can be changed without touching the sample', async () => {
  const { app, library } = appOver();
  const bundle = example('coin-run');
  assert.equal(await app.createFromExample(bundle), true);
  const s = app.state.get();
  assert.equal(s.error, undefined);
  assert.deepEqual(s.current?.issues, []);
  assert.equal(s.current?.host.project.id, 'coin-run');
  assert.ok((s.current?.host.files.size ?? 0) > 3);
  assert.equal((await library.list())[0]?.name, 'Coin Run');
  const scene = (s.current?.host.project.scenes as { id: string }[])[0]?.id ?? '';
  await s.current?.host.call('entity.create', { scene, name: 'Extra' });
  assert.equal(bundle.files.get('project.json')?.includes('"Extra"'), false);
});

test('opening a project that is not in the library, or has no files, says so and opens nothing', async () => {
  const { app, library } = appOver();
  assert.equal(await app.open('p-0000000000'), false);
  assert.match(app.state.get().error ?? '', /not in this browser/);
  const entry = await library.allocate('Empty shell', '2d', Date.now());
  assert.equal(await app.open(entry.id), false);
  assert.match(app.state.get().error ?? '', /no project/);
  assert.equal(app.state.get().current, undefined);
  assert.equal(app.state.get().busy, undefined);
});

test('a project that fails to be created leaves nothing behind in the library', async () => {
  const library = memoryLibrary();
  const { app } = appOver(library);
  // The entry is allocated inside `create`; make its first write fail.
  const allocate = library.allocate.bind(library);
  library.allocate = async (...args) => {
    const entry = await allocate(...args);
    (library.backend(entry.id) as MemoryBackend).failNextCommit = 'the disk is full';
    return entry;
  };
  assert.equal(await app.create('Doomed', '2d'), false);
  assert.match(app.state.get().error ?? '', /disk is full/);
  assert.deepEqual(await library.list(), []);
  assert.equal(app.state.get().current, undefined);
});

test('a project that cannot be saved stays open when the person leaves it', async () => {
  const { app, library } = appOver();
  await app.create('Stubborn', '2d');
  const current = app.state.get().current;
  assert.ok(current);
  await current.host.call('entity.create', { scene: 'main', name: 'Unsaved' });
  (library.backend(current.entry.id) as MemoryBackend).failNextCommit = 'storage is not available';
  assert.equal(await app.close(), false);
  assert.match(app.state.get().error ?? '', /storage is not available/);
  assert.equal(app.state.get().current?.entry.id, current.entry.id);
  assert.equal(await app.close(), true);
});

test('deleting removes the project and its files, also when it is the open one', async () => {
  const { app, library } = appOver();
  await app.create('Gone soon', '2d');
  const id = app.state.get().current?.entry.id ?? '';
  assert.equal(await app.remove(id), true);
  assert.equal(app.state.get().current, undefined);
  assert.deepEqual(app.state.get().projects, []);
  assert.equal(await library.backend(id).readAll(), undefined);
});

test('a sample file with a path a project may not have, or no project file, is refused', () => {
  assert.throws(() => parseExample({ id: 'x', name: 'X', kind: '2d', files: { 'project.json': '{}', '../evil.ts': 'x' } }), /may not have/);
  assert.throws(() => parseExample({ id: 'x', name: 'X', kind: '2d', files: { 'scripts/a.ts': 'x' } }), /no project.json/);
  assert.throws(() => parseExample({ id: 'x', name: 'X', kind: '5d', files: {} }), /unknown kind/);
  assert.throws(() => parseExample(null), /not what the editor expects/);
});
