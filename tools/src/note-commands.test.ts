/** The notes of the people who make a game: written, read, renamed and removed, kept in the project's folder, and in nothing that is played. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FolderStore, fileKind, MemoryFolder } from '@retro32/commands';
import { reader, rig } from './command-rig.ts';

test('a note is written, read, renamed and deleted, and every step can be undone', async (t) => {
  const r = rig(t);
  await r.call('project.create', { id: 'hill', name: 'Hill', kind: '2d' });
  assert.deepEqual((await r.call('note.list', {}, reader)).notes, []);
  assert.equal((await r.call('note.write', { name: 'the-hill', text: '\n# The hill\n\nNobody goes there.\n' })).created, true);
  assert.equal((await r.call('note.write', { name: 'the-hill', text: '\n# The hill\n\nNobody goes there now.\n' })).created, false);
  assert.deepEqual((await r.call('note.list', {}, reader)).notes, [{ name: 'the-hill', chars: 36, begins: '# The hill' }]);
  await r.call('note.rename', { name: 'the-hill', to: 'hill' });
  assert.match(String((await r.call('note.read', { name: 'hill' }, reader)).text), /goes there now/);
  assert.equal((await r.fail('note.read', { name: 'the-hill' })).code, 'NOT_FOUND');
  await r.call('note.write', { name: 'other', text: '' });
  assert.equal((await r.fail('note.rename', { name: 'other', to: 'hill' })).code, 'INVALID_STATE');
  await r.call('note.delete', { name: 'hill' });
  assert.equal(r.doc.files.has('plan/hill.md'), false);
  await r.call('history.undo');
  assert.equal(r.doc.files.has('plan/hill.md'), true);
});

test('only plain names in the folder "plan" are notes', async (t) => {
  assert.equal(fileKind('plan/the-hill.md'), 'note');
  for (const path of ['plan/The Hill.md', 'plan/a/b.md', 'plan/../x.md', 'plan/con.md', 'plan/a.txt', 'notes/a.md', 'plan/.md'])
    assert.equal(fileKind(path), undefined, path);
  const r = rig(t);
  await r.call('project.create', { id: 'hill', name: 'Hill', kind: '2d' });
  for (const name of ['../x', 'a/b', 'A', '']) assert.equal((await r.fail('note.write', { name, text: 'x' })).code, 'INVALID_PARAMS', name);
  assert.equal((await r.fail('note.write', { name: 'con', text: 'x' })).code, 'INVALID_PARAMS');
});

test('the project says nothing about its notes, so nothing that is made from it has them', async (t) => {
  const r = rig(t);
  await r.call('project.create', { id: 'hill', name: 'Hill', kind: '2d' });
  const before = JSON.stringify(r.doc.project);
  await r.call('note.write', { name: 'secret', text: 'The bell was never lost.' });
  assert.equal(JSON.stringify(r.doc.project), before);
  assert.deepEqual((await r.call('project.validate')).issues, []);
  const folder = new MemoryFolder();
  const store = new FolderStore(folder);
  await store.read();
  await store.write(r.doc.project, r.doc.files);
  assert.ok(folder.files.has('plan/secret.md'), 'it is a file that people can read without this program');
  assert.equal((await new FolderStore(folder).read())?.files.get('plan/secret.md'), 'The bell was never lost.');
});
