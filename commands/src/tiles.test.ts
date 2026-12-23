import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  type CellEdit,
  type CellRect,
  cellsOfText,
  connectedCells,
  countTiles,
  editCells,
  mapExtent,
  rectCells,
  type TileChunk,
  textOfCells,
  tileReader,
  withChanges,
} from './tiles.ts';

const edit = (chunks: readonly TileChunk[], ...edits: CellEdit[]): TileChunk[] => withChanges(chunks, editCells(chunks, edits));

test('cells are found in their chunks, on both sides of cell 0, 0', () => {
  const map = edit([], [0, 0, 5], [15, 15, 6], [16, 0, 7], [-1, -1, 8], [-16, 0, 9], [-17, -17, 10]);
  assert.deepEqual(
    map.map((c) => c.at),
    [
      [-2, -2],
      [-1, -1],
      [-1, 0],
      [0, 0],
      [1, 0],
    ],
    'row by row, from left to right',
  );
  const get = tileReader(map);
  assert.deepEqual([get(0, 0), get(15, 15), get(16, 0), get(-1, -1), get(-16, 0), get(-17, -17), get(1, 0), get(999, 999)], [5, 6, 7, 8, 9, 10, -1, -1]);
  assert.equal(map[1]?.tiles[255], 8, 'the cell before 0, 0 is the last one of its chunk');
  assert.deepEqual(mapExtent(map), [-17, -17, 34, 33]);
  assert.equal(countTiles(map), 6);
  assert.equal(mapExtent([]), undefined);
});

test('a change touches only its own chunks, and empty chunks go', () => {
  const map = edit([], [0, 0, 1], [20, 0, 2], [40, 0, 3]);
  const next = edit(map, [21, 0, 4]);
  assert.equal(next[0], map[0], 'a chunk nobody changed is the same object');
  assert.equal(next[2], map[2]);
  assert.notEqual(next[1], map[1]);
  assert.equal(map[1]?.tiles[5], -1, 'and the old map is as it was');
  // The last tile of a chunk goes, and a new chunk comes in between, in one change.
  const changes = editCells(next, [
    [20, 0, -1],
    [21, 0, -1],
    [70, 0, 9],
    [3, 20, 8],
  ]);
  assert.deepEqual(
    { set: changes.set.length, remove: changes.remove, add: changes.add.map((a) => [a.index, a.chunk.at]), changed: changes.changed },
    {
      set: 0,
      remove: [1],
      add: [
        [2, [4, 0]],
        [3, [0, 1]],
      ],
      changed: 4,
    },
  );
  assert.deepEqual(
    withChanges(next, changes).map((c) => c.at),
    [
      [0, 0],
      [2, 0],
      [4, 0],
      [0, 1],
    ],
  );
});

test('what changes nothing is nothing, and the last word on a cell counts', () => {
  const map = edit([], [1, 1, 3]);
  const nothing = { set: [], remove: [], add: [], changed: 0 };
  assert.deepEqual(editCells(map, [[1, 1, 3]]), nothing);
  assert.deepEqual(editCells(map, [[90, 90, -1]]), nothing, 'emptying what is empty makes no chunk');
  assert.deepEqual(
    editCells(map, [
      [1, 1, 5],
      [1, 1, 3],
    ]),
    nothing,
  );
  assert.throws(() => editCells(map, [[16384, 0, 1]]), /column 16384, row 0 is too far out/);
  assert.throws(() => editCells(map, [[0, -16385, 1]]), RangeError);
});

