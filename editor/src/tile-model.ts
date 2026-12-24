/**
 * What painting a tile map means, without a browser: the maps of a scene, the piece the person paints with, which cells a stroke, a rectangle or a
 * paint bucket covers, how the palette is laid out, and which commands make a new map or mark tiles as solid. The arithmetic of the cells is the
 * command layer's own (`commands/src/tiles.ts`).
 */
import {
  type CellEdit,
  type CellRect,
  cellKey,
  connectedCells,
  EMPTY_TILE,
  inReach,
  type JsonObject,
  mapExtent,
  type RObject,
  type TileChunk,
  tileReader,
} from '@retro32/commands';
import { frameBounds, frameCount, frameRect, type Sheet } from '@retro32/runtime';
import { type Pt, pictureSize, type T2 } from './geometry2d.ts';
import type { Step } from './presets.ts';
import { type AssetView, assetsOf, type EntityView, freeName, type SceneView, scenesOf } from './project-view.ts';
import type { Rect } from './view2d.ts';

export type Cell = readonly [column: number, row: number];

// -- the maps of a scene ---------------------------------------------------------------------------------------------------------

/** A tile map as the viewport needs it. */
export interface MapView {
  id: number;
  name: string;
  /** The sheet its tiles come from; undefined when the project has none of that name. */
  sheet: AssetView | undefined;
  /** Where the top-left corner of cell 0, 0 is in the world, and the size of a cell. */
  at: Pt;
  cell: readonly [number, number];
  chunks: readonly TileChunk[];
  layer: number;
  order: number;
  visible: boolean;
  solid: boolean;
  get(column: number, row: number): number;
}

interface TilemapJson {
  atlas?: string;
  cell?: [number, number];
  chunks?: readonly TileChunk[];
  layer?: number;
  order?: number;
  visible?: boolean;
  solid?: boolean;
}

/** The map of an entity that is at `world`; undefined when the entity has none. */
export function mapOf(project: RObject, entity: EntityView, world: T2 | undefined): MapView | undefined {
  const m = entity.components.Tilemap2D as TilemapJson | undefined;
  if (!m) return undefined;
  const sheet = assetsOf(project, 'atlas').find((a) => a.id === m.atlas);
  const [, , width, height] = sheet && frameCount(sheet) > 0 ? frameRect(sheet, 0) : [0, 0, 16, 16];
  const chunks = m.chunks ?? [];
  return {
    id: entity.id,
    name: entity.name,
    sheet,
    at: { x: world?.x ?? 0, y: world?.y ?? 0 },
    cell: m.cell ?? [width, height],
    chunks,
    layer: m.layer ?? 0,
    order: m.order ?? 0,
    visible: m.visible !== false,
    solid: m.solid !== false,
    get: tileReader(chunks),
  };
}

/** The entities of a scene that have a tile map, the one in front first. */
export function mapEntities(scene: SceneView | undefined): EntityView[] {
  const key = (e: EntityView): [number, number] => {
    const m = e.components.Tilemap2D as TilemapJson;
    return [m.layer ?? 0, m.order ?? 0];
  };
  return (scene?.entities ?? [])
    .filter((e) => e.components.Tilemap2D !== undefined)
    .sort((a, b) => {
      const [la, oa] = key(a);
      const [lb, ob] = key(b);
      return lb - la || ob - oa || b.id - a.id;
    });
}

/** The cell at a point of the world. */
export const cellAt = (map: Pick<MapView, 'at' | 'cell'>, p: Pt): Cell => [
  Math.floor((p.x - map.at.x) / map.cell[0]),
  Math.floor((p.y - map.at.y) / map.cell[1]),
];

/** Where a rectangle of cells is in the world. */
export const cellsBox = (map: Pick<MapView, 'at' | 'cell'>, [column, row, columns, rows]: CellRect): Rect => ({
  minX: map.at.x + column * map.cell[0],
  minY: map.at.y + row * map.cell[1],
  maxX: map.at.x + (column + columns) * map.cell[0],
  maxY: map.at.y + (row + rows) * map.cell[1],
});

/** The cells that a part of the world touches. */
export function cellsIn(map: Pick<MapView, 'at' | 'cell'>, r: Rect): CellRect {
  const [left, top] = cellAt(map, { x: r.minX, y: r.minY });
  const right = Math.ceil((r.maxX - map.at.x) / map.cell[0]);
  const bottom = Math.ceil((r.maxY - map.at.y) / map.cell[1]);
  return [left, top, Math.max(1, right - left), Math.max(1, bottom - top)];
}

