import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { oldProjects } from '../../tools/src/old-projects.ts';
import { EditorApp } from './app-state.ts';
import { parseExample } from './examples.ts';
import { unzipProject } from './project-zip.ts';
import { stored, storeOf } from './storage/project-files.ts';
import { failOnce, memoryLibrary, openHost } from './test-kit.ts';
import { writeZip } from './zip.ts';

const root = fileURLToPath(new URL('../../', import.meta.url));

function appOver(library = memoryLibrary()) {
  const app = new EditorApp({
    library,
    makeHost: (entry) => openHost(library, entry),
    makeStore: (entry) => storeOf(library, entry, () => Date.now()),
    now: () => Date.now(),
  });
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

const zipFile = (bytes: Uint8Array, name = 'game.zip'): File => new File([bytes as Uint8Array<ArrayBuffer>], name, { type: 'application/zip' });

test('a project is downloaded as a ZIP file and a ZIP file is imported as a project, which opens like any other', async () => {
  const { app } = appOver();
  await app.refresh();
  await app.createFromExample(example('coin-run'));
  const id = app.state.get().current?.entry.id ?? '';
  const out = await app.exportZip(id);
  assert.equal(out?.fileName, 'coin-run.zip');
  assert.ok(out && out.bytes.length > 1000);
  assert.equal(await app.close(), true);
  const imported = await app.importZip(zipFile(out?.bytes ?? new Uint8Array(0), 'coin-run.zip'));
  assert.ok(imported, app.state.get().error);
  assert.equal(imported.name, 'Coin Run');
  assert.ok(imported.files >= 5);
  const s = app.state.get();
  assert.equal(s.error, undefined);
  assert.equal(s.current?.entry.id, imported.id, 'the imported project is the open one');
  assert.deepEqual(s.current?.issues, [], 'it opened with no problems');
  assert.equal(s.projects.length, 2, 'the original is still there');
  assert.notEqual(imported.id, id);
  const entities = (s.current?.host.project.scenes as { entities: unknown[] }[])[0]?.entities.length;
  assert.ok((entities ?? 0) > 50, `${entities} entities`);
});

test('downloading an open project saves it first: what is in the ZIP file is what the editor shows', async () => {
  const { app } = appOver();
  await app.create('Fresh changes', '2d');
  const host = app.state.get().current?.host;
  assert.ok(host);
  await host.call('entity.create', { scene: 'main', name: 'Just added', components: { Transform2D: { position: [4, 5] } } });
  assert.equal(host.state.get().dirty, true);
  const out = await app.exportZip(app.state.get().current?.entry.id ?? '');
  assert.ok(out);
  assert.equal(host.state.get().dirty, false);
  const bundle = await unzipProject(out.bytes, 'x');
  assert.match(new TextDecoder().decode(bundle.files.get('scenes/main.json')), /Just added/);
});

test('a ZIP file that is refused leaves the library as it was and the open project open, and says why', async () => {
  const { app } = appOver();
  await app.create('Stays open', '2d');
  const before = app.state.get();
  const evil = await writeZip([{ path: 'project.json', bytes: new TextEncoder().encode('{}') }]);
  // The same archive with a name that leaves the project, made by changing one byte of the name.
  const at = evil.indexOf(0x70); // the "p" of project.json in the local header
  const bad = evil.slice();
  bad[at] = 0x2e;
  bad[at + 1] = 0x2e;
  bad[at + 2] = 0x2f; // "../oject.json" in the local header only, the list still says project.json
  assert.equal(await app.importZip(zipFile(bad)), undefined);
  assert.match(app.state.get().error ?? '', /named differently|not opened|damaged/);
  assert.equal(app.state.get().projects.length, before.projects.length);
  assert.equal(app.state.get().current?.entry.id, before.current?.entry.id);
  // A file that is not a ZIP file at all, one that is not a project, one that is too big.
  assert.equal(await app.importZip(zipFile(new TextEncoder().encode('just text, not a ZIP file at all, nothing in it'))), undefined);
  assert.match(app.state.get().error ?? '', /not a ZIP file/);
  assert.equal(await app.importZip(zipFile(await writeZip([{ path: 'readme.txt', bytes: new TextEncoder().encode('hi') }]))), undefined);
  assert.match(app.state.get().error ?? '', /no project\.json/);
  let read = false;
  const huge = {
    name: 'huge.zip',
    size: 400 * 1024 * 1024,
    arrayBuffer: async (): Promise<ArrayBuffer> => {
      read = true;
      return new ArrayBuffer(0);
    },
  };
  assert.equal(await app.importZip(huge), undefined);
  assert.match(app.state.get().error ?? '', /huge\.zip is 400\.0 MiB/);
  assert.equal(read, false, 'a file that is too big is not read at all');
  assert.equal(app.state.get().projects.length, before.projects.length);
  assert.equal(app.state.get().current?.entry.id, before.current?.entry.id, 'still open');
});

test('a ZIP file whose project.json is not a valid project leaves nothing in the library', async () => {
  const { app, library } = appOver();
  await app.refresh();
  const notAProject = await writeZip([{ path: 'project.json', bytes: new TextEncoder().encode('{"name":"Broken","kind":"2d"}') }]);
  assert.equal(await app.importZip(zipFile(notAProject, 'broken.zip')), undefined);
  assert.match(app.state.get().error ?? '', /has \d+ problems?, so it was not imported\. First: /);
  assert.equal((await library.list()).length, 0, 'nothing is left in the library');
  assert.equal(app.state.get().current, undefined);
  assert.equal(app.state.get().busy, undefined);
});

test('a save is finished when the library knows about it: the list read right after shows the new name, and so does the file name of a download', async () => {
  const library = memoryLibrary();
  const put = library.storage.put.bind(library.storage);
  // A storage that takes its time to write the library entry, as a real one does.
  library.storage.put = async (entry) => {
    await new Promise((r) => setTimeout(r, 30));
    return put(entry);
  };
  const { app } = appOver(library);
  await app.create('Before', '2d');
  const host = app.state.get().current?.host;
  assert.ok(host);
  await host.call('project.update', { name: 'After the rename' });
  await host.save();
  assert.deepEqual(
    (await library.list()).map((e) => e.name),
    ['After the rename'],
  );
  const out = await app.exportZip(app.state.get().current?.entry.id ?? '');
  assert.equal(out?.fileName, 'after-the-rename.zip');
});

test('downloading a project that is not there says so', async () => {
  const { app } = appOver();
  await app.refresh();
  assert.equal(await app.exportZip('p-0000000000'), undefined);
  assert.match(app.state.get().error ?? '', /not in this browser any more/);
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
  assert.equal(JSON.stringify(bundle.project).includes('"Extra"'), false);
});

test('a copied sample and an imported ZIP file are listed as stored, with their size and date, before anything is saved', async () => {
  const { app, library } = appOver();
  await app.refresh();
  const before = Date.now();
  await app.createFromExample(example('coin-run'));
  const copy = (await library.list())[0];
  assert.ok(copy && copy.bytes > 1000, `the copy's size is ${copy?.bytes}`);
  assert.ok(copy.updatedAt >= before);
  const out = await app.exportZip(copy.id);
  await app.close();
  const imported = await app.importZip(zipFile(out?.bytes ?? new Uint8Array(0), 'again.zip'));
  const listed = (await library.list()).find((e) => e.id === imported?.id);
  assert.ok(listed && listed.bytes === copy.bytes, `the import's size is ${listed?.bytes}, the copy's ${copy.bytes}`);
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
    failOnce(library, entry.id, 'the disk is full');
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
  failOnce(library, current.entry.id, 'storage is not available');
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
  assert.equal((await stored(library, id)).size, 0);
});

test('a sample file with a path a project may not have, or no project file, is refused', () => {
  assert.throws(() => parseExample({ id: 'x', name: 'X', kind: '2d', files: { 'project.json': '{}', '../evil.ts': 'x' } }), /may not have/);
  assert.throws(() => parseExample({ id: 'x', name: 'X', kind: '2d', files: { 'scripts/a.ts': 'x' } }), /no project.json/);
  assert.throws(() => parseExample({ id: 'x', name: 'X', kind: '5d', files: {} }), /unknown kind/);
  assert.throws(() => parseExample(null), /not what the editor expects/);
});

test('a project of an older version is converted when it is opened, plays as before, and its old files can still be downloaded', async () => {
  const old = (await oldProjects()).get('two-endings-89d947e') as ReadonlyMap<string, Uint8Array>;
  const { app, library } = appOver();
  const done = await app.importZip(zipFile(await writeZip([...old].map(([path, bytes]) => ({ path, bytes }))), 'two-endings.zip'));
  assert.ok(done, app.state.get().error);
  const current = app.state.get().current;
  assert.equal(current?.convertedFrom, 1);
  assert.deepEqual(current?.issues, []);
  assert.equal(current?.host.project.schemaVersion, 2);
  assert.equal(await app.exportZipBefore(done.id), undefined, 'nothing has been stored in the new form yet');
  await current?.host.call('project.update', { name: 'Two endings, again' });
  assert.equal(await app.close(), true);
  const entry = (await library.list())[0];
  assert.deepEqual([entry?.name, entry?.kept], ['Two endings, again', 'before-version-2']);
  // What is downloaded now is the project in the new form, without the copy.
  const now = await app.exportZip(done.id);
  assert.ok(now);
  const files = (await unzipProject(now.bytes, 'x')).files;
  assert.ok(files.has('scenes/main.json') || [...files.keys()].some((p) => p.startsWith('scenes/')));
  assert.equal(
    [...files.keys()].some((p) => p.startsWith('before-')),
    false,
  );
  // And the old one is there, byte for byte.
  const before = await app.exportZipBefore(done.id);
  assert.equal(before?.fileName, 'two-endings-again-before-the-conversion.zip');
  const kept = (await unzipProject(before?.bytes ?? new Uint8Array(), 'x')).files;
  assert.deepEqual([...kept.keys()].sort(), [...old.keys()].sort());
  for (const [path, bytes] of old) assert.deepEqual(Buffer.from(kept.get(path) ?? []), Buffer.from(bytes), path);
  // Opened again it is a project like any other.
  assert.equal(await app.open(done.id), true);
  assert.equal(app.state.get().current?.convertedFrom, undefined);
});

test('a ZIP file with a project of a newer version is refused with a sentence that says so, and leaves nothing behind', async () => {
  const { app, library } = appOver();
  const newer = { ...example('coin-run').project, schemaVersion: 3 };
  const zip = await writeZip([{ path: 'project.json', bytes: new TextEncoder().encode(JSON.stringify(newer)) }]);
  assert.equal(await app.importZip(zipFile(zip)), undefined);
  assert.match(app.state.get().error ?? '', /was made by a newer version of retro32 than this one, which reads versions 1 to 2/);
  assert.deepEqual(await library.list(), []);
});

test('a project is renamed and copied from the start page: the name is in its files too, the copy is a project of its own', async () => {
  const { app, library } = appOver();
  await app.create('First', '2d');
  const id = app.state.get().current?.entry.id as string;
  await app.keepCover(id, Promise.resolve(new Blob(['x'])));
  await app.close();
  assert.equal(await app.rename(id, '  Second  '), true);
  assert.deepEqual(
    app.state.get().projects.map((p) => p.name),
    ['Second'],
  );
  const nameIn = async (which: string): Promise<string> => JSON.parse(new TextDecoder().decode((await stored(library, which)).get('project.json'))).name;
  assert.equal(await nameIn(id), 'Second');
  assert.equal(await app.rename(id, '   '), true, 'no name is no change');
  assert.equal(await nameIn(id), 'Second');

  assert.equal(await app.copy(id), true);
  assert.equal(await app.copy(id), true);
  const all = app.state.get().projects;
  assert.deepEqual(all.map((p) => p.name).sort(), ['Second', 'Second copy', 'Second copy 2']);
  const copy = all.find((p) => p.name === 'Second copy')?.id as string;
  assert.equal(await nameIn(copy), 'Second copy');
  assert.equal(await (await app.cover(copy))?.text(), 'x', 'with its picture');
  assert.equal(app.state.get().current, undefined, 'nothing was opened');
  await app.remove(copy);
  assert.equal(await nameIn(id), 'Second');
  assert.equal(await app.rename(copy, 'Gone'), false);
  assert.match(app.state.get().error ?? '', /not in this browser any more/);
});

test('a project from an older version is neither renamed nor copied before it was opened once, and it stays as it is', async () => {
  const old = (await oldProjects()).get('two-endings-89d947e') as ReadonlyMap<string, Uint8Array>;
  const { app, library } = appOver();
  const entry = await library.allocate('Old', '2d', 1);
  await library.install(entry, old, 1);
  const before = [...(await stored(library, entry.id)).keys()].sort();
  assert.equal(await app.rename(entry.id, 'New'), false);
  assert.match(app.state.get().error ?? '', /older version/);
  assert.equal(await app.copy(entry.id), false);
  assert.deepEqual([...(await stored(library, entry.id)).keys()].sort(), before);
  assert.equal(app.state.get().projects.length <= 1 && (await library.list()).length, 1, 'no half-made copy');
});
