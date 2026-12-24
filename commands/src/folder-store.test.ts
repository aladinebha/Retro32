/** A project in a folder: what a save writes, what is left when it is cut off, what is kept when a project is converted, and what is not touched. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { encodePng } from '@retro32/runtime';
import { CommandError } from './errors.ts';
import type { FileContent } from './files.ts';
import { JOURNAL_FILE, MemoryFolder } from './folder.ts';
import { FolderStore } from './folder-store.ts';
import { deepFreeze, type JsonObject, type RObject } from './json.ts';

const picture = (shade: number, size = 2): Uint8Array =>
  encodePng({ width: size, height: size, data: Uint8Array.from({ length: size * size * 4 }, (_, i) => (i % 4 === 3 ? 255 : shade + (i % 7))) });

const thing = (id: number, x = 0): JsonObject => ({ id, name: `Thing ${id}`, components: { Transform2D: { position: [x, 0] } } });
const scene = (id: string, ...things: JsonObject[]): JsonObject => ({ id, name: id, mode: '2d', entities: things });
const dialogue = (id: string, text = 'Hello'): JsonObject => ({ id, start: 'a', passages: [{ id: 'a', steps: [{ type: 'say', text }] }] });

/** A small project with several parts, of version 2. */
const base = (): JsonObject => ({
  schemaVersion: 2,
  engineVersion: '0.0.1',
  id: 'game',
  name: 'Game',
  assets: [
    { id: 'hero', kind: 'texture', source: 'assets/hero.png' },
    { id: 'wall', kind: 'texture', source: 'assets/wall.png' },
  ],
  prefabs: [{ id: 'coin', name: 'Coin', components: {} }],
  scenes: [scene('one', thing(1), thing(2)), scene('two', thing(1))],
  story: { dialogues: [dialogue('intro'), dialogue('end')] },
});
const baseFiles = (): Map<string, FileContent> =>
  new Map<string, FileContent>([
    ['scripts/hero.ts', 'export {};\n'],
    ['tests/a.test.json', '{}'],
    ['assets/hero.png', picture(10)],
    ['assets/wall.png', picture(90)],
  ]);

type State = { project: JsonObject; files: Map<string, FileContent> };
const plain = (s: { project: unknown; files: ReadonlyMap<string, FileContent> }): unknown => ({
  project: JSON.parse(JSON.stringify(s.project)),
  files: [...s.files].map(([path, c]) => [path, typeof c === 'string' ? c : Buffer.from(c).toString('base64')]).sort(([a = ''], [b = '']) => (a < b ? -1 : 1)),
});
const frozen = (project: JsonObject): RObject => deepFreeze(project) as RObject;

/** A folder like one on a disk: a write that is cut off leaves what was written until then. */
const disk = (files: ReadonlyMap<string, Uint8Array> = new Map()): MemoryFolder => new MemoryFolder(files, { atomic: false, label: 'the folder' });
const text = (folder: MemoryFolder, path: string): string => new TextDecoder().decode(folder.files.get(path));
const bytes = (s: string): Uint8Array => new TextEncoder().encode(s);

async function saved(project = base(), files = baseFiles()): Promise<{ folder: MemoryFolder; store: FolderStore; state: State }> {
  const folder = disk();
  const store = new FolderStore(folder);
  await store.read();
  await store.write(frozen(project), files);
  folder.log.length = 0;
  return { folder, store, state: { project, files } };
}
const opened = async (folder: MemoryFolder): Promise<State> => {
  const found = await new FolderStore(folder).read();
  assert.ok(found);
  return { project: found.project, files: new Map(found.files) };
};
const refused = async (job: Promise<unknown>, message: RegExp): Promise<void> => {
  await assert.rejects(job, (e: unknown) => {
    assert.ok(e instanceof CommandError, String(e));
    assert.match(e.message, message);
    return true;
  });
};

