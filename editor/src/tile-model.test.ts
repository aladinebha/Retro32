import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { CellEdit, RObject, TileChunk } from '@retro32/commands';
import { editCells, tileReader, withChanges } from '@retro32/commands';
import type { SceneView } from './project-view.ts';
import {
  type Cell,
  cellAt,
  cellsBox,
  cellsIn,
  changedEdits,
  type EditMap,
  ERASER,
  fillEdits,
  fitting,
  footprint,
  isEraser,
  KEEP,
  lineCells,
  mapEntities,
  mapFacts,
  mapOf,
  mapsShowing,
  newBackgroundSteps,
  newMapSteps,
  oneTile,
  paletteOf,
  placeInPalette,
  rectEdits,
  rectOf,
  type Stamp,
  sheetForTiles,
  solidity,
  solidSteps,
  stampFromMap,
  stampFromPalette,
  strokeTo,
  together,
} from './tile-model.ts';

/** A map from lines of text, a digit for each tile and a dot for an empty cell. */
const chunksOf = (rows: string[]): TileChunk[] =>
  withChanges(
    [],
    editCells(
      [],
      rows.flatMap((line, r) => [...line].flatMap((ch, c): CellEdit[] => (ch === '.' ? [] : [[c, r, Number(ch)]]))),
    ),
  );
/** Edits as lines of text: a digit, `x` for a cell that is emptied, a space for one that is left alone. */
function shown(edits: EditMap | undefined, columns: number, rows: number): string[] {
  const at = new Map([...(edits?.values() ?? [])].map(([c, r, t]) => [`${c},${r}`, t]));
  return Array.from({ length: rows }, (_, r) =>
    Array.from({ length: columns }, (_, c) => {
      const t = at.get(`${c},${r}`);
      return t === undefined ? ' ' : t < 0 ? 'x' : String(t);
    }).join(''),
  );
}
const stamp = (...rows: string[]): Stamp => ({
  columns: rows[0]?.length ?? 0,
  rows: rows.length,
  tiles: rows.flatMap((r) => [...r].map((c) => (c === ' ' ? KEEP : Number(c)))),
});
const sheet = { grid: { cell: [16, 16], columns: 4, frames: 10 } } as const;

test('cells and the world: a map that stands somewhere, with cells that are not square', () => {
  const map = { at: { x: 100, y: -20 }, cell: [16, 8] as const };
  assert.deepEqual(
    [cellAt(map, { x: 100, y: -20 }), cellAt(map, { x: 115.9, y: -12.1 }), cellAt(map, { x: 99, y: -21 })],
    [
      [0, 0],
      [0, 0],
      [-1, -1],
    ],
  );
  assert.deepEqual(cellsBox(map, [-1, 2, 3, 1]), { minX: 84, minY: -4, maxX: 132, maxY: 4 });
  assert.deepEqual(cellsIn(map, { minX: 84, minY: -4, maxX: 132, maxY: 4 }), [-1, 2, 3, 1], 'what only touches the edge is not in it');
  assert.deepEqual(cellsIn(map, { minX: 85, minY: -3, maxX: 133, maxY: 5 }), [-1, 2, 4, 2]);
  assert.deepEqual(rectOf([3, 1], [1, 4]), [1, 1, 3, 4]);
  assert.deepEqual(together([0, 0, 2, 2], [-3, 1, 1, 4]), [-3, 0, 5, 5]);
  assert.deepEqual(together([0, 0, 2, 2], undefined), [0, 0, 2, 2]);
});

test('a stroke has no gaps, however fast the pointer goes', () => {
  for (const [from, to] of [
    [
      [0, 0],
      [9, 4],
    ],
    [
      [5, 5],
      [-3, 7],
    ],
    [
      [0, 0],
      [0, -6],
    ],
    [
      [2, 2],
      [2, 2],
    ],
  ] as [Cell, Cell][]) {
    const line = lineCells(from, to);
    assert.deepEqual([line[0], line.at(-1)], [[...from], [...to]]);
    for (let i = 1; i < line.length; i++) {
      const [a, b] = [line[i - 1] as Cell, line[i] as Cell];
      assert.equal(Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1])), 1);
    }
  }
  const edits: EditMap = new Map();
  strokeTo(edits, oneTile(3), [1, 1], [1, 1], [4, 2]);
  strokeTo(edits, oneTile(3), [1, 1], [4, 2], [4, 0]);
  assert.deepEqual(shown(edits, 6, 3), ['    3 ', ' 33 3 ', '   33 ']);
});