/** The smallest rectangle of cells that holds both. */
export function together(a: CellRect, b: CellRect | undefined): CellRect {
  if (!b) return a;
  const left = Math.min(a[0], b[0]);
  const top = Math.min(a[1], b[1]);
  return [left, top, Math.max(a[0] + a[2], b[0] + b[2]) - left, Math.max(a[1] + a[3], b[1] + b[3]) - top];
}

/** The rectangle between two cells, whichever corners they are; both are in it. */
export const rectOf = (a: Cell, b: Cell): CellRect => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.abs(a[0] - b[0]) + 1, Math.abs(a[1] - b[1]) + 1];

// -- the piece the person paints with --------------------------------------------------------------------------------------------

/** Tiles in rows. A cell of the piece can be empty (it takes the tile away) or left out (`KEEP`: what is there stays). */
export interface Stamp {
  columns: number;
  rows: number;
  tiles: readonly number[];
}
export const KEEP = -2;
/** Takes tiles away. */
export const ERASER: Stamp = { columns: 1, rows: 1, tiles: [EMPTY_TILE] };
export const oneTile = (tile: number): Stamp => ({ columns: 1, rows: 1, tiles: [tile] });
export const isEraser = (s: Stamp): boolean => s.tiles.every((t) => t < 0);

/** The largest piece: a side of 64 tiles is more than a screen. */
export const MAX_STAMP = 64;

const mod = (a: number, n: number): number => ((a % n) + n) % n;

/** What a piece that is laid out again and again from `anchor` has at a cell. */
const tileOf = (s: Stamp, anchor: Cell, column: number, row: number): number =>
  s.tiles[mod(row - anchor[1], s.rows) * s.columns + mod(column - anchor[0], s.columns)] ?? KEEP;

/** The cells a piece covers when the pointer is on `at`: the pointer is in its middle. */
export const footprint = (s: Stamp, at: Cell): CellRect => [at[0] - Math.floor((s.columns - 1) / 2), at[1] - Math.floor((s.rows - 1) / 2), s.columns, s.rows];

/** Edits by cell: a later one takes the place of an earlier one. */
export type EditMap = Map<number, CellEdit>;

function cover(out: EditMap, s: Stamp, anchor: Cell, [column, row, columns, rows]: CellRect): void {
  for (let r = row; r < row + rows; r++) {
    for (let c = column; c < column + columns; c++) {
      const tile = tileOf(s, anchor, c, r);
      if (tile !== KEEP && inReach(c, r)) out.set(cellKey(c, r), [c, r, tile]);
    }
  }
}

/**
 * Adds to a stroke what the piece covers on the way from one cell to the next. A piece of several tiles goes on in the pattern that began where the
 * stroke began, so the edge of a cliff three tiles wide can be drawn in one go.
 */
export function strokeTo(out: EditMap, s: Stamp, first: Cell, from: Cell, to: Cell): void {
  const [ac, ar] = footprint(s, first);
  for (const at of lineCells(from, to)) cover(out, s, [ac, ar], footprint(s, at));
}

/** The cells from one to another, both included, without a gap. */
export function lineCells(from: Cell, to: Cell): Cell[] {
  const [dx, dy] = [to[0] - from[0], to[1] - from[1]];
  const n = Math.max(Math.abs(dx), Math.abs(dy));
  return Array.from(
    { length: n + 1 },
    (_, i) => (n === 0 ? [from[0], from[1]] : [Math.round(from[0] + (dx * i) / n), Math.round(from[1] + (dy * i) / n)]) as Cell,
  );
}

/** A rectangle filled with the piece, from its top-left corner on. */
export function rectEdits(s: Stamp, rect: CellRect): EditMap {
  const out: EditMap = new Map();
  cover(out, s, [rect[0], rect[1]], rect);
  return out;
}

/** The most cells that one press of the paint bucket fills. */
export const MOST_FILLED = 65_536;

/** What a paint bucket fills from a cell on; undefined when that is more than `MOST_FILLED` cells. */
export function fillEdits(s: Stamp, get: MapView['get'], at: Cell, bounds: CellRect): EditMap | undefined {
  const cells = connectedCells(get, at, bounds, MOST_FILLED);
  if (!cells) return undefined;
  const out: EditMap = new Map();
  for (const [c, r] of cells) cover(out, s, at, [c, r, 1, 1]);
  return out;
}

