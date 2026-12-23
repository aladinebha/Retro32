import assert from 'node:assert/strict';
import test from 'node:test';
import { type CellEdit, cellKey } from '@retro32/commands';
import { Edits } from './edit.ts';
import { type EntityView, entityOf, sceneOf } from './project-view.ts';
import { memoryLibrary, newHost } from './test-kit.ts';
import { ERASER, type MapView, mapOf, type PaintTool, touchableOn } from './tile-model.ts';
import { TilePainter } from './tile-painter.ts';
import { EditorUi } from './ui-state.ts';

/** A painter over a real project: the picture is a plain map of cells, a cell is 16 units wide, and the view shows 20 by 14 of them. */
async function rig() {
  const { host } = await newHost(memoryLibrary());
  await host.call('project.create', { id: 'paint', name: 'Paint', kind: '2d' });
  const ui = new EditorUi(host);
  const edits = new Edits(host, ui);
  const picture = new Map<number, number>();
  const said: string[] = [];
  const explained: string[] = [];
  let sent = 0;
  let hold: Promise<void> | undefined;
  let running: Promise<unknown> = Promise.resolve();
  const entity = (): EntityView | undefined => entityOf(sceneOf(host.project, ui.scene), ui.painting.get()?.entity);
  const map = (): MapView | undefined => {
    const e = entity();
    return e && mapOf(host.project, e, { x: 0, y: 0, rotation: 0, sx: 1, sy: 1 });
  };
  const painter: TilePainter = new TilePainter({
    ui,
    map,
    inView: () => ({ minX: 0, minY: 0, maxX: 320, maxY: 224 }),
    show: (_e, list: readonly CellEdit[]) => {
      for (const [c, r, t] of list) picture.set(cellKey(c, r), t);
    },
    commit: (e, list) => {
      sent++;
      const work = (hold ?? Promise.resolve()).then(() => edits.paintTiles(e, list));
      running = work;
      return work;
    },
    stale: () => {
      picture.clear();
      painter.reloaded();
    },
    redraw: () => {},
    reveal: () => {},
    say: (t) => said.push(t),
    explain: (t) => explained.push(t),
  });
  /** What is seen at a cell: the stroke in the picture over the tiles of the project. */
  const seen = (c: number, r: number): number => picture.get(cellKey(c, r)) ?? map()?.get(c, r) ?? -1;
  const text = (get: (c: number, r: number) => number | undefined, columns: number, rows: number): string =>
    Array.from({ length: rows }, (_, r) =>
      Array.from({ length: columns }, (_, c) => {
        const t = get(c, r);
        return t === undefined || t < 0 ? '.' : String(t);
      }).join(''),
    ).join('/');
  const at = (c: number, r: number) => ({ x: c * 16 + 8, y: r * 16 + 8 });
  await edits.startPainting();
  return {
    host,
    ui,
    edits,
    painter,
    said,
    explained,
    at,
    sent: () => sent,
    holdCommits: () => {
      let go = (): void => {};
      hold = new Promise((ok) => {
        go = () => {
          hold = undefined;
          ok();
        };
      });
      return () => go();
    },
    use: (tool: PaintTool, tiles?: readonly number[]) => ui.setPaint({ tool, ...(tiles ? { stamp: { columns: tiles.length, rows: 1, tiles } } : {}) }),
    seen: (columns: number, rows: number) => text(seen, columns, rows),
    stored: (columns: number, rows: number) => text((c, r) => map()?.get(c, r), columns, rows),
    /** Waits for the strokes that were sent, and for whoever waits for them. */
    settle: async () => {
      for (let last: unknown; last !== running; ) {
        last = running;
        await running;
        await new Promise((ok) => setTimeout(ok, 5));
      }
    },
  };
}

test('a stroke shows at once, becomes one command when it ends, and one undo step', async () => {
  const k = await rig();
  const undoBefore = k.host.state.get().revision;
  k.painter.press(k.at(0, 0));
  k.painter.drag(k.at(4, 0));
  k.painter.drag(k.at(4, 2));
  assert.deepEqual([k.seen(5, 3), k.stored(5, 3), k.painter.busy], ['00000/....0/....0', '...../...../.....', true]);
  k.painter.release();
  await k.settle();
  assert.deepEqual([k.seen(5, 3), k.stored(5, 3), k.painter.busy, k.sent()], ['00000/....0/....0', '00000/....0/....0', false, 1]);
  assert.equal(k.host.state.get().revision, undoBefore + 1);
  await k.edits.undo();
  assert.equal(k.stored(5, 3), '...../...../.....');
  // A stroke that changes nothing is no change at all.
  k.use('erase');
  k.painter.press(k.at(3, 1));
  k.painter.release();
  await k.settle();
  assert.equal(k.sent(), 1);
});

