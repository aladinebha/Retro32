/**
 * The document commands against the real project rules and a real folder:
 * what an agent does to build a project, what the disk store does to it, and
 * what must hold however it is driven.
 */
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  ASSET_FIELDS,
  assertSupported,
  BUILTIN_NOTES,
  COMPONENT_NAMES,
  CommandError,
  formatProject,
  type JsonObject,
  newProject,
  type Schema,
  validate,
} from '@retro32/commands';
import { BUILTIN_SOURCES } from '@retro32/runtime';
import { everyFile, type Rig, reader, rig, savedIn } from './command-rig.ts';
import { generatedFiles } from './commands-docs.ts';
import { createHost, measureBuiltins } from './headless/host.ts';
import { validateProject } from './project-validate.ts';

const root = new URL('../../', import.meta.url).pathname;
const schema = JSON.parse(readFileSync(`${root}protocol/project-schema/project.schema.json`, 'utf8')) as Schema;

function cpFolder(from: string, to: string): void {
  cpSync(from, to, { recursive: true });
}

const heroScript = "import { Behavior } from 'retro32';\nexport default class Hero extends Behavior {}\n";

async function smallGame(r: Rig): Promise<void> {
  await r.call('project.create', { id: 'coin-dash', name: 'Coin Dash', kind: '2d' });
  await r.call('commands.batch', {
    commands: [
      { method: 'asset.add', params: { id: 'hero', kind: 'atlas', source: 'builtin:hero' } },
      { method: 'asset.add', params: { id: 'coin', kind: 'atlas', source: 'builtin:coin' } },
      { method: 'script.write', params: { path: 'scripts/hero.ts', asset: 'hero-script', source: heroScript } },
      {
        method: 'entity.create',
        params: {
          scene: 'main',
          name: 'Hero',
          components: { Transform2D: { position: [32, 100] }, SpriteRenderer: { atlas: 'hero' }, Script: { script: 'hero-script' } },
        },
      },
      {
        method: 'entity.create',
        params: { scene: 'main', name: 'Coin', components: { Transform2D: { position: [100, 100] }, SpriteRenderer: { atlas: 'coin' }, Tags: ['coin'] } },
      },
    ],
  });
}

test('every command has a schema the validator supports, and every example is a call its own schema accepts', () => {
  const r = createHost();
  assert.ok(r.dispatcher.catalog.size >= 40, `only ${r.dispatcher.catalog.size} commands`);
  for (const d of r.dispatcher.catalog.values()) {
    assertSupported(d.params, `${d.name}.params`);
    assertSupported(d.result, `${d.name}.result`);
    assert.ok(d.description.length > 40, `${d.name}: describe it`);
    assert.ok(d.title.length > 3);
    for (const ex of d.examples) assert.deepEqual(validate(d.params, ex.params), [], `${d.name}: example "${ex.title}"`);
    if (d.mutates) assert.ok('ifRevision' in (d.params.properties as object), `${d.name} takes ifRevision`);
    if (d.transactional) assert.ok('dryRun' in (d.params.properties as object), `${d.name} takes dryRun`);
  }
});

test('the component fields that name an asset are the ones the project schema has', () => {
  const components =
    (schema.$defs as unknown as Record<string, { properties: Record<string, { properties: Record<string, { $ref?: string }> }> }>).components?.properties ?? {};
  const inSchema = Object.entries(components).flatMap(([component, c]) =>
    Object.entries(c.properties ?? {}).flatMap(([field, f]) => (f.$ref === '#/$defs/assetId' ? [`${component}.${field}`] : [])),
  );
  assert.deepEqual(ASSET_FIELDS.map((f) => `${f.component}.${f.field}`).sort(), inSchema.sort());
});

test('the component names the commands know are the ones the project schema has', () => {
  const defs = (schema.$defs as Record<string, { properties: Record<string, unknown> }>).components as { properties: Record<string, unknown> };
  assert.deepEqual([...COMPONENT_NAMES].sort(), Object.keys(defs.properties).sort());
});

test('the notes on built-in assets cover exactly the built-in sources, and every suggested grid fits its image', () => {
  assert.deepEqual(BUILTIN_NOTES.map((n) => n.source).sort(), [...BUILTIN_SOURCES.keys()].sort());
  const sizes = new Map(measureBuiltins().map((b) => [b.source, b]));
  for (const n of BUILTIN_NOTES) {
    const m = sizes.get(n.source);
    assert.ok(m, n.source);
    assert.equal(n.kinds.includes('mesh'), m.type === 'mesh', `${n.source}: kinds match what the source is`);
    if (n.grid && m.width && m.height) {
      const rows = Math.ceil(n.grid.frames / n.grid.columns);
      assert.ok(Math.min(n.grid.columns, n.grid.frames) * n.grid.cell[0] <= m.width, `${n.source}: grid is wider than the image`);
      assert.ok(rows * n.grid.cell[1] <= m.height, `${n.source}: grid is taller than the image`);
    }
  }
});

test('the example projects are in canonical form, so saving a project that did not change changes no byte', () => {
  for (const name of ['coin-run', 'gem-garden', 'empty-2d', 'empty-3d', 'empty-hybrid']) {
    const file = `${root}examples/${name}/project.json`;
    const text = readFileSync(file, 'utf8');
    assert.equal(formatProject(JSON.parse(text), schema), text, `${name} is not canonical (rewrite it with formatProject)`);
  }
});

test('each template makes a valid project, and the project can be saved, opened again and saved again with the same bytes', async (t) => {
  for (const kind of ['2d', '3d', 'hybrid']) {
    const r = rig(t);
    const res = await r.call('project.create', { id: `new-${kind}`, name: `New ${kind}`, kind });
    assert.equal(res.kind, kind);
    assert.deepEqual(validateProject(r.doc.project), []);
    assert.equal(r.doc.dirty, false, 'a new project has no unsaved changes');
    await r.call('project.save');
    const first = everyFile(r.dir);
    assert.deepEqual([...first.keys()], ['project.json', 'scenes/main.json']);
    assert.deepEqual((await savedIn(r.dir)).project, r.doc.project);
    // The same project as one file, the way a person might write it by hand.
    const again = rig(t);
    writeFileSync(join(again.dir, 'project.json'), formatProject(r.doc.project, schema));
    const opened = await again.call('project.open');
    assert.equal(opened.valid, true);
    await again.call('project.save');
    assert.deepEqual(everyFile(again.dir), first, 'the second save writes the same bytes');
  }
});