test('every scene, dialogue and prefab has a file of its own, a picture is stored once, and it all comes back as it was', async () => {
  const files = baseFiles();
  files.set('assets/copy.png', picture(10));
  const { folder } = await saved(base(), files);
  const stored = [...folder.files.keys()].filter((p) => p.startsWith('assets/'));
  assert.equal(stored.length, 2, 'the same picture under two names is there once');
  assert.deepEqual([...folder.files.keys()].filter((p) => !p.startsWith('assets/')).sort(), [
    'dialogues/end.json',
    'dialogues/intro.json',
    'prefabs/coin.json',
    'project.json',
    'scenes/one.json',
    'scenes/two.json',
    'scripts/hero.ts',
    'tests/a.test.json',
  ]);
  const top = JSON.parse(text(folder, 'project.json'));
  assert.deepEqual([top.scenes, top.prefabs, top.story.dialogues], [['one', 'two'], ['coin'], ['intro', 'end']]);
  assert.equal(top.files['assets/hero.png'], top.files['assets/copy.png']);
  assert.deepEqual(plain(await opened(folder)), plain({ project: base(), files }));
});

test('a save writes only what is different, and says how much that was', async () => {
  const { folder, store } = await saved();
  const next = base();
  ((next.scenes as JsonObject[])[0] as JsonObject).entities = [thing(1, 5), thing(2)];
  const written = await store.write(frozen(next), baseFiles());
  assert.deepEqual(folder.log, ['scenes/one.json']);
  assert.deepEqual([written.written, written.removed, written.files], [1, 0, 10]);
  folder.log.length = 0;
  assert.equal((await store.write(frozen(next), baseFiles())).written, 0);
  assert.deepEqual(folder.log, [], 'nothing is different, so nothing is written');
  // A store that has only opened the project knows it as well.
  const other = new FolderStore(folder);
  const found = await other.read();
  assert.ok(found);
  await other.write(frozen({ ...found.project, name: 'Other name' }), found.files);
  assert.deepEqual(folder.log, ['project.json']);
});

/** What a save may change, each with the state after it. */
const EDITS: { name: string; edit: (s: State) => void }[] = [
  {
    name: 'one thing moved',
    edit: ({ project }) => {
      ((project.scenes as JsonObject[])[0] as JsonObject).entities = [thing(1, 5), thing(2)];
    },
  },
  {
    name: 'everything at once',
    edit: ({ project, files }) => {
      project.name = 'Another name';
      project.scenes = [scene('one', thing(1, 7)), scene('three', thing(1))];
      (project.story as JsonObject).dialogues = [dialogue('intro', 'Good evening'), dialogue('more')];
      delete project.prefabs;
      files.delete('tests/a.test.json');
      files.delete('assets/wall.png');
      files.set('assets/hero.png', picture(50));
      files.set('scripts/hero.ts', 'export default 1;\n');
      files.set('scripts/new.ts', 'export {};\n');
      files.set('replays/r.json', '{}');
    },
  },
  {
    name: 'only new scripts',
    edit: ({ files }) => {
      files.set('scripts/new.ts', 'export {};\n');
      files.set('scripts/newer.ts', 'export {};\n');
    },
  },
  {
    name: 'only something removed',
    edit: ({ project, files }) => {
      project.scenes = [scene('two', thing(1))];
      files.delete('scripts/hero.ts');
    },
  },
  {
    name: 'a new picture and a changed scene',
    edit: ({ project, files }) => {
      files.set('assets/new.png', picture(200));
      (project.scenes as JsonObject[])[1] = scene('two', thing(1), thing(2));
    },
  },
];

