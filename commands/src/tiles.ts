/**
 * The cells of a tile map as the project stores them. A map is a list of chunks of 16 by 16 cells, so a change touches only the
 * chunks it is in: the rest of the map stays the same objects, and an undo step holds a few chunks and not the whole level.
 * Columns go to the right and rows go down, both may be negative, and an empty cell is -1. The commands and the editor's
 * painting tools share this arithmetic.
 */

/** Cells on one side of a chunk, the most chunks of one map, and how far from cell 0, 0 a cell may be. */
export const TILE_LIMITS = { chunk: 16, chunks: 1024, reach: 16384 } as const;
const { chunk: CHUNK, reach: REACH } = TILE_LIMITS;
const CELLS = CHUNK * CHUNK;

export const EMPTY_TILE = -1;

export interface TileChunk {
  /** Which chunk this is, counted in chunks. */
  readonly at: readonly [number, number];
  /** 256 tiles, row by row. */
  readonly tiles: readonly number[];
}

/** A change to one cell: column, row, and the tile that goes there (-1 to empty it). */
export type CellEdit = readonly [column: number, row: number, tile: number];
/** Column and row of the top-left cell, and how many columns and rows. */
export type CellRect = readonly [column: number, row: number, columns: number, rows: number];

const chunkKey = (x: number, y: number): number => (y + REACH) * REACH * 4 + (x + REACH);
export const cellKey = (column: number, row: number): number => (row + REACH) * REACH * 4 + (column + REACH);
const order = (a: readonly [number, number], b: readonly [number, number]): number => a[1] - b[1] || a[0] - b[0];

/** Whether a cell is close enough to cell 0, 0 to hold a tile. */
export const inReach = (column: number, row: number): boolean => column >= -REACH && column < REACH && row >= -REACH && row < REACH;

/** Reads the cells of a map: `get(column, row)`, -1 where there is nothing. */
export function tileReader(chunks: readonly TileChunk[]): (column: number, row: number) => number {
  const at = new Map(chunks.map((c) => [chunkKey(c.at[0], c.at[1]), c.tiles]));
  return (column, row) => {
    const x = Math.floor(column / CHUNK);
    const y = Math.floor(row / CHUNK);
    return at.get(chunkKey(x, y))?.[(row - y * CHUNK) * CHUNK + (column - x * CHUNK)] ?? EMPTY_TILE;
  };
}

/** The smallest rectangle that holds every tile of a map, or undefined when it is empty. */
export function mapExtent(chunks: readonly TileChunk[]): CellRect | undefined {
  let [left, top, right, bottom] = [Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY];
  for (const { at, tiles } of chunks) {
    for (let i = 0; i < tiles.length; i++) {
      if ((tiles[i] as number) < 0) continue;
      const column = at[0] * CHUNK + (i % CHUNK);
      const row = at[1] * CHUNK + Math.floor(i / CHUNK);
      if (column < left) left = column;
      if (column > right) right = column;
      if (row < top) top = row;
      if (row > bottom) bottom = row;
    }
  }
  return left > right ? undefined : [left, top, right - left + 1, bottom - top + 1];
}

export const countTiles = (chunks: readonly TileChunk[]): number => chunks.reduce((n, c) => n + c.tiles.reduce((m, t) => m + (t >= 0 ? 1 : 0), 0), 0);

/** What a set of edits does to the list of chunks. Do the parts in this order: `set`, then `remove`, then `add`. */
export interface ChunkChanges {
  /** Chunks that get other tiles, by their place in the list. */
  set: { index: number; tiles: number[] }[];
  /** Chunks that became empty, by their place in the list, the last one first. */
  remove: number[];
  /** New chunks, each with the place it is inserted at. The list stays in order: row by row, from left to right. */
  add: { index: number; chunk: TileChunk }[];
  /** How many cells have another tile than before. */
  changed: number;
}

/** Works out what the edits change. A cell that comes twice keeps the last one. Cells out of reach throw a `RangeError`. */
export function editCells(chunks: readonly TileChunk[], edits: Iterable<CellEdit>): ChunkChanges {
  const places = new Map(chunks.map((c, i) => [chunkKey(c.at[0], c.at[1]), i]));
  const touched = new Map<number, { index: number | undefined; at: [number, number]; tiles: number[] }>();
  for (const [column, row, tile] of edits) {
    if (!inReach(column, row)) throw new RangeError(`the cell in column ${column}, row ${row} is too far out: a map reaches from -${REACH} to ${REACH - 1}`);
    const x = Math.floor(column / CHUNK);
    const y = Math.floor(row / CHUNK);
    const key = chunkKey(x, y);
    let chunk = touched.get(key);
    if (!chunk) {
      const index = places.get(key);
      const old = index === undefined ? undefined : chunks[index];
      chunk = { index, at: [x, y], tiles: old ? [...old.tiles] : new Array<number>(CELLS).fill(EMPTY_TILE) };
      touched.set(key, chunk);
    }
    chunk.tiles[(row - y * CHUNK) * CHUNK + (column - x * CHUNK)] = tile;
  }
  const out: ChunkChanges = { set: [], remove: [], add: [], changed: 0 };
  const added: TileChunk[] = [];
  for (const { index, at, tiles } of touched.values()) {
    const old = index === undefined ? undefined : chunks[index]?.tiles;
    const changed = tiles.reduce((n, t, i) => n + (t !== (old?.[i] ?? EMPTY_TILE) ? 1 : 0), 0);
    if (changed === 0) continue;
    out.changed += changed;
    const empty = tiles.every((t) => t < 0);
    if (index === undefined) added.push({ at, tiles });
    else if (empty) out.remove.push(index);
    else out.set.push({ index, tiles });
  }
  out.remove.sort((a, b) => b - a);
  const list = chunks.filter((_, i) => !out.remove.includes(i)).map((c) => c.at);
  for (const chunk of added.sort((a, b) => order(a.at, b.at))) {
    const before = list.findIndex((at) => order(at, chunk.at) > 0);
    const index = before < 0 ? list.length : before;
    list.splice(index, 0, chunk.at);
    out.add.push({ index, chunk });
  }
  return out;
}

