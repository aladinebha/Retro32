/** Sprite sheets and animation clips through the commands, and the tools' clip arithmetic against what the core plays. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { JsonObject } from '@retro32/commands';
import { clipPosition, cutPicture, framePivot, frameRect, layoutClip, type Sheet, type SheetClip } from '@retro32/runtime';
import { type Rig, reader, rig } from './command-rig.ts';
import { startScriptedGame } from './script-runner.ts';
import { IDLE } from './script-test-kit.ts';

async function heroGame(t: { after(fn: () => void): void }): Promise<Rig> {
  const r = rig(t);
  await r.call('project.create', { id: 'sprites', name: 'Sprites', kind: '2d' });
  await r.call('asset.add', { id: 'hero', kind: 'atlas', source: 'builtin:hero' });
  await r.call('entity.create', {
    scene: 'main',
    name: 'Hero',
    components: { Transform2D: { position: [32, 100] }, SpriteRenderer: { atlas: 'hero' } },
  });
  return r;
}

const sheetOf = (r: Rig, id = 'hero'): Sheet & JsonObject =>
  (r.doc.project.assets as unknown as (Sheet & JsonObject)[]).find((a) => a.id === id) as Sheet & JsonObject;

test('cutting a sheet: as many frames as fit, gaps make rectangles, and what does not fit is refused with the sizes', async (t) => {
  const r = await heroGame(t);
  assert.deepEqual(await r.call('sprite.slice', { id: 'hero', cell: [16, 16] }), {
    frameCount: 16,
    cut: 'grid',
    dropped: 0,
    columns: 8,
    rows: 2,
    revision: 4,
    changed: true,
  });
  assert.deepEqual(sheetOf(r).grid, { cell: [16, 16], columns: 8, frames: 16 });
  await r.call('sprite.slice', { id: 'hero', cell: [16, 32], origin: [8, 0], frames: 5 });
  assert.deepEqual(sheetOf(r).grid, { cell: [16, 32], origin: [8, 0], columns: 7, frames: 5 });
  await r.call('sprite.slice', { id: 'hero', cell: [30, 30], origin: [1, 1], spacing: [2, 2] });
  assert.equal(sheetOf(r).grid, undefined, 'a grid has no gaps, so the frames are written down one by one');
  assert.deepEqual(sheetOf(r).rects, [
    [1, 1, 30, 30],
    [33, 1, 30, 30],
    [65, 1, 30, 30],
    [97, 1, 30, 30],
  ]);
  await r.call('history.undo');
  assert.deepEqual([sheetOf(r).grid?.frames, sheetOf(r).rects], [5, undefined], 'one step back');

  const at = r.doc.revision;
  assert.match((await r.fail('sprite.slice', { id: 'hero', cell: [64, 64] })).message, /a frame of 64x64 does not fit in the picture, which is 128x32/);
  assert.match((await r.fail('sprite.slice', { id: 'hero', cell: [32, 32], frames: 5 })).message, /holds 4 frames of 32x32 \(4 by 1\), not 5/);
  assert.match(
    (
      await r.fail('sprite.slice', {
        id: 'hero',
        rects: [
          [0, 0, 32, 32],
          [100, 0, 32, 32],
        ],
      })
    ).message,
    /frame 1 \(32x32 at 100,0\) reaches 132x32, and the picture of "hero" is 128x32/,
  );
  assert.match((await r.fail('sprite.slice', { id: 'hero' })).message, /give one of `cell` .*`rects` .*and `find`/);
  assert.match((await r.fail('sprite.slice', { id: 'hero', rects: [[0, 0, 8, 8]], frames: 1 })).message, /go with `cell`/);
  assert.match((await r.fail('sprite.slice', { id: 'hero', rects: [[0, 0, 0, 8]] })).message, /width and height must be between 1 and 1024/);
  assert.equal(r.doc.revision, at, 'nothing changed');
});

test('a sheet cannot lose a frame that something shows, and the message says where', async (t) => {
  const r = await heroGame(t);
  await r.call('animation2D.create', { id: 'hero', name: 'walk', frames: [0, 1, 2, 3] });
  assert.match((await r.fail('sprite.slice', { id: 'hero', cell: [64, 32] })).message, /\/assets\/0\/clips\/walk\/frames\/2 must be between 0 and 1/);
  await r.call('sprite.setFrameMetadata', { id: 'hero', frames: [1, 3], pivot: [15, 31] });
  await r.call('animation2D.setFrames', { id: 'hero', name: 'walk', frames: [0, 1] });
  assert.equal((await r.call('sprite.slice', { id: 'hero', cell: [64, 32] })).dropped, 1, 'frame 3 is gone, and its pivot with it');
  assert.deepEqual(sheetOf(r).frameData, [{ frame: 1, pivot: [15, 31] }]);
});

test('frames cut by hand can be deleted, added in between and put in another order: what showed a picture goes on showing it', async (t) => {
  const r = await heroGame(t);
  await r.call('animation2D.create', { id: 'hero', name: 'walk', frames: [0, 2, 3] });
  await r.call('sprite.setFrameMetadata', { id: 'hero', frames: [1, 3], pivot: [15, 31] });
  await r.call('component.set', { scene: 'main', entity: 2, name: 'SpriteRenderer', value: { frame: 3 } });
  await r.call('component.set', { scene: 'main', entity: 2, name: 'SpriteAnimator', value: { clip: 'own', clips: { own: { frames: [2], fps: 1 } } } });
  const [a, , c, d] = [0, 1, 2, 3].map((i) => [i * 32, 0, 32, 32]);
  // Frame 1 is deleted, a new one comes first, and the last two change places.
  const res = await r.call('sprite.slice', { id: 'hero', rects: [[0, 0, 8, 8], a, d, c], was: [null, 0, 3, 2] });
  assert.equal(res.dropped, 1);
  assert.deepEqual(sheetOf(r).clips?.walk?.frames, [1, 3, 2]);
  assert.deepEqual(sheetOf(r).frameData, [{ frame: 2, pivot: [15, 31] }]);
  const { SpriteRenderer, SpriteAnimator } = (await r.call('component.get', { scene: 'main', entity: 2 })).components as Record<string, JsonObject>;
  assert.equal(SpriteRenderer?.frame, 2);
  assert.deepEqual(SpriteAnimator?.clips, { own: { frames: [3], fps: 1 } });
  await r.call('history.undo');
  assert.deepEqual([sheetOf(r).clips?.walk?.frames, sheetOf(r).grid?.frames], [[0, 2, 3], 4], 'one step back');

  const slice = (rects: unknown, was: unknown) => r.fail('sprite.slice', { id: 'hero', rects, was });
  assert.match((await slice([a, c], [0, 2])).message, /frame 3 is shown by clip "walk": show another frame there first/);
  assert.match((await slice([a, c], [0, 0])).message, /names frame 0 twice/);
  assert.match((await slice([a, c], [0, 4])).message, /names frame 4, and "hero" had 4 frames/);
  assert.match((await slice([a, c], [0])).message, /has 1 entries for 2 rectangles/);
  assert.match((await r.fail('sprite.slice', { id: 'hero', cell: [8, 8], was: [0] })).message, /`was` goes with `rects`/);
});

test('the painted tiles of a level keep their pictures when the frames of the sheet get other numbers', async (t) => {
  const r = await heroGame(t);
  const cells = [0, 1, 2, 3].map((i) => [i * 32, 0, 32, 32]);
  // More than one chunk, one of them in a prefab, and a map of another sheet that has nothing to do with it.
  const tiles = (at: [number, number], first: number[]) => ({ at, tiles: [...first, ...new Array(256 - first.length).fill(-1)] });
  const level = { atlas: 'hero', chunks: [tiles([0, 0], [0, 2, -1, 3]), tiles([1, 0], [0])] };
  const { id } = await r.call('entity.create', { scene: 'main', name: 'Level', components: { Transform2D: {}, Tilemap2D: level } });
  await r.call('prefab.set', { id: 'bridge', name: 'Bridge', components: { Transform2D: {}, Tilemap2D: level } });
  await r.call('asset.add', { id: 'coin', kind: 'atlas', source: 'builtin:coin' });
  const other = await r.call('entity.create', {
    scene: 'main',
    name: 'Coins',
    components: { Transform2D: {}, Tilemap2D: { atlas: 'coin', chunks: [tiles([0, 0], [2])] } },
  });
  const seen = async (entity: unknown) => {
    const { Tilemap2D } = (await r.call('component.get', { scene: 'main', entity: entity as number })).components as Record<string, typeof level>;
    return Tilemap2D?.chunks.map((c) => c.tiles.slice(0, 4));
  };
  const before = JSON.stringify(r.doc.project);
  // Frame 1 is deleted, a new one comes first, and the last two change places.
  await r.call('sprite.slice', { id: 'hero', rects: [[0, 0, 8, 8], cells[0], cells[3], cells[2]], was: [null, 0, 3, 2] } as unknown as JsonObject);
  const now = [
    [1, 3, -1, 2],
    [1, -1, -1, -1],
  ];
  assert.deepEqual(await seen(id), now);
  const prefab = (r.doc.project.prefabs as unknown as { components: { Tilemap2D: typeof level } }[])[0];
  assert.deepEqual(
    prefab?.components.Tilemap2D.chunks.map((c) => c.tiles.slice(0, 4)),
    now,
  );
  assert.deepEqual(await seen(other.id), [[2, -1, -1, -1]]);
  await r.call('history.undo');
  assert.equal(JSON.stringify(r.doc.project), before, 'one step back');
  const gone = await r.fail('sprite.slice', { id: 'hero', rects: [cells[0], cells[1], cells[2]], was: [0, 1, 2] } as unknown as JsonObject);
  assert.match(gone.message, /frame 3 is shown by the tiles of .*Level.*: show another frame there first/);
});

test('renaming an asset changes everything that names it, and it keeps its place, its clips and its handle', async (t) => {
  const r = await heroGame(t);
  await r.call('animation2D.create', { id: 'hero', name: 'walk', frames: [0, 1] });
  await r.call('asset.add', { id: 'coin', kind: 'atlas', source: 'builtin:coin' });
  await r.call('prefab.set', { id: 'spark', name: 'Spark', components: { Transform2D: {}, SpriteRenderer: { atlas: 'hero' } } });
  assert.equal((await r.call('asset.rename', { id: 'hero', to: 'player' })).updated, 2);
  assert.deepEqual(
    ((await r.call('asset.list')).assets as JsonObject[]).map((a) => [a.id, a.handle, a.clips ?? null]),
    [
      ['player', 1, ['walk']],
      ['coin', 2, null],
    ],
  );
  assert.equal(JSON.stringify(r.doc.project).includes('"hero"'), false);
  assert.match((await r.fail('asset.rename', { id: 'player', to: 'coin' })).message, /asset "coin" already exists/);
  assert.equal((await r.fail('asset.rename', { id: 'hero', to: 'x' })).code, 'NOT_FOUND');
  assert.equal((await r.call('asset.rename', { id: 'coin', to: 'coin' })).changed, false);
});

test('a fine texture over another one: laid on, listed, renamed with it, kept from being removed, and taken away', async (t) => {
  const r = await heroGame(t);
  await r.call('asset.add', { id: 'wall', kind: 'texture', source: 'builtin:crate' });
  await r.call('asset.add', { id: 'sand', kind: 'texture', source: 'builtin:checker' });
  const wall = async () => ((await r.call('asset.list')).assets as JsonObject[]).find((a) => a.id === 'wall');
  await r.call('asset.update', { id: 'wall', detail: { texture: 'sand', size: 2 } });
  assert.deepEqual((await wall())?.detail, { texture: 'sand', size: 2 });
  assert.equal((await r.call('asset.rename', { id: 'sand', to: 'grit' })).updated, 1);
  assert.deepEqual((await wall())?.detail, { texture: 'grit', size: 2 });
  assert.match((await r.fail('asset.remove', { id: 'grit' })).message, /detail\/texture.*"grit" is not a texture of the project/);
  await r.call('asset.update', { id: 'wall', detail: { texture: 'grit', size: 0.5, strength: 0.25 } });
  assert.deepEqual((await wall())?.detail, { texture: 'grit', size: 0.5, strength: 0.25 });
  for (const [id, detail] of [
    ['wall', { texture: 'wall', size: 1 }],
    ['wall', { texture: 'hero', size: 1 }],
    ['wall', { texture: 'nobody', size: 1 }],
    ['hero', { texture: 'grit', size: 1 }],
  ] as const)
    assert.equal((await r.fail('asset.update', { id, detail })).code, 'VALIDATION_FAILED', `${detail.texture} over ${id}`);
  assert.equal((await r.fail('asset.update', { id: 'wall', detail: { texture: 'grit', size: 0 } })).code, 'INVALID_PARAMS');
  await r.call('asset.update', { id: 'wall', detail: false });
  assert.equal((await wall())?.detail, undefined);
  await r.call('asset.remove', { id: 'grit' });
});

test('pivots and bounds: for the sheet, for single frames, and taken away again', async (t) => {
  const r = await heroGame(t);
  await r.call('sprite.setFrameMetadata', { id: 'hero', pivot: [16, 32], bounds: [8, 4, 16, 28] });
  await r.call('sprite.setFrameMetadata', { id: 'hero', frames: [2, 1], pivot: [14, 32] });
  await r.call('sprite.setFrameMetadata', { id: 'hero', frames: [2], bounds: [6, 4, 20, 28] });
  assert.deepEqual(sheetOf(r).frameData, [
    { frame: 1, pivot: [14, 32] },
    { frame: 2, pivot: [14, 32], bounds: [6, 4, 20, 28] },
  ]);
  const got = await r.call('sprite.get', { id: 'hero' }, reader);
  assert.deepEqual(got.frames, [
    { frame: 0, rect: [0, 0, 32, 32], pivot: [16, 32], bounds: [8, 4, 16, 28] },
    { frame: 1, rect: [32, 0, 32, 32], pivot: [14, 32], bounds: [8, 4, 16, 28], own: true },
    { frame: 2, rect: [64, 0, 32, 32], pivot: [14, 32], bounds: [6, 4, 20, 28], own: true },
    { frame: 3, rect: [96, 0, 32, 32], pivot: [16, 32], bounds: [8, 4, 16, 28] },
  ]);
  assert.deepEqual(got.picture, { width: 128, height: 32 });
  assert.deepEqual((await r.call('sprite.get', { id: 'hero', from: 3 })).frames, [
    { frame: 3, rect: [96, 0, 32, 32], pivot: [16, 32], bounds: [8, 4, 16, 28] },
  ]);
  await r.call('sprite.setFrameMetadata', { id: 'hero', frames: [1, 2], pivot: null });
  assert.deepEqual(sheetOf(r).frameData, [{ frame: 2, bounds: [6, 4, 20, 28] }]);
  await r.call('sprite.setFrameMetadata', { id: 'hero', frames: [2], bounds: null });
  await r.call('sprite.setFrameMetadata', { id: 'hero', pivot: null, bounds: null });
  assert.deepEqual(Object.keys(sheetOf(r)).sort(), ['grid', 'id', 'kind', 'source'], 'nothing is left behind');
  assert.match(
    (await r.fail('sprite.setFrameMetadata', { id: 'hero', frames: [4], pivot: [0, 0] })).message,
    /has 4 frames \(0 to 3\), so there is no frame 4/,
  );
  assert.match((await r.fail('sprite.setFrameMetadata', { id: 'hero', bounds: [0, 0, 0, 4] })).message, /width and height must be at least 0.01/);
  assert.equal((await r.fail('sprite.setFrameMetadata', { id: 'hero' })).code, 'INVALID_PARAMS');
});

test('clips: made, changed, renamed with everything that names them, and only deleted when nothing plays them', async (t) => {
  const r = await heroGame(t);
  await r.call('script.write', {
    path: 'scripts/hero.ts',
    asset: 'hero-script',
    source: "import { Behavior } from 'retro32';\nexport default class Hero extends Behavior {\n  onStart() {\n    this.entity.playSprite('walk');\n  }\n}\n",
  });
  assert.equal((await r.call('animation2D.create', { id: 'hero', name: 'walk', frames: [0, 1, 2, 3], events: [{ frame: 1, name: 'step' }] })).seconds, 0.5);
  await r.call('animation2D.create', { id: 'hero', name: 'jump', frames: [2], fps: 4, loop: false, next: 'walk' });
  assert.deepEqual(sheetOf(r).clips, {
    walk: { frames: [0, 1, 2, 3], fps: 8, events: [{ frame: 1, name: 'step' }] },
    jump: { frames: [2], fps: 4, loop: false, next: 'walk' },
  });
  await r.call('component.set', { scene: 'main', entity: 2, name: 'SpriteAnimator', value: { clip: 'walk' } });

  assert.match((await r.fail('animation2D.create', { id: 'hero', name: 'walk', frames: [0] })).message, /already has a clip "walk"/);
  assert.match((await r.fail('animation2D.create', { id: 'hero', name: 'fall', frames: [9] })).message, /\/clips\/fall\/frames\/0 must be between 0 and 3/);
  assert.match(
    (await r.fail('animation2D.create', { id: 'hero', name: 'fall', frames: [1], next: 'walk' })).message,
    /only a clip that plays once has a next clip/,
  );
  assert.match((await r.fail('animation2D.setFrames', { id: 'hero', name: 'fly', fps: 3 })).message, /has no clip "fly"; its clips are: walk, jump/);
  assert.match(
    (await r.fail('animation2D.delete', { id: 'hero', name: 'walk' })).message,
    /clip "walk" is used by clip "jump", entity 2 "Hero" of scene "main"/,
  );

  assert.equal(
    (await r.call('animation2D.setFrames', { id: 'hero', name: 'walk', fps: 4, loop: 'pingpong' })).seconds,
    1.5,
    'there and back: 6 frames at 4 a second',
  );
  assert.deepEqual(sheetOf(r).clips?.walk, { frames: [0, 1, 2, 3], fps: 4, loop: 'pingpong', events: [{ frame: 1, name: 'step' }] });
  await r.call('animation2D.setFrames', { id: 'hero', name: 'jump', loop: true });
  assert.deepEqual(sheetOf(r).clips?.jump, { frames: [2], fps: 4 }, 'a clip that goes round has nothing that follows it');
  await r.call('history.undo');

  assert.deepEqual(await r.call('animation2D.rename', { id: 'hero', name: 'walk', to: 'run' }), {
    updated: 2,
    settings: [],
    scripts: ['scripts/hero.ts'],
    revision: r.doc.revision,
    changed: true,
  });
  assert.deepEqual(Object.keys(sheetOf(r).clips ?? {}), ['run', 'jump'], 'it keeps its place');
  assert.equal(sheetOf(r).clips?.jump?.next, 'run');
  assert.deepEqual((await r.call('component.get', { scene: 'main', entity: 2, name: 'SpriteAnimator' })).components, { SpriteAnimator: { clip: 'run' } });
  assert.deepEqual((await r.call('sprite.get', { id: 'hero' })).usedBy, [{ who: 'entity 2 "Hero" of scene "main"', scene: 'main', entity: 2, clip: 'run' }]);
  assert.deepEqual((await r.call('asset.list', { kind: 'atlas' })).assets, [
    { id: 'hero', kind: 'atlas', source: 'builtin:hero', handle: 1, frames: 4, grid: { cell: [32, 32], columns: 4, frames: 4 }, clips: ['run', 'jump'] },
  ]);

  await r.call('component.set', { scene: 'main', entity: 2, name: 'SpriteAnimator', value: { clip: 'jump' } });
  assert.match((await r.fail('animation2D.delete', { id: 'hero', name: 'run' })).message, /used by clip "jump": give it another clip first/);
  await r.call('animation2D.setFrames', { id: 'hero', name: 'jump', next: null });
  await r.call('animation2D.delete', { id: 'hero', name: 'run' });
  await r.call('component.remove', { scene: 'main', entity: 2, name: 'SpriteAnimator' });
  await r.call('animation2D.delete', { id: 'hero', name: 'jump' });
  assert.equal(sheetOf(r).clips, undefined, 'an empty list of clips is not a valid sheet, so the last one takes the list with it');
});

test('an own clip of an entity hides the sheet clip of the same name: it is not touched by a rename, and does not stop a delete', async (t) => {
  const r = await heroGame(t);
  await r.call('animation2D.create', { id: 'hero', name: 'walk', frames: [0, 1] });
  await r.call('component.set', { scene: 'main', entity: 2, name: 'SpriteAnimator', value: { clip: 'walk', clips: { walk: { frames: [3], fps: 1 } } } });
  assert.equal((await r.call('animation2D.rename', { id: 'hero', name: 'walk', to: 'run' })).updated, 0);
  await r.call('animation2D.delete', { id: 'hero', name: 'run' });
});

test('the preview of a clip: when each frame appears and each event is sent, there and back', async (t) => {
  const r = await heroGame(t);
  await r.call('animation2D.create', {
    id: 'hero',
    name: 'sway',
    frames: [0, 1, 2],
    fps: 10,
    loop: 'pingpong',
    events: [
      { frame: 1, name: 'mid' },
      { frame: 2, name: 'end' },
    ],
  });
  assert.deepEqual(await r.call('animation2D.preview', { id: 'hero', name: 'sway' }, reader), {
    seconds: 0.4,
    loop: 'pingpong',
    shown: [
      { at: 0, frame: 0, rect: [0, 0, 32, 32] },
      { at: 0.1, frame: 1, rect: [32, 0, 32, 32] },
      { at: 0.2, frame: 2, rect: [64, 0, 32, 32] },
      { at: 0.3, frame: 1, rect: [32, 0, 32, 32] },
    ],
    events: [
      { at: 0.1, name: 'mid' },
      { at: 0.2, name: 'end' },
      { at: 0.3, name: 'mid' },
    ],
    revision: r.doc.revision,
  });
});

test('sheets that are not cut the way a grid is: asset.add and asset.update take rectangles, and one cut replaces the other', async (t) => {
  const r = await heroGame(t);
  await r.call('asset.add', {
    id: 'bits',
    kind: 'atlas',
    source: 'builtin:level',
    rects: [
      [0, 0, 32, 32],
      [96, 8, 32, 24],
    ],
  });
  assert.equal(sheetOf(r, 'bits').grid, undefined);
  assert.equal((await r.fail('asset.add', { id: 'b2', kind: 'atlas', source: 'builtin:level', rects: [[0, 0, 32, 64]] })).code, 'INVALID_PARAMS');
  assert.equal(
    (await r.fail('asset.add', { id: 'b2', kind: 'atlas', source: 'builtin:level', rects: [[0, 0, 32, 32]], grid: { cell: [8, 8], columns: 1, frames: 1 } }))
      .code,
    'INVALID_PARAMS',
  );
  await r.call('asset.update', { id: 'bits', grid: { cell: [32, 32], columns: 5, frames: 5 } });
  assert.deepEqual([sheetOf(r, 'bits').rects, sheetOf(r, 'bits').grid?.frames], [undefined, 5]);
  await r.call('asset.update', { id: 'bits', rects: [[0, 0, 8, 8]] });
  assert.deepEqual([sheetOf(r, 'bits').rects, sheetOf(r, 'bits').grid], [[[0, 0, 8, 8]], undefined]);
  assert.match(
    (await r.fail('asset.update', { id: 'bits', source: 'builtin:hero', rects: [[120, 0, 16, 8]] })).message,
    /reaches 136x8, and builtin:hero is 128x32/,
  );
});

test('the tools and the core agree on every frame a clip shows: loops, once, there and back, and the clip that follows', async () => {
  const clips: Record<string, SheetClip> = {
    round: { frames: [3, 1, 2], fps: 7 },
    back: { frames: [0, 1, 2, 3], fps: 11, loop: 'pingpong' },
    pair: { frames: [0, 3], fps: 5, loop: 'pingpong' },
    slow: { frames: [2, 0], fps: 0.9 },
    once: { frames: [0, 1, 2], fps: 9, loop: false, next: 'round' },
    fast: { frames: [0, 1, 2, 3], fps: 60 },
  };
  const names = Object.keys(clips);
  const text = JSON.stringify({
    schemaVersion: 1,
    engineVersion: '0.1.0',
    id: 'clips',
    name: 'Clips',
    kind: '2d',
    settings: { simulation: { fixedStepHz: 60, seed: 0 }, render2d: { virtualWidth: 320, virtualHeight: 224 } },
    assets: [{ id: 'hero', kind: 'atlas', source: 'builtin:hero', grid: { cell: [32, 32], columns: 4, frames: 4 }, clips }],
    scenes: [
      {
        id: 'main',
        name: 'Main',
        entities: names.map((clip, i) => ({
          id: i + 1,
          name: clip,
          components: { Transform2D: {}, SpriteRenderer: { atlas: 'hero' }, SpriteAnimator: { clip } },
        })),
      },
    ],
    entryScene: 'main',
  });
  const game = await startScriptedGame({ project: text, scripts: [] });
  try {
    for (let step = 1; step <= 300; step++) {
      game.sim.frame([IDLE], undefined);
      const reply = JSON.parse(game.sim.inspect({ limit: 50, fields: ['SpriteRenderer'] })) as {
        entities: { name: string; components: { SpriteRenderer: { frame?: number } } }[];
      };
      for (const e of reply.entities) {
        const clip = clips[e.name] as SheetClip;
        // A step that lands on the edge between two frames to the last bit is a matter of rounding: ask just beside it on both sides.
        const seconds = step / 60;
        let want = [clipPosition(clip, seconds - 1e-5), clipPosition(clip, seconds + 1e-5)];
        if (clip.next && want.some((w) => w.ended)) {
          // The clip that follows starts in the step after the one that ended this one.
          const from = Math.ceil((layoutClip(clip).frames.length / clip.fps) * 60 - 1e-6) / 60;
          const after = seconds - from;
          const next = clips[clip.next] as SheetClip;
          want = after <= 1e-9 ? want : [clipPosition(next, after - 1e-5), clipPosition(next, after + 1e-5)];
        }
        const frame = e.components.SpriteRenderer.frame ?? 0;
        assert.ok(
          want.some((w) => w.frame === frame),
          `${e.name} at step ${step}: the core shows ${frame}, the tools say ${want.map((w) => w.frame).join(' or ')}`,
        );
      }
    }
  } finally {
    game.cleanup();
  }
});

test('the arithmetic of cutting, and the pivot a frame falls back to', () => {
  assert.deepEqual(cutPicture({ width: 100, height: 50 }, { cell: [30, 20] }), { grid: { cell: [30, 20], columns: 3, frames: 6 }, columns: 3, rows: 2 });
  assert.equal(cutPicture({ width: 4096, height: 16 }, { cell: [4, 16], frames: 1000 }).rects?.length, 1000, 'more than 256 to a row does not go in a grid');
  assert.throws(() => cutPicture({ width: 4096, height: 4096 }, { cell: [8, 8] }), /at most 4096 frames, and this makes 262144/);
  const s: Sheet = {
    rects: [
      [0, 0, 10, 20],
      [10, 0, 4, 6],
    ],
  };
  assert.deepEqual(
    [framePivot(s, 0, 'bottom-center'), framePivot(s, 1, 'bottom-center'), framePivot(s, 1, 'center'), framePivot(s, 1, 'top-left')],
    [
      [5, 20],
      [2, 6],
      [2, 3],
      [0, 0],
    ],
  );
  assert.deepEqual(frameRect(s, 9), [10, 0, 4, 6], 'past the end: the last frame');
});

test('palettes: the colours of the sheet are listed, and a palette is made, worn, renamed with those who wear it, and not deleted under them', async (t) => {
  const r = await heroGame(t);
  const got = await r.call('sprite.colors', { id: 'hero' }, reader);
  const colors = got.colors as { color: string; pixels: number }[];
  assert.ok(colors.length >= 3 && colors.length === got.colorCount);
  assert.ok(colors.every((c, i) => /^#[0-9a-f]{6}$/.test(c.color) && c.pixels > 0 && c.pixels <= (colors[i - 1]?.pixels ?? Number.POSITIVE_INFINITY)));
  const most = colors[0]?.color as string;

  const made = await r.call('sprite.setPalette', { id: 'hero', name: 'red', colors: { [most.toUpperCase()]: '#FF0000', '#010203': '#ffffff' } });
  assert.deepEqual(made.unused, ['#010203'], 'a colour that is not in the picture is told');
  assert.deepEqual(sheetOf(r).palettes, { red: { [most]: '#ff0000', '#010203': '#ffffff' } });
  await r.call('sprite.setPalette', { id: 'hero', name: 'blue', colors: { [most]: '#0000ff' } });
  const hero = 1;
  const entity = (r.doc.project.scenes as unknown as { entities: { id: number; name: string }[] }[])[0]?.entities.find((e) => e.name === 'Hero')?.id ?? hero;
  await r.call('component.set', { scene: 'main', entity, name: 'SpriteRenderer', value: { palette: 'red' } });
  assert.deepEqual(
    ((await r.call('sprite.colors', { id: 'hero' })).palettes as { name: string; wornBy: unknown[] }[]).map((p) => [p.name, p.wornBy]),
    [
      ['red', [{ who: `entity ${entity} "Hero" of scene "main"`, scene: 'main', entity }]],
      ['blue', []],
    ],
  );
  assert.match(
    (await r.fail('sprite.setPalette', { id: 'hero', name: 'red', colors: null })).message,
    /palette "red" is worn by entity \d+ "Hero" .*another one first/,
  );
  assert.match(
    (await r.fail('component.set', { scene: 'main', entity, name: 'SpriteRenderer', value: { palette: 'green' } })).message,
    /palette "green" does not exist/,
  );
  assert.match((await r.fail('sprite.renamePalette', { id: 'hero', name: 'red', to: 'blue' })).message, /already has a palette "blue"/);
  assert.match((await r.fail('sprite.renamePalette', { id: 'hero', name: 'pink', to: 'x' })).message, /no palette "pink"; its palettes are: red, blue/);
  assert.equal((await r.call('sprite.renamePalette', { id: 'hero', name: 'red', to: 'fire' })).updated, 1);
  assert.deepEqual(Object.keys(sheetOf(r).palettes ?? {}), ['fire', 'blue'], 'it keeps its place');
  assert.ok(JSON.stringify(r.doc.project.scenes).includes('"palette":"fire"'));

  await r.call('component.set', { scene: 'main', entity, name: 'SpriteRenderer', value: { palette: null } });
  await r.call('sprite.setPalette', { id: 'hero', name: 'fire', colors: null });
  await r.call('sprite.setPalette', { id: 'hero', name: 'blue', colors: null });
  assert.equal(sheetOf(r).palettes, undefined, 'nothing is left behind');
  assert.match((await r.fail('sprite.setPalette', { id: 'hero', name: 'blue', colors: null })).message, /it has no palettes yet/);
  assert.match((await r.fail('sprite.setPalette', { id: 'hero', name: 'x', colors: {} })).message, /a palette changes 1 to 64 colours, and this one has 0/);
  assert.match((await r.fail('sprite.setPalette', { id: 'hero', name: 'x', colors: { red: '#ff0000' } })).message, /"red" is not a colour/);
  for (let i = 0; i < 32; i++) await r.call('sprite.setPalette', { id: 'hero', name: `p${i}`, colors: { [most]: '#0000ff' } });
  assert.equal((await r.fail('sprite.setPalette', { id: 'hero', name: 'one-more', colors: { [most]: '#0000ff' } })).code, 'LIMIT_EXCEEDED');
});

test('a tile that moves: its clip goes along when it is renamed, cannot be deleted, and stays with its frame in a new cut', async (t) => {
  const r = await heroGame(t);
  await r.call('animation2D.create', { id: 'hero', name: 'water', frames: [1, 2, 3], fps: 4 });
  await r.call('sprite.setFrameMetadata', { id: 'hero', frames: [1], clip: 'water' });
  await r.call('sprite.setFrameMetadata', { id: 'hero', frames: [1], pivot: [3, 4] });
  await r.call('sprite.setFrameMetadata', { id: 'hero', frames: [1], pivot: null });
  assert.deepEqual(sheetOf(r).frameData, [{ frame: 1, clip: 'water' }]);
  assert.deepEqual((await r.call('sprite.get', { id: 'hero', from: 1, limit: 1 })).frames, [{ frame: 1, rect: [32, 0, 32, 32], clip: 'water', own: true }]);
  assert.match((await r.fail('animation2D.delete', { id: 'hero', name: 'water' })).message, /used by the tile of frame 1/);
  assert.equal((await r.call('animation2D.rename', { id: 'hero', name: 'water', to: 'sea' })).updated, 1);
  assert.deepEqual(sheetOf(r).frameData, [{ frame: 1, clip: 'sea' }]);
  // Frame 1 becomes frame 0.
  await r.call('sprite.slice', {
    id: 'hero',
    rects: [
      [32, 0, 32, 32],
      [0, 0, 32, 32],
      [64, 0, 32, 32],
      [96, 0, 32, 32],
    ],
    was: [1, 0, 2, 3],
  });
  assert.deepEqual(sheetOf(r).frameData, [{ frame: 0, clip: 'sea' }]);
  assert.match((await r.fail('sprite.setFrameMetadata', { id: 'hero', clip: 'sea' })).message, /for single tiles: say which in `frames`/);
  assert.equal((await r.fail('sprite.setFrameMetadata', { id: 'hero', frames: [0], clip: 'lava' })).code, 'NOT_FOUND');
  await r.call('sprite.setFrameMetadata', { id: 'hero', frames: [0], clip: null });
  assert.equal(sheetOf(r).frameData, undefined);
  await r.call('animation2D.delete', { id: 'hero', name: 'sea' });
});