/** Cuts a save off before its every write in turn, and says what a person finds who opens the project then. */
async function cutOff(start: () => Promise<{ folder: MemoryFolder; store: FolderStore; state: State }>, after: State, name: string): Promise<number> {
  const whole = await start();
  await whole.store.write(frozen(after.project), after.files);
  const steps = [...whole.folder.log];
  const seen = { old: 0, new: 0 };
  for (let k = 0; k < steps.length; k++) {
    const { folder, store, state } = await start();
    let n = 0;
    // The power goes: from here on nothing is written any more, whatever the store tries.
    folder.before = () => {
      if (n++ >= k) throw new Error('the power is off');
    };
    await refused(
      store.write(frozen(after.project), after.files),
      /could not be written to the folder: the power is off\. (What was there is unchanged|Save again)/,
    );
    folder.before = undefined;
    const where = `${name}: cut off before step ${k + 1} of ${steps.length} (${steps[k]})`;
    const found = plain(await opened(folder));
    const [old, now] = [plain(state), plain(after)];
    const is = JSON.stringify(found) === JSON.stringify(old) ? 'old' : 'new';
    assert.deepEqual(found, is === 'old' ? old : now, where);
    seen[is]++;
    assert.equal(folder.files.has(JOURNAL_FILE), false, `${where}: the note about the save is gone`);
    // Whoever has it open still can save again, and then everything is there.
    await store.write(frozen(after.project), after.files);
    assert.deepEqual(plain(await opened(folder)), now, `${where}, and saved again`);
  }
  assert.ok(seen.old > 0, `${name}: before the first write nothing has changed`);
  if (steps.includes(JOURNAL_FILE)) assert.ok(seen.new > 0, `${name}: once the save is written down it is finished by whoever opens the project`);
  return steps.length;
}

test('a save that is cut off anywhere leaves the project as it was or as it was going to be, never a mixture', async () => {
  let steps = 0;
  for (const { name, edit } of EDITS) {
    const after: State = { project: base(), files: baseFiles() };
    edit(after);
    steps += await cutOff(() => saved(), after, name);
  }
  assert.ok(steps >= 30, `${steps} places were tried`);
});

test('the first save of a new project is there as a whole or not at all', async () => {
  const empty = async () => {
    const folder = disk();
    return { folder, store: new FolderStore(folder), state: { project: {}, files: new Map() } };
  };
  const whole = await empty();
  await whole.store.write(frozen(base()), baseFiles());
  assert.equal(whole.folder.log.at(-1), 'project.json');
  for (let k = 0; k < whole.folder.log.length; k++) {
    const { folder, store } = await empty();
    let n = 0;
    folder.before = () => {
      if (n++ >= k) throw new Error('the disk is full');
    };
    await refused(store.write(frozen(base()), baseFiles()), /the disk is full\. What was there is unchanged\./);
    folder.before = undefined;
    assert.equal(await new FolderStore(folder).read(), undefined, `cut off before step ${k + 1}`);
  }
});

test('a save that was cut off is not finished over the work of somebody who has changed the files since', async () => {
  const { folder, store } = await saved();
  const after: State = { project: base(), files: baseFiles() };
  EDITS[1]?.edit(after);
  folder.before = (path) => {
    if (path === 'scenes/one.json') throw new Error('the power is off');
  };
  await refused(store.write(frozen(after.project), after.files), /Save again/);
  folder.before = undefined;
  assert.ok(folder.files.has(JOURNAL_FILE));
  folder.files.set('scenes/one.json', bytes(text(folder, 'scenes/one.json').replace('Thing 1', 'Mine')));
  const { project } = await opened(folder);
  assert.match(JSON.stringify(project), /Mine/);
  assert.equal(folder.files.has(JOURNAL_FILE), false);
});

test('a save that cannot be made is over when nothing of it was done, and one that was begun says so when it cannot be finished', async () => {
  const after: State = { project: base(), files: baseFiles() };
  EDITS[1]?.edit(after);
  // A folder that takes everything or nothing of one call, like a disk that puts all files next to their places first.
  const { folder, store, state } = await saved();
  const write = folder.write.bind(folder);
  let full = true;
  folder.write = async (files, remove) => {
    if (full && files.has('scenes/one.json')) throw new Error('no room');
    return write(files, remove);
  };
  await refused(store.write(frozen(after.project), after.files), /no room\. What was there is unchanged\./);
  assert.equal(folder.files.has(JOURNAL_FILE), false);
  assert.deepEqual(plain(await opened(folder)), plain(state));
  full = false;
  await store.write(frozen(after.project), after.files);
  assert.deepEqual(plain(await opened(folder)), plain(after));

  // Some of it is done, and whoever opens the project cannot write there.
  const half = await saved();
  half.folder.before = (path) => {
    if (path === 'scenes/one.json') throw new Error('no room');
  };
  await refused(half.store.write(frozen(after.project), after.files), /Save again/);
  await refused(new FolderStore(half.folder).read(), /a save that was cut off cannot be finished in the folder: no room/);
  half.folder.before = undefined;
  assert.deepEqual(plain(await opened(half.folder)), plain(after));
});

