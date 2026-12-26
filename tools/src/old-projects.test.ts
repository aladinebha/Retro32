/** Every project there has ever been in this repository opens, is stored in the new form, opens again and goes through a ZIP file. */
import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import { test } from 'node:test';
import { FolderStore, type JsonObject, MemoryFolder } from '@retro32/commands';
import { SCHEMA_VERSION } from '@retro32/protocol/project-validate';
import { unzipProject, zipProject } from '../../editor/src/project-zip.ts';
import { editor, everyFile } from './command-rig.ts';
import { createHost } from './headless/host.ts';
import { folderOf, oldProjects, ownProjects, type ProjectFiles } from './old-projects.ts';

const latin = (bytes: Uint8Array): string => Buffer.from(bytes).toString('latin1');
const inFolder = (dir: string): Map<string, Uint8Array> =>
  new Map([...everyFile(dir)].map(([path, text]) => [path, new Uint8Array(Buffer.from(text, 'latin1'))]));
/** Whether the project has this file, and not only the repository. */
const isOwn = (path: string): boolean => /^(project\.json|(scripts|assets|tests|replays)\/)/.test(path);

async function throughEverything(name: string, files: ProjectFiles, version: number): Promise<void> {
  const dir = folderOf(files);
  try {
    // Opened and stored in the new form.
    const first = createHost({ folder: dir, validateResults: true });
    const opened = await first.dispatcher.execute('project.open', {}, editor);
    assert.equal(opened.valid, true, name);
    assert.equal(opened.convertedFrom, version === SCHEMA_VERSION ? undefined : version, name);
    assert.deepEqual(
      [...everyFile(dir)],
      [...files].map(([path, bytes]) => [path, latin(bytes)] as const).sort(([a], [b]) => (a < b ? -1 : 1)),
      `${name}: opening writes nothing`,
    );
    const saved = await first.dispatcher.execute('project.save', {}, editor);
    assert.equal(saved.kept, version === SCHEMA_VERSION ? undefined : `before-version-${version + 1}`, name);

    // The old files are still there, byte for byte.
    const now = everyFile(dir);
    if (version !== SCHEMA_VERSION)
      for (const [path, bytes] of files) if (isOwn(path)) assert.equal(now.get(`${saved.kept}/${path}`), latin(bytes), `${name}: the old ${path}`);
    const top = JSON.parse(now.get('project.json') as string) as JsonObject;
    assert.equal(top.schemaVersion, SCHEMA_VERSION);
    assert.ok(
      (top.scenes as unknown[]).every((s) => typeof s === 'string'),
      `${name}: every scene has a file of its own`,
    );

    // Opened again: the same project, and nothing left to do.
    const second = createHost({ folder: dir, validateResults: true });
    const again = await second.dispatcher.execute('project.open', {}, editor);
    assert.deepEqual([again.valid, again.convertedFrom], [true, undefined], name);
    assert.deepEqual(second.doc.project, first.doc.project, name);
    assert.deepEqual(new Map(second.doc.files), new Map(first.doc.files), name);
    // The scripts, tests, recorded games and pictures are the ones it had.
    for (const [path, bytes] of files) {
      if (!isOwn(path) || path === 'project.json') continue;
      const has = second.doc.files.get(path);
      assert.equal(typeof has === 'string' ? Buffer.from(has).toString('latin1') : has && latin(has), latin(bytes), `${name}: ${path}`);
    }
    const idle = await second.dispatcher.execute('project.save', {}, editor);
    assert.deepEqual([idle.written, idle.removed], [0, 0], `${name}: a second save writes nothing`);

    // Through a ZIP file into another place.
    const there = await unzipProject(await zipProject(inFolder(dir)), name);
    const elsewhere = await new FolderStore(new MemoryFolder(there.files)).read();
    assert.deepEqual(elsewhere?.project, first.doc.project, `${name}: through a ZIP file`);
    assert.deepEqual(new Map(elsewhere?.files), new Map(first.doc.files), `${name}: its files through a ZIP file`);
    await Promise.all([first.close(), second.close()]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('all 24 old projects open, are converted, and open again; what they were is kept byte for byte', async () => {
  const all = await oldProjects();
  assert.equal(all.size, 24);
  for (const [name, files] of all) await throughEverything(name, files, 1);
});

test('all examples and test games are stored in the new form and come back the same', async () => {
  const all = ownProjects();
  assert.equal(all.size, 23);
  for (const [name, files] of all) await throughEverything(name, files, SCHEMA_VERSION);
});

test('a project of a newer version is refused with a sentence that says so, and its files are not touched', async () => {
  const files = new Map(ownProjects().get('coin-run'));
  const project = JSON.parse(new TextDecoder().decode(files.get('project.json'))) as JsonObject;
  files.set('project.json', new TextEncoder().encode(JSON.stringify({ ...project, schemaVersion: SCHEMA_VERSION + 1, somethingNew: [] })));
  const dir = folderOf(files);
  try {
    const before = everyFile(dir);
    const host = createHost({ folder: dir });
    await assert.rejects(
      host.dispatcher.execute('project.open', {}, editor),
      /the project was made by a newer version of retro32 than this one, which reads versions 1 to 2/,
    );
    assert.deepEqual(everyFile(dir), before);
    await host.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
