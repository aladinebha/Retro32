import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DOCUMENT_LIMITS, Document } from './document.ts';
import { CommandError } from './errors.ts';
import { fileKind } from './files.ts';
import { formatProject } from './format.ts';
import { clone, type Json, type JsonObject, type RJson, type RObject } from './json.ts';

const rules = {
  validate(project: RObject): string[] {
    const issues: string[] = [];
    if (typeof project.name !== 'string' || project.name === '') issues.push('/name: must be a non-empty string');
    if (!Array.isArray(project.scenes)) issues.push('/scenes: must be an array');
    return issues;
  },
};

const base = (): JsonObject => ({
  name: 'Test',
  assets: [],
  scenes: [
    {
      id: 'main',
      entities: [
        { id: 1, name: 'A' },
        { id: 2, name: 'B' },
      ],
    },
    { id: 'other', entities: [] },
  ],
});

function make(opts: { historyEntries?: number; historyChars?: number } = {}): Document {
  const doc = new Document({ now: () => 1000, rules, ...opts });
  doc.load(base(), new Map(), { method: 'test', summary: 'start' });
  return doc;
}

const edit = (doc: Document, fn: (tx: ReturnType<Document['begin']>) => void, summary = 'edit') => {
  const tx = doc.begin();
  try {
    fn(tx);
  } catch (e) {
    doc.abort(tx);
    throw e;
  }
  return doc.commit(tx, { method: 'test', summary });
};

const codeOf = (fn: () => unknown): string | undefined => {
  try {
    fn();
  } catch (e) {
    return e instanceof CommandError ? e.code : `other: ${String(e)}`;
  }
  return undefined;
};

test('a commit makes a new revision, the committed project is frozen and old readers keep their copy', () => {
  const doc = make();
  const first = doc.revision;
  const before = doc.project;
  const r = edit(doc, (tx) => tx.set('/name', 'Renamed'));
  assert.equal(r.changed, true);
  assert.ok(r.revision > first);
  assert.equal(doc.project.name, 'Renamed');
  assert.equal(before.name, 'Test', 'a reader holding the old project still sees the old project');
  assert.ok(Object.isFrozen(doc.project));
  assert.ok(Object.isFrozen((doc.project.scenes as RJson[])[0]));
  assert.throws(() => {
    (doc.project as JsonObject).name = 'x';
  }, TypeError);
});

test('a change that sets what is already there makes no revision', () => {
  const doc = make();
  const rev = doc.revision;
  const r = edit(doc, (tx) => tx.set('/name', 'Test'));
  assert.deepEqual(r, { revision: rev, changed: false });
  assert.equal(doc.undoDepth, 0);
});

test('a failed transaction leaves the document as it was', () => {
  const doc = make();
  const snapshot = clone(doc.project as JsonObject);
  const rev = doc.revision;
  assert.equal(
    codeOf(() =>
      edit(doc, (tx) => {
        tx.set('/name', 'Changed');
        tx.remove('/scenes/9');
      }),
    ),
    'INVALID_PARAMS',
  );
  assert.deepEqual(doc.project, snapshot);
  assert.equal(doc.revision, rev);
  // and the document can be edited again
  edit(doc, (tx) => tx.set('/name', 'Fine'));
  assert.equal(doc.project.name, 'Fine');
});

test('a commit that would leave the project invalid changes nothing and says why', () => {
  const doc = make();
  const rev = doc.revision;
  try {
    edit(doc, (tx) => tx.set('/name', ''));
    assert.fail('should not commit');
  } catch (e) {
    assert.ok(e instanceof CommandError);
    assert.equal(e.code, 'VALIDATION_FAILED');
    assert.match(e.message, /would be invalid/);
    assert.deepEqual((e.data as { issues: string[] }).issues, ['/name: must be a non-empty string']);
  }
  assert.equal(doc.project.name, 'Test');
  assert.equal(doc.revision, rev);
  assert.equal(doc.undoDepth, 0);
});

