/** The sprite editor's changes, made on a real document: what they store, that each is one step to undo, and what the person is told. */
import assert from 'node:assert/strict';
import test from 'node:test';
import { Edits } from './edit.ts';
import { assetsOf, clipNames, type EntityView, entityOf, sceneOf, sheetOf } from './project-view.ts';
import { type HandCut, withFrame, withFrameRect, withoutFrames } from './sheet-model.ts';
import { memoryLibrary, newHost } from './test-kit.ts';
import { toasts } from './toasts.ts';
import { EditorUi } from './ui-state.ts';

const cutOf = (cut: HandCut | undefined): HandCut => {
  if (!cut) throw new Error('nothing to cut');
  return cut;
};

async function rig() {
  toasts.set([]);
  const { host } = await newHost(memoryLibrary(), { kind: '2d' });
  await host.call('project.create', { id: 'edit-sheets', name: 'Edit sheets', kind: '2d' });
  const ui = new EditorUi(host);
  const edits = new Edits(host, ui);
  await edits.addAsset('builtin:hero', 'atlas');
  const sheet = (id = 'hero') => {
    const found = assetsOf(host.project, 'atlas').find((a) => a.id === id);
    if (!found) throw new Error(`no sheet ${id}`);
    return found;
  };
  /** Runs a change and says how many steps of the history it took. */
  const steps = async (change: () => Promise<unknown>): Promise<number> => {
    const before = host.doc.undoDepth;
    await change();
    return host.doc.undoDepth - before;
  };
  const selected = (): EntityView | undefined => entityOf(sceneOf(host.project, ui.scene), ui.entity);
  return { host, ui, edits, sheet, steps, selected, last: () => toasts.get().at(-1)?.text ?? '' };
}

test('frames made, resized and deleted by hand are one step each, and what shows a frame goes on showing the same picture', async () => {
  const { edits, sheet, steps } = await rig();
  await edits.makeClip('hero', 'walk', [0, 1, 2, 3]);
  assert.equal(await steps(() => edits.cutSheet('hero', cutOf(withFrame(sheet(), [3, 2, 18, 28])))), 1);
  assert.deepEqual(sheet().rects?.[4], [3, 2, 18, 28]);
  assert.equal(sheet().grid, undefined);
  assert.equal(await steps(() => edits.cutSheet('hero', cutOf(withFrameRect(sheet(), 4, [3, 2, 10, 28])))), 1);
  assert.deepEqual(sheet().rects?.[4], [3, 2, 10, 28]);
  // frame 0 is taken out of the clip first; then it can go, and the frames after it are renumbered in the clip
  await edits.changeClip('hero', 'walk', { frames: [1, 2, 3] });
  assert.equal(await steps(() => edits.cutSheet('hero', cutOf(withoutFrames(sheet(), new Set([0]))))), 1);
  assert.deepEqual(sheet().clips?.walk?.frames, [0, 1, 2]);
  assert.deepEqual(sheet().rects?.[0], [32, 0, 32, 32]);
  await edits.undo();
  assert.deepEqual(sheet().clips?.walk?.frames, [1, 2, 3]);
});

test('a frame that a clip shows is not deleted, and the message says which clip', async () => {
  const { edits, sheet, last } = await rig();
  await edits.makeClip('hero', 'walk', [0, 1]);
  assert.equal(await edits.cutSheet('hero', cutOf(withoutFrames(sheet(), new Set([1])))), false);
  assert.match(last(), /walk/);
  assert.equal(sheet().grid?.frames, 4, 'nothing changed');
});

test('equal frames, pivots and solid parts are stored, for the sheet and for single frames, and can be taken away again', async () => {
  const { edits, sheet, steps, last } = await rig();
  assert.equal(await steps(() => edits.sliceSheet('hero', { cell: [16, 16] })), 1);
  assert.deepEqual(sheet().grid, { cell: [16, 16], columns: 8, frames: 16 });
  assert.equal(await edits.sliceSheet('hero', { cell: [200, 16] }), false);
  assert.match(last(), /does not fit in the picture/);
  assert.equal(await steps(() => edits.frameData('hero', { pivot: [8, 16], bounds: [1, 2, 10, 12] })), 1);
  assert.deepEqual(
    [sheet().pivot, sheet().bounds],
    [
      [8, 16],
      [1, 2, 10, 12],
    ],
  );
  await edits.frameData('hero', { frames: [3], pivot: [4, 15] });
  assert.deepEqual(sheet().frameData, [{ frame: 3, pivot: [4, 15] }]);
  await edits.frameData('hero', { frames: [3], pivot: null });
  assert.equal(sheet().frameData, undefined);
});