test('building a small game: entities, components, assets and a script, all through commands', async (t) => {
  const r = rig(t);
  await smallGame(r);
  assert.deepEqual(validateProject(r.doc.project), []);

  const outline = await r.call('project.outline');
  assert.deepEqual(outline.scripts, ['scripts/hero.ts']);
  assert.equal(outline.valid, true);
  assert.deepEqual(
    (outline.assets as { id: string }[]).map((a) => a.id),
    ['hero', 'coin', 'hero-script'],
  );
  const list = await r.call('entity.list', { scene: 'main', has: 'SpriteRenderer' });
  assert.deepEqual(
    (list.entities as { name: string }[]).map((e) => e.name),
    ['Hero', 'Coin'],
  );
  assert.equal((await r.call('entity.list', { scene: 'main', tag: 'coin' })).total, 1);
  assert.equal((await r.call('entity.list', { scene: 'main', name: 'hER' })).total, 1);
  const page = await r.call('entity.list', { scene: 'main', limit: 1 });
  assert.equal(page.next, 1);
  assert.equal(((await r.call('entity.list', { scene: 'main', limit: 1, after: page.next })).entities as { id: number }[])[0]?.id, 2);

  // merge, replace, remove
  const moved = await r.call('component.set', { scene: 'main', entity: 2, name: 'Transform2D', value: { position: [40, 100], rotation: 0.5 } });
  assert.deepEqual(moved.value, { position: [40, 100], rotation: 0.5 });
  const kept = await r.call('component.set', { scene: 'main', entity: 2, name: 'Transform2D', value: { position: [50, 100] } });
  assert.deepEqual(kept.value, { position: [50, 100], rotation: 0.5 }, 'a merge keeps what it does not mention');
  const replaced = await r.call('component.set', { scene: 'main', entity: 2, name: 'Transform2D', value: { position: [1, 2] }, replace: true });
  assert.deepEqual(replaced.value, { position: [1, 2] });
  assert.equal((await r.call('component.set', { scene: 'main', entity: 2, name: 'Transform2D', value: { rotation: null } })).changed, false);
  assert.equal((await r.fail('component.remove', { scene: 'main', entity: 2, name: 'Transform2D' })).code, 'VALIDATION_FAILED', 'a sprite needs its transform');
  await r.call('component.remove', { scene: 'main', entity: 2, name: 'Script' });
  assert.equal((await r.fail('component.get', { scene: 'main', entity: 2, name: 'Script' })).code, 'NOT_FOUND');

  // references are kept honest
  assert.match(
    (await r.fail('component.set', { scene: 'main', entity: 2, name: 'SpriteRenderer', value: { atlas: 'missing' } })).message,
    /SpriteRenderer\/atlas asset "missing" does not exist/,
  );
  assert.match((await r.fail('asset.remove', { id: 'hero' })).message, /does not exist/);
  await r.call('entity.update', { scene: 'main', id: 3, parent: 2 });
  assert.equal((await r.fail('entity.update', { scene: 'main', id: 2, parent: 3 })).code, 'INVALID_STATE', 'no cycles');
  const gone = await r.call('entity.delete', { scene: 'main', id: 2 });
  assert.deepEqual(gone.removed, [2, 3], 'children go with their parent');
  const next = await r.call('entity.create', { scene: 'main', name: 'Again' });
  assert.equal(next.id, 4, 'ids are not reused');
  await r.call('asset.remove', { id: 'hero' });
  assert.equal(r.doc.undoDepth > 3, true);
});

test('entities from elsewhere are put into a scene with new ids: links among them stay, links to what did not come along go', async (t) => {
  const r = rig(t);
  await smallGame(r);
  const before = r.doc.undoDepth;
  const entities = [
    { id: 70, name: 'Boat', components: { Transform2D: { position: [5, 6] } } },
    { id: 71, name: 'Sail', parent: 70, components: { Transform2D: {} } },
    { id: 72, name: 'Eye', parent: 999, components: { Transform2D: {}, Camera2D: { follow: 71 } } },
    { id: 73, name: 'Lost eye', components: { Transform2D: {}, Camera2D: { follow: 998, zoom: 2 } } },
  ];
  const { copies } = (await r.call('entity.insert', { scene: 'main', entities })) as { copies: { from: number; id: number }[] };
  const to = Object.fromEntries(copies.map((c) => [c.from, c.id]));
  const get = async (from: number) =>
    (await r.call('entity.get', { scene: 'main', id: to[from] as number })).entity as { name: string; parent?: number; components: JsonObject };
  assert.equal(r.doc.undoDepth, before + 1, 'one change');
  assert.deepEqual((await get(70)).components, { Transform2D: { position: [5, 6] } });
  assert.equal((await get(71)).parent, to[70]);
  assert.equal((await get(72)).parent, undefined, 'a parent that is not among them is left behind');
  assert.equal(((await get(72)).components.Camera2D as { follow: number }).follow, to[71]);
  assert.deepEqual((await get(73)).components.Camera2D, { zoom: 2 }, 'nothing here to follow');
  const under = (await r.call('entity.insert', { scene: 'main', entities: entities.slice(0, 2), parent: 2 })) as { copies: { id: number }[] };
  assert.equal(((await r.call('entity.get', { scene: 'main', id: under.copies[0]?.id as number })).entity as { parent: number }).parent, 2);
  assert.equal((await r.fail('entity.insert', { scene: 'main', entities: [entities[0], entities[0]] as never })).code, 'INVALID_PARAMS', 'an id twice');
  assert.equal((await r.fail('entity.insert', { scene: 'main', entities, parent: 5555 })).code, 'NOT_FOUND');
});

test('a group stands in the middle of what is in it, and everything stays where it was', async (t) => {
  const r = rig(t);
  await smallGame(r);
  const make = async (name: string, position: number[], parent?: number): Promise<number> =>
    (await r.call('entity.create', { scene: 'main', name, components: { Transform2D: { position } }, ...(parent === undefined ? {} : { parent }) }))
      .id as number;
  const a = await make('A', [10, 20]);
  const b = await make('B', [30, 60]);
  const kid = await make('Kid', [1, 1], a);
  const depth = r.doc.undoDepth;
  const id = (await r.call('entity.group', { scene: 'main', ids: [a, b], name: 'Pair' })).id as number;
  assert.equal(r.doc.undoDepth, depth + 1, 'one change');
  const get = async (e: number) =>
    (await r.call('entity.get', { scene: 'main', id: e })).entity as { parent?: number; components: { Transform2D: JsonObject } };
  assert.deepEqual((await get(id)).components.Transform2D.position, [20, 40]);
  assert.deepEqual([(await get(a)).parent, (await get(a)).components.Transform2D.position], [id, [-10, -20]]);
  assert.deepEqual([(await get(b)).parent, (await get(b)).components.Transform2D.position], [id, [10, 20]]);
  assert.equal((await get(kid)).parent, a);
  assert.equal((await r.fail('entity.group', { scene: 'main', ids: [a, 2], name: 'x' })).code, 'INVALID_STATE', 'they are not beside each other');
  await r.call('history.undo');
  assert.deepEqual([(await get(a)).parent, (await get(a)).components.Transform2D.position], [undefined, [10, 20]]);
});

test('duplicating an entity copies its subtree with new ids, keeps the links among the copies, and is one change to undo', async (t) => {
  const r = rig(t);
  await smallGame(r);
  const group = (await r.call('entity.create', { scene: 'main', name: 'Group', components: { Transform2D: {} } })).id as number;
  const a = (await r.call('entity.create', { scene: 'main', name: 'Child A', parent: group, components: { Transform2D: {}, Tags: ['kid'] } })).id as number;
  const chase = (await r.call('entity.create', { scene: 'main', name: 'Chase', parent: group, components: { Transform2D: {}, Camera2D: { follow: a } } }))
    .id as number;
  const grandchild = (await r.call('entity.create', { scene: 'main', name: 'Grandchild', parent: a, components: { Transform2D: { position: [3, 4] } } }))
    .id as number;
  const before = r.doc.undoDepth;
  const original = JSON.stringify(r.doc.project);

  const done = await r.call('entity.duplicate', { scene: 'main', id: group });
  const copies = done.copies as { from: number; id: number }[];
  assert.deepEqual(copies.map((c) => c.from).sort(), [group, a, chase, grandchild].sort());
  const copy = Object.fromEntries(copies.map((c) => [c.from, c.id]));
  assert.equal(done.id, copy[group]);
  assert.ok(
    copies.every((c) => c.id > grandchild),
    'new ids are above every id the scene had',
  );
  assert.equal(r.doc.undoDepth, before + 1, 'one change');

  const entities = (
    (await r.call('scene.get', { id: 'main', entities: 'full' })).scene as { entities: { id: number; name: string; parent?: number; components: JsonObject }[] }
  ).entities;
  const byId = new Map(entities.map((e) => [e.id, e]));
  assert.equal(byId.get(copy[group] as number)?.name, 'Group copy');
  assert.equal(byId.get(copy[a] as number)?.name, 'Child A', 'only the copy of the entity itself is renamed');
  assert.equal(byId.get(copy[a] as number)?.parent, copy[group], 'a copied child is under the copied parent');
  assert.equal(byId.get(copy[grandchild] as number)?.parent, copy[a]);
  assert.deepEqual(byId.get(copy[grandchild] as number)?.components, { Transform2D: { position: [3, 4] } });
  assert.deepEqual(
    (byId.get(copy[chase] as number)?.components.Camera2D as { follow: number }).follow,
    copy[a],
    'a camera follows the copy of what it followed',
  );
  assert.equal((byId.get(chase)?.components.Camera2D as { follow: number }).follow, a, 'the original camera is untouched');
  assert.deepEqual(byId.get(copy[a] as number)?.components.Tags, ['kid']);

  // A copy of one child stays under its parent, and a copy of something that is followed from outside keeps being followed by the original camera only.
  const one = await r.call('entity.duplicate', { scene: 'main', id: a });
  assert.equal(((await r.call('entity.get', { scene: 'main', id: one.id as number })).entity as { parent: number }).parent, group);
  assert.equal((await r.fail('entity.duplicate', { scene: 'main', id: 999 })).code, 'NOT_FOUND');

  await r.call('history.undo');
  await r.call('history.undo');
  assert.equal(JSON.stringify(r.doc.project), original, 'two undos remove both duplications completely');
  assert.ok(
    ((await r.call('entity.create', { scene: 'main', name: 'Next' })).id as number) > (one.id as number),
    'ids of undone copies are not given out again',
  );
});