test('operations: set, insert, remove on objects and arrays, with the pointer rules', () => {
  const doc = make();
  edit(doc, (tx) => {
    tx.set('/scenes/0/entities/0/name', 'Hero');
    assert.equal(tx.insert('/scenes/0/entities/-', { id: 3, name: 'C' }), 2);
    assert.equal(tx.insert('/scenes/0/entities/0', { id: 4, name: 'D' }), 0);
    assert.deepEqual(tx.remove('/scenes/0/entities/1'), { id: 1, name: 'Hero' });
    tx.set('/scenes/1/extra', { a: [1, 2] });
  });
  const ids = ((doc.project.scenes as RJson[])[0] as { entities: { id: number }[] }).entities.map((e) => e.id);
  assert.deepEqual(ids, [4, 2, 3]);
  assert.deepEqual(((doc.project.scenes as RJson[])[1] as { extra: unknown }).extra, { a: [1, 2] });

  const tx = doc.begin();
  const bad: [string, () => void][] = [
    ['root', () => tx.set('', {})],
    ['proto', () => tx.set('/__proto__/x', 1)],
    ['constructor', () => tx.set('/constructor', 1)],
    ['proto in a key', () => tx.set('/scenes/0/__proto__', 1)],
    ['leading zero', () => tx.set('/scenes/00', 1)],
    ['dash on set', () => tx.set('/scenes/-', 1)],
    ['past the end', () => tx.set('/scenes/2', 1)],
    ['insert far', () => tx.insert('/scenes/5', 1)],
    ['insert in object', () => tx.insert('/scenes/0/id', 1)],
    ['remove missing', () => tx.remove('/nothing')],
    ['no parent', () => tx.set('/nothing/more', 1)],
    ['bad escape', () => tx.set('/a~2b', 1)],
    ['no slash', () => tx.set('name', 'x')],
    ['file path', () => tx.writeFile('../x.ts', '')],
    ['file path 2', () => tx.writeFile('scripts/A.ts', '')],
    ['file path 3', () => tx.writeFile('project.json', '')],
  ];
  for (const [name, fn] of bad) assert.equal(codeOf(fn), 'INVALID_PARAMS', name);
  assert.equal(tx.size, 0, 'a refused operation leaves no trace');
  doc.abort(tx);
});

test('undo and redo walk back and forth, each as a new revision, and redo is cleared by a new change', () => {
  const doc = make();
  const s0 = clone(doc.project as JsonObject);
  edit(doc, (tx) => tx.set('/name', 'One'), 'one');
  const s1 = clone(doc.project as JsonObject);
  edit(doc, (tx) => tx.insert('/scenes/-', { id: 'third', entities: [] }), 'two');
  const s2 = clone(doc.project as JsonObject);
  const r2 = doc.revision;

  const u = doc.undo(1, { method: 'history.undo', summary: 'undo' });
  assert.deepEqual(u.undone, ['two']);
  assert.ok(u.revision > r2);
  assert.deepEqual(doc.project, s1);
  assert.equal(doc.nextRedo, 'two');
  doc.undo(1, { method: 'history.undo', summary: 'undo' });
  assert.deepEqual(doc.project, s0);
  assert.equal(
    codeOf(() => doc.undo(1, { method: 'u', summary: 'u' })),
    'INVALID_STATE',
  );
  doc.redo(2, { method: 'history.redo', summary: 'redo' });
  assert.deepEqual(doc.project, s2);
  assert.equal(
    codeOf(() => doc.redo(1, { method: 'r', summary: 'r' })),
    'INVALID_STATE',
  );

  doc.undo(1, { method: 'u', summary: 'u' });
  edit(doc, (tx) => tx.set('/name', 'Branch'));
  assert.equal(doc.redoDepth, 0, 'a new change ends the redo line');
  const kinds = doc.history().map((h) => h.kind);
  assert.deepEqual(kinds, ['load', 'edit', 'edit', 'undo', 'undo', 'redo', 'undo', 'edit']);
  const revs = doc.history().map((h) => h.revision);
  assert.deepEqual(
    revs,
    [...revs].sort((a, b) => a - b),
  );
  assert.equal(new Set(revs).size, revs.length);
});

