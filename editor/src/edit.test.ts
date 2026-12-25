import assert from 'node:assert/strict';
import test from 'node:test';
import { Edits, sceneIdFor } from './edit.ts';
import { addableComponents, adjustPatch, ENTITY_PRESETS, planAddComponent, presetsFor } from './presets.ts';
import { assetsOf, entityOf, orderForTree, prefabsOf, sceneOf, subtreeIds } from './project-view.ts';
import { memoryLibrary, newHost } from './test-kit.ts';
import { toasts } from './toasts.ts';
import { EditorUi } from './ui-state.ts';

async function rig(kind: '2d' | '3d' | 'hybrid' = '2d') {
  toasts.set([]);
  const { host } = await newHost(memoryLibrary(), { kind });
  await host.call('project.create', { id: 'edit-test', name: 'Edit test', kind });
  const ui = new EditorUi(host);
  const edits = new Edits(host, ui);
  const scene = () => sceneOf(host.project, ui.scene);
  const messages = () => toasts.get().map((t) => `${t.kind}: ${t.text}`);
  return { host, ui, edits, scene, messages };
}

test('an entity is created, renamed, moved under another and deleted; each is one change, and the selection follows', async () => {
  const { host, ui, edits, scene, messages } = await rig();
  const a = await edits.createEntity('Alpha', { Transform2D: { position: [1, 2] } });
  const b = await edits.createEntity('Beta', { Transform2D: {} });
  assert.ok(a && b);
  assert.equal(ui.entity, b, 'a new entity is selected');
  assert.equal(await edits.rename(b, '  Gamma  '), true);
  assert.equal(entityOf(scene(), b)?.name, 'Gamma');
  assert.equal(await edits.rename(b, '   '), false);
  assert.match(messages().at(-1) ?? '', /1 to 128/);
  assert.equal(await edits.reparent(b, a), true);
  assert.equal(entityOf(scene(), b)?.parent, a);
  assert.equal(await edits.reparent(a, b), false, 'no cycles');
  assert.match(messages().at(-1) ?? '', /error: .*ancestor/);
  assert.equal(await edits.reparent(b, null), true);
  assert.equal(entityOf(scene(), b)?.parent, undefined);

  const before = host.doc.revision;
  assert.equal(await edits.deleteEntity(b), true);
  assert.equal(host.doc.revision, before + 1);
  assert.equal(ui.entity, undefined, 'the selection does not point at a deleted entity');
  const toast = toasts.get().at(-1);
  assert.match(toast?.text ?? '', /Deleted Gamma/);
  toast?.action?.run();
  await new Promise((ok) => setTimeout(ok, 20));
  assert.equal(entityOf(scene(), b)?.name, 'Gamma', 'the message offers Undo and it works');
});

test('delete and duplicate work on a whole subtree, in one change each', async () => {
  const { edits, scene, host } = await rig();
  const group = (await edits.createEntity('Group', { Transform2D: {} })) as number;
  const kid = (await edits.createEntity('Kid', { Transform2D: {} }, group)) as number;
  const before = host.doc.undoDepth;
  const copy = (await edits.duplicateEntity(group)) as number;
  assert.equal(host.doc.undoDepth, before + 1);
  assert.equal(entityOf(scene(), copy)?.name, 'Group copy');
  assert.deepEqual(
    subtreeIds(scene() as never, copy).map((id) => entityOf(scene(), id)?.name),
    ['Group copy', 'Kid'],
  );
  assert.equal(await edits.deleteEntity(group), true);
  assert.equal(entityOf(scene(), kid), undefined, 'children go with their parent');
  assert.ok(entityOf(scene(), copy), 'the copy stays');
});