test('prefabs, scenes and the entry scene', async (t) => {
  const r = rig(t);
  await smallGame(r);
  await r.call('prefab.set', { id: 'spark', name: 'Spark', components: { Transform2D: {}, SpriteRenderer: { atlas: 'coin' } } });
  assert.equal(((await r.call('prefab.list')).prefabs as unknown[]).length, 1);
  assert.equal((await r.call('prefab.set', { id: 'spark', name: 'Spark 2', components: { Transform2D: {} } })).created, false);
  assert.equal(((await r.call('prefab.get', { id: 'spark' })).prefab as { name: string }).name, 'Spark 2');
  await r.call('prefab.delete', { id: 'spark' });
  assert.equal((await r.fail('prefab.get', { id: 'spark' })).code, 'NOT_FOUND');

  await r.call('scene.create', { id: 'bonus', name: 'Bonus' });
  assert.equal((await r.fail('scene.create', { id: 'bonus', name: 'Again' })).code, 'INVALID_STATE');
  await r.call('entity.create', { scene: 'bonus', name: 'Cam', components: { Transform2D: {}, Camera2D: {} } });
  assert.equal((await r.call('entity.list', { scene: 'bonus' })).total, 1);
  assert.equal((await r.fail('scene.get', { id: 'nothing' })).code, 'NOT_FOUND');
  assert.equal((await r.fail('scene.delete', { id: 'main' })).code, 'INVALID_STATE', 'the entry scene stays');
  await r.call('project.update', { entryScene: 'bonus', settings: { simulation: { seed: 9 }, render2d: { virtualWidth: 256 } } });
  assert.equal((r.doc.project.settings as { simulation: { seed: number } }).simulation.seed, 9);
  assert.equal(r.doc.project.entryScene, 'bonus');
  assert.equal((await r.fail('project.update', { settings: { render2d: { virtualWidth: 5 } } })).code, 'VALIDATION_FAILED');
  assert.equal((await r.fail('project.update', { settings: { simulation: null } })).code, 'VALIDATION_FAILED');
  await r.call('project.update', { publish: { next: '../chapter-2/' } });
  assert.equal((r.doc.project.publish as { next: string }).next, '../chapter-2/');
  // Only a folder beside the game: a project cannot send its player anywhere else.
  for (const next of ['https://example.com/', '//example.com/', '../../up/', '../a/b/', '../Two/', 'here/', '../chapter-2'])
    assert.equal((await r.fail('project.update', { publish: { next } })).code, 'INVALID_PARAMS', next);
  await r.call('project.update', { publish: { next: null } });
  assert.equal('next' in (r.doc.project.publish as object), false);
  await r.call('project.update', { publish: { picture: 'low' } });
  assert.equal((r.doc.project.publish as { picture: string }).picture, 'low');
  assert.equal((await r.fail('project.update', { publish: { picture: 'fitting' } })).code, 'INVALID_PARAMS');

  // deleting a scene is something a person has to approve
  const e = await r.fail('scene.delete', { id: 'main' });
  assert.equal(e.code, 'CONFIRMATION_REQUIRED');
  assert.match(r.prompts.at(-1) ?? '', /delete scene "main" with 3 entities/);
  assert.equal((await r.approve('scene.delete', { id: 'main' })).removedEntities, 3);
  assert.equal(((await r.call('scene.list')).scenes as unknown[]).length, 1);
});

test('undo and redo through the commands, with the whole history', async (t) => {
  const r = rig(t);
  await smallGame(r);
  const before = JSON.stringify(r.doc.project);
  await r.call('component.set', { scene: 'main', entity: 2, name: 'Transform2D', value: { position: [9, 9] } });
  await r.call('entity.create', { scene: 'main', name: 'Extra' });
  const hist = await r.call('history.list');
  assert.equal(hist.undoDepth, 3);
  assert.equal(hist.nextUndo, 'create entity 4 "Extra" in "main"');
  await r.call('history.undo', { steps: 2 });
  assert.equal(JSON.stringify(r.doc.project), before);
  assert.equal(((await r.call('history.redo')).redone as unknown[]).length, 1);
  assert.deepEqual((await r.call('entity.get', { scene: 'main', id: 2 })).entity, (r.doc.project.scenes as { entities: unknown[] }[])[0]?.entities[1]);
  await r.call('history.undo', { steps: 99 });
  assert.equal(r.doc.undoDepth, 0);
  assert.equal(r.doc.files.size, 0, 'the script is gone too');
  assert.equal(r.doc.project.assets === undefined || (r.doc.project.assets as unknown[]).length === 0, true);
  assert.equal((await r.fail('history.undo')).code, 'INVALID_STATE');
});