test('a random walk of edits, undos and redos always lands on the state it should', () => {
  let seed = 12345;
  const rnd = (n: number): number => {
    seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff;
    return seed % n;
  };
  const doc = make();
  edit(doc, (tx) => tx.set('/clips', { c0: 0, c1: 1, c2: 2, c3: 3 }));
  const states: JsonObject[] = [clone(doc.project as JsonObject)]; // states[i] = the project after i changes on the current line
  let at = 0;
  for (let step = 0; step < 400; step++) {
    const action = rnd(10);
    if (action < 6 || states.length === 1) {
      try {
        const r = edit(doc, (tx) => {
          const n = 1 + rnd(3);
          for (let k = 0; k < n; k++) {
            const scenes = (tx.project.scenes as RJson[]).length;
            const s = rnd(scenes);
            const ents = ((tx.project.scenes as RJson[])[s] as { entities: RJson[] }).entities.length;
            switch (rnd(7)) {
              case 0:
                tx.set(`/scenes/${s}/name`, `n${rnd(4)}`);
                break;
              case 1:
                tx.insert(`/scenes/${s}/entities/${rnd(ents + 1)}`, { id: rnd(1000), name: `e${rnd(50)}`, tags: [`t${rnd(3)}`] });
                break;
              case 2:
                if (ents > 0) tx.remove(`/scenes/${s}/entities/${rnd(ents)}`);
                break;
              case 3:
                if (ents > 0) tx.set(`/scenes/${s}/entities/${rnd(ents)}/name`, `renamed${rnd(9)}`);
                break;
              case 4:
                tx.writeFile(`scripts/s${rnd(3)}.ts`, `// ${rnd(100)}`);
                break;
              case 5:
                tx.set(`/clips/c${rnd(6)}`, rnd(100));
                break;
              default: {
                const names = Object.keys(tx.project.clips as RObject);
                if (names.length > 0) tx.remove(`/clips/${names[rnd(names.length)]}`);
              }
            }
          }
        });
        if (r.changed) {
          states.length = at + 1;
          states.push(clone(doc.project as JsonObject));
          at++;
        }
      } catch (e) {
        assert.ok(e instanceof CommandError, String(e));
      }
    } else if (action < 8 && at > 0) {
      const n = 1 + rnd(Math.min(3, at));
      doc.undo(n, { method: 'u', summary: 'u' });
      at -= n;
    } else if (doc.redoDepth > 0) {
      const n = 1 + rnd(Math.min(3, doc.redoDepth));
      doc.redo(n, { method: 'r', summary: 'r' });
      at += n;
    }
    // As text, because the order of the members of an object counts too: the core numbers the clips of a sheet by it.
    assert.equal(JSON.stringify(doc.project), JSON.stringify(states[at]), `step ${step}: state differs from the expected one`);
  }
  // undo everything: back to the start, exactly
  doc.undo(doc.undoDepth - 1, { method: 'u', summary: 'u' });
  assert.equal(JSON.stringify(doc.project), JSON.stringify(states[0]));
  assert.equal(doc.files.size, 0, 'files are undone too');
});

test('files: kinds, limits and the rule that a script asset needs its file', () => {
  assert.equal(fileKind('scripts/player.ts'), 'script');
  assert.equal(fileKind('scripts/a/b.ts'), 'script');
  assert.equal(fileKind('replays/clear.json'), 'replay');
  assert.equal(fileKind('tests/clear.test.json'), 'test');
  for (const bad of ['scripts/../x.ts', 'scripts/a.js', '/scripts/a.ts', 'scripts/A.ts', 'x/scripts/a.ts', 'replays/a b.json', 'tests/a.json']) {
    assert.equal(fileKind(bad), undefined, bad);
  }
  // names Windows treats as devices cannot be written there, so a project must not hold them (in the name or in a folder name)
  for (const device of [
    'scripts/con.ts',
    'scripts/aux.ts',
    'scripts/nul.ts',
    'scripts/prn.ts',
    'scripts/com1.ts',
    'scripts/lpt9.ts',
    'scripts/com0.ts',
    'scripts/con/a.ts',
    'scripts/a/nul.ts',
    'replays/con.json',
    'tests/aux.test.json',
  ]) {
    assert.equal(fileKind(device), undefined, device);
  }
  for (const fine of ['scripts/console.ts', 'scripts/com10.ts', 'scripts/lpt.ts', 'scripts/aux-2.ts', 'scripts/nul_x.ts', 'tests/concat.test.json']) {
    assert.notEqual(fileKind(fine), undefined, fine);
  }
  const doc = make();
  assert.equal(
    codeOf(() => edit(doc, (tx) => tx.insert('/assets/-', { id: 'p', kind: 'script', source: 'scripts/player.ts' }))),
    'VALIDATION_FAILED',
    'a script asset without a file is refused',
  );
  edit(doc, (tx) => {
    tx.writeFile('scripts/player.ts', 'export default {}');
    tx.insert('/assets/-', { id: 'p', kind: 'script', source: 'scripts/player.ts' });
  });
  assert.equal(doc.files.get('scripts/player.ts'), 'export default {}');
  assert.equal(
    codeOf(() => edit(doc, (tx) => tx.deleteFile('scripts/player.ts'))),
    'VALIDATION_FAILED',
    'the file of a script asset cannot be deleted while the asset is there',
  );
  assert.equal(
    codeOf(() => edit(doc, (tx) => tx.writeFile('scripts/big.ts', 'x'.repeat(DOCUMENT_LIMITS.fileChars + 1)))),
    'VALIDATION_FAILED',
  );
  assert.equal(doc.files.size, 1);
});