test('a piece of several tiles goes on in its pattern along a stroke', () => {
  const s = stamp('12', '34');
  assert.deepEqual(footprint(s, [5, 5]), [5, 5, 2, 2], 'an even piece has the pointer in its first half');
  assert.deepEqual(footprint(stamp('123', '456', '789'), [5, 5]), [4, 4, 3, 3]);
  const edits: EditMap = new Map();
  strokeTo(edits, s, [1, 0], [1, 0], [1, 0]);
  strokeTo(edits, s, [1, 0], [1, 0], [4, 1]);
  assert.deepEqual(shown(edits, 7, 4), [' 121   ', ' 34343 ', '   121 ', '       ']);
});

test('a rectangle is filled with the piece from its corner on; cells that the piece leaves out stay', () => {
  assert.deepEqual(shown(rectEdits(stamp('12', '3 '), [1, 0, 5, 3]), 7, 3), [' 12121 ', ' 3 3 3 ', ' 12121 ']);
  assert.deepEqual(shown(rectEdits(ERASER, [0, 0, 2, 1]), 2, 1), ['xx']);
  assert.equal(rectEdits(oneTile(1), [16383, 0, 3, 1]).size, 1, 'what is out of reach is left out');
});

test('a paint bucket fills what is connected and stays within its bounds', () => {
  const get = tileReader(chunksOf(['11111', '1...1', '1.1.1', '11111']));
  assert.deepEqual(shown(fillEdits(oneTile(5), get, [1, 1], [0, 0, 5, 4]), 5, 4), ['     ', ' 555 ', ' 5 5 ', '     ']);
  assert.deepEqual(shown(fillEdits(stamp('67'), get, [1, 1], [0, 0, 5, 4]), 5, 4), ['     ', ' 676 ', ' 6 6 ', '     ']);
  assert.equal(fillEdits(oneTile(5), get, [9, 9], [-400, -400, 800, 800]), undefined, 'too much for one press');
  assert.equal(fillEdits(oneTile(5), get, [40, 0], [0, 0, 5, 4])?.size, 0);
});

test('a piece is taken from a map, and only what a stroke changes is sent', () => {
  const get = tileReader(chunksOf(['12.', '3..']));
  assert.deepEqual(stampFromMap(get, [0, 0, 3, 2]), { columns: 3, rows: 2, tiles: [1, 2, KEEP, 3, KEEP, KEEP] });
  assert.equal(isEraser(stampFromMap(get, [5, 5, 2, 2])), true, 'an empty place gives the eraser');
  assert.equal(stampFromMap(get, [0, 0, 500, 1]).columns, 64);
  assert.deepEqual(changedEdits(get, rectEdits(oneTile(1), [0, 0, 3, 1])), [
    [1, 0, 1],
    [2, 0, 1],
  ]);
});

test('the palette is laid out as the picture is cut, and gives a piece for a rectangle of it', () => {
  const p = paletteOf(sheet);
  assert.deepEqual(p, { columns: 4, rows: 3, count: 10 });
  assert.deepEqual(paletteOf({ rects: Array.from({ length: 20 }, () => [0, 0, 8, 8]) as never }), { columns: 8, rows: 3, count: 20 });
  assert.deepEqual(stampFromPalette(p, [2, 1], [2, 1]), oneTile(6));
  assert.deepEqual(stampFromPalette(p, [2, 1], [1, 0]), { columns: 2, rows: 2, tiles: [1, 2, 5, 6] });
  assert.deepEqual(stampFromPalette(p, [1, 2], [9, 9]), { columns: 3, rows: 1, tiles: [9, KEEP, KEEP] }, 'there is no frame 10');
  assert.deepEqual(placeInPalette(p, stamp('12', '56')), [1, 0, 2, 2]);
  assert.equal(placeInPalette(p, stamp('13')), undefined, 'a piece from a map may be nowhere in the palette');
  assert.equal(placeInPalette(p, ERASER), undefined);
});