test('components: values are merged, null puts a value back to its default, and a value the project would not accept is refused with a reason', async () => {
  const { edits, scene, messages, host } = await rig();
  const e = (await edits.createEntity('Thing', { Transform2D: { position: [10, 20], rotation: 0.5 } })) as number;
  assert.equal(await edits.setComponent(e, 'Transform2D', { position: [11, 20] }), true);
  assert.deepEqual(entityOf(scene(), e)?.components.Transform2D, { position: [11, 20], rotation: 0.5 });
  assert.equal(await edits.setComponent(e, 'Transform2D', { rotation: null }), true);
  assert.deepEqual(entityOf(scene(), e)?.components.Transform2D, { position: [11, 20] });
  const rev = host.doc.revision;
  assert.equal(await edits.setComponent(e, 'Transform2D', { position: [1] }), false);
  assert.match(messages().at(-1) ?? '', /error: /);
  assert.equal(host.doc.revision, rev, 'a refused change changes nothing');
  assert.equal(await edits.setComponent(e, 'SpriteRenderer', { atlas: 'nope' }), false);
  assert.match(messages().at(-1) ?? '', /atlas asset "nope" does not exist/);
  assert.equal(await edits.removeComponent(e, 'Transform2D'), true);
  assert.equal(entityOf(scene(), e)?.components.Transform2D, undefined);
});

test('adding a component brings what it needs, as one change, and says what is missing when it cannot work', async () => {
  const { edits, scene, messages, host } = await rig('hybrid');
  const e = (await edits.createEntity('Hero', {})) as number;
  assert.deepEqual(addableComponents('2d', entityOf(scene(), e) as never).slice(0, 3), ['Transform2D', 'SpriteRenderer', 'SpriteAnimator']);
  assert.ok(!addableComponents('2d', entityOf(scene(), e) as never).includes('MeshRenderer'));
  assert.ok(addableComponents('hybrid', entityOf(scene(), e) as never).includes('MeshRenderer'));

  // No atlas yet: refused before any command is sent.
  const rev = host.doc.revision;
  assert.equal(await edits.addComponent(e, 'SpriteRenderer'), false);
  assert.match(messages().at(-1) ?? '', /needs an atlas asset/);
  assert.equal(host.doc.revision, rev);

  await host.call('asset.add', { id: 'hero', kind: 'atlas', source: 'builtin:hero', grid: { cell: [32, 32], columns: 4, frames: 4 } });
  const before = host.doc.undoDepth;
  assert.equal(await edits.addComponent(e, 'SpriteRenderer'), true);
  assert.equal(host.doc.undoDepth, before + 1, 'the transform and the sprite are one change');
  assert.deepEqual(Object.keys(entityOf(scene(), e)?.components ?? {}).sort(), ['SpriteRenderer', 'Transform2D']);
  assert.equal(await edits.addComponent(e, 'CharacterController2D'), true);
  assert.deepEqual(entityOf(scene(), e)?.components.Collider2D, { shape: 'rect', size: [12, 16] }, 'a character brings a solid collider');
  assert.equal(await edits.addComponent(e, 'Transform3D'), false);
  assert.match(messages().at(-1) ?? '', /not both/);
  assert.equal(await edits.addComponent(e, 'Script'), false);
  assert.match(messages().at(-1) ?? '', /needs a script\. Open Scripts and press New script/);
  assert.equal(await edits.addComponent(e, 'Tags'), true);
  assert.equal(await edits.addComponent(e, 'SpriteAnimator'), true);
  await host.call('history.undo');
  assert.equal(entityOf(scene(), e)?.components.SpriteAnimator, undefined);
});