test('many random edits read back as a plain table does', () => {
  let seed = 7;
  const random = (n: number): number => {
    seed = (seed * 48271) % 2147483647;
    return seed % n;
  };
  const table = new Map<string, number>();
  let map: TileChunk[] = [];
  for (let round = 0; round < 60; round++) {
    const edits: CellEdit[] = Array.from({ length: 1 + random(120) }, () => [random(80) - 40, random(80) - 40, random(4) - 1]);
    for (const [c, r, t] of edits) {
      if (t < 0) table.delete(`${c},${r}`);
      else table.set(`${c},${r}`, t);
    }
    map = edit(map, ...edits);
    const get = tileReader(map);
    for (let c = -42; c < 42; c++) for (let r = -42; r < 42; r++) assert.equal(get(c, r), table.get(`${c},${r}`) ?? -1);
    assert.equal(countTiles(map), table.size);
    assert.ok(map.every((c) => c.tiles.length === 256 && c.tiles.some((t) => t >= 0)));
    const places = map.map((c) => c.at[1] * 1000 + c.at[0]);
    assert.deepEqual(
      places,
      [...places].sort((a, b) => a - b),
    );
  }
});

test('a paint bucket fills what touches side by side, stays in its bounds and gives up when there is too much', () => {
  const rows = ['#####', '#..##', '##.#.', '#####'];
  const get = tileReader(edit([], ...cellsOfText(rows, { '#': 1 }, [0, 0])));
  const bounds: CellRect = [0, 0, 5, 4];
  const sorted = (cells: [number, number][] | undefined) => cells?.map(([c, r]) => `${c},${r}`).sort();
  assert.deepEqual(sorted(connectedCells(get, [1, 1], bounds, 100)), ['1,1', '2,1', '2,2'], 'a corner does not connect');
  assert.deepEqual(sorted(connectedCells(get, [4, 2], bounds, 100)), ['4,2'], 'and the empty space outside is out of bounds');
  assert.equal(connectedCells(get, [0, 0], bounds, 100)?.length, 16);
  assert.equal(connectedCells(get, [1, 1], bounds, 2), undefined);
  assert.deepEqual(connectedCells(get, [9, 9], bounds, 100), []);
});

test('a map is written and read as text', () => {
  const edits = cellsOfText(['..#', '= #'], { '#': 1, '=': 70 }, [-2, 5]);
  assert.deepEqual(edits, [
    [-2, 5, -1],
    [-1, 5, -1],
    [0, 5, 1],
    [-2, 6, 70],
    [0, 6, 1],
  ]);
  const map = edit([], ...edits, ...rectCells([3, 5, 2, 1], 12), [5, 6, 200], [6, 6, 62]);
  const text = textOfCells(tileReader(map), [-2, 5, 9, 2]);
  assert.deepEqual(text, { rows: ['..1..cc..', '#.1....=+'], legend: { '1': 1, c: 12, '#': 70, '=': 200, '+': 62 } });
  assert.deepEqual(edit([], ...cellsOfText(text.rows, text.legend, [-2, 5])), map, 'and it reads back as the same map');
});

test('text with hundreds of different tiles still reads back', () => {
  const map = edit([], ...Array.from({ length: 600 }, (_, i): CellEdit => [i % 40, Math.floor(i / 40), i * 3]));
  const { rows, legend } = textOfCells(tileReader(map), [0, 0, 40, 15]);
  assert.equal(Object.keys(legend).length, 600);
  assert.ok(rows.every((r) => [...r].length === 40 && !/["\\\s]/.test(r)));
  assert.deepEqual(edit([], ...cellsOfText(rows, legend, [0, 0])), map);
});

test('text that cannot be read says which line or character is wrong', () => {
  const wrong = (rows: string[], legend: Record<string, unknown>): string => {
    try {
      cellsOfText(rows, legend, [0, 0]);
    } catch (e) {
      return (e as Error).message;
    }
    return 'no error';
  };
  assert.equal(wrong(['##', '#x'], { '#': 1 }), 'line 1 has "x", which is not in the legend');
  assert.equal(wrong(['##'], { '##': 1 }), 'the legend has "##", and a cell is one character');
  assert.equal(wrong(['##'], { '#': 'grass' }), 'the legend needs a tile number for "#", not "grass"');
  assert.equal(wrong(['##'], { ' ': 1 }), 'a space leaves a cell as it is: give the legend another character');
  assert.equal(wrong(['##'], { '.': 1 }), 'a dot is always an empty cell: give the legend another character');
});