/** The same project as version 1 had it: one file, pictures under their own names. */
const oldFolder = (): Map<string, Uint8Array> => {
  const { story, ...project } = base();
  const old = {
    ...project,
    schemaVersion: 1,
    story: { dialogues: [{ id: 'intro', start: 'a', passages: [{ id: 'a', steps: [{ type: 'say', text: 'Hello' }] }] }] },
  };
  assert.ok(story);
  return new Map([
    ['project.json', bytes(`${JSON.stringify(old, null, 4)}\n`)],
    ...[...baseFiles()].map(([path, c]) => [path, typeof c === 'string' ? bytes(c) : c] as const),
  ]);
};

test('the first save of a converted project keeps every file as it was in a folder of its own, byte for byte', async () => {
  const before = oldFolder();
  const folder = disk(before);
  const store = new FolderStore(folder);
  const found = await store.read();
  assert.equal(found?.project.schemaVersion, 1, 'what converts it is the document');
  assert.deepEqual(folder.log, [], 'opening writes nothing');
  const written = await store.write(frozen(base()), baseFiles());
  assert.equal(written.kept, 'before-version-2');
  for (const [path, raw] of before) assert.deepEqual(Buffer.from(folder.files.get(`before-version-2/${path}`) ?? []), Buffer.from(raw), path);
  assert.deepEqual(plain(await opened(folder)), plain({ project: base(), files: baseFiles() }), 'the copy is no part of the project');
  // The next save has nothing to keep.
  assert.equal((await store.write(frozen({ ...base(), name: 'x' }), baseFiles())).kept, undefined);
  assert.equal([...folder.files.keys()].filter((p) => /^before-/.test(p)).length, before.size);
});

test('a conversion that is cut off anywhere leaves the old project or the new one, and the old files are never lost', async () => {
  const before = oldFolder();
  const start = async () => {
    const folder = disk(before);
    const store = new FolderStore(folder);
    await store.read();
    return { folder, store };
  };
  const whole = await start();
  await whole.store.write(frozen(base()), baseFiles());
  const steps = [...whole.folder.log];
  for (let k = 0; k < steps.length; k++) {
    const { folder, store } = await start();
    let n = 0;
    folder.before = () => {
      if (n++ >= k) throw new Error('the power is off');
    };
    await refused(store.write(frozen(base()), baseFiles()), /the power is off/);
    folder.before = undefined;
    const { project } = await opened(folder);
    const where = `cut off before step ${k + 1} of ${steps.length} (${steps[k]})`;
    if (project.schemaVersion === 1) {
      for (const [path, raw] of before) assert.deepEqual(Buffer.from(folder.files.get(path) ?? []), Buffer.from(raw), `${where}: ${path}`);
    } else {
      assert.deepEqual(project, base(), where);
      for (const [path, raw] of before)
        assert.deepEqual(Buffer.from(folder.files.get(`before-version-2/${path}`) ?? []), Buffer.from(raw), `${where}: ${path}`);
    }
  }
  assert.ok(steps.length > 15);
});