test('a plan for every component that a project can have is valid on a fresh entity (with the assets it needs), or says why not', async () => {
  const { host, ui, scene } = await rig('hybrid');
  await host.call('asset.add', { id: 'hero', kind: 'atlas', source: 'builtin:hero', grid: { cell: [32, 32], columns: 4, frames: 4 } });
  await host.call('asset.add', { id: 'cube', kind: 'mesh', source: 'builtin:cube' });
  await host.call('script.write', {
    path: 'scripts/mover.ts',
    source: 'import { Behavior } from "retro32";\nexport default class Mover extends Behavior {}\n',
  });
  await host.call('asset.add', { id: 'mover', kind: 'script', source: 'scripts/mover.ts' });
  for (const name of [
    'Transform2D',
    'Transform3D',
    'SpriteRenderer',
    'Camera2D',
    'Collider2D',
    'CharacterController2D',
    'MeshRenderer',
    'Camera3D',
    'Light',
    'Collider3D',
    'CharacterController3D',
    'Tags',
    'Script',
  ]) {
    const made = await host.call('entity.create', { scene: ui.scene, name: `T ${name}`, components: {} });
    const entity = entityOf(scene(), made.id as number);
    assert.ok(entity);
    const plan = planAddComponent(host.project, ui.scene, entity, name);
    assert.ok('steps' in plan, `${name}: ${JSON.stringify(plan)}`);
    await host.call('commands.batch', { commands: plan.steps.map((s) => ({ method: s.method, params: s.params })) });
    assert.ok(entityOf(scene(), made.id as number)?.components[name] !== undefined, name);
  }
  // Animator, light and animation player need things the others brought.
  const spriteId = (await host.call('entity.create', { scene: ui.scene, name: 'S', components: { Transform2D: {}, SpriteRenderer: { atlas: 'hero' } } }))
    .id as number;
  const sprite = entityOf(scene(), spriteId);
  assert.ok(sprite);
  for (const name of ['SpriteAnimator', 'AnimationPlayer']) {
    const plan = planAddComponent(host.project, ui.scene, sprite, name);
    assert.ok('steps' in plan, name);
    await host.call('commands.batch', { commands: plan.steps.map((s) => ({ method: s.method, params: s.params })) });
  }
  assert.ok('problem' in planAddComponent(host.project, ui.scene, { id: 99, name: 'x', components: {} }, 'AnimationPlayer'));
  assert.ok('problem' in planAddComponent(host.project, ui.scene, { id: 99, name: 'x', components: {} }, 'SpriteAnimator'));
  assert.ok('problem' in planAddComponent(host.project, ui.scene, { id: 99, name: 'x', parent: 1, components: {} }, 'CharacterController2D'));
});

test('every entity preset makes a valid entity, or says what is missing; the menu fits the kind', async () => {
  const { host, edits, ui, scene, messages } = await rig('hybrid');
  assert.deepEqual([...new Set(presetsFor('2d').map((p) => p.group))].sort(), ['2d', 'any']);
  assert.deepEqual([...new Set(presetsFor('3d').map((p) => p.group))].sort(), ['3d', 'any']);
  assert.equal(presetsFor('hybrid').length, ENTITY_PRESETS.length);
  const sprite = ENTITY_PRESETS.find((p) => p.id === 'sprite');
  assert.ok(sprite);
  assert.equal(await edits.addPreset(sprite), undefined);
  assert.match(messages().at(-1) ?? '', /needs an atlas/);
  await host.call('asset.add', { id: 'hero', kind: 'atlas', source: 'builtin:hero', grid: { cell: [32, 32], columns: 4, frames: 4 } });
  await host.call('asset.add', { id: 'gem', kind: 'mesh', source: 'builtin:gem' });
  for (const preset of ENTITY_PRESETS) {
    const id = await edits.addPreset(preset);
    assert.ok(id !== undefined, `${preset.id}: ${messages().at(-1)}`);
    assert.equal(ui.entity, id);
    assert.ok(entityOf(scene(), id)?.name);
  }
  const text = ENTITY_PRESETS.find((p) => p.id === 'text');
  assert.ok(text);
  const second = (await edits.addPreset(text)) as number;
  assert.equal(entityOf(scene(), second)?.name, 'Text 2');
  const fonts = assetsOf(host.project, 'atlas').filter((a) => a.source === 'builtin:letters');
  assert.deepEqual([fonts.length, fonts[0]?.id], [1, 'letters'], 'the letters come once');
  const another = (await edits.addPreset(sprite)) as number;
  assert.deepEqual(entityOf(scene(), another)?.components.Transform2D, { position: [160, 112] }, 'at the middle of the 320 x 224 screen');
});

test('a save point brings its script once, and what somebody has made of the script stays', async () => {
  const { host, edits, scene } = await rig('hybrid');
  const preset = (id: string) => ENTITY_PRESETS.find((p) => p.id === id) as (typeof ENTITY_PRESETS)[number];
  const script = (id: number) => (entityOf(scene(), id)?.components.Script as { script?: string } | undefined)?.script;
  const revision = host.doc.revision;
  const flat = (await edits.addPreset(preset('save2d'))) as number;
  assert.equal(host.doc.revision, revision + 1, 'one change');
  assert.deepEqual([entityOf(scene(), flat)?.name, script(flat)], ['Save point', 'save-point-script']);
  assert.match(String(host.files.get('scripts/save-point.ts')), /saves\.save\(this\.entity\.name\)/);
  const own = `${host.files.get('scripts/save-point.ts')}// with a sound\n`;
  await host.call('script.write', { path: 'scripts/save-point.ts', source: own });
  const deep = (await edits.addPreset(preset('save3d'))) as number;
  assert.deepEqual([entityOf(scene(), deep)?.name, script(deep)], ['Save point 2', 'save-point-script']);
  assert.equal(host.files.get('scripts/save-point.ts'), own);
  assert.equal(assetsOf(host.project, 'script').length, 1);
});

