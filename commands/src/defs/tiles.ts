/**
 * Tile maps and parallax layers. A map is painted by cells: a rectangle, a drawing in text, or a list of cells, all in one call and one undo step.
 */
import { frameCount, frameRect, type Sheet } from '@retro32/runtime';
import { defineCommand } from '../define.ts';
import { S } from '../dsl.ts';
import { CommandError } from '../errors.ts';
import type { Json, JsonObject, RObject } from '../json.ts';
import {
  type CellEdit,
  type CellRect,
  cellsOfText,
  countTiles,
  EMPTY_TILE,
  editCells,
  mapExtent,
  rectCells,
  TILE_LIMITS,
  type TileChunk,
  TileTextError,
  textOfCells,
  tileReader,
  withChanges,
} from '../tiles.ts';
import { ASSET_ID, ENTITY_ID, entityPointer, findAsset, findEntity, findScene, ID_PATTERN, list, mustDraw, NAME, needTx, obj, SCENE_ID, str } from './util.ts';

/** The most cells one call writes or reads. */
const MOST_CELLS = 65_536;

const CELL = S.int(-TILE_LIMITS.reach, TILE_LIMITS.reach - 1);
const TILE = S.int(-1, 4095, 'The number of a frame in the sheet; -1 empties the cell.');
const RECT = S.tuple(4, S.int(-TILE_LIMITS.reach, 2 * TILE_LIMITS.reach), 'A rectangle of cells: [column, row, columns, rows].');
const POSITION = S.tuple(2, S.num(-1_000_000, 1_000_000), '[x, y] of the top-left corner of cell 0, 0.');
const ROWS_NOTE = 'a character is a cell, a dot empties it, a space leaves it as it is, and `legend` gives the tile of every other character';
const DRAWING = {
  at: S.tuple(2, CELL, 'With `rows`: [column, row] of the first character; default [0, 0].'),
  rows: S.arr(S.str({ max: 4096 }), { min: 1, max: 4096, description: `A piece of the map as text, one line for each row: ${ROWS_NOTE}.` }),
  legend: S.free('The tile of each character of `rows`, for example {"#": 1, "=": 0}.'),
};
const OWNER = {
  scene: SCENE_ID,
  entity: ENTITY_ID,
  prefab: S.str({ pattern: ID_PATTERN, description: 'A prefab, instead of `scene` and `entity`.' }),
};

type Rect = [number, number, number, number];
interface OwnerParams {
  scene?: string;
  entity?: number;
  prefab?: string;
}
interface Drawing {
  at?: [number, number];
  rows?: string[];
  legend?: JsonObject;
}

/** The entity of a scene, or the prefab, that the caller means. */
function findOwner(project: RObject, p: OwnerParams): { pointer: string; components: RObject; who: string } {
  if (p.prefab !== undefined) {
    if (p.scene !== undefined || p.entity !== undefined) throw new CommandError('INVALID_PARAMS', 'give `scene` and `entity`, or `prefab`, not both');
    const index = list(project.prefabs).findIndex((f) => obj(f)?.id === p.prefab);
    if (index < 0) throw new CommandError('NOT_FOUND', `there is no prefab "${p.prefab}" (prefab.list shows them)`);
    return { pointer: `/prefabs/${index}/components`, components: obj(obj(list(project.prefabs)[index])?.components) ?? {}, who: `prefab "${p.prefab}"` };
  }
  if (p.scene === undefined || p.entity === undefined) throw new CommandError('INVALID_PARAMS', 'give `scene` and `entity`, or `prefab`');
  const { index: si, scene } = findScene(project, p.scene);
  const { index, entity } = findEntity(scene, p.entity);
  return {
    pointer: `${entityPointer(si, index)}/components`,
    components: obj(entity.components) ?? {},
    who: `entity ${p.entity} "${str(entity.name) ?? ''}" of scene "${p.scene}"`,
  };
}

interface FoundMap {
  pointer: string;
  who: string;
  map: RObject;
  chunks: readonly TileChunk[];
  atlas: string;
  sheet: Sheet;
  components: RObject;
}