/** The chunks after the changes. Chunks that did not change are the same objects as before. */
export function withChanges(chunks: readonly TileChunk[], changes: ChunkChanges): TileChunk[] {
  const out = [...chunks];
  for (const { index, tiles } of changes.set) out[index] = { at: (chunks[index] as TileChunk).at, tiles };
  for (const index of changes.remove) out.splice(index, 1);
  for (const { index, chunk } of changes.add) out.splice(index, 0, chunk);
  return out;
}

/** Every cell of a rectangle with the same tile. */
export function* rectCells([column, row, columns, rows]: CellRect, tile: number): Generator<CellEdit> {
  for (let y = row; y < row + rows; y++) for (let x = column; x < column + columns; x++) yield [x, y, tile];
}

/**
 * The cells that hold the same tile as the one at `start` and touch it, side by side, within `bounds`: what a paint bucket fills.
 * Undefined when there are more than `most`.
 */
export function connectedCells(
  get: (column: number, row: number) => number,
  start: readonly [number, number],
  bounds: CellRect,
  most: number,
): [number, number][] | undefined {
  const [left, top, columns, rows] = bounds;
  const inside = (x: number, y: number): boolean => x >= left && y >= top && x < left + columns && y < top + rows;
  if (!inside(start[0], start[1])) return [];
  const same = get(start[0], start[1]);
  const seen = new Set([cellKey(start[0], start[1])]);
  const out: [number, number][] = [[start[0], start[1]]];
  for (let i = 0; i < out.length; i++) {
    const [x, y] = out[i] as [number, number];
    for (const [nx, ny] of [
      [x + 1, y],
      [x - 1, y],
      [x, y + 1],
      [x, y - 1],
    ] as const) {
      const key = cellKey(nx, ny);
      if (!inside(nx, ny) || seen.has(key) || get(nx, ny) !== same) continue;
      if (out.length >= most) return undefined;
      seen.add(key);
      out.push([nx, ny]);
    }
  }
  return out;
}

// -- maps as text ---------------------------------------------------------------------------------------------------------------

/** In a map written as text, a dot empties a cell and a space leaves it as it is. */
export const EMPTY_CHAR = '.';
export const KEEP_CHAR = ' ';

const DIGITS = '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ';
/** Characters for tiles from 62 on, in the order they turn up. Quotes and the backslash are left out: they are hard to read in JSON. */
const MORE = '#=+*%&@$!?<>/|~^-_:;,()[]{}';

/** A map written as text cannot be read: the message is a sentence that names the line. */
export class TileTextError extends Error {}

/** The edits that a map written as text stands for: each line is a row, each character is a cell, and `legend` says which tile a character is. */
export function cellsOfText(rows: readonly string[], legend: Readonly<Record<string, unknown>>, at: readonly [number, number]): CellEdit[] {
  const tiles = new Map<string, number>([[EMPTY_CHAR, EMPTY_TILE]]);
  for (const [char, tile] of Object.entries(legend)) {
    if ([...char].length !== 1) throw new TileTextError(`the legend has "${char}", and a cell is one character`);
    if (char === KEEP_CHAR) throw new TileTextError('a space leaves a cell as it is: give the legend another character');
    if (char === EMPTY_CHAR && tile !== EMPTY_TILE) throw new TileTextError('a dot is always an empty cell: give the legend another character');
    if (!Number.isInteger(tile)) throw new TileTextError(`the legend needs a tile number for "${char}", not ${JSON.stringify(tile)}`);
    tiles.set(char, tile as number);
  }
  const out: CellEdit[] = [];
  rows.forEach((line, r) => {
    [...line].forEach((char, c) => {
      if (char === KEEP_CHAR) return;
      const tile = tiles.get(char);
      if (tile === undefined) throw new TileTextError(`line ${r} has "${char}", which is not in the legend`);
      out.push([at[0] + c, at[1] + r, tile]);
    });
  });
  return out;
}

/**
 * Part of a map as text, with the legend to read it: what `cellsOfText` takes. Tiles 0 to 61 always have the same characters (0-9, a-z, A-Z);
 * the others get what is left, in the order they turn up.
 */
export function textOfCells(
  get: (column: number, row: number) => number,
  [column, row, columns, rows]: CellRect,
): { rows: string[]; legend: Record<string, number> } {
  const chars = new Map<number, string>([[EMPTY_TILE, EMPTY_CHAR]]);
  let more = 0;
  const charOf = (tile: number): string => {
    const known = chars.get(tile);
    if (known !== undefined) return known;
    // Past the last sign on a keyboard: letters of a script that has thousands of them.
    const char = DIGITS[tile] ?? MORE[more] ?? String.fromCharCode(0x4e00 + more - MORE.length);
    if (tile >= DIGITS.length) more++;
    chars.set(tile, char);
    return char;
  };
  const lines = Array.from({ length: rows }, (_, r) => Array.from({ length: columns }, (_, c) => charOf(get(column + c, row + r))).join(''));
  chars.delete(EMPTY_TILE);
  return { rows: lines, legend: Object.fromEntries([...chars].sort((a, b) => a[0] - b[0]).map(([tile, char]) => [char, tile])) };
}