test('a hero comes with a floor and a camera that follows it, unless the scene has them; what is scaled takes its collision shape along', async () => {
  const { host, edits, ui, scene } = await rig('3d');
  const preset = (id: string) => ENTITY_PRESETS.find((p) => p.id === id) as (typeof ENTITY_PRESETS)[number];
  const part = (id: number, name: string) => (entityOf(scene(), id)?.components[name] ?? {}) as Record<string, unknown>;
  const entities = () => scene()?.entities ?? [];
  const named = (name: string) => entities().find((e) => e.name === name)?.id as number;
  const hero = (await edits.addPreset(preset('hero3d'))) as number;
  assert.equal(entityOf(scene(), hero)?.name, 'Hero');
  assert.equal(part(named('Camera'), 'Camera3D').follow, hero);
  const floor = named('Floor');
  assert.deepEqual(part(floor, 'Collider3D').size, part(floor, 'Transform3D').scale);
  const meshes = () => assetsOf(host.project, 'mesh').filter((a) => a.source === 'builtin:cube' && a.shape === undefined).length;
  assert.equal(meshes(), 1);

  // The second one finds the floor and the camera taken care of.
  await edits.addPreset(preset('hero3d'));
  assert.equal(entities().filter((e) => e.name.startsWith('Floor')).length, 1);
  assert.equal(part(named('Camera'), 'Camera3D').follow, hero);

  const block = (await edits.addPreset(preset('block3d'))) as number;
  assert.equal(meshes(), 1, 'blocks share their box');
  const revision = host.doc.revision;
  assert.equal(await edits.setComponent(block, 'Transform3D', { scale: [4, 1, 0.5] }), true);
  assert.deepEqual(part(block, 'Collider3D').size, [4, 1, 0.5]);
  assert.equal(host.doc.revision, revision + 1, 'one change');
  await edits.undo();
  assert.deepEqual(
    [part(block, 'Transform3D').scale, part(block, 'Collider3D').size],
    [
      [1, 1, 1],
      [1, 1, 1],
    ],
  );
  await edits.setComponent(block, 'Transform3D', { position: [2, 0.5, 0] });
  assert.deepEqual(part(block, 'Collider3D').size, [1, 1, 1]);
  assert.equal(ui.entity, block);
});

test('a 2D hero comes with a floor and a camera too; a sheet of the project becomes the hero, seen as the others in the scene are seen', async () => {
  const { host, edits, scene } = await rig('2d');
  const preset = (id: string) => ENTITY_PRESETS.find((p) => p.id === id) as (typeof ENTITY_PRESETS)[number];
  const part = (id: number, name: string) => (entityOf(scene(), id)?.components[name] ?? {}) as Record<string, unknown>;
  const named = (name: string) => (scene()?.entities ?? []).filter((e) => e.name.startsWith(name)).map((e) => e.id);
  const revision = host.doc.revision;
  const hero = (await edits.addPreset(preset('hero2d'))) as number;
  assert.equal(host.doc.revision, revision + 1, 'one change');
  assert.deepEqual([entityOf(scene(), hero)?.name, part(hero, 'Transform2D').position], ['Hero', [160, 168]]);
  assert.equal(part(named('Camera')[0] as number, 'Camera2D').follow, hero);
  const [floor] = named('Floor') as [number];
  assert.equal((part(floor, 'Transform2D').position as number[])[1], 168, 'it stands on the floor');
  assert.ok(((part(floor, 'Tilemap2D').chunks as unknown[]) ?? []).length > 0);

  // The second one finds the floor, the camera and the sheet.
  const atlases = assetsOf(host.project, 'atlas').length;
  const second = (await edits.addPreset(preset('hero2d-top'))) as number;
  assert.deepEqual([named('Floor').length, assetsOf(host.project, 'atlas').length, part(named('Camera')[0] as number, 'Camera2D').follow], [1, atlases, hero]);
  assert.deepEqual([part(second, 'CharacterController2D').view, entityOf(scene(), second)?.name], ['top', 'Hero 2']);

  const said = await edits.useAsHero(part(hero, 'SpriteRenderer').atlas as string);
  assert.equal(said, 'Hero 3 stands beside Hero, Hero 2: all of them obey the same keys. Delete the one that you do not want.');
  const third = Math.max(...(scene()?.entities ?? []).map((e) => e.id));
  assert.equal(part(third, 'CharacterController2D').view, 'top', 'there is somebody who is seen from above');
  assert.equal(new Set([hero, second, third].map((id) => JSON.stringify(part(id, 'Transform2D').position))).size, 3, 'nobody stands in somebody else');
});