/** The piece that a rectangle of a map holds; its empty cells are left out, so that it can be put over something else. */
export function stampFromMap(get: MapView['get'], [column, row, columns, rows]: CellRect): Stamp {
  const [w, h] = [Math.min(columns, MAX_STAMP), Math.min(rows, MAX_STAMP)];
  const tiles = Array.from({ length: w * h }, (_, i) => get(column + (i % w), row + Math.floor(i / w)));
  if (tiles.every((t) => t < 0)) return ERASER;
  return { columns: w, rows: h, tiles: tiles.map((t) => (t < 0 ? KEEP : t)) };
}

/** What the edits really change, for the one command a stroke becomes. */
export const changedEdits = (get: MapView['get'], edits: EditMap): CellEdit[] => [...edits.values()].filter(([c, r, t]) => get(c, r) !== t);

// -- painting --------------------------------------------------------------------------------------------------------------------

export type PaintTool = 'brush' | 'rect' | 'fill' | 'erase' | 'pick' | 'hand';

/** What the person is painting, with what. */
export interface Painting {
  /** The entity whose tile map is painted. */
  entity: number;
  tool: PaintTool;
  stamp: Stamp;
}

/** A piece that a sheet can fill: one with a tile the sheet does not have becomes its first tile. */
export const fitting = (s: Stamp, sheet: Sheet | undefined): Stamp => (sheet && s.tiles.some((t) => t >= frameCount(sheet)) ? oneTile(0) : s);

// -- the palette -----------------------------------------------------------------------------------------------------------------

/** How the frames of a sheet are laid out to pick from: as in the picture when it is cut into equal frames, else in rows of eight. */
export interface Palette {
  columns: number;
  rows: number;
  count: number;
}

export function paletteOf(sheet: Sheet): Palette {
  const count = frameCount(sheet);
  const columns = Math.max(1, Math.min(count, sheet.grid?.columns ?? 8));
  return { columns, rows: Math.max(1, Math.ceil(count / columns)), count };
}

/** The piece between two places of the palette. Places without a frame are left out. */
export function stampFromPalette(p: Palette, a: Cell, b: Cell): Stamp {
  const within = (v: number, n: number): number => Math.max(0, Math.min(n - 1, v));
  const [column, row, columns, rows] = rectOf([within(a[0], p.columns), within(a[1], p.rows)], [within(b[0], p.columns), within(b[1], p.rows)]);
  const [w, h] = [Math.min(columns, MAX_STAMP), Math.min(rows, MAX_STAMP)];
  const tiles = Array.from({ length: w * h }, (_, i) => {
    const tile = (row + Math.floor(i / w)) * p.columns + column + (i % w);
    return tile < p.count ? tile : KEEP;
  });
  return { columns: w, rows: h, tiles };
}

/** Where a piece is in the palette, when it is one that was taken from there: its rectangle of places. */
export function placeInPalette(p: Palette, s: Stamp): CellRect | undefined {
  const first = s.tiles[0];
  if (first === undefined || first < 0) return undefined;
  const at: Cell = [first % p.columns, Math.floor(first / p.columns)];
  if (at[0] + s.columns > p.columns || at[1] + s.rows > p.rows) return undefined;
  const same = stampFromPalette(p, at, [at[0] + s.columns - 1, at[1] + s.rows - 1]);
  return same.tiles.every((t, i) => t === s.tiles[i]) ? [at[0], at[1], s.columns, s.rows] : undefined;
}

// -- which tiles are solid ------------------------------------------------------------------------------------------------------

export const tilesOf = (s: Stamp): number[] => [...new Set(s.tiles.filter((t) => t >= 0))].sort((a, b) => a - b);

/** Whether the tiles are solid: every one, none, or some of them (or only a part of one). */
export function solidity(sheet: Sheet, tiles: readonly number[]): 'all' | 'none' | 'some' {
  let whole = 0;
  let part = 0;
  for (const t of tiles) {
    const b = frameBounds(sheet, t);
    if (!b) continue;
    const [, , w, h] = frameRect(sheet, t);
    if (b[0] <= 0 && b[1] <= 0 && b[0] + b[2] >= w && b[1] + b[3] >= h) whole++;
    else part++;
  }
  return whole + part === 0 ? 'none' : whole === tiles.length ? 'all' : 'some';
}

/**
 * The commands that make tiles solid all over, or not at all. When the sheet has a solid part for every frame, taking it from one means that it is
 * written down for the others.
 */