test('save and open: confirmations for what cannot be undone, and nothing else asks', async (t) => {
  const r = rig(t);
  assert.equal((await r.fail('project.outline')).code, 'INVALID_STATE', 'no project yet');
  assert.equal((await r.fail('project.open')).code, 'NOT_FOUND', 'nothing on disk yet');
  await smallGame(r);

  await r.call('project.save');
  assert.deepEqual(r.prompts, [], 'saving where nothing was is not a question');
  assert.equal(existsSync(join(r.dir, 'scripts', 'hero.ts')), true);
  assert.equal(r.doc.dirty, false);

  // unsaved work is not thrown away without a person's say
  await r.call('entity.create', { scene: 'main', name: 'Unsaved' });
  assert.equal(r.doc.dirty, true);
  const create = await r.fail('project.create', { id: 'other', name: 'Other', kind: '3d' });
  assert.equal(create.code, 'CONFIRMATION_REQUIRED');
  assert.match(r.prompts.at(-1) ?? '', /discard the unsaved changes of project "coin-dash"/);
  assert.equal((await r.fail('project.open')).code, 'CONFIRMATION_REQUIRED');
  assert.equal(r.doc.project.id, 'coin-dash');
  await r.call('project.save');

  // the folder changed behind our back: overwriting needs approval
  const file = join(r.dir, 'project.json');
  writeFileSync(file, readFileSync(file, 'utf8').replace('"Coin Dash"', '"Coin Dash (edited by hand)"'));
  await r.call('entity.create', { scene: 'main', name: 'More' });
  const over = await r.fail('project.save');
  assert.equal(over.code, 'CONFIRMATION_REQUIRED');
  assert.match(r.prompts.at(-1) ?? '', /overwrite changes made in the project folder/);
  await r.approve('project.save', {});
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).name, 'Coin Dash');

  // a project this session never read, over one that is there
  const fresh = rig(t);
  writeFileSync(join(fresh.dir, 'project.json'), readFileSync(file, 'utf8'));
  await fresh.call('project.create', { id: 'brand-new', name: 'Brand new', kind: '2d' });
  const clash = await fresh.fail('project.save');
  assert.equal(clash.code, 'CONFIRMATION_REQUIRED');
  assert.match(fresh.prompts.at(-1) ?? '', /overwrite the project that is in the project folder/);

  // files the project no longer has are removed only with approval
  await r.call('script.delete', { path: 'scripts/hero.ts', removeAsset: true }).catch(async () => {
    // the entity still uses the script asset: take it off first
    await r.call('commands.batch', {
      commands: [
        { method: 'component.remove', params: { scene: 'main', entity: 2, name: 'Script' } },
        { method: 'script.delete', params: { path: 'scripts/hero.ts', removeAsset: true } },
      ],
    });
  });
  assert.equal(existsSync(join(r.dir, 'scripts', 'hero.ts')), true, 'still on disk: not saved yet');
  const gone = await r.fail('project.save');
  assert.equal(gone.code, 'CONFIRMATION_REQUIRED');
  assert.match(r.prompts.at(-1) ?? '', /delete 1 file from the project folder "[^"]+" that this project no longer has: scripts\/hero\.ts/);
  const saved = await r.approve('project.save', {});
  assert.equal(saved.removed, 1);
  assert.equal(existsSync(join(r.dir, 'scripts', 'hero.ts')), false);
});

test('a save that would lose content asks a person once, says everything it loses, and the approval covers only what was shown', async (t) => {
  const r = rig(t);
  await smallGame(r);
  await r.call('project.save');
  const file = join(r.dir, 'project.json');
  /** The person says no to what is on the screen (a session may have only three requests waiting). */
  const deny = (e: CommandError): void => {
    assert.equal(r.confirmations.decide((e.data as { confirmation: { id: string } }).confirmation.id, false), true);
  };

  // adding and changing things is free
  const extra = await r.call('entity.create', { scene: 'main', name: 'Extra' });
  await r.call('component.set', { scene: 'main', entity: 2, name: 'Transform2D', value: { position: [7, 7] } });
  await r.call('project.save');
  assert.deepEqual(r.prompts, [], 'a save that only adds or changes asks nobody');

  // taking out something that is on disk is not: a person sees what
  await r.call('entity.delete', { scene: 'main', id: extra.id as number });
  const asked = await r.fail('project.save');
  assert.equal(asked.code, 'CONFIRMATION_REQUIRED');
  deny(asked);
  assert.match(
    r.prompts.at(-1) ?? '',
    /replace what the project folder "[^"]+" holds with a project that loses content: removes 1 entity \("Extra"\) from scene "main"/,
  );
  assert.match(readFileSync(join(r.dir, 'scenes/main.json'), 'utf8'), /Extra/, 'nothing was written');
  await r.call('history.undo');
  await r.call('project.save'); // the entity is back, so there is nothing to lose any more
  assert.equal(r.prompts.length, 1, 'no second question');

  // every entity of the scene, in one batch: the agent could not delete the scene, but it can empty it
  const ids = ((await r.call('entity.list', { scene: 'main' })).entities as { id: number }[]).map((e) => e.id);
  await r.call('commands.batch', { commands: ids.map((id) => ({ method: 'entity.delete', params: { scene: 'main', id } })) });
  deny(await r.fail('project.save'));
  assert.match(r.prompts.at(-1) ?? '', /removes \d+ entities \(.*\) from scene "main" \(\d+ → 0\)/);
  await r.call('history.undo');

  // a script that is emptied
  await r.call('script.write', { path: 'scripts/hero.ts', source: `${heroScript}// ${'a long comment so the file is worth keeping '.repeat(12)}\n` });
  await r.call('project.save');
  await r.call('script.write', { path: 'scripts/hero.ts', source: 'export {};\n' });
  deny(await r.fail('project.save'));
  assert.match(r.prompts.at(-1) ?? '', /makes scripts\/hero\.ts much smaller \(\d+ → 11 characters\)/);
  await r.call('history.undo');

  // the approval is for what was shown: when the folder changes before the repeat, it is a new question that says both things
  const doomed = await r.call('entity.create', { scene: 'main', name: 'Doomed' });
  await r.call('project.save');
  await r.call('entity.delete', { scene: 'main', id: doomed.id as number });
  const first = await r.fail('project.save');
  const id = (first.data as { confirmation: { id: string } }).confirmation.id;
  assert.equal(r.confirmations.decide(id, true), true);
  writeFileSync(file, readFileSync(file, 'utf8').replace('"Coin Dash"', '"Coin Dash (by hand)"'));
  const again = await r.fail('project.save', { confirmation: id });
  assert.match(again.message, /changed since it was approved/);
  assert.match(
    r.prompts.at(-1) ?? '',
    /overwrite changes made in the project folder[^;]*; replace what the project folder "[^"]+" holds with a project that loses content: removes 1 entity \("Doomed"\)/,
  );
  assert.match(readFileSync(file, 'utf8'), /Coin Dash \(by hand\)/, 'the hand edit is still there: nothing was overwritten');
  const done = await r.approve('project.save', {});
  assert.equal(done.saved, true);
  assert.doesNotMatch(readFileSync(join(r.dir, 'scenes/main.json'), 'utf8'), /Doomed/);
  assert.match(readFileSync(file, 'utf8'), /"Coin Dash"/);
});

test('a save is all or nothing for the files: when writing fails, no file has been replaced and no temporary file is left behind', async (t) => {
  const r = rig(t);
  await smallGame(r);
  await r.call('project.save');
  await r.call('commands.batch', {
    commands: [
      { method: 'script.write', params: { path: 'scripts/hero.ts', source: `${heroScript}// changed\n` } },
      { method: 'script.write', params: { path: 'scripts/sub/b.ts', source: heroScript } },
      { method: 'entity.create', params: { scene: 'main', name: 'Late' } },
    ],
  });
  // a plain file where the second script needs a folder: the write fails after the first script was staged
  writeFileSync(join(r.dir, 'scripts', 'sub'), 'a file where a folder is needed');
  const before = everyFile(r.dir);
  const failed = await r.fail('project.save');
  assert.match(failed.message, /could not be written/);
  assert.match(failed.message, /What was there is unchanged\./);
  assert.deepEqual(everyFile(r.dir), before, 'every file is as it was, and no temporary one is left');
  assert.equal(r.doc.dirty, true, 'and the project is still unsaved');
});

test('files that cannot be read as the project means them are refused before they are read: too large, or not UTF-8 (a save would change their bytes)', async (t) => {
  const r = rig(t);
  await smallGame(r);
  await r.call('project.save');

  writeFileSync(join(r.dir, 'scripts', 'bytes.ts'), Buffer.from([0x65, 0xff, 0xfe, 0x41]));
  const odd = await rig(t);
  cpFolder(r.dir, odd.dir);
  const e = await odd.fail('project.open');
  assert.equal(e.code, 'VALIDATION_FAILED');
  assert.match(e.message, /scripts\/bytes\.ts is not valid UTF-8 text/);
  rmSync(join(odd.dir, 'scripts', 'bytes.ts'));

  writeFileSync(join(odd.dir, 'scripts', 'huge.ts'), Buffer.alloc(4_300_000, 0x61));
  const big = await odd.fail('project.open');
  assert.equal(big.code, 'LIMIT_EXCEEDED');
  assert.match(big.message, /scripts\/huge\.ts is 4300000 bytes/);
});