test('solid tiles: what the button shows, and the commands that change it', () => {
  const some = {
    ...sheet,
    frameData: [
      { frame: 1, bounds: [0, 0, 16, 16] },
      { frame: 2, bounds: [0, 8, 16, 8] },
    ],
  } as const;
  assert.deepEqual(
    [solidity(some, [1]), solidity(some, [2]), solidity(some, [3]), solidity(some, [1, 3]), solidity(some, [1, 2])],
    ['all', 'some', 'none', 'some', 'some'],
  );
  assert.deepEqual(solidSteps('t', some, [3, 4], true), [{ method: 'sprite.setFrameMetadata', params: { id: 't', frames: [3, 4], bounds: [0, 0, 16, 16] } }]);
  assert.deepEqual(solidSteps('t', some, [1], false), [{ method: 'sprite.setFrameMetadata', params: { id: 't', frames: [1], bounds: null } }]);
  const mixed = {
    rects: [
      [0, 0, 8, 8],
      [8, 0, 8, 8],
      [16, 0, 4, 8],
    ],
  } as never;
  assert.deepEqual(
    solidSteps('t', mixed, [0, 2], true).map((s) => s.params),
    [
      { id: 't', frames: [0], bounds: [0, 0, 8, 8] },
      { id: 't', frames: [2], bounds: [0, 0, 4, 8] },
    ],
  );
  // A sheet that is solid everywhere: the others keep what they had.
  const all = { grid: { cell: [16, 16], columns: 2, frames: 3 }, bounds: [0, 0, 16, 16], frameData: [{ frame: 2, bounds: [0, 8, 16, 8] }] } as never;
  assert.deepEqual(
    solidSteps('t', all, [0], false).map((s) => s.params),
    [
      { id: 't', frames: [1], bounds: [0, 0, 16, 16] },
      { id: 't', bounds: null },
      { id: 't', frames: [0], bounds: null },
    ],
  );
});

const project = (assets: unknown[], entities: unknown[] = []): RObject => ({ assets, scenes: [{ id: 'main', name: 'Main', entities }] }) as unknown as RObject;
const sceneIn = (p: RObject): SceneView => (p.scenes as unknown as SceneView[])[0] as SceneView;

test('a new map takes the sheet that looks like tiles, or the engine’s own', () => {
  const hero = { id: 'hero', kind: 'atlas', source: 'builtin:hero', grid: { cell: [32, 32], columns: 4, frames: 4 }, clips: { run: { frames: [0], fps: 8 } } };
  const cave = { id: 'cave', kind: 'atlas', source: 'assets/cave.png', grid: { cell: [16, 16], columns: 8, frames: 40 } };
  const ground = { id: 'x', kind: 'atlas', source: 'assets/ground.png', grid: { cell: [16, 24], columns: 8, frames: 40 } };
  assert.equal(sheetForTiles(project([hero])), undefined);
  assert.equal(sheetForTiles(project([hero, cave]))?.id, 'cave');
  assert.equal(sheetForTiles(project([hero, cave, ground]))?.id, 'x', 'a name says more than a shape');
  const map = { id: 5, name: 'Tile map', components: { Transform2D: {}, Tilemap2D: { atlas: 'cave' } } };
  const p = project([hero, cave, ground], [map]);
  assert.equal(sheetForTiles(p)?.id, 'cave');
  assert.deepEqual(newMapSteps(p, sceneIn(p)), [{ method: 'tilemap.create', params: { scene: 'main', name: 'Tile map 2', atlas: 'cave' } }]);
  const bare = project([hero, { id: 'tiles', kind: 'texture', source: 'builtin:crate' }]);
  assert.deepEqual(
    newMapSteps(bare, sceneIn(bare)).map((s) => [s.method, s.params.id ?? s.params.atlas]),
    [
      ['asset.add', 'tiles-2'],
      ['sprite.setFrameMetadata', 'tiles-2'],
      ['tilemap.create', 'tiles-2'],
    ],
  );
});