export function solidSteps(id: string, sheet: Sheet, tiles: readonly number[], solid: boolean): Step[] {
  const step = (value: JsonObject): Step => ({ method: 'sprite.setFrameMetadata', params: { id, ...value } });
  if (solid) {
    // Frames cut by hand can have different sizes, and each needs its own numbers.
    const bySize = new Map<string, number[]>();
    for (const t of tiles) {
      const [, , w, h] = frameRect(sheet, t);
      bySize.set(`${w},${h}`, [...(bySize.get(`${w},${h}`) ?? []), t]);
    }
    return [...bySize].map(([size, frames]) => step({ frames, bounds: [0, 0, ...size.split(',').map(Number)] }));
  }
  const steps: Step[] = [];
  if (sheet.bounds) {
    const own = new Set((sheet.frameData ?? []).filter((f) => f.bounds).map((f) => f.frame));
    const rest = Array.from({ length: frameCount(sheet) }, (_, i) => i).filter((i) => !own.has(i) && !tiles.includes(i));
    if (rest.length > 0) steps.push(step({ frames: rest, bounds: [...sheet.bounds] }));
    steps.push(step({ bounds: null }));
  }
  steps.push(step({ frames: [...tiles], bounds: null }));
  return steps;
}

/** The entities of every scene, and the prefabs. */
const everyEntity = (project: RObject): Pick<EntityView, 'name' | 'components'>[] => [
  ...scenesOf(project).flatMap((s) => s.entities),
  ...((project.prefabs ?? []) as unknown as readonly Pick<EntityView, 'name' | 'components'>[]),
];

/** The names of the maps with tiles from a sheet. A tile is the number of a frame, so another cut of the sheet changes what these maps show. */
export function mapsShowing(project: RObject, sheet: string): string[] {
  const maps = everyEntity(project).filter((e) => {
    const map = e.components.Tilemap2D as TilemapJson | undefined;
    return map?.atlas === sheet && (map.chunks?.length ?? 0) > 0;
  });
  return [...new Set(maps.map((e) => e.name))];
}

// -- a new map ------------------------------------------------------------------------------------------------------------------

/**
 * The sheet a new map most likely wants: the one another map has, else one that is called tiles, or that is cut into equal squares that no sprite
 * shows. Undefined when the project has nothing like that.
 */
export function sheetForTiles(project: RObject): AssetView | undefined {
  const all = everyEntity(project);
  const used = (component: string): Set<unknown> => new Set(all.map((e) => (e.components[component] as { atlas?: string } | undefined)?.atlas));
  const maps = used('Tilemap2D');
  const sprites = used('SpriteRenderer');
  let best: { asset: AssetView; score: number } | undefined;
  for (const asset of assetsOf(project, 'atlas')) {
    const [, , w, h] = frameRect(asset, 0);
    const called = /tile|ground|terrain|level|wall|floor/i.test(`${asset.id} ${asset.source}`);
    const square = asset.grid !== undefined && w === h && w >= 8 && w <= 64 && frameCount(asset) >= 2 && !asset.clips && !sprites.has(asset.id);
    const score = (maps.has(asset.id) ? 4 : 0) + (called ? 2 : 0) + (square ? 1 : 0);
    if (score > 0 && (!best || score > best.score)) best = { asset, score };
  }
  return best?.asset;
}

/** The sheet for a new map; a project that has none gets the engine's own tiles, of which grass and earth are solid. */
export function tilesFor(project: RObject): { atlas: string; steps: Step[] } {
  const sheet = sheetForTiles(project);
  return sheet ? { atlas: sheet.id, steps: [] } : engineTiles(project);
}

/** The engine's own tiles as a new sheet: frame 0 is grass and frame 1 is earth, and both are solid. */
function engineTiles(project: RObject): { atlas: string; steps: Step[] } {
  const id = freeName(new Set(assetsOf(project).map((a) => a.id)), 'tiles', '-');
  const steps: Step[] = [
    { method: 'asset.add', params: { id, kind: 'atlas', source: 'builtin:tiles' } },
    { method: 'sprite.setFrameMetadata', params: { id, frames: [0, 1], bounds: [0, 0, 16, 16] } },
  ];
  return { atlas: id, steps };
}

const nameIn = (scene: SceneView, wish: string): string => freeName(new Set(scene.entities.map((e) => e.name)), wish, ' ');

/** What makes a new, empty map. */
export function newMapSteps(project: RObject, scene: SceneView): Step[] {
  const { atlas, steps } = tilesFor(project);
  return [...steps, { method: 'tilemap.create', params: { scene: scene.id, name: nameIn(scene, 'Tile map'), atlas } }];
}