test('the project folder is the only place touched: links are not followed, other files are left alone, hostile files are refused', async (t) => {
  const r = rig(t);
  await smallGame(r);
  await r.call('project.save');

  // a file the project does not know about stays where it is, however the project changes
  writeFileSync(join(r.dir, 'notes.txt'), 'mine');
  mkdirSync(join(r.dir, 'scripts', 'extra'));
  writeFileSync(join(r.dir, 'scripts', 'readme.md'), 'not a script');
  await r.call('project.save');
  assert.equal(readFileSync(join(r.dir, 'notes.txt'), 'utf8'), 'mine');
  assert.equal(readFileSync(join(r.dir, 'scripts', 'readme.md'), 'utf8'), 'not a script');

  // a link to a folder elsewhere is not read through or written through
  const outside = mkdtempSync(join(tmpdir(), 'r32-outside-'));
  t.after(() => rmSync(outside, { recursive: true, force: true }));
  writeFileSync(join(outside, 'secret.ts'), 'export const secret = 1;');
  const linked = rig(t);
  writeFileSync(join(linked.dir, 'project.json'), formatProject(newProject('2d', 'linked', 'Linked'), schema));
  symlinkSync(outside, join(linked.dir, 'scripts'));
  const opened = await linked.call('project.open');
  assert.equal(opened.files, 0, 'nothing is read through a linked folder');
  await linked.call('commands.batch', { commands: [{ method: 'script.write', params: { path: 'scripts/a.ts', source: heroScript } }] });
  const refused = await linked.fail('project.save');
  assert.match(refused.message, /symbolic link/);
  assert.equal(existsSync(join(outside, 'a.ts')), false, 'nothing was written outside the folder');

  // hostile project files
  const bad = rig(t);
  writeFileSync(join(bad.dir, 'project.json'), '{"name":"x","name":"y"}');
  assert.match((await bad.fail('project.open')).message, /key "name" twice/);
  writeFileSync(join(bad.dir, 'project.json'), '{"schemaVersion":1,"__proto__":{"polluted":true}}');
  assert.match((await bad.fail('project.open')).message, /not allowed/);
  assert.equal(({} as Record<string, unknown>).polluted, undefined);
  writeFileSync(join(bad.dir, 'project.json'), '[1,2]');
  assert.match((await bad.fail('project.open')).message, /must hold a JSON object/);
  writeFileSync(join(bad.dir, 'project.json'), 'nope');
  assert.match((await bad.fail('project.open')).message, /not valid JSON/);
  assert.equal(bad.doc.isOpen, false);

  // a project with problems opens (so it can be fixed) but is neither saved nor changed halfway
  const broken = rig(t);
  const doc = newProject('2d', 'broken', 'Broken');
  doc.name = '';
  writeFileSync(join(broken.dir, 'project.json'), JSON.stringify(doc));
  const open = await broken.call('project.open');
  assert.equal(open.valid, false);
  assert.match((open.issues as string[])[0] ?? '', /name/);
  assert.equal((await broken.fail('project.save')).code, 'VALIDATION_FAILED');
  assert.equal((await broken.fail('entity.create', { scene: 'main', name: 'x' })).code, 'VALIDATION_FAILED');
  await broken.call('project.update', { name: 'Fixed' });
  assert.equal((await broken.call('project.validate')).valid, true);
});

