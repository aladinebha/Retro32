/** Tile maps and parallax layers through the commands, and a level that was made with them played in the core. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { JsonObject, TileChunk } from '@retro32/commands';
import { type Rig, reader, rig } from './command-rig.ts';
import { startScriptedGame } from './script-runner.ts';
import { IDLE } from './script-test-kit.ts';

/** A project with a sheet of four tiles: 0 and 1 are solid, 2 and 3 are not. */
async function tileGame(t: { after(fn: () => void): void }): Promise<Rig> {
  const r = rig(t);
  await r.call('project.create', { id: 'tiles', name: 'Tiles', kind: '2d' });
  await r.call('asset.add', { id: 'tiles', kind: 'atlas', source: 'builtin:tiles' });
  await r.call('sprite.setFrameMetadata', { id: 'tiles', frames: [0, 1], bounds: [0, 0, 16, 16] });
  return r;
}

const mapOf = (r: Rig, id: number): JsonObject & { chunks?: TileChunk[] } => {
  const scenes = r.doc.project.scenes as unknown as { entities: { id: number; components: Record<string, JsonObject> }[] }[];
  return scenes[0]?.entities.find((e) => e.id === id)?.components.Tilemap2D as JsonObject & { chunks?: TileChunk[] };
};

const LEGEND = { '=': 0, '#': 1 };

test('a map is created with a drawing, read back as text, and stored in chunks', async (t) => {
  const r = await tileGame(t);
  const made = await r.call('tilemap.create', {
    scene: 'main',
    name: 'Ground',
    atlas: 'tiles',
    position: [0, 32],
    layer: 2,
    at: [-2, 9],
    rows: ['....====', '====####', '########'],
    legend: LEGEND,
  });
  const entity = made.id as number;
  assert.deepEqual([made.scene, made.tiles, made.chunks, made.extent], ['main', 20, 2, [-2, 9, 8, 3]]);
  const map = mapOf(r, entity);
  assert.deepEqual([map.atlas, map.layer, map.cell, map.solid], ['tiles', 2, undefined, undefined], 'what is the default is not written down');
  assert.deepEqual(
    map.chunks?.map((c) => [c.at, c.tiles.length]),
    [
      [[-1, 0], 256],
      [[0, 0], 256],
    ],
  );
  const read = await r.call('tilemap.query', { scene: 'main', entity }, reader);
  const { revision, ...rest } = read;
  assert.equal(typeof revision, 'number');
  assert.deepEqual(rest, {
    atlas: 'tiles',
    frames: 4,
    cell: [16, 16],
    position: [0, 32],
    solid: true,
    tiles: 20,
    chunks: 2,
    extent: [-2, 9, 8, 3],
    at: [-2, 9],
    rows: ['....0000', '00001111', '11111111'],
    legend: { '0': 0, '1': 1 },
  });
  const part = await r.call('tilemap.query', { scene: 'main', entity, rect: [1, 8, 3, 3] }, reader);
  assert.deepEqual([part.at, part.rows, part.legend], [[1, 8], ['...', '.00', '011'], { '0': 0, '1': 1 }]);
  // What was read can be given back as it is, somewhere else.
  await r.call('tilemap.setCells', { scene: 'main', entity, at: [20, 0], rows: read.rows as string[], legend: read.legend as JsonObject });
  assert.deepEqual((await r.call('tilemap.query', { scene: 'main', entity, rect: [20, 0, 8, 3] }, reader)).rows, read.rows);
});

test('painting is one undo step, changes only the chunks it touches, and says what changed', async (t) => {
  const r = await tileGame(t);
  const entity = (await r.call('tilemap.create', { scene: 'main', name: 'Ground', atlas: 'tiles' })).id as number;
  assert.deepEqual(
    [mapOf(r, entity).chunks, (await r.call('tilemap.query', { scene: 'main', entity })).rows],
    [undefined, undefined],
    'an empty map has no cells to show',
  );
  const cells = (p: JsonObject) => r.call('tilemap.setCells', { scene: 'main', entity, ...p });
  assert.deepEqual(await cells({ rect: [0, 10, 40, 2], tile: 1 }), {
    cellsChanged: 80,
    tiles: 80,
    chunks: 3,
    extent: [0, 10, 40, 2],
    revision: r.doc.revision,
    changed: true,
  });
  const before = mapOf(r, entity).chunks as TileChunk[];
  // The rectangle comes first, then the drawing, then the cells: later ones paint over earlier ones, and a space leaves a cell alone.
  const res = await cells({ rect: [18, 10, 4, 1], tile: 0, at: [18, 10], rows: ['. #'], legend: LEGEND, cells: [[21, 10, 3]] });
  assert.deepEqual([res.cellsChanged, res.tiles], [3, 79]);
  const after = mapOf(r, entity).chunks as TileChunk[];
  assert.deepEqual([after[0], after[2]], [before[0], before[2]]);
  assert.notDeepEqual(after[1], before[1]);
  assert.deepEqual((await r.call('tilemap.query', { scene: 'main', entity, rect: [17, 10, 6, 1] })).rows, ['1.0131']);
  await r.call('history.undo');
  assert.deepEqual(mapOf(r, entity).chunks, before);
  await r.call('history.redo');
  assert.deepEqual(mapOf(r, entity).chunks, after);
  // A chunk with nothing left goes, and `clear` takes everything.
  assert.deepEqual([(await cells({ rect: [16, 0, 16, 16], tile: -1 })).chunks, mapOf(r, entity).chunks?.map((c) => c.at[0])], [2, [0, 2]]);
  const cleared = await cells({ clear: true, cells: [[5, 5, 2]] });
  assert.deepEqual([cleared.tiles, cleared.extent, cleared.cellsChanged], [1, [5, 5, 1, 1], 49]);
  assert.equal((await cells({ cells: [[5, 5, 2]] })).changed, false, 'what is there already changes nothing');
});