test('a hero that the camera follows can be deleted: the camera stands still, and one undo brings both back', async () => {
  for (const [kind, id, camera] of [
    ['2d', 'hero2d', 'Camera2D'],
    ['3d', 'hero3d', 'Camera3D'],
  ] as const) {
    const { host, edits, scene } = await rig(kind);
    const hero = (await edits.addPreset(ENTITY_PRESETS.find((p) => p.id === id) as (typeof ENTITY_PRESETS)[number])) as number;
    const follows = () => scene()?.entities.flatMap((e) => ((e.components[camera] as { follow?: number } | undefined)?.follow === undefined ? [] : [e.name]));
    assert.equal(follows()?.length, 1);
    const [before, revision] = [JSON.stringify(host.project), host.doc.revision];
    assert.equal(await edits.deleteEntity(hero), true);
    assert.match(toasts.get().at(-1)?.text ?? '', /^Deleted Hero.*\. The camera followed it and stands still now\.$/);
    assert.deepEqual([entityOf(scene(), hero), follows(), host.doc.revision], [undefined, [], revision + 1]);
    await edits.undo();
    assert.equal(JSON.stringify(host.project), before);
  }
});

test('a sheet becomes a hero only where it is drawn, and it is said when no clip is a walk', async () => {
  const flat = await rig('3d');
  await flat.host.call('asset.add', { id: 'hero', kind: 'atlas', source: 'builtin:hero' });
  const revision = flat.host.doc.revision;
  assert.equal(await flat.edits.useAsHero('hero'), undefined);
  assert.match(flat.messages().at(-1) ?? '', /3D game, and a drawn hero walks in 2D/);
  assert.equal(flat.host.doc.revision, revision);

  const { edits, host } = await rig('2d');
  await host.call('asset.add', { id: 'monk', kind: 'atlas', source: 'builtin:hero' });
  await host.call('animation2D.create', { id: 'monk', name: 'attack', frames: [2, 3] });
  assert.equal(
    await edits.useAsHero('monk'),
    'monk is the hero now. Press Play to try it. No clip of monk is called walk or run, so its picture does not change when it goes. Rename the clip that is meant.',
  );
});

test('scenes: ids from names, a new scene is shown, the entry scene stays, and the selection finds its way back when the shown scene goes', async () => {
  assert.equal(sceneIdFor('Level 2: The Cave!', new Set()), 'level-2-the-cave');
  assert.equal(sceneIdFor('Main', new Set(['main'])), 'main-2');
  assert.equal(sceneIdFor('日本語', new Set()), 'scene');
  const { edits, ui, host, messages } = await rig();
  const id = await edits.createScene('Bonus Round');
  assert.equal(id, 'bonus-round');
  assert.equal(ui.scene, 'bonus-round');
  assert.equal(await edits.renameScene('bonus-round', 'Bonus'), true);
  assert.equal(await edits.deleteScene('main'), false, 'the entry scene stays');
  assert.match(messages().at(-1) ?? '', /error: /);
  assert.equal(await edits.updateProject({ entryScene: 'bonus-round' }), true);
  // Deleting a scene is something a person has to approve (the command layer asks; the page shows it as a question).
  const deleting = edits.deleteScene('main');
  while (host.state.get().approvals.length === 0) await new Promise((ok) => setTimeout(ok, 5));
  assert.match(host.state.get().approvals[0]?.summary ?? '', /delete scene "main" with 1 entity/);
  host.answer(host.state.get().approvals[0]?.id ?? '', true);
  assert.equal(await deleting, true);
  assert.equal(ui.scene, 'bonus-round');
  // Undo the deletion, the new entry scene, the rename and the creation: the scene that was shown is gone, and the entry scene is shown instead.
  for (let i = 0; i < 4; i++) await host.call('history.undo');
  assert.equal(ui.scene, 'main', 'when the scene that was shown no longer exists, the entry scene is shown');
});