test('a read-only session can look at everything and change nothing; every changing command says so', async (t) => {
  const r = rig(t);
  await smallGame(r);
  const rev = r.doc.revision;
  const reads: [string, JsonObject][] = [
    ['api.describe', {}],
    ['project.outline', {}],
    ['project.validate', {}],
    ['project.get', { path: '/settings' }],
    ['project.schema', {}],
    ['history.list', {}],
    ['scene.list', {}],
    ['scene.get', { id: 'main' }],
    ['entity.list', { scene: 'main' }],
    ['entity.get', { scene: 'main', id: 2 }],
    ['component.get', { scene: 'main', entity: 2 }],
    ['prefab.list', {}],
    ['prefab.get', { id: 'none' }],
    ['asset.list', {}],
    ['asset.builtins', {}],
    ['picture.list', {}],
    ['sprite.get', { id: 'hero' }],
    ['sprite.colors', { id: 'hero' }],
    ['animation2D.preview', { id: 'hero', name: 'x' }],
    ['tilemap.query', { scene: 'main', entity: 2 }],
    ['mesh.get', { id: 'x' }],
    ['model.export', { scene: 'main', entity: 2 }],
    ['skeleton.query', { scene: 'main', entity: 2 }],
    ['animation3D.preview', { scene: 'main', entity: 2, name: 'x' }],
    ['sound.list', {}],
    ['look.list', {}],
    ['sound.presets', {}],
    ['sound.measure', { id: 'x' }],
    ['dialogue.list', {}],
    ['variable.list', {}],
    ['language.list', {}],
    ['language.lines', { id: 'fr' }],
    ['text.list', {}],
    ['voice.list', {}],
    ['progress.list', {}],
    ['cinematic.list', {}],
    ['cinematic.get', { id: 'x' }],
    ['note.list', {}],
    ['note.read', { name: 'x' }],
    ['progress.beginning', { id: 'none' }],
    ['dialogue.read', { id: 'x' }],
    ['script.list', {}],
    ['script.read', { path: 'scripts/hero.ts' }],
    ['script.validate', {}],
    ['script.getApi', {}],
    ['runtime.status', {}],
    ['runtime.state', {}],
    ['runtime.saved', {}],
    ['runtime.logs', {}],
    ['runtime.screenshot', {}],
    ['runtime.diff', { from: 'a' }],
    ['runtime.assert', { conditions: [{ tick: 0 }] }],
    ['replay.list', {}],
    ['replay.get', { name: 'x' }],
    ['test.list', {}],
    ['test.get', { name: 'x' }],
  ];
  for (const [m, p] of reads) {
    const e = await r.call(m, p, reader).then(
      () => undefined,
      (err: unknown) => err,
    );
    assert.ok(e === undefined || (e instanceof CommandError && e.code !== 'PERMISSION_DENIED'), `${m}: a read-only session may call it`);
  }
  const writes: [string, JsonObject][] = [
    ['project.create', { id: 'xyz', name: 'x', kind: '2d' }],
    ['project.open', {}],
    ['project.save', {}],
    ['project.update', { name: 'x' }],
    ['history.undo', {}],
    ['history.redo', {}],
    ['scene.create', { id: 'x', name: 'x' }],
    ['scene.update', { id: 'main', name: 'x' }],
    ['scene.delete', { id: 'main' }],
    ['cinematic.create', { id: 'x', scene: 'main', seconds: 1 }],
    ['cinematic.update', { id: 'x', bars: 0.1 }],
    ['cinematic.setTrack', { id: 'x', track: { id: 'a', type: 'look', keys: [] } }],
    ['cinematic.removeTrack', { id: 'x', track: 'a' }],
    ['cinematic.delete', { id: 'x' }],
    ['entity.create', { scene: 'main', name: 'x' }],
    ['entity.update', { scene: 'main', id: 2, name: 'x' }],
    ['entity.delete', { scene: 'main', id: 2 }],
    ['entity.duplicate', { scene: 'main', id: 2 }],
    ['entity.insert', { scene: 'main', entities: [{ id: 1, name: 'x' }] }],
    ['entity.group', { scene: 'main', ids: [2], name: 'x' }],
    ['component.set', { scene: 'main', entity: 2, name: 'Tags', value: [] }],
    ['component.remove', { scene: 'main', entity: 2, name: 'Tags' }],
    ['prefab.set', { id: 'x', name: 'x' }],
    ['prefab.delete', { id: 'x' }],
    ['asset.add', { id: 'x', kind: 'mesh', source: 'builtin:cube' }],
    ['mesh.createPrimitive', { id: 'x', primitive: 'cube' }],
    ['mesh.setGeometry', { id: 'x', size: [1, 2, 1] }],
    ['skeleton.create', { scene: 'main', entity: 2, bones: [{ name: 'arm' }] }],
    ['skeleton.addBone', { scene: 'main', entity: 2, name: 'arm' }],
    ['skeleton.attach', { scene: 'main', entity: 2, bone: 'arm', mesh: 'x' }],
    ['skeleton.mirror', { scene: 'main', entity: 2 }],
    ['animation3D.create', { scene: 'main', entity: 2, name: 'x' }],
    ['animation3D.setPose', { scene: 'main', entity: 2, name: 'x', time: 0, bones: { arm: { degrees: [0, 0, 0] } } }],
    ['animation3D.setKeyframes', { scene: 'main', entity: 2, name: 'x', duration: 1 }],
    ['animation3D.copyPose', { scene: 'main', entity: 2, name: 'x', from: 0, to: 1 }],
    ['animation3D.rename', { scene: 'main', entity: 2, name: 'x', to: 'y' }],
    ['animation3D.delete', { scene: 'main', entity: 2, name: 'x' }],
    ['animation3D.share', { scene: 'main', entity: 2 }],
    ['animation3D.unshare', { scene: 'main', entity: 2 }],
    ['character.create', { scene: 'main', kind: 'person' }],
    ['sprite.createHero', { scene: 'main', atlas: 'hero' }],
    ['asset.update', { id: 'hero', repeat: true }],
    ['sprite.setFont', { id: 'hero', chars: 'abcd' }],
    ['sprite.setPalette', { id: 'hero', name: 'x', colors: { '#000000': '#ffffff' } }],
    ['sprite.renamePalette', { id: 'hero', name: 'x', to: 'y' }],
    ['asset.rename', { id: 'hero', to: 'x' }],
    ['asset.remove', { id: 'hero' }],
    ['picture.delete', { path: 'assets/x.png' }],
    ['sprite.import', { id: 'x', data: 'AAAA' }],
    ['sound.import', { id: 'x', data: 'AAAA' }],
    ['model.import', { id: 'x', data: 'AAAA' }],
    ['sound.make', { id: 'x', preset: 'coin' }],
    ['look.set', { look: { preset: 'ps1' } }],
    ['particles.add', { scene: 'main', kind: 'snow' }],
    ['sound.set', { id: 'x', volume: 1 }],
    ['sound.delete', { path: 'assets/x.wav' }],
    ['sprite.draw', { id: 'x', palette: { r: '#f00' }, frames: [['r']] }],
    ['sprite.slice', { id: 'hero', cell: [32, 32] }],
    ['sprite.setFrameMetadata', { id: 'hero', pivot: null }],
    ['animation2D.create', { id: 'hero', name: 'x', frames: [0] }],
    ['animation2D.setFrames', { id: 'hero', name: 'x', fps: 1 }],
    ['animation2D.rename', { id: 'hero', name: 'x', to: 'y' }],
    ['animation2D.delete', { id: 'hero', name: 'x' }],
    ['tilemap.create', { scene: 'main', name: 'x', atlas: 'hero' }],
    ['tilemap.setCells', { scene: 'main', entity: 2, clear: true }],
    ['parallax.set', { scene: 'main', entity: 2 }],
    ['dialogue.write', { id: 'x', text: 'Hi' }],
    ['variable.set', { id: 'coins' }],
    ['variable.rename', { id: 'coins', to: 'gold' }],
    ['variable.delete', { id: 'coins' }],
    ['progress.set', { id: 'x', kind: 'chapter' }],
    ['progress.rename', { id: 'x', to: 'y' }],
    ['progress.delete', { id: 'x' }],
    ['note.write', { name: 'x', text: 'x' }],
    ['note.rename', { name: 'x', to: 'y' }],
    ['note.delete', { name: 'x' }],
    ['dialogue.rename', { id: 'x', to: 'y' }],
    ['dialogue.delete', { id: 'x' }],
    ['dialogue.setCharacter', { id: 'x' }],
    ['dialogue.deleteCharacter', { id: 'x' }],
    ['dialogue.createPlayer', { scene: 'main' }],
    ['script.write', { path: 'scripts/x.ts', source: '' }],
    ['script.delete', { path: 'scripts/hero.ts' }],
    ['commands.batch', { commands: [{ method: 'scene.list' }] }],
    ['runtime.run', {}],
    ['runtime.stop', {}],
    ['runtime.step', { ticks: 1 }],
    ['runtime.snapshot', { name: 'a' }],
    ['replay.save', { name: 'x' }],
    ['replay.delete', { name: 'x' }],
    ['replay.play', { name: 'x' }],
    ['language.original', { id: 'en' }],
    ['language.add', { id: 'fr' }],
    ['language.translate', { id: 'fr', lines: { '@game': 'x' } }],
    ['language.tidy', { id: 'fr' }],
    ['language.remove', { id: 'fr' }],
    ['text.set', { name: 'x', text: 'x' }],
    ['text.delete', { name: 'x' }],
    ['voice.set', { line: 'x', sound: null }],
    ['test.write', { name: 'x', test: { steps: [{ assert: [{ tick: 0 }] }] } }],
    ['test.delete', { name: 'x' }],
    ['test.run', {}],
  ];
  for (const [m, p] of writes) assert.equal((await r.fail(m, p, reader)).code, 'PERMISSION_DENIED', m);
  const cleared = await r.fail('runtime.logs', { clear: true }, reader);
  assert.equal(cleared.code, 'PERMISSION_DENIED', 'a read-only session may read the log but not clear it');
  assert.match(cleared.message, /"run" scope/);
  assert.equal(r.doc.revision, rev);
  const described = await r.call('api.describe', {}, reader);
  assert.ok(
    (described.commands as { name: string }[]).every((c) => !writes.some(([m]) => m === c.name)),
    'a read-only session is only shown what it may call',
  );
  assert.equal(new Set(writes.map(([m]) => m)).size + reads.length >= r.dispatcher.catalog.size, true, 'the lists above cover every command');
});

test('a hundred entities in one batch: one revision, fast, and undone in one step', async (t) => {
  const r = rig(t);
  await r.call('project.create', { id: 'many', name: 'Many', kind: '2d' });
  await r.call('asset.add', { id: 'coin', kind: 'atlas', source: 'builtin:coin' });
  const start = performance.now();
  const rev = r.doc.revision;
  const res = await r.call('commands.batch', {
    commands: Array.from({ length: 150 }, (_, i) => ({
      method: 'entity.create',
      params: { scene: 'main', name: `Coin ${i}`, components: { Transform2D: { position: [i * 8, 100] }, SpriteRenderer: { atlas: 'coin' }, Tags: ['coin'] } },
    })),
  });
  const ms = performance.now() - start;
  assert.equal(res.revision, rev + 1);
  assert.equal((await r.call('entity.list', { scene: 'main', tag: 'coin' })).total, 150);
  assert.ok(ms < 2000, `150 entities took ${ms.toFixed(0)} ms`);
  await r.call('history.undo');
  assert.equal((await r.call('entity.list', { scene: 'main' })).total, 1);
});

