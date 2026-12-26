import assert from 'node:assert/strict';
import test from 'node:test';
import { base64OfBytes } from '@retro32/runtime';
import { crate, dots, walker } from '../../importers/src/samples.ts';
import { Edits } from './edit.ts';
import { assetsOf, entityOf, sceneOf } from './project-view.ts';
import { memoryLibrary, newHost } from './test-kit.ts';
import { toasts } from './toasts.ts';
import { EditorUi } from './ui-state.ts';

async function rig(kind: '2d' | '3d' | 'hybrid' = '2d') {
  toasts.set([]);
  const { host } = await newHost(memoryLibrary(), { kind });
  await host.call('project.create', { id: 'edit-assets', name: 'Edit assets', kind });
  const ui = new EditorUi(host);
  const edits = new Edits(host, ui);
  const messages = () => toasts.get().map((t) => `${t.kind}: ${t.text}`);
  const assets = () => assetsOf(host.project).map((a) => a.id);
  return { host, ui, edits, messages, assets };
}

test('adding a built-in asset is one change: an id from its name, the suggested grid, and it is the one shown in the browser', async () => {
  const { host, ui, edits, assets } = await rig();
  const depth = host.doc.undoDepth;
  assert.equal(await edits.addAsset('builtin:hero', 'atlas'), 'hero');
  assert.equal(host.doc.undoDepth, depth + 1);
  assert.deepEqual(assetsOf(host.project)[0], { id: 'hero', kind: 'atlas', source: 'builtin:hero', grid: { cell: [32, 32], columns: 4, frames: 4 } });
  assert.equal(ui.asset.get(), 'hero');
  // the same picture again, as another kind or the same, is told apart
  assert.equal(await edits.addAsset('builtin:hero', 'atlas'), 'hero-sheet');
  assert.equal(await edits.addAsset('builtin:hero', 'texture'), 'hero-texture');
  assert.equal(await edits.addAsset('builtin:cube', 'mesh'), 'cube');
  assert.deepEqual(assets(), ['hero', 'hero-sheet', 'hero-texture', 'cube']);
  assert.equal(ui.asset.get(), 'cube');
  // one undo takes the last away, and the selection does not point at what is gone
  assert.equal(await edits.undo(), true);
  assert.deepEqual(assets(), ['hero', 'hero-sheet', 'hero-texture']);
  assert.equal(ui.asset.get(), undefined);
});

test('a picture with no suggested grid cannot be a sprite sheet, and the message says so', async () => {
  const { edits, assets, messages } = await rig();
  assert.equal(await edits.addAsset('builtin:crate', 'atlas'), undefined);
  assert.match(messages().at(-1) ?? '', /error: .*no suggested grid/);
  assert.equal(await edits.addAsset('builtin:crate', 'texture'), 'crate');
  assert.deepEqual(assets(), ['crate']);
});

test('the frames, the source and the repeat of an asset change in one step each; a grid that does not fit changes nothing', async () => {
  const { host, edits, messages } = await rig();
  await edits.addAsset('builtin:hero', 'atlas');
  await edits.addAsset('builtin:crate', 'texture');
  const depth = host.doc.undoDepth;
  assert.equal(await edits.updateAsset('hero', { grid: { cell: [32, 32], columns: 4, frames: 3 } }), true);
  assert.equal(host.doc.undoDepth, depth + 1);
  assert.equal(assetsOf(host.project)[0]?.grid?.frames, 3);
  assert.equal(await edits.updateAsset('hero', { grid: { cell: [64, 32], columns: 4, frames: 3 } }), false, 'four 64 wide frames do not fit in 128');
  assert.equal(assetsOf(host.project)[0]?.grid?.cell[0], 32);
  assert.match(messages().at(-1) ?? '', /^error: /);
  assert.equal(await edits.updateAsset('hero', { source: 'builtin:coin', grid: { cell: [16, 16], columns: 4, frames: 4 } }), true);
  assert.equal(assetsOf(host.project)[0]?.source, 'builtin:coin');
  assert.equal(await edits.updateAsset('crate', { repeat: false }), true);
  assert.equal(assetsOf(host.project)[1]?.repeat, false);
  assert.equal(await edits.updateAsset('crate', { source: 'builtin:cube' }), false, 'a mesh cannot be a texture');
  assert.equal(await edits.updateAsset('nothing', { repeat: true }), false);
});