test('what is not of the project is left alone, whatever is saved', async () => {
  const { folder, store } = await saved();
  const theirs = new Map([
    ['notes.txt', 'mine'],
    ['scenes/draft.json', '{"id":"draft"}'],
    ['scenes/readme.md', 'mine'],
    [`assets/${'0'.repeat(32)}.png`, 'left behind by something'],
    ['before-version-2/project.json', '{}'],
  ]);
  for (const [path, content] of theirs) folder.files.set(path, bytes(content));
  const found = await store.read();
  assert.ok(found);
  assert.deepEqual(plain({ project: found.project, files: found.files }), plain({ project: base(), files: baseFiles() }), 'and is not read as a part of it');
  await store.write(frozen({ ...base(), scenes: [scene('two', thing(1))] }), new Map());
  for (const [path, content] of theirs) assert.equal(text(folder, path), content, path);
  assert.equal(folder.files.has('scenes/one.json'), false, 'what the project had is removed');
});

test('a file that came into the folder after the project was opened is never removed by a save', async () => {
  const { folder, store } = await saved();
  folder.files.set('scripts/theirs.ts', bytes('export {};\n'));
  folder.files.set('assets/theirs.png', picture(33));
  await store.write(frozen({ ...base(), name: 'x' }), baseFiles());
  assert.ok(folder.files.has('scripts/theirs.ts') && folder.files.has('assets/theirs.png'));
});

test('a picture that somebody puts into the folder under its own name takes the place of the stored one', async () => {
  const { folder } = await saved();
  folder.files.set('assets/hero.png', picture(150));
  const store = new FolderStore(folder);
  const found = await store.read();
  assert.ok(found);
  assert.deepEqual(found.files.get('assets/hero.png'), picture(150));
  await store.write(found.project as RObject, found.files);
  assert.equal(folder.files.has('assets/hero.png'), false, 'at the next save it goes into the store');
  assert.deepEqual((await opened(folder)).files.get('assets/hero.png'), picture(150));
});

test('a stored picture that is missing does not keep the project shut', async () => {
  const { folder } = await saved();
  const top = JSON.parse(text(folder, 'project.json'));
  folder.files.delete(`assets/${top.files['assets/hero.png']}.png`);
  const { files, project } = await opened(folder);
  assert.equal(files.has('assets/hero.png'), false);
  assert.equal(files.has('assets/wall.png'), true);
  assert.deepEqual(project, base());
});

test('the fingerprint changes with every file of the project, and with nothing else', async () => {
  const { folder, store } = await saved();
  const first = await store.fingerprint();
  folder.files.set('notes.txt', bytes('mine'));
  assert.equal(await store.fingerprint(), first);
  const seen = new Set([first]);
  for (const path of ['project.json', 'scenes/one.json', 'scripts/hero.ts', 'dialogues/end.json']) {
    await folder.write(new Map([[path, bytes(`${text(folder, path)}\n`)]]), []);
    seen.add(await store.fingerprint());
  }
  assert.equal(seen.size, 5);
});

test('what is wrong with the files is said with the name of the file', async () => {
  const broken = async (path: string, content: string | undefined, message: RegExp): Promise<void> => {
    const { folder } = await saved();
    if (content === undefined) folder.files.delete(path);
    else folder.files.set(path, bytes(content));
    await refused(new FolderStore(folder).read(), message);
  };
  await broken('scenes/one.json', undefined, /project\.json names the scene "one", but the file scenes\/one\.json is not there/);
  await broken('scenes/one.json', '{"id":"two"}', /scenes\/one\.json holds the scene "two": its "id" has to be "one", like the name of the file/);
  await broken('scenes/one.json', '[1]', /scenes\/one\.json must hold a JSON object/);
  await broken('scenes/one.json', '{', /scenes\/one\.json is not valid JSON/);
  await broken('dialogues/intro.json', '{"id":"intro","id":"intro"}', /dialogues\/intro\.json has the key "id" twice/);
  await broken('project.json', '{"files":{"assets/hero.png":"../../etc/passwd"}}', /does not say which stored file assets\/hero\.png is/);
  await broken('project.json', '{"files":{"../hero.png":"x"}}', /which is not a picture or a sound that a project may have/);
  await broken('project.json', '{"scenes":["../secret"]}', /names the scene "\.\.\/secret", which cannot be the name of a file/);
  await broken('project.json', '{"scenes":["con"]}', /names the scene "con", which cannot be the name of a file/);
});