test('script commands: write, diagnostics, read, delete and the API text', async (t) => {
  const r = rig(t);
  await r.call('project.create', { id: 'scripted', name: 'Scripted', kind: '2d' });
  const api = await r.call('script.getApi');
  assert.match(String(api.declarations), /declare module 'retro32'/);
  const good = await r.call('script.write', { path: 'scripts/a.ts', asset: 'a', source: heroScript });
  assert.deepEqual(good.diagnostics, []);
  const bad = await r.call('script.write', {
    path: 'scripts/b.ts',
    source: "import { Behavior } from 'retro32';\nexport default class B extends Behavior { onUpdate() { Date.now(); } }\n",
  });
  assert.equal((bad.diagnostics as { code: string }[])[0]?.code, 'RETRO32-1001', 'the file is written, and the problem is reported');
  const checked = await r.call('script.validate');
  assert.equal(checked.ok, false);
  assert.equal(checked.checked, 2);
  assert.equal((await r.call('script.validate', { path: 'scripts/a.ts' })).ok, true);
  assert.equal((await r.call('script.read', { path: 'scripts/a.ts' })).source, heroScript);
  assert.equal((await r.fail('script.read', { path: 'scripts/zzz.ts' })).code, 'NOT_FOUND');
  assert.equal((await r.fail('script.write', { path: '../evil.ts', source: '' })).code, 'INVALID_PARAMS');
  assert.equal((await r.fail('script.write', { path: 'scripts/Evil.ts', source: '' })).code, 'INVALID_PARAMS');
  assert.equal((await r.fail('script.write', { path: 'scripts/big.ts', source: 'x'.repeat(262145) })).code, 'INVALID_PARAMS');
  assert.equal(
    (await r.fail('script.write', { path: 'scripts/c.ts', asset: 'a', source: heroScript })).code,
    'INVALID_STATE',
    'the asset id is taken by another script',
  );
  assert.equal((await r.fail('script.delete', { path: 'scripts/a.ts' })).code, 'VALIDATION_FAILED', 'its asset still names it');
  await r.call('script.delete', { path: 'scripts/a.ts', removeAsset: true });
  assert.equal(((await r.call('script.list')).scripts as unknown[]).length, 1);
  assert.equal((await r.fail('asset.add', { id: 'zz', kind: 'script', source: 'scripts/none.ts' })).code, 'NOT_FOUND');
});

test('scripts that share code: who uses what is listed, a change is held against every user, and what is used stays', async (t) => {
  const r = rig(t);
  await r.call('project.create', { id: 'shared', name: 'Shared', kind: '2d' });
  const user = (from: string, name = 'speed'): string =>
    `import { Behavior, log } from 'retro32';\nimport { ${name} } from '${from}';\nexport default class A extends Behavior { onStart() { log.info(String(${name}(2))); } }\n`;
  const early = await r.call('script.write', { path: 'scripts/hero.ts', asset: 'hero', source: user('./moves') });
  assert.deepEqual(
    (early.diagnostics as { code: string; message: string }[]).map((d) => [d.code, d.message]),
    [['RETRO32-1003', 'there is no script "scripts/moves.ts" to import']],
  );
  const moves = (name: string): string => `import { TWO } from './numbers';\nexport const ${name} = (n: number): number => n * TWO;\n`;
  await r.call('script.write', { path: 'scripts/numbers.ts', source: 'export const TWO = 2;\n' });
  assert.deepEqual((await r.call('script.write', { path: 'scripts/moves.ts', source: moves('speed') })).diagnostics, [], 'the hero is right now, too');
  await r.call('script.write', { path: 'scripts/foes/boss.ts', asset: 'boss', source: user('../moves') });
  const all = await r.call('script.validate');
  assert.deepEqual([all.ok, all.checked], [true, 4]);
  const listed = (await r.call('script.list')).scripts as { path: string; asset?: string; imports?: string[]; importedBy?: string[] }[];
  assert.deepEqual(listed.map((s) => [s.path, s.asset, s.imports, s.importedBy]).sort(), [
    ['scripts/foes/boss.ts', 'boss', ['scripts/moves.ts'], undefined],
    ['scripts/hero.ts', 'hero', ['scripts/moves.ts'], undefined],
    ['scripts/moves.ts', undefined, ['scripts/numbers.ts'], ['scripts/foes/boss.ts', 'scripts/hero.ts']],
    ['scripts/numbers.ts', undefined, undefined, ['scripts/moves.ts']],
  ]);

  // A new name in the shared script breaks both users, and a number that is gone breaks the shared one.
  const renamed = await r.call('script.write', { path: 'scripts/moves.ts', source: moves('fast') });
  assert.deepEqual((renamed.diagnostics as { file: string }[]).map((d) => d.file).sort(), ['scripts/foes/boss.ts', 'scripts/hero.ts']);
  await r.call('history.undo');
  const gone = await r.call('script.write', { path: 'scripts/numbers.ts', source: 'export const THREE = 3;\n' });
  assert.deepEqual([...new Set((gone.diagnostics as { file: string }[]).map((d) => d.file))], ['scripts/moves.ts']);
  await r.call('history.undo');
  assert.equal((await r.call('script.validate', { path: 'scripts/numbers.ts' })).checked, 4, 'with everybody who uses it, however far away');
  assert.equal((await r.call('script.validate', { path: 'scripts/hero.ts' })).checked, 1);

  const kept = await r.fail('script.delete', { path: 'scripts/moves.ts' });
  assert.equal(kept.code, 'INVALID_STATE');
  assert.match(kept.message, /^scripts\/foes\/boss\.ts, scripts\/hero\.ts import from scripts\/moves\.ts: change that first$/);
  assert.equal((await r.fail('asset.add', { id: 'm', kind: 'script', source: 'scripts/none.ts' })).code, 'NOT_FOUND');
  await r.call('asset.add', { id: 'numbers', kind: 'script', source: 'scripts/numbers.ts' });
  assert.equal((await r.fail('asset.remove', { id: 'numbers', deleteFile: true })).code, 'INVALID_STATE');
  await r.call('asset.remove', { id: 'numbers' });
  await r.call('script.delete', { path: 'scripts/hero.ts', removeAsset: true });
  await r.call('script.delete', { path: 'scripts/foes/boss.ts', removeAsset: true });
  await r.call('script.delete', { path: 'scripts/moves.ts' });
  await r.call('script.delete', { path: 'scripts/numbers.ts' });
});

test('a batch is atomic across everything it touches, files included', async (t) => {
  const r = rig(t);
  await r.call('project.create', { id: 'atomic', name: 'Atomic', kind: '2d' });
  const before = JSON.stringify(r.doc.project);
  const e = await r.fail('commands.batch', {
    commands: [
      { method: 'script.write', params: { path: 'scripts/a.ts', asset: 'a', source: heroScript } },
      { method: 'entity.create', params: { scene: 'main', name: 'Fine' } },
      { method: 'entity.create', params: { scene: 'nowhere', name: 'Lost' } },
    ],
  });
  assert.equal(e.code, 'NOT_FOUND');
  assert.equal((e.data as { index: number }).index, 2);
  assert.equal(JSON.stringify(r.doc.project), before);
  assert.equal(r.doc.files.size, 0);
  // the end state is what is checked: an asset can be added before its script as long as both are there at the end
  await r.call('commands.batch', {
    commands: [
      { method: 'entity.create', params: { scene: 'main', name: 'Fine' } },
      { method: 'script.write', params: { path: 'scripts/a.ts', asset: 'a', source: heroScript } },
    ],
  });
  assert.equal(r.doc.files.size, 1);
});