test('an asset that something uses is not removed, and the message names who uses it; an unused one goes, with an Undo that works', async () => {
  const { host, ui, edits, messages, assets } = await rig();
  await edits.addAsset('builtin:hero', 'atlas');
  const scene = ui.scene;
  await host.call('entity.create', { scene, name: 'Player', components: { Transform2D: {}, SpriteRenderer: { atlas: 'hero' } } });
  const buddy = await host.call('entity.create', { scene, name: 'Buddy', components: { Transform2D: {}, SpriteRenderer: { atlas: 'hero' } } });
  assert.equal(await edits.removeAsset('hero'), false);
  assert.match(messages().at(-1) ?? '', /error: Player and Buddy use hero\. Point them at another asset, or remove them, first\./);
  assert.deepEqual(assets(), ['hero']);
  await host.call('entity.delete', { scene, id: Number(buddy.id) });
  assert.equal(await edits.removeAsset('hero'), false);
  assert.match(messages().at(-1) ?? '', /error: Player uses hero\. Point it at another asset, or remove it, first\./);
  await host.call('entity.delete', { scene, id: Number(sceneOf(host.project, scene)?.entities.find((e) => e.name === 'Player')?.id) });
  assert.equal(await edits.removeAsset('hero'), true);
  assert.deepEqual(assets(), []);
  const toast = toasts.get().at(-1);
  assert.match(toast?.text ?? '', /Removed hero\./);
  toast?.action?.run();
  await new Promise((ok) => setTimeout(ok, 20));
  assert.deepEqual(assets(), ['hero'], 'Undo puts it back');
  assert.equal(await edits.removeAsset('nothing'), false);
});

test('removing a script asset keeps the file, and a file with no asset can be made an asset again', async () => {
  const { host, edits, messages, assets } = await rig();
  const created = await edits.newScript('Boss');
  assert.equal(created, 'scripts/boss.ts');
  assert.deepEqual(assets(), ['boss-script']);
  assert.equal(await edits.removeAsset('boss-script'), true);
  assert.match(messages().at(-1) ?? '', /Removed boss-script from the assets\. The file scripts\/boss\.ts is still in the project\./);
  assert.equal(host.files.has('scripts/boss.ts'), true);
  assert.deepEqual(assets(), []);
  assert.equal(await edits.addScriptAsset('scripts/boss.ts'), 'boss-script');
  assert.deepEqual(assetsOf(host.project)[0], { id: 'boss-script', kind: 'script', source: 'scripts/boss.ts' });
  // a taken id gets a number
  await host.call('script.write', {
    path: 'scripts/other.ts',
    source: 'import { Behavior } from "retro32";\nexport default class Other extends Behavior {}\n',
  });
  await host.call('asset.add', { id: 'other-script', kind: 'atlas', source: 'builtin:hero' });
  assert.equal(await edits.addScriptAsset('scripts/other.ts'), 'other-2-script');
  assert.equal(await edits.addScriptAsset('scripts/missing.ts'), undefined);
});