test('the maps of a scene are listed from front to back, and one says what it holds', () => {
  const at = (id: number, m: object) => ({ id, name: `m${id}`, components: { Transform2D: {}, Tilemap2D: { atlas: 'cave', ...m } } });
  const cave = { id: 'cave', kind: 'atlas', source: 'assets/cave.png', grid: { cell: [16, 24], columns: 8, frames: 40 } };
  const p = project([cave], [at(1, {}), at(2, { layer: 3 }), { id: 9, name: 'n', components: { Transform2D: {} } }, at(3, { layer: 3, order: 1 }), at(4, {})]);
  assert.deepEqual(
    mapEntities(sceneIn(p)).map((e) => e.id),
    [3, 2, 4, 1],
  );
  const e = { ...at(7, { chunks: chunksOf(['1.2']), solid: false }) };
  const m = mapOf(p, e, { x: 5, y: 6, rotation: 0, sx: 1, sy: 1 });
  assert.deepEqual([m?.at, m?.cell, m?.solid, m?.visible, m?.get(2, 0), m?.get(1, 0)], [{ x: 5, y: 6 }, [16, 24], false, true, 2, -1]);
  assert.equal(mapOf(p, { id: 1, name: 'x', components: {} }, undefined), undefined);
  assert.deepEqual(
    [mapFacts([]), mapFacts(chunksOf(['1'])), mapFacts(chunksOf(['1.2', '...', '3']))],
    ['It has no tiles yet.', '1 tile, 1 × 1 cells.', '3 tiles, 3 × 3 cells.'],
  );
});

test('a layer that is far away is behind everything, stops nobody and follows the camera half as fast', () => {
  const cave = { id: 'cave', kind: 'atlas', source: 'assets/cave.png', grid: { cell: [16, 16], columns: 8, frames: 40 } };
  const p = project([cave], [{ id: 1, name: 'Background', components: {} }]);
  assert.deepEqual(newBackgroundSteps(p, sceneIn(p)), [
    {
      method: 'entity.create',
      params: {
        scene: 'main',
        name: 'Background 2',
        components: {
          Transform2D: { position: [0, 0] },
          Tilemap2D: { atlas: 'cave', layer: -10, solid: false },
          Parallax2D: { factor: [0.5, 0.5] },
        },
      },
    },
  ]);
});

test('a piece is changed to fit a sheet with fewer frames, and one of only empty cells stays the eraser', () => {
  const four = { grid: { cell: [16, 16], columns: 4, frames: 4 } } as never;
  const piece = stamp('02', '39');
  const got = fitting(piece, four);
  assert.ok(got.tiles.every((t) => t === KEEP || (t >= 0 && t < 4)));
  assert.equal(fitting(stamp('02'), four).tiles.join(), '0,2');
  assert.ok(isEraser(fitting(ERASER, four)));
});

test('the maps that show a sheet, in every scene and in the prefabs; an empty map does not count', () => {
  const map = (name: string, atlas: string, rows: string[]) => ({ id: 1, name, components: { Transform2D: {}, Tilemap2D: { atlas, chunks: chunksOf(rows) } } });
  const p = {
    scenes: [
      { id: 'a', name: 'A', entities: [map('Level', 'cave', ['1']), map('Sky', 'cave', []), map('Other', 'x', ['1'])] },
      { id: 'b', name: 'B', entities: [map('Level', 'cave', ['2']), map('Cellar', 'cave', ['2'])] },
    ],
    prefabs: [map('Bridge', 'cave', ['11'])],
  } as unknown as RObject;
  assert.deepEqual(mapsShowing(p, 'cave'), ['Level', 'Cellar', 'Bridge']);
  assert.deepEqual(mapsShowing({} as RObject, 'cave'), []);
});