function findMap(project: RObject, p: OwnerParams): FoundMap {
  const owner = findOwner(project, p);
  const map = obj(owner.components.Tilemap2D);
  if (!map)
    throw new CommandError(
      'NOT_FOUND',
      `${owner.who} has no tile map: tilemap.create makes an entity with one, and component.set gives one to an entity that is there`,
    );
  const atlas = str(map.atlas) ?? '';
  return { ...owner, map, chunks: list(map.chunks) as unknown as readonly TileChunk[], atlas, sheet: findSheet(project, atlas) };
}

function findSheet(project: RObject, id: string): Sheet {
  const { asset } = findAsset(project, id);
  if (asset.kind !== 'atlas') throw new CommandError('INVALID_PARAMS', `asset "${id}" is a ${String(asset.kind)}, not a sprite sheet (kind "atlas")`);
  return asset as unknown as Sheet;
}

/** The cells a call writes, in the order it says: the rectangle, then the drawing, then the single cells. Later ones win. */
function editsOf(p: Drawing & { rect?: Rect; tile?: number; cells?: [number, number, number][] }): CellEdit[] {
  if ((p.rect === undefined) !== (p.tile === undefined))
    throw new CommandError('INVALID_PARAMS', '`rect` and `tile` go together: the rectangle, and the tile that fills it');
  if (p.rows === undefined && (p.at !== undefined || p.legend !== undefined)) throw new CommandError('INVALID_PARAMS', '`at` and `legend` go with `rows`');
  if (p.rect) checkRect(p.rect);
  const total = (p.rect ? p.rect[2] * p.rect[3] : 0) + (p.rows?.reduce((n, r) => n + r.length, 0) ?? 0) + (p.cells?.length ?? 0);
  if (total > MOST_CELLS) throw new CommandError('LIMIT_EXCEEDED', `one call writes at most ${MOST_CELLS} cells, and this one has ${total}: do it in parts`);
  const out: CellEdit[] = [];
  if (p.rect && p.tile !== undefined) for (const e of rectCells(p.rect, p.tile)) out.push(e);
  if (p.rows) {
    try {
      for (const e of cellsOfText(p.rows, p.legend ?? {}, p.at ?? [0, 0])) out.push(e);
    } catch (e) {
      if (e instanceof TileTextError) throw new CommandError('INVALID_PARAMS', e.message);
      throw e;
    }
  }
  for (const e of p.cells ?? []) out.push(e);
  return out;
}

function checkRect(rect: Rect): void {
  if (rect[2] < 1 || rect[3] < 1)
    throw new CommandError('INVALID_PARAMS', `a rectangle is [column, row, columns, rows], and [${rect.join(', ')}] has no cells`);
}

/** Holds the tiles against the sheet, so that the message can say what the sheet has. */
function checkTiles(edits: readonly CellEdit[], atlas: string, sheet: Sheet): void {
  const count = frameCount(sheet);
  const wrong = edits.find((e) => e[2] < EMPTY_TILE || e[2] >= count);
  if (wrong)
    throw new CommandError(
      'INVALID_PARAMS',
      `sheet "${atlas}" has ${count} frames (0 to ${count - 1}), so there is no tile ${wrong[2]} for column ${wrong[0]}, row ${wrong[1]}`,
    );
}

/** Works the edits into the chunks. */
function changesOf(chunks: readonly TileChunk[], edits: readonly CellEdit[]): ReturnType<typeof editCells> {
  let changes: ReturnType<typeof editCells>;
  try {
    changes = editCells(chunks, edits);
  } catch (e) {
    if (e instanceof RangeError) throw new CommandError('INVALID_PARAMS', e.message);
    throw e;
  }
  const count = chunks.length + changes.add.length - changes.remove.length;
  if (count > TILE_LIMITS.chunks)
    throw new CommandError(
      'LIMIT_EXCEEDED',
      `the map would have ${count} chunks of ${TILE_LIMITS.chunk} x ${TILE_LIMITS.chunk} cells, and a map holds at most ${TILE_LIMITS.chunks}: use a second map for the rest`,
    );
  return changes;
}

/** How much of a map there is, for the results. */
function summary(chunks: readonly TileChunk[]): JsonObject {
  const extent = mapExtent(chunks);
  return { tiles: countTiles(chunks), chunks: chunks.length, ...(extent ? { extent: [...extent] } : {}) };
}
const SUMMARY = { tiles: S.int(0, undefined, 'Cells with a tile.'), chunks: S.int(0, undefined, 'Chunks of 16 x 16 cells.') };
const EXTENT = { ...RECT, description: 'The smallest rectangle with all tiles; left out for an empty map.' };