test('dirty follows the saved state through edits, undo and redo', () => {
  const doc = make();
  assert.equal(doc.dirty, false);
  edit(doc, (tx) => tx.set('/name', 'A'));
  assert.equal(doc.dirty, true);
  doc.markSaved();
  assert.equal(doc.dirty, false);
  edit(doc, (tx) => tx.set('/name', 'B'));
  assert.equal(doc.dirty, true);
  doc.undo(1, { method: 'u', summary: 'u' });
  assert.equal(doc.dirty, false, 'back at the saved state');
  doc.undo(1, { method: 'u', summary: 'u' });
  assert.equal(doc.dirty, true);
  doc.redo(1, { method: 'r', summary: 'r' });
  assert.equal(doc.dirty, false);
  // a new change from an older state makes the saved state unreachable
  doc.undo(1, { method: 'u', summary: 'u' });
  edit(doc, (tx) => tx.set('/name', 'C'));
  doc.undo(1, { method: 'u', summary: 'u' });
  assert.equal(doc.dirty, true, 'the saved state is gone from the history');
});

test('the history is bounded, and the oldest changes stop being undoable first', () => {
  const doc = make({ historyEntries: 5 });
  for (let i = 0; i < 12; i++) edit(doc, (tx) => tx.set('/name', `v${i}`), `v${i}`);
  assert.equal(doc.undoDepth, 5);
  assert.ok(doc.history().length <= 5);
  doc.undo(5, { method: 'u', summary: 'u' });
  assert.equal(doc.project.name, 'v6');

  const doc2 = make({ historyChars: 2000 });
  for (let i = 0; i < 30; i++) edit(doc2, (tx) => tx.writeFile('scripts/x.ts', `${i}`.repeat(300)));
  assert.ok(doc2.undoDepth >= 1 && doc2.undoDepth < 30, `kept ${doc2.undoDepth}`);
});

test('entity ids are never handed out twice, also after a removal or an undo', () => {
  const doc = make();
  const ids: number[] = [];
  edit(doc, (tx) => {
    for (let i = 0; i < 3; i++) {
      const id = tx.allocEntityId('main');
      ids.push(id);
      tx.insert('/scenes/0/entities/-', { id, name: `n${id}` });
    }
  });
  assert.deepEqual(ids, [3, 4, 5]);
  edit(doc, (tx) => tx.remove('/scenes/0/entities/4')); // removes id 5
  edit(doc, (tx) => {
    const id = tx.allocEntityId('main');
    ids.push(id);
    tx.insert('/scenes/0/entities/-', { id, name: 'again' });
  });
  assert.equal(ids[3], 6, 'the id of the removed entity is not reused');
  doc.undo(1, { method: 'u', summary: 'u' }); // undoes the insert of 6
  edit(doc, (tx) => {
    ids.push(tx.allocEntityId('main'));
  });
  assert.equal(ids[4], 7, 'nor is the id of an entity whose creation was undone');
  const tx = doc.begin();
  assert.equal(tx.allocEntityId('other'), 1, 'each scene counts for itself');
  assert.equal(tx.allocEntityId('other'), 2);
  doc.abort(tx);
  const tx2 = doc.begin();
  assert.equal(tx2.allocEntityId('other'), 1, 'an aborted transaction hands out nothing');
  doc.abort(tx2);
});

test('loading keeps the revision counting, starts the history again and allows a project that is not valid yet', () => {
  const doc = make();
  edit(doc, (tx) => tx.set('/name', 'X'));
  const before = doc.revision;
  const r = doc.load({ name: '', scenes: [] }, new Map(), { method: 'project.open', summary: 'opened' });
  assert.ok(r.revision > before);
  assert.deepEqual(r.issues, ['/name: must be a non-empty string']);
  assert.equal(doc.undoDepth, 0);
  assert.deepEqual(
    doc.history().map((h) => h.kind),
    ['load'],
  );
  assert.equal(doc.dirty, false);
  // fixing one problem is not enough while the project is still invalid
  assert.equal(
    codeOf(() => edit(doc, (tx) => tx.set('/extra', 1))),
    'VALIDATION_FAILED',
  );
  edit(doc, (tx) => tx.set('/name', 'Now fine'));
  assert.equal(doc.validate().length, 0);
});