test('a stroke that is dropped, or that another map takes over, leaves nothing behind', async () => {
  const k = await rig();
  k.painter.press(k.at(1, 1));
  k.painter.drag(k.at(3, 1));
  assert.equal(k.painter.cancel(), true);
  assert.deepEqual([k.seen(4, 2), k.painter.cancel()], ['..../....', false]);
  k.painter.press(k.at(1, 1));
  const first = k.ui.painting.get()?.entity as number;
  await k.edits.newLayer(first, 'behind');
  k.painter.changed();
  k.painter.release();
  await k.settle();
  assert.deepEqual([k.seen(4, 2), k.sent()], ['..../....', 0]);
});

test('a second stroke may begin before the first one is stored: nothing flickers, and the bucket already knows the first one', async () => {
  const k = await rig();
  const go = k.holdCommits();
  k.use('rect', [1]);
  k.painter.press(k.at(0, 0));
  k.painter.drag(k.at(4, 3));
  k.painter.release();
  k.use('rect', [-1]);
  k.painter.press(k.at(1, 1));
  k.painter.drag(k.at(3, 2));
  assert.equal(k.seen(5, 4), '11111/1...1/1...1/11111', 'the first rectangle is still there while the second is dragged');
  k.painter.release();
  k.use('fill', [2]);
  k.painter.press(k.at(2, 2));
  assert.equal(k.seen(5, 4), '11111/12221/12221/11111');
  assert.equal(k.stored(5, 4), '...../...../...../.....');
  k.painter.release();
  go();
  await k.settle();
  assert.deepEqual([k.stored(5, 4), k.sent()], ['11111/12221/12221/11111', 3]);
  assert.equal(k.seen(6, 5), '11111./12221./12221./11111./......');
});

test('the project can change while a stroke is going on: the stroke stays in the picture, and a map that is gone ends it', async () => {
  const k = await rig();
  const id = k.ui.painting.get()?.entity as number;
  k.painter.press(k.at(0, 0));
  k.painter.drag(k.at(2, 0));
  await k.host.call('tilemap.setCells', { scene: k.ui.scene, entity: id, cells: [[4, 1, 3]] });
  k.painter.reloaded();
  assert.equal(k.seen(5, 2), '000../....3');
  await k.host.call('entity.delete', { scene: k.ui.scene, id });
  assert.equal(k.ui.painting.get(), undefined, 'there is nothing left to paint');
  k.painter.reloaded();
  assert.equal(k.painter.busy, false);
  k.painter.release();
  await k.settle();
  assert.equal(k.sent(), 0);
});

test('the right button and the back of a pen erase, Alt picks, and picking goes back to the tool that was drawn with', async () => {
  const k = await rig();
  k.use('rect', [1, 0]);
  k.painter.press(k.at(0, 0));
  k.painter.drag(k.at(3, 1));
  k.painter.release();
  await k.settle();
  assert.equal(k.stored(5, 2), '1010./1010.');
  k.painter.press(k.at(1, 0), { erase: true });
  k.painter.drag(k.at(2, 1));
  k.painter.release();
  await k.settle();
  assert.equal(k.stored(5, 2), '1..0./1..0.', 'with the rectangle, the right button erases a rectangle');
  k.painter.press(k.at(3, 0), { pick: true });
  k.painter.release();
  assert.deepEqual([k.ui.painting.get()?.tool, k.ui.painting.get()?.stamp.tiles], ['rect', [0]]);
  k.use('pick');
  k.painter.press(k.at(0, 0));
  k.painter.drag(k.at(3, 0));
  k.painter.release();
  assert.deepEqual([k.ui.painting.get()?.tool, k.ui.painting.get()?.stamp.tiles], ['rect', [1, -2, -2, 0]], 'empty cells of a piece leave what is there');
  k.painter.press(k.at(9, 9), { pick: true });
  k.painter.release();
  assert.deepEqual(k.ui.painting.get()?.stamp, ERASER, 'an empty cell gives nothing to paint with');
  assert.equal(k.sent(), 2);
});

test('what is too much for one go is not done, and the person is told', async () => {
  const k = await rig();
  k.use('rect', [1]);
  k.painter.press(k.at(0, 0));
  k.painter.drag(k.at(299, 299));
  assert.match(k.painter.label(), /^300 × 300 cells: too many for one go$/);
  k.painter.release();
  await k.settle();
  assert.deepEqual([k.sent(), k.explained.length], [0, 1]);
  assert.match(k.explained[0] ?? '', /65,536/);
});