export const tilemapCreate = defineCommand<
  {
    scene: string;
    name: string;
    atlas: string;
    parent?: number;
    position?: [number, number];
    cell?: [number, number];
    layer?: number;
    order?: number;
    solid?: boolean;
    tint?: string;
  } & Drawing
>({
  name: 'tilemap.create',
  title: 'Create a tile map',
  description:
    'Adds an entity with a tile map to a scene and returns its id. A tile is a frame of the sprite sheet `atlas`, and is solid where the sheet says so: give its frames `bounds` with sprite.setFrameMetadata, ' +
    `for example [0, 0, 16, 16] for a whole block. \`rows\` draws the first tiles as text: ${ROWS_NOTE}. ` +
    'The entity stands at the top-left corner of cell 0, 0 (its rotation and scale do not count). Use a map of its own for what is behind and in front, with `solid: false` where nothing should be stopped.',
  scope: 'edit',
  transactional: true,
  params: S.obj(
    { scene: SCENE_ID, name: NAME, atlas: ASSET_ID },
    {
      parent: ENTITY_ID,
      position: POSITION,
      cell: S.tuple(2, S.int(1, 1024), 'Width and height of a cell in world units; default: the size of frame 0.'),
      layer: S.int(
        -32768,
        32767,
        'Higher layers are drawn in front, and layers below 0 behind; default 0. In the same layer and order, a map is behind the sprites.',
      ),
      order: S.int(-32768, 32767, 'Order within the layer; default 0.'),
      solid: S.bool('false: nothing is stopped by this map; default true.'),
      tint: S.str({ pattern: '^#([0-9a-fA-F]{6}|[0-9a-fA-F]{8})$', description: 'A colour that the tiles are multiplied with, "#rrggbb" or "#rrggbbaa".' }),
      ...DRAWING,
    },
  ),
  result: S.obj({ id: ENTITY_ID, scene: SCENE_ID, ...SUMMARY }, { extent: EXTENT }),
  examples: [
    {
      title: 'A floor with a step, from the frames 0 (grass) and 1 (earth) of a sheet',
      params: {
        scene: 'main',
        name: 'Ground',
        atlas: 'tiles',
        layer: 1,
        at: [0, 11],
        rows: ['......====', '======####', '##########'],
        legend: { '=': 0, '#': 1 },
      },
    },
  ],
  handler: (ctx, p) => {
    const tx = needTx(ctx);
    mustDraw(ctx, '2d', 'a tile map is drawn in 2D');
    const { index, scene } = findScene(ctx.project, p.scene);
    if (p.parent !== undefined) findEntity(scene, p.parent);
    const sheet = findSheet(ctx.project, p.atlas);
    const edits = editsOf(p);
    checkTiles(edits, p.atlas, sheet);
    const chunks = withChanges([], changesOf([], edits));
    const id = tx.allocEntityId(p.scene);
    const map: JsonObject = {
      atlas: p.atlas,
      ...(p.cell ? { cell: p.cell } : {}),
      ...(p.layer !== undefined ? { layer: p.layer } : {}),
      ...(p.order !== undefined ? { order: p.order } : {}),
      ...(p.tint !== undefined ? { tint: p.tint } : {}),
      ...(p.solid === false ? { solid: false } : {}),
      ...(chunks.length > 0 ? { chunks: chunks as unknown as Json } : {}),
    };
    tx.insert(`/scenes/${index}/entities/-`, {
      id,
      name: p.name,
      ...(p.parent !== undefined ? { parent: p.parent } : {}),
      components: { Transform2D: p.position ? { position: p.position } : {}, Tilemap2D: map },
    });
    ctx.describe(`create tile map ${id} "${p.name}" in "${p.scene}"`);
    return { id, scene: p.scene, ...summary(chunks) };
  },
});

