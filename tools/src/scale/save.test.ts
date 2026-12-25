/** What a save of the large project of the speed check writes: the files with a change in them, and no other. */
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { editor } from '../command-rig.ts';
import { createHost } from '../headless/host.ts';
import { giant } from './giant.ts';

/** Every file under a folder with its inode: a save gives a file that it writes a new one, so a file that was written again is seen even if it holds the same. */
function filesOf(dir: string): Map<string, number> {
  const all = new Map<string, number>();
  for (const e of readdirSync(dir, { withFileTypes: true, recursive: true }))
    if (e.isFile()) {
      const path = join(e.parentPath, e.name);
      all.set(path.slice(dir.length + 1), statSync(path).ino);
    }
  return all;
}

test('one thing moved in a project of 60 scenes, 50 dialogues and 20 cinematics: one file is written', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'r32-giant-'));
  const host = createHost({ folder: dir });
  try {
    host.doc.load(giant(), new Map(), { method: 'test', summary: 'open' });
    await host.dispatcher.execute('project.save', {}, editor);
    const before = filesOf(dir);
    assert.equal(before.size, 131, '60 scenes, 50 dialogues, 20 cinematics and project.json');
    await host.dispatcher.execute('component.set', { scene: 'scene-3', entity: 25, name: 'Transform2D', value: { position: [7, 9] } }, editor);
    await host.dispatcher.execute('project.save', {}, editor);
    const after = filesOf(dir);
    assert.deepEqual([...after.keys()].sort(), [...before.keys()].sort());
    assert.deepEqual(
      [...after].filter(([path, inode]) => before.get(path) !== inode).map(([path]) => path),
      [join('scenes', 'scene-3.json')],
    );
  } finally {
    await host.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