test('hostile parameters: prototype keys, path tricks and oversize values are refused with nothing changed', async (t) => {
  const r = rig(t);
  await smallGame(r);
  const rev = r.doc.revision;
  const attempts: [string, unknown][] = [
    ['component.set', JSON.parse('{"scene":"main","entity":2,"name":"Transform2D","value":{"__proto__":{"x":1}}}')],
    ['component.set', JSON.parse('{"scene":"main","entity":2,"name":"Transform2D","value":{"position":[1,2],"constructor":1}}')],
    ['entity.create', { scene: 'main', name: 'x', components: { 'Transform2D/../Tags': {} } }],
    ['project.update', JSON.parse('{"settings":{"__proto__":{"polluted":true}}}')],
    ['project.get', { path: '/__proto__' }],
    ['project.get', { path: '/scenes/0/entities/../x' }],
    ['entity.create', { scene: 'main', name: 'x'.repeat(129) }],
    ['entity.create', { scene: 'main', name: 'x', components: { Transform2D: { position: [1e39, 0] } } }],
    ['scene.create', { id: 'UPPER', name: 'x' }],
    ['asset.add', { id: 'x', kind: 'atlas', source: 'file:///etc/passwd' }],
    ['asset.add', { id: 'x', kind: 'atlas', source: '../../etc/passwd', grid: { cell: [1, 1], columns: 1, frames: 1 } }],
    ['asset.add', { id: 'x', kind: 'script', source: '../../etc/passwd' }],
    ['script.write', { path: 'scripts/../../x.ts', source: '' }],
  ];
  for (const [m, p] of attempts) {
    const e = await r.fail(m, p);
    assert.ok(['INVALID_PARAMS', 'VALIDATION_FAILED', 'NOT_FOUND'].includes(e.code), `${m}: ${e.code} ${e.message}`);
  }
  assert.equal(({} as Record<string, unknown>).polluted, undefined);
  assert.equal(r.doc.revision, rev, 'nothing changed');
});

test('the published command description (protocol/commands, docs/commands.md) is up to date with the definitions', () => {
  const files = generatedFiles([...createHost().dispatcher.catalog.values()]);
  for (const [rel, text] of files) {
    const onDisk = existsSync(`${root}${rel}`) ? readFileSync(`${root}${rel}`, 'utf8') : undefined;
    assert.equal(onDisk, text, `${rel} is out of date: run "pnpm gen:commands" and commit the result`);
  }
  const listed = new Set([...files.keys()].filter((f) => f.startsWith('protocol/commands/')).map((f) => f.slice('protocol/commands/'.length)));
  const present = readdirSync(`${root}protocol/commands`).filter((f) => f.endsWith('.json'));
  assert.deepEqual(present.sort(), [...listed].sort(), 'protocol/commands holds a file for a command that no longer exists');
});

test('project.schema tells an agent every field it may write, with the references filled in', async (t) => {
  const r = rig(t, false);
  const parts = (await r.call('project.schema', {}, reader)).parts as string[];
  for (const name of COMPONENT_NAMES) assert.ok(parts.includes(name), `${name} can be asked for`);
  for (const p of ['components', 'settings', 'scene', 'environment', 'entity', 'prefab', 'asset']) assert.ok(parts.includes(p), p);
  const list = (await r.call('project.schema', { part: 'components' }, reader)).components as { name: string; summary: string }[];
  assert.deepEqual(list.map((c) => c.name).sort(), [...COMPONENT_NAMES].sort());
  assert.match(list.find((c) => c.name === 'Collider2D')?.summary ?? '', /collision shape/i);
  for (const part of parts.filter((x) => x !== 'components')) {
    const out = (await r.call('project.schema', { part }, reader)).schema as JsonObject;
    assert.ok(out && typeof out === 'object', part);
    assert.ok(!JSON.stringify(out).includes('"$ref"'), `${part}: every reference is filled in`);
  }
  const sprite = (await r.call('project.schema', { part: 'SpriteRenderer' }, reader)).schema as {
    required: string[];
    properties: Record<string, { type?: string; pattern?: string }>;
  };
  assert.deepEqual(sprite.required, ['atlas']);
  assert.equal(sprite.properties.atlas?.type, 'string', 'an asset id is a string, not a reference to another definition');
  assert.ok(sprite.properties.atlas?.pattern);
  const e = await r.fail('project.schema', { part: 'Wizard' }, reader);
  assert.equal(e.code, 'NOT_FOUND');
  assert.match(e.message, /Collider2D/);
  // the schema it hands out is the one the project is checked against: a value that follows it is accepted
  const game = rig(t);
  await game.call('project.create', { id: 'schema-check', name: 'Schema check', kind: '2d' });
  await game.call('asset.add', { id: 'hero', kind: 'atlas', source: 'builtin:hero' });
  const made = await game.call('entity.create', {
    scene: 'main',
    name: 'Hero',
    components: { Transform2D: { position: [10, 10] }, SpriteRenderer: { atlas: 'hero', frame: 1, layer: 2 } },
  });
  assert.ok((made.id as number) > 0);
});

test('assets: a source of the wrong type, one that does not exist, and a grid that does not fit its picture are refused, and nothing changes', async (t) => {
  const r = rig(t);
  await r.call('project.create', { id: 'assets-fit', name: 'Assets fit', kind: 'hybrid' });
  const before = r.doc.revision;
  // the wrong type of source, and a built-in that does not exist
  for (const params of [
    { id: 'a', kind: 'mesh', source: 'builtin:hero' },
    { id: 'a', kind: 'texture', source: 'builtin:cube' },
    { id: 'a', kind: 'atlas', source: 'builtin:cube', grid: { cell: [1, 1], columns: 1, frames: 1 } },
    { id: 'a', kind: 'texture', source: 'builtin:nothing' },
  ])
    assert.equal((await r.fail('asset.add', params)).code, 'INVALID_PARAMS', JSON.stringify(params));
  // a grid that is larger than the 128 x 32 picture, from the start or from `origin`
  const hero = { id: 'hero', kind: 'atlas', source: 'builtin:hero' };
  assert.match(
    (await r.fail('asset.add', { ...hero, grid: { cell: [64, 32], columns: 4, frames: 4 } })).message,
    /do not fit its picture: 4 frames of 64x32, 4 to a row.*need 256x32 pixels, and builtin:hero is 128x32/,
  );
  assert.equal((await r.fail('asset.add', { ...hero, grid: { cell: [32, 32], origin: [0, 1], columns: 4, frames: 4 } })).code, 'INVALID_PARAMS');
  assert.equal(
    (await r.fail('asset.add', { ...hero, grid: { cell: [32, 16], columns: 4, frames: 9 } })).code,
    'INVALID_PARAMS',
    'three rows of 16 do not fit in 32',
  );
  assert.equal(r.doc.revision, before, 'nothing was added');
  // the edge is allowed
  await r.call('asset.add', { ...hero, grid: { cell: [32, 16], columns: 4, frames: 8 } });
  assert.equal((await r.fail('asset.update', { id: 'hero', grid: { cell: [32, 32], columns: 5, frames: 5 } })).code, 'INVALID_PARAMS');
  assert.equal((await r.fail('asset.update', { id: 'hero', source: 'builtin:cube' })).code, 'INVALID_PARAMS');
  assert.equal((await r.fail('asset.update', { id: 'hero', source: 'builtin:crate' })).code, 'INVALID_PARAMS', 'the old grid does not fit a 32x32 picture');
  await r.call('asset.update', { id: 'hero', source: 'builtin:crate', grid: { cell: [16, 16], columns: 2, frames: 4 } });
  await r.call('asset.add', { id: 'cube', kind: 'mesh', source: 'builtin:cube' });
  assert.equal((await r.fail('asset.update', { id: 'cube', source: 'builtin:hero' })).code, 'INVALID_PARAMS');
});