export const tilemapSetCells = defineCommand<OwnerParams & Drawing & { clear?: boolean; rect?: Rect; tile?: number; cells?: [number, number, number][] }>({
  name: 'tilemap.setCells',
  title: 'Paint a tile map',
  description:
    'Changes cells of a tile map, in one undo step: `rect` fills a rectangle with `tile`, `rows` draws a piece as text, and `cells` sets single cells. ' +
    `They are done in this order, so a later one paints over an earlier one; \`clear\` empties the whole map first. In \`rows\`, ${ROWS_NOTE}. ` +
    `Columns go to the right and rows go down from cell 0, 0; both may be negative. Everything else of the map stays as it is. One call writes at most ${MOST_CELLS} cells.`,
  scope: 'edit',
  transactional: true,
  params: S.obj(
    {},
    {
      ...OWNER,
      clear: S.bool('Empty the whole map first.'),
      rect: RECT,
      tile: TILE,
      ...DRAWING,
      cells: S.arr(S.tuple(3, S.int(-TILE_LIMITS.reach, TILE_LIMITS.reach - 1), '[column, row, tile]; tile -1 empties the cell.'), {
        min: 1,
        max: MOST_CELLS,
        description: 'Single cells, each [column, row, tile]; tile -1 empties the cell.',
      }),
    },
  ),
  result: S.obj({ cellsChanged: S.int(0, undefined, 'Cells that have another tile than before.'), ...SUMMARY }, { extent: EXTENT }),
  examples: [
    { title: 'A hole two cells wide in the floor', params: { scene: 'main', entity: 7, rect: [12, 12, 2, 2], tile: -1 } },
    { title: 'Three platforms', params: { scene: 'main', entity: 7, at: [20, 6], rows: ['===       ', '     ===  ', '        =='], legend: { '=': 0 } } },
    {
      title: 'Two single cells',
      params: {
        scene: 'main',
        entity: 7,
        cells: [
          [3, 9, 2],
          [4, 9, 2],
        ],
      },
    },
  ],
  handler: (ctx, p) => {
    const tx = needTx(ctx);
    const { pointer, who, chunks, atlas, sheet, map } = findMap(ctx.project, p);
    const edits = editsOf(p);
    if (edits.length === 0 && !p.clear) throw new CommandError('INVALID_PARAMS', 'give `rect` with `tile`, `rows`, `cells` or `clear`');
    checkTiles(edits, atlas, sheet);
    const at = `${pointer}/Tilemap2D/chunks`;
    let next: TileChunk[];
    let changed: number;
    if (p.clear) {
      next = withChanges([], changesOf([], edits));
      changed = cellsThatDiffer(chunks, next);
      if (changed > 0) tx.set(at, next as unknown as Json);
    } else {
      const changes = changesOf(chunks, edits);
      next = withChanges(chunks, changes);
      changed = changes.changed;
      if (map.chunks === undefined && changes.add.length > 0) tx.set(at, []);
      for (const { index, tiles } of changes.set) tx.set(`${at}/${index}/tiles`, tiles);
      for (const index of changes.remove) tx.remove(`${at}/${index}`);
      for (const { index, chunk } of changes.add) tx.insert(`${at}/${index}`, chunk as unknown as Json);
    }
    ctx.describe(`paint ${changed === 1 ? '1 cell' : `${changed} cells`} of ${who}`);
    return { cellsChanged: changed, ...summary(next) };
  },
});

function cellsThatDiffer(a: readonly TileChunk[], b: readonly TileChunk[]): number {
  const [before, after] = [tileReader(a), tileReader(b)];
  const places = new Map([...a, ...b].map((c) => [c.at.join(), c.at]));
  let n = 0;
  for (const [x, y] of places.values())
    for (const [column, row] of rectCells([x * TILE_LIMITS.chunk, y * TILE_LIMITS.chunk, TILE_LIMITS.chunk, TILE_LIMITS.chunk], 0))
      if (before(column, row) !== after(column, row)) n++;
  return n;
}