test('the tree: parents first, folded subtrees hidden, orphans at the top, and a loop does not hang it', () => {
  const es = [
    { id: 1, name: 'a' },
    { id: 2, name: 'b', parent: 1 },
    { id: 3, name: 'c', parent: 2 },
    { id: 4, name: 'd', parent: 1 },
    { id: 5, name: 'e', parent: 99 },
    { id: 6, name: 'loop-a', parent: 7 },
    { id: 7, name: 'loop-b', parent: 6 },
  ];
  assert.deepEqual(
    orderForTree(es).map((r) => `${r.depth}:${r.entity.name}${r.hasChildren ? '+' : ''}`),
    ['0:a+', '1:b+', '2:c', '1:d', '0:e'],
  );
  assert.deepEqual(
    orderForTree(es, new Set([2])).map((r) => r.entity.name),
    ['a', 'b', 'd', 'e'],
  );
});

test('a collider that changes shape trades its size for a radius (and back) in one change, and the project accepts every step', async () => {
  const { edits, scene, host } = await rig('hybrid');
  const e = (await edits.createEntity('Zone', { Transform2D: {}, Collider2D: { shape: 'rect', size: [20, 12] } })) as number;
  const patch = adjustPatch('Collider2D', entityOf(scene(), e)?.components.Collider2D, { shape: 'circle' });
  assert.deepEqual(patch, { shape: 'circle', radius: 10, size: null });
  assert.equal(adjustPatch('Collider2D', { shape: 'rect', size: [20, 12] }, { trigger: true }).shape, undefined, 'other fields are left alone');
  const depth = host.doc.undoDepth;
  assert.equal(await edits.setComponent(e, 'Collider2D', patch), true);
  assert.equal(host.doc.undoDepth, depth + 1);
  assert.deepEqual(entityOf(scene(), e)?.components.Collider2D, { shape: 'circle', radius: 10 });
  const back = adjustPatch('Collider2D', entityOf(scene(), e)?.components.Collider2D, { shape: 'rect' });
  assert.deepEqual(back, { shape: 'rect', size: [20, 20], radius: null });
  assert.equal(await edits.setComponent(e, 'Collider2D', back), true);
  assert.deepEqual(entityOf(scene(), e)?.components.Collider2D, { shape: 'rect', size: [20, 20] });

  const c = (await edits.createEntity('Ball', { Transform3D: {}, Collider3D: { shape: 'box', size: [1, 2, 1] } })) as number;
  const sphere = adjustPatch('Collider3D', entityOf(scene(), c)?.components.Collider3D, { shape: 'sphere' });
  assert.deepEqual(sphere, { shape: 'sphere', radius: 1, size: null });
  assert.equal(await edits.setComponent(c, 'Collider3D', sphere), true);
  assert.deepEqual(
    adjustPatch('Collider3D', { shape: 'sphere', radius: 0.0004 }, { shape: 'box' }),
    { shape: 'box', size: [0.001, 0.001, 0.001], radius: null },
    'never below the least the project allows',
  );
  assert.deepEqual(adjustPatch('Light', {}, { shape: 'x' }), { shape: 'x' });
});