test('undo that would give back an invalid project is refused and changes nothing', () => {
  const doc = new Document({ now: () => 1, rules });
  doc.load({ name: '', scenes: [] }, new Map(), { method: 'open', summary: 'open' });
  edit(doc, (tx) => tx.set('/name', 'Fixed'));
  const rev = doc.revision;
  assert.equal(
    codeOf(() => doc.undo(1, { method: 'u', summary: 'u' })),
    'VALIDATION_FAILED',
  );
  assert.equal(doc.revision, rev);
  assert.equal(doc.project.name, 'Fixed');
  assert.equal(doc.undoDepth, 1);
});

test('only one transaction at a time, and none before a project is loaded', () => {
  const doc = new Document({ now: () => 1, rules });
  assert.equal(
    codeOf(() => doc.begin()),
    'INVALID_STATE',
  );
  assert.equal(
    codeOf(() => doc.project),
    'INVALID_STATE',
  );
  doc.load(base(), new Map(), { method: 'open', summary: 'open' });
  const tx = doc.begin();
  assert.equal(
    codeOf(() => doc.begin()),
    'INTERNAL',
  );
  doc.abort(tx);
  assert.equal(
    codeOf(() => tx.set('/name', 'late')),
    'INTERNAL',
    'a finished transaction takes no more operations',
  );
  assert.equal(
    codeOf(() => doc.commit(tx, { method: 'x', summary: 'x' })),
    'INTERNAL',
  );
  assert.equal(doc.project.name, 'Test');
});

test('values put into the project are copies: the caller keeps no way to change it later', () => {
  const doc = make();
  const value: { id: number; name: string; tags: string[] } = { id: 9, name: 'Z', tags: ['a'] };
  edit(doc, (tx) => tx.insert('/scenes/0/entities/-', value as unknown as Json));
  value.tags.push('hacked');
  value.name = 'hacked';
  const e = ((doc.project.scenes as RJson[])[0] as { entities: { name: string; tags: string[] }[] }).entities[2];
  assert.equal(e?.name, 'Z');
  assert.deepEqual(e?.tags, ['a']);
});

test('a project file the engine would refuse for its size is refused when the change that made it is committed (the file is the formatted text, in bytes)', () => {
  const doc = make();
  // 6 million three-byte characters: fewer characters than the engine's 16 MiB, and 18 MB of file, which is more.
  assert.ok(6_000_000 < DOCUMENT_LIMITS.projectBytes);
  const refused = (() => {
    try {
      edit(doc, (tx) => tx.set('/note', '\u20ac'.repeat(6_000_000)));
      return undefined;
    } catch (e) {
      return e instanceof CommandError ? e : undefined;
    }
  })();
  assert.equal(refused?.code, 'VALIDATION_FAILED');
  assert.match(refused?.message ?? '', /project file would be \d+ bytes long; the engine loads at most 16777216/);
  assert.equal(doc.project.note, undefined, 'nothing was changed');
  // Plain characters up to the limit are fine: 12 million bytes of text is a big project and a loadable one.
  edit(doc, (tx) => tx.set('/note', 'x'.repeat(12_000_000)));
  const note: unknown = doc.project.note;
  assert.equal(typeof note === 'string' ? note.length : -1, 12_000_000);
});

test('a story of many small steps cannot grow past what the engine loads, although its compact JSON is far below the limit', () => {
  const doc = make();
  // Each choice is 33 characters of compact JSON and, eight levels in, about 200 of the file.
  const choices = (depth: number): Json =>
    depth === 0
      ? [...Array(6)].map((_, i) => ({ type: 'add', var: 'abcdef'[i] as string, value: 1 }))
      : // biome-ignore lint/suspicious/noThenProperty: a step of a story, not a promise.
        [{ type: 'if', when: { var: 'a', gt: depth }, then: choices(depth - 1) }];
  const dialogue = (n: number): Json => ({ id: `d${n}`, passages: [...Array(150)].map((_, i) => ({ id: `p${i}`, steps: choices(7) })) });
  edit(doc, (tx) => tx.set('/story', { dialogues: [] }));
  let refused: string | undefined;
  for (let n = 0; n < 200 && refused === undefined; n++) {
    try {
      edit(doc, (tx) => tx.insert('/story/dialogues/-', dialogue(n)));
    } catch (e) {
      refused = (e as Error).message;
    }
  }
  assert.match(refused ?? '', /project file would be \d+ bytes long; the engine loads at most/);
  const file = new TextEncoder().encode(formatProject(doc.project, undefined)).length;
  assert.ok(file <= DOCUMENT_LIMITS.projectBytes, `the project that was kept is a file of ${file} bytes`);
  assert.ok(JSON.stringify(doc.project).length < DOCUMENT_LIMITS.projectBytes / 4, 'the compact JSON alone never gave it away');
});