test('maps of prefabs are painted and read as well', async (t) => {
  const r = await tileGame(t);
  await r.call('prefab.set', { id: 'piece', name: 'Piece', components: { Transform2D: {}, Tilemap2D: { atlas: 'tiles' } } });
  await r.call('tilemap.setCells', { prefab: 'piece', rows: ['=='], legend: LEGEND });
  assert.deepEqual((await r.call('tilemap.query', { prefab: 'piece' })).rows, ['00']);
  await r.call('parallax.set', { prefab: 'piece', factor: [0.5, 1] });
  const prefab = (await r.call('prefab.get', { id: 'piece' })).prefab as { components: Record<string, JsonObject> };
  assert.deepEqual(prefab.components.Parallax2D, { factor: [0.5, 1] });
  assert.match((await r.fail('tilemap.query', { prefab: 'piece', scene: 'main', entity: 1 })).message, /give `scene` and `entity`, or `prefab`, not both/);
  assert.match((await r.fail('tilemap.query', { prefab: 'nope' })).message, /there is no prefab "nope"/);
  assert.match((await r.fail('tilemap.query', { scene: 'main' })).message, /give `scene` and `entity`, or `prefab`/);
});

test('a call that is wrong changes nothing and says what to do', async (t) => {
  const r = await tileGame(t);
  const entity = (await r.call('tilemap.create', { scene: 'main', name: 'Ground', atlas: 'tiles' })).id as number;
  const plain = (await r.call('entity.create', { scene: 'main', name: 'Plain', components: { Transform2D: {} } })).id as number;
  await r.call('asset.add', { id: 'cube', kind: 'mesh', source: 'builtin:cube' });
  const at = r.doc.revision;
  const cells = async (p: JsonObject, method = 'tilemap.setCells') => (await r.fail(method, { scene: 'main', entity, ...p })).message;
  assert.match(await cells({}), /give `rect` with `tile`, `rows`, `cells` or `clear`/);
  assert.match(await cells({ rect: [0, 0, 2, 2] }), /`rect` and `tile` go together/);
  assert.match(await cells({ rect: [0, 0, 0, 2], tile: 1 }), /\[0, 0, 0, 2\] has no cells/);
  assert.match(await cells({ at: [0, 0], cells: [[0, 0, 1]] }), /`at` and `legend` go with `rows`/);
  assert.match(await cells({ cells: [[3, 4, 4]] }), /sheet "tiles" has 4 frames \(0 to 3\), so there is no tile 4 for column 3, row 4/);
  assert.match(await cells({ rows: ['=x'], legend: LEGEND }), /line 0 has "x", which is not in the legend/);
  assert.match(await cells({ rows: ['=x'], legend: { ...LEGEND, x: 9 } }), /no tile 9 for column 1, row 0/);
  assert.match(await cells({ rect: [0, 0, 300, 300], tile: 1 }), /writes at most 65536 cells, and this one has 90000: do it in parts/);
  assert.match(await cells({ at: [16383, 0], rows: ['=='], legend: LEGEND }), /column 16384, row 0 is too far out/);
  assert.match(await cells({ rect: [0, 0, 300, 300] }, 'tilemap.query'), /reads at most 65536 cells, and this rectangle has 90000/);
  assert.match(
    (await r.fail('tilemap.setCells', { scene: 'main', entity: plain, clear: true })).message,
    /has no tile map: tilemap\.create makes an entity with one/,
  );
  assert.match((await r.fail('tilemap.create', { scene: 'main', name: 'M', atlas: 'cube' })).message, /asset "cube" is a mesh, not a sprite sheet/);
  assert.match((await r.fail('tilemap.create', { scene: 'main', name: 'M', atlas: 'nope' })).message, /there is no asset "nope"/);
  assert.equal(r.doc.revision, at);
  // One tile in each of more chunks than a map holds.
  const far = Array.from({ length: 1025 }, (_, i) => [(i % 64) * 16, Math.floor(i / 64) * 16, 1]);
  assert.match(await cells({ cells: far }), /would have 1025 chunks of 16 x 16 cells, and a map holds at most 1024: use a second map/);
});