/** What makes a floor with its middle at x and its top at y, eight screens wide and deep enough to fill the picture below somebody who walks on it. */
export function floorSteps(project: RObject, scene: SceneView, [x, y]: readonly [number, number]): Step[] {
  const own = sheetForTiles(project);
  const solid = own ? Array.from({ length: Math.min(frameCount(own), 64) }, (_, i) => i).find((i) => frameBounds(own, i)) : undefined;
  const { atlas, steps } = own && solid !== undefined ? { atlas: own.id, steps: [] } : engineTiles(project);
  const [top, below] = own && solid !== undefined ? [solid, solid] : [0, 1];
  const [, , w, h] = own && solid !== undefined ? frameRect(own, solid) : [0, 0, 16, 16];
  const [width, height] = pictureSize(project);
  const columns = Math.ceil((width * 8) / w);
  const deep = Math.ceil(height / 2 / h) + 1;
  const rows = ['='.repeat(columns), ...Array.from({ length: deep }, () => '#'.repeat(columns))];
  const position = [Math.round(x - (columns * w) / 2), y];
  return [
    ...steps,
    { method: 'tilemap.create', params: { scene: scene.id, name: nameIn(scene, 'Floor'), atlas, position, rows, legend: { '=': top, '#': below } } },
  ];
}

/** What makes an empty map that is far away: behind everything, and moving half as fast as the level. */
export function newBackgroundSteps(project: RObject, scene: SceneView): Step[] {
  const { atlas, steps } = tilesFor(project);
  const components: JsonObject = {
    Transform2D: { position: [0, 0] },
    Tilemap2D: { atlas, layer: -10, solid: false },
    Parallax2D: { factor: [0.5, 0.5] },
  };
  return [...steps, { method: 'entity.create', params: { scene: scene.id, name: nameIn(scene, 'Background'), components } }];
}

/** Where a new layer is drawn: on top of a map and still behind what stands on it, behind the map, or in front of the characters. */
export type LayerPlace = 'over' | 'behind' | 'front';

const LAYER_NAMES: Readonly<Record<LayerPlace, string>> = { over: 'Details', behind: 'Background', front: 'Foreground' };

/** What makes an empty map in the same place and with the same tiles as another one. It is only looked at: it stops nobody. */
export function newLayerStep(scene: SceneView, entity: number, where: LayerPlace): Step | undefined {
  const e = scene.entities.find((x) => x.id === entity);
  const map = e?.components.Tilemap2D as TilemapJson | undefined;
  if (!e || !map) return undefined;
  const position = (e.components.Transform2D as { position?: [number, number] } | undefined)?.position;
  const order = (map.order ?? 0) + (where === 'behind' ? -1 : where === 'front' ? 1 : 0);
  return {
    method: 'tilemap.create',
    params: {
      scene: scene.id,
      name: nameIn(scene, LAYER_NAMES[where]),
      atlas: map.atlas ?? '',
      solid: false,
      layer: map.layer ?? 0,
      order,
      ...(position ? { position: [...position] } : {}),
      ...(e.parent !== undefined ? { parent: e.parent } : {}),
      ...(map.cell ? { cell: [...map.cell] } : {}),
    },
  };
}

/**
 * What a player can touch on a layer that follows the camera only in part: the picture of such a layer moves, and what is touched stays where it was put,
 * so the two come apart. The names of the entities, the layer's own first.
 */
export function touchableOn(project: RObject, scene: SceneView, layer: number): string[] {
  const under = new Set([layer]);
  // A parent can come after its children in the list.
  for (let more = true; more; ) {
    const found = scene.entities.filter((e) => e.parent !== undefined && under.has(e.parent) && !under.has(e.id));
    for (const e of found) under.add(e.id);
    more = found.length > 0;
  }
  const solidMap = (e: EntityView): boolean => {
    const m = mapOf(project, e, undefined);
    return m?.sheet !== undefined && m.solid && m.chunks.some((c) => c.tiles.some((t) => t >= 0 && frameBounds(m.sheet as Sheet, t) !== undefined));
  };
  return scene.entities
    .filter((e) => under.has(e.id) && (e.components.Collider2D !== undefined || solidMap(e)))
    .sort((a, b) => Number(b.id === layer) - Number(a.id === layer))
    .map((e) => e.name);
}

/** How much there is of a map, in words. */
export function mapFacts(chunks: readonly TileChunk[]): string {
  const extent = mapExtent(chunks);
  if (!extent) return 'It has no tiles yet.';
  const n = chunks.reduce((sum, c) => sum + c.tiles.reduce((m, t) => m + (t >= 0 ? 1 : 0), 0), 0);
  return `${n} ${n === 1 ? 'tile' : 'tiles'}, ${extent[2]} × ${extent[3]} cells.`;
}