export const tilemapQuery = defineCommand<OwnerParams & { rect?: Rect }>({
  name: 'tilemap.query',
  title: 'Read a tile map',
  description:
    'Returns what a tile map is made of, how far it reaches, and its cells as text: `rows` with a `legend`, in the form that tilemap.setCells takes. ' +
    `Without \`rect\` the whole map is read, if it is at most ${MOST_CELLS} cells large (\`extent\` says how large it is); with it, that part.`,
  scope: 'read',
  params: S.obj({}, { ...OWNER, rect: RECT }),
  result: S.obj(
    {
      atlas: S.str(),
      frames: S.int(1, undefined, 'How many tiles the sheet has.'),
      cell: S.tuple(2, S.num(), 'Width and height of a cell in world units.'),
      position: S.tuple(2, S.num(), '[x, y] of the top-left corner of cell 0, 0 (relative to the parent, if the entity has one).'),
      solid: S.bool('Whether the solid tiles stop anything.'),
      ...SUMMARY,
    },
    {
      extent: EXTENT,
      at: S.tuple(2, CELL, '[column, row] of the first character of `rows`.'),
      rows: S.arr(S.str()),
      legend: S.free('The tile of each character; a dot is an empty cell.'),
    },
  ),
  examples: [
    { title: 'The whole map', params: { scene: 'main', entity: 7 } },
    { title: 'What is around column 40', params: { scene: 'main', entity: 7, rect: [32, 0, 16, 14] } },
  ],
  handler: (ctx, p) => {
    const { map, chunks, atlas, sheet, components } = findMap(ctx.project, p);
    const extent = mapExtent(chunks);
    if (p.rect) checkRect(p.rect);
    const part: CellRect | undefined = p.rect ?? extent;
    const cells = part ? part[2] * part[3] : 0;
    if (p.rect && cells > MOST_CELLS) throw new CommandError('LIMIT_EXCEEDED', `one call reads at most ${MOST_CELLS} cells, and this rectangle has ${cells}`);
    const [, , width, height] = frameRect(sheet, 0);
    return {
      atlas,
      frames: frameCount(sheet),
      cell: (map.cell as unknown as Json) ?? [width, height],
      position: (obj(components.Transform2D)?.position as unknown as Json) ?? [0, 0],
      solid: map.solid !== false,
      ...summary(chunks),
      ...(part && cells <= MOST_CELLS ? { at: [part[0], part[1]], ...textOfCells(tileReader(chunks), part) } : {}),
    };
  },
});

export const parallaxSet = defineCommand<OwnerParams & { factor?: [number, number]; repeat?: [number, number]; scroll?: [number, number] }>({
  name: 'parallax.set',
  title: 'Make a parallax layer',
  description:
    'Lets an entity, and everything under it, follow the camera only in part, so that it looks far away (or near). `factor` 1 moves with the level as usual, 0.5 half as fast, 0 stays on the screen, and more than 1 is in front. ' +
    'When the camera shows the top-left corner of the level, a layer is where it was put. `repeat` draws it again and again, that many world units apart, so a small picture fills the whole width; `scroll` moves it by itself (clouds, or an endless road). ' +
    'It changes only how things are drawn: colliders stay where they are. Values that are left out stay as they are (new layers: factor [0.5, 0.5], no repeat, no scroll). component.remove with "Parallax2D" makes it a normal entity again.',
  scope: 'edit',
  transactional: true,
  params: S.obj(
    {},
    {
      ...OWNER,
      factor: S.tuple(2, S.num(-8, 8), '[across, down]: how much of the camera movement it takes part in.'),
      repeat: S.tuple(2, S.num(0, 65536), '[across, down]: the distance between copies in world units; 0 is no copies.'),
      scroll: S.tuple(2, S.num(-8192, 8192), '[across, down]: world units per second it moves by itself.'),
    },
  ),
  result: S.obj({ created: S.bool('The entity was not a layer before.') }),
  examples: [
    { title: 'Hills far away that repeat', params: { scene: 'main', entity: 4, factor: [0.25, 1], repeat: [256, 0] } },
    { title: 'Clouds that drift', params: { scene: 'main', entity: 5, factor: [0.1, 1], repeat: [320, 0], scroll: [-6, 0] } },
  ],
  handler: (ctx, p) => {
    const tx = needTx(ctx);
    const { pointer, components, who } = findOwner(ctx.project, p);
    const old = obj(components.Parallax2D);
    const values = Object.fromEntries((['factor', 'repeat', 'scroll'] as const).flatMap((k) => (p[k] === undefined ? [] : [[k, p[k] as Json]])));
    if (!old) tx.set(`${pointer}/Parallax2D`, values);
    else for (const [k, v] of Object.entries(values)) tx.set(`${pointer}/Parallax2D/${k}`, v);
    ctx.describe(`${old ? 'change' : 'make'} the parallax layer ${who}`);
    return { created: !old };
  },
});

export const tileCommands = [tilemapCreate, tilemapSetCells, tilemapQuery, parallaxSet];