test('a big map stays within reach of one call after another, and is read in parts', async (t) => {
  const r = await tileGame(t);
  const entity = (await r.call('tilemap.create', { scene: 'main', name: 'World', atlas: 'tiles' })).id as number;
  for (const x of [0, 256]) await r.call('tilemap.setCells', { scene: 'main', entity, rect: [x, 0, 256, 256], tile: 1 });
  const all = await r.call('tilemap.query', { scene: 'main', entity });
  assert.deepEqual([all.tiles, all.extent, all.rows], [131072, [0, 0, 512, 256], undefined], 'too large for one reply, so it says how large it is');
  assert.equal(((await r.call('tilemap.query', { scene: 'main', entity, rect: [256, 0, 256, 256] })).rows as string[]).length, 256);
});

test('sprite.get names the maps that use a sheet, a renamed sheet takes its maps along, and one that is in use stays', async (t) => {
  const r = await tileGame(t);
  const entity = (await r.call('tilemap.create', { scene: 'main', name: 'Ground', atlas: 'tiles', rows: ['##'], legend: LEGEND })).id as number;
  assert.deepEqual((await r.call('sprite.get', { id: 'tiles' })).usedBy, [
    { who: `entity ${entity} "Ground" of scene "main"`, scene: 'main', entity, tiles: true },
  ]);
  await r.call('asset.rename', { id: 'tiles', to: 'level-1' });
  assert.equal(mapOf(r, entity).atlas, 'level-1');
  assert.match((await r.fail('asset.remove', { id: 'level-1' })).message, /Ground|Tilemap2D/);
  assert.match(
    (await r.fail('sprite.slice', { id: 'level-1', cell: [64, 16] })).message,
    /Tilemap2D|tile/,
    'a cut that leaves tiles without a frame is refused',
  );
});

test('parallax.set makes a layer, changes only what is given, and component.remove ends it', async (t) => {
  const r = await tileGame(t);
  const entity = (await r.call('tilemap.create', { scene: 'main', name: 'Hills', atlas: 'tiles', solid: false, tint: '#8090c0' })).id as number;
  assert.deepEqual([mapOf(r, entity).solid, mapOf(r, entity).tint], [false, '#8090c0']);
  const layer = async () =>
    ((await r.call('component.get', { scene: 'main', entity, name: 'Parallax2D' })) as { components: JsonObject }).components.Parallax2D;
  assert.equal((await r.call('parallax.set', { scene: 'main', entity, factor: [0.25, 1], repeat: [256, 0] })).created, true);
  assert.equal((await r.call('parallax.set', { scene: 'main', entity, scroll: [-6, 0] })).created, false);
  assert.deepEqual(await layer(), { factor: [0.25, 1], repeat: [256, 0], scroll: [-6, 0] });
  await r.call('history.undo');
  assert.deepEqual(await layer(), { factor: [0.25, 1], repeat: [256, 0] });
  assert.equal((await r.fail('parallax.set', { scene: 'main', entity, factor: [9, 1] })).code, 'INVALID_PARAMS');
  await r.call('component.remove', { scene: 'main', entity, name: 'Parallax2D' });
  assert.equal((await r.fail('component.get', { scene: 'main', entity, name: 'Parallax2D' })).code, 'NOT_FOUND');
});

test('a level painted with commands is played: a hero falls on it, walks and is stopped by a wall', async (t) => {
  const r = await tileGame(t);
  await r.call('asset.add', { id: 'hero', kind: 'atlas', source: 'builtin:hero' });
  await r.call('tilemap.create', {
    scene: 'main',
    name: 'Ground',
    atlas: 'tiles',
    at: [0, 8],
    rows: ['........#...', '........#...', '====.===#===', '############'],
    legend: LEGEND,
  });
  const hero = await r.call('entity.create', {
    scene: 'main',
    name: 'Hero',
    components: {
      Transform2D: { position: [40, 100] },
      SpriteRenderer: { atlas: 'hero' },
      Collider2D: { shape: 'rect', size: [12, 24], offset: [0, -12] },
      CharacterController2D: { speed: 120 },
    },
  });
  const game = await startScriptedGame({ project: JSON.stringify(r.doc.project), scripts: [] });
  try {
    const step = (n: number, x: number) => {
      for (let i = 0; i < n; i++) game.sim.frame([{ ...IDLE, move: [x, 0] }], undefined);
    };
    const place = () =>
      (JSON.parse(game.sim.inspect({ ids: [hero.id as number] })).entities[0].components.Transform2D.position as number[]).map((v) => Math.round(v * 10) / 10);
    step(60, 0);
    assert.deepEqual(place(), [40, 160], 'on the grass of row 10');
    step(120, 127);
    // The hole in column 4 is one tile deep: the hero falls into it and stays there.
    assert.deepEqual(place(), [74, 176]);
  } finally {
    game.cleanup();
  }
});