test('several things are deleted, copied, moved and grouped, each as one change; what is below a chosen thing goes along once', async () => {
  const { host, ui, edits, scene } = await rig();
  const make = async (name: string, position: number[], parent?: number): Promise<number> =>
    (await edits.createEntity(name, { Transform2D: { position } }, parent)) as number;
  const a = await make('A', [0, 0]);
  const b = await make('B', [10, 0]);
  const kid = await make('Kid', [1, 1], a);
  const at = (id: number) => (entityOf(scene(), id)?.components.Transform2D as { position: number[] } | undefined)?.position;
  const once = async (work: Promise<unknown>): Promise<void> => {
    const depth = host.doc.undoDepth;
    await work;
    assert.equal(host.doc.undoDepth, depth + 1, 'one change');
  };
  await once(edits.moveBy([a, kid, b], [5, 0.5]));
  assert.deepEqual(
    [at(a), at(b), at(kid)],
    [
      [5, 0.5],
      [15, 0.5],
      [1, 1],
    ],
  );
  await once(
    edits.setTransforms(ui.scene, 'Transform2D', [
      { entity: a, value: { position: [0, 0] } },
      { entity: b, value: { position: [10, 0] } },
    ]),
  );
  assert.deepEqual(
    [at(a), at(b)],
    [
      [0, 0],
      [10, 0],
    ],
  );

  await once(edits.duplicateEntities([a, kid, b]));
  assert.deepEqual(
    ui.chosen.map((id) => entityOf(scene(), id)?.name),
    ['A copy', 'B copy'],
    'the copies are selected',
  );
  assert.equal(edits.copyEntities([a, b]), 3);
  await once(edits.pasteEntities());
  assert.equal(ui.chosen.length, 2);
  assert.equal(scene()?.entities.filter((e) => e.name === 'Kid').length, 3);
  const pasted = ui.chosen;
  await once(edits.groupEntities(pasted, 'Pair'));
  assert.equal(entityOf(scene(), ui.entity)?.name, 'Pair');
  assert.ok(pasted.every((id) => entityOf(scene(), id)?.parent === ui.entity));
  await once(edits.deleteEntities([a, b, kid]));
  assert.deepEqual(
    [a, b, kid].map((id) => entityOf(scene(), id)),
    [undefined, undefined, undefined],
  );
  await edits.undo();
  assert.equal(entityOf(scene(), kid)?.parent, a);
});

test('the selection: the first one has the handles, the others go along, and what is deleted leaves it', async () => {
  const { ui, edits } = await rig();
  const ids: number[] = [];
  for (const n of ['A', 'B', 'C']) ids.push((await edits.createEntity(n, { Transform2D: {} })) as number);
  const [a, b, c] = ids as [number, number, number];
  ui.choose([a, b, c, a]);
  assert.deepEqual([ui.entity, ui.chosen], [a, [a, b, c]]);
  ui.toggle(a);
  assert.deepEqual(ui.chosen, [b, c]);
  ui.toggle(a);
  assert.deepEqual(new Set(ui.chosen), new Set([a, b, c]));
  await edits.deleteEntity(b);
  assert.deepEqual(new Set(ui.chosen), new Set([a, c]));
  ui.select(undefined);
  assert.deepEqual(ui.chosen, []);
});

test('a prefab is made from a thing, opened, changed, placed and deleted; it has no place of its own', async () => {
  const { host, ui, edits, scene } = await rig();
  const coin = (await edits.createEntity('Gold coin', { Transform2D: { position: [40, 50], scale: [2, 2] }, Tags: ['coin'] })) as number;
  const id = (await edits.makePrefab(coin, '')) as string;
  assert.equal(id, 'gold-coin');
  const prefab = () => prefabsOf(host.project).find((p) => p.id === id);
  assert.equal(prefab()?.name, 'Gold coin');
  ui.openPrefab(id);
  assert.equal(ui.prefab.get(), id);
  assert.equal(await edits.setPrefabComponent(id, 'Tags', ['coin', 'gold'], true), true);
  assert.deepEqual(prefab()?.components.Tags, ['coin', 'gold']);
  assert.deepEqual(entityOf(scene(), coin)?.components.Tags, ['coin'], 'the thing it was made from is a thing of its own');
  assert.equal(await edits.placePrefab(id), true);
  assert.deepEqual(entityOf(scene(), ui.entity)?.components.Tags, ['coin', 'gold']);
  assert.equal(await edits.makePrefabs([coin, ui.entity as number]), true);
  assert.equal(prefabsOf(host.project).length, 3, 'names that are taken get a number');
  assert.equal(await edits.deletePrefab(id), true);
  assert.equal(prefab(), undefined);
  assert.equal(ui.prefab.get(), undefined, 'and it is not open any more');
});