test('a new clip gets a name that is free; its frames, speed, loop and events change one step at a time', async () => {
  const { edits, sheet, steps } = await rig();
  assert.equal(await edits.makeClip('hero', 'Walk it!', [0, 1]), 'walk-it');
  assert.equal(await edits.makeClip('hero', 'walk-it', [2]), 'walk-it-2');
  assert.equal(await steps(() => edits.changeClip('hero', 'walk-it', { fps: 12, loop: 'pingpong', events: [{ frame: 1, name: 'step' }] })), 1);
  assert.deepEqual(sheet().clips?.['walk-it'], { frames: [0, 1], fps: 12, loop: 'pingpong', events: [{ frame: 1, name: 'step' }] });
  assert.equal(await edits.makeClip('no-such-sheet', 'walk', [0]), undefined);
});

test('renaming a clip renames it where entities start with it; a bad name and a taken name are refused in words', async () => {
  const { edits, sheet, selected, last } = await rig();
  await edits.makeClip('hero', 'walk', [0, 1]);
  await edits.makeClip('hero', 'jump', [2]);
  assert.equal(await edits.useAsset('hero', 'new', 'walk'), true);
  assert.deepEqual(selected()?.components.SpriteAnimator, { clip: 'walk' });
  assert.equal(await edits.renameClip('hero', 'walk', 'run'), 'run');
  assert.deepEqual(Object.keys(sheet().clips ?? {}), ['run', 'jump'], 'it keeps its place in the list');
  assert.deepEqual(selected()?.components.SpriteAnimator, { clip: 'run' });
  assert.equal(await edits.renameClip('hero', 'run', 'Run Fast'), undefined);
  assert.match(last(), /lower-case letters/);
  assert.equal(await edits.renameClip('hero', 'run', 'jump'), undefined);
  assert.match(last(), /jump/);
});

test('the hero that a sheet was used for keeps its walk when the clip is renamed, and the message says so', async () => {
  const { edits, last, selected } = await rig();
  await edits.makeClip('hero', 'walk', [0, 1]);
  assert.equal((await edits.useAsHero('hero')) !== undefined, true);
  assert.equal(await edits.renameClip('hero', 'walk', 'stroll'), 'stroll');
  assert.equal((selected()?.components.Script as { props: Record<string, string> }).props.walk, 'stroll');
  assert.equal(last(), 'Renamed, also in the settings of Hero.');
  assert.equal(await edits.deleteClip('hero', 'stroll'), true);
  assert.equal(last(), 'Deleted the clip stroll. Hero played it: choose another clip in the settings of the script.');
});

test('a clip that an entity starts with is kept; another one goes, with an Undo in the message', async () => {
  const { edits, sheet, last } = await rig();
  await edits.makeClip('hero', 'walk', [0, 1]);
  await edits.makeClip('hero', 'jump', [2]);
  await edits.useAsset('hero', 'new', 'walk');
  assert.equal(await edits.deleteClip('hero', 'walk'), false);
  assert.ok(sheet().clips?.walk);
  assert.match(last(), /walk/);
  assert.equal(await edits.deleteClip('hero', 'jump'), true);
  assert.equal(sheet().clips?.jump, undefined);
  assert.equal(toasts.get().at(-1)?.action?.label, 'Undo');
  toasts.get().at(-1)?.action?.run();
  await new Promise((r) => setTimeout(r, 20));
  assert.ok(sheet().clips?.jump, 'the Undo of the message brought it back');
});

test("the clips an entity can start with are its own and its sheet's, each name once", async () => {
  const { host, edits, selected } = await rig();
  await edits.makeClip('hero', 'walk', [0, 1]);
  await edits.makeClip('hero', 'jump', [2]);
  await edits.useAsset('hero', 'new', 'walk');
  const entity = selected();
  assert.ok(entity);
  assert.equal(sheetOf(host.project, entity)?.id, 'hero');
  assert.deepEqual(clipNames(host.project, entity, 'SpriteAnimator'), ['walk', 'jump']);
  const own = {
    ...entity,
    components: { ...entity.components, SpriteAnimator: { clip: 'blink', clips: { blink: { frames: [1], fps: 4 }, jump: { frames: [3], fps: 4 } } } },
  };
  assert.deepEqual(clipNames(host.project, own, 'SpriteAnimator'), ['blink', 'jump', 'walk']);
  assert.deepEqual(clipNames(host.project, own, 'AnimationPlayer'), []);
  assert.deepEqual(clipNames(host.project, undefined, 'SpriteAnimator'), []);
  const bare = { ...entity, components: { SpriteRenderer: { atlas: 'gone' } } };
  assert.equal(sheetOf(host.project, bare), undefined);
});