test('the keys: the first one shows where they are, Enter paints, a rectangle takes two corners, Escape leaves it', async () => {
  const k = await rig();
  const keys = (...list: string[]): void => {
    for (const key of list) assert.equal(k.painter.key(key, false), true);
  };
  assert.equal(k.painter.key('x', false), false);
  keys('ArrowRight');
  assert.equal(k.said.at(-1), 'Column 10, row 7: empty.', 'in the middle of what is seen');
  keys('ArrowLeft', 'Enter');
  assert.equal(k.said.at(-1), 'Column 9, row 7: tile 0, solid.');
  k.use('rect', [1]);
  keys('ArrowUp', 'Enter');
  assert.match(k.said.at(-1) ?? '', /First corner/);
  k.painter.key('ArrowLeft', true);
  assert.equal(k.said.at(-1), '9 × 1 cells');
  keys('Enter');
  await k.settle();
  assert.equal(k.stored(11, 8).split('/').slice(6).join('/'), '.111111111./.........0.');
  keys('Delete');
  await k.settle();
  assert.equal(k.stored(3, 8).split('/')[6], '..1');
  keys('Enter', 'ArrowUp');
  assert.equal(k.painter.busy, true);
  assert.equal(k.painter.cancel(), true);
  await k.settle();
  assert.equal(k.sent(), 3);
  // The mouse takes over where it is.
  k.painter.hover(k.at(2, 2));
  assert.equal(k.painter.label(), '2, 2: empty');
  k.painter.hover(undefined);
  assert.equal(k.painter.label(), '');
});

test('starting to paint: the selected map, else the front one, else a new one; picking something else ends it', async () => {
  const k = await rig();
  const first = k.ui.entity as number;
  assert.equal(await k.edits.newLayer(first, 'behind'), true);
  const behind = k.ui.entity as number;
  const map = (id: number) => entityOf(sceneOf(k.host.project, k.ui.scene), id)?.components.Tilemap2D;
  assert.deepEqual(map(behind), { atlas: 'tiles', layer: 0, order: -1, solid: false });
  assert.equal(await k.edits.newLayer(first, 'front'), true);
  assert.deepEqual(map(k.ui.entity as number), { atlas: 'tiles', layer: 0, order: 1, solid: false });
  assert.equal(k.ui.painting.get()?.entity, k.ui.entity);
  const names = sceneOf(k.host.project, k.ui.scene)?.entities.map((e) => e.name);
  assert.deepEqual(names, ['Camera', 'Tile map', 'Background', 'Foreground']);
  // Another map in the list goes on painting there, with the same piece; anything else ends the painting.
  k.use('fill', [3]);
  k.ui.select(behind);
  assert.deepEqual(k.ui.painting.get(), { entity: behind, tool: 'fill', stamp: { columns: 1, rows: 1, tiles: [3] } });
  await k.host.call('entity.create', { scene: k.ui.scene, name: 'Other', components: { Transform2D: {} } });
  k.ui.select(sceneOf(k.host.project, k.ui.scene)?.entities.find((e) => e.name === 'Other')?.id);
  assert.equal(k.ui.painting.get(), undefined);
  await k.edits.startPainting();
  assert.equal(k.ui.painting.get()?.entity, sceneOf(k.host.project, k.ui.scene)?.entities.find((e) => e.name === 'Foreground')?.id, 'the one in front');
  // A sheet with fewer tiles: the piece that is painted with has to exist in it.
  await k.host.call('asset.add', { id: 'one', kind: 'atlas', source: 'builtin:tiles', grid: { cell: [16, 16], columns: 1, frames: 1 } });
  assert.equal(await k.edits.setComponent(k.ui.entity as number, 'Tilemap2D', { atlas: 'one' }), true);
  assert.deepEqual(k.ui.painting.get()?.stamp.tiles, [0]);
  // Undo takes a layer away, and with it the painting.
  k.ui.select(behind);
  for (let i = 0; i < 5; i++) await k.edits.undo();
  assert.equal(entityOf(sceneOf(k.host.project, k.ui.scene), behind), undefined);
  assert.equal(k.ui.painting.get(), undefined);
});

test('what a player can touch on a layer that only its picture moves: colliders and solid tiles below it, not what is only seen', async () => {
  const k = await rig();
  const scene = k.ui.scene;
  const id = k.ui.entity as number;
  const names = () => touchableOn(k.host.project, sceneOf(k.host.project, scene) as never, id);
  assert.deepEqual(names(), [], 'an empty map');
  await k.host.call('tilemap.setCells', { scene, entity: id, cells: [[0, 0, 2]] });
  assert.deepEqual(names(), [], 'a tile that is not solid');
  await k.host.call('tilemap.setCells', { scene, entity: id, cells: [[0, 0, 1]] });
  const child = await k.host.call('entity.create', { scene, name: 'Child', parent: id, components: { Transform2D: {} } });
  await k.host.call('entity.create', {
    scene,
    name: 'Spikes',
    parent: child.id as number,
    components: { Transform2D: {}, Collider2D: { shape: 'rect', size: [8, 8], trigger: true } },
  });
  assert.deepEqual(names(), ['Tile map', 'Spikes']);
  await k.edits.setComponent(id, 'Tilemap2D', { solid: false });
  assert.deepEqual(names(), ['Spikes']);
});