test('renaming changes the id everywhere as one step, and nothing when the name is the same or taken', async () => {
  const { host, ui, edits, messages, assets } = await rig('hybrid');
  await edits.addAsset('builtin:hero', 'atlas');
  await edits.addAsset('builtin:cube', 'mesh');
  const scene = ui.scene;
  await host.call('entity.create', { scene, name: 'Player', components: { Transform2D: {}, SpriteRenderer: { atlas: 'hero' } } });
  await host.call('prefab.set', { id: 'p', name: 'P', components: { Transform2D: {}, SpriteRenderer: { atlas: 'hero' } } });
  const depth = host.doc.undoDepth;
  assert.equal(await edits.renameAsset('hero', 'Player Art!'), 'player-art');
  assert.equal(host.doc.undoDepth, depth + 1);
  assert.deepEqual(assets(), ['player-art', 'cube'], 'it keeps its place');
  assert.equal(ui.asset.get(), 'player-art');
  const player = sceneOf(host.project, scene)?.entities.find((e) => e.name === 'Player');
  assert.deepEqual(player?.components.SpriteRenderer, { atlas: 'player-art' });
  assert.deepEqual((host.project.prefabs as { components: { SpriteRenderer: unknown } }[])[0]?.components.SpriteRenderer, { atlas: 'player-art' });
  assert.equal(await edits.renameAsset('player-art', 'player-art'), 'player-art', 'the same name changes nothing');
  assert.equal(host.doc.undoDepth, depth + 1);
  assert.equal(await edits.renameAsset('player-art', 'cube'), undefined);
  assert.match(messages().at(-1) ?? '', /error: There is already an asset called cube\./);
  assert.equal(await edits.undo(), true);
  assert.deepEqual(assets(), ['hero', 'cube']);
  assert.deepEqual(sceneOf(host.project, scene)?.entities.find((e) => e.name === 'Player')?.components.SpriteRenderer, { atlas: 'hero' });
});

test('an asset goes into the scene as a new entity, or on the selected one; each is one step, and a refusal says why', async () => {
  const { host, ui, edits, messages } = await rig('hybrid');
  await edits.addAsset('builtin:hero', 'atlas');
  await edits.addAsset('builtin:cube', 'mesh');
  await edits.addAsset('builtin:crate', 'texture');
  const depth = host.doc.undoDepth;
  assert.equal(await edits.useAsset('hero', 'new'), true);
  assert.equal(host.doc.undoDepth, depth + 1);
  const scene = () => sceneOf(host.project, ui.scene);
  const sprite = entityOf(scene(), ui.entity);
  assert.equal(sprite?.name, 'Hero');
  assert.deepEqual(sprite?.components.SpriteRenderer, { atlas: 'hero', space: 'screen' });
  assert.equal(await edits.useAsset('cube', 'selected'), false, 'a sprite is placed in 2D');
  assert.match(messages().at(-1) ?? '', /error: Hero is placed in 2D/);
  assert.equal(await edits.useAsset('crate', 'new'), true);
  const box = entityOf(scene(), ui.entity);
  assert.deepEqual(box?.components.MeshRenderer, { mesh: 'cube', texture: 'crate' });
  assert.equal(await edits.useAsset('hero', 'selected'), false);
  assert.match(messages().at(-1) ?? '', /error: Crate is placed in 3D/);
  ui.select(undefined);
  assert.equal(await edits.useAsset('hero', 'selected'), false);
  assert.match(messages().at(-1) ?? '', /error: Select an entity first/);
  assert.equal(await edits.useAsset('nothing', 'new'), false);
  // a texture goes onto a mesh that is selected
  assert.equal(await edits.useAsset('cube', 'new'), true);
  assert.equal(await edits.useAsset('crate', 'selected'), true);
  assert.deepEqual(entityOf(scene(), ui.entity)?.components.MeshRenderer, { mesh: 'cube', texture: 'crate' });
  const flat = await rig('2d');
  await flat.edits.addAsset('builtin:cube', 'mesh');
  assert.equal(await flat.edits.useAsset('cube', 'new'), false);
  assert.match(flat.messages().at(-1) ?? '', /error: This is a 2D game/);
});

test('a mesh out of a file is shown with its picture, wherever it is put', async () => {
  const { host, ui, edits } = await rig('3d');
  await host.call('model.import', { id: 'boy', data: base64OfBytes(walker({ picture: dots(200) }).glb()) });
  const shown = () => entityOf(sceneOf(host.project, ui.scene), ui.entity)?.components.MeshRenderer;
  assert.equal(await edits.useAsset('boy', 'new'), true);
  assert.deepEqual(shown(), { mesh: 'boy', texture: 'boy-skin-colours' });
  await host.call('model.import', { id: 'box', data: base64OfBytes(crate(1, 2).glb()) });
  assert.equal(
    await edits.useAsset('box-mesh-2', 'new'),
    true,
    assetsOf(host.project)
      .map((a) => a.id)
      .join(),
  );
  assert.deepEqual(shown(), { mesh: 'box-mesh-2', doubleSided: true });
});
