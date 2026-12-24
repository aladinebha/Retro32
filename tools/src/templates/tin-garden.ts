/** Tin Garden: a platformer. A robot that is a watering can brings a dry garden back to life, flower by flower. */

import { chance } from './art.ts';
import type { Json, Kit, Template } from './kit.ts';
import * as art from './tin-garden-art.ts';

const { TILE, FRESHER, WIDE, HIGH } = art;

/*
 * The levels. A letter is a tile of 16 by 16 pixels:
 *
 *   #  ground        =  a pipe      B  bricks       ^  thorns     .  air
 *   f  a flower      b  a beetle    m  a mushroom   o  a fountain
 *   S  the robot     X  the gate    1 2 3  where words are written
 *
 * The robot jumps three tiles high and four wide; a mushroom throws it seven tiles high. The edges of the ground, the plants on it and the dark
 * in the gaps are put there by `level`. A level is as many pieces beside each other as somebody likes to write; each has 15 rows.
 */
const GARDEN = beside(
  // To walk, to water a flower, and a step to jump on.
  `
  ......................
  ......................
  ......................
  ......................
  ......................
  ......................
  ......................
  ......................
  ......................
  .................f....
  ...............#####..
  ...S.....f.....#####..
  ######################
  ######################
  ######################`,
  // Two gaps, a pipe that can be reached from the ground, and the first beetle.
  `
  ..........................
  ..........................
  ..........................
  ..........................
  ..........................
  ..........................
  ..........................
  .....1....................
  .............f............
  ...........=====..........
  ..........................
  ......................b.f.
  #####...#########..#######
  #####...#########..#######
  #####...#########..#######`,
  // Thorns, and a wall that is too high without the mushroom. Whoever flies to the left finds one more flower.
  `
  ........................
  ........................
  ........................
  ........................
  .....f..........f.......
  ....====......######....
  ..............######....
  ..............######....
  .....2........######....
  ..............######.f..
  ....^^........#########.
  ..######..m...#########.
  ########################
  ########################
  ########################`,
  // A fountain, and a wide gap with pipes over it. The one at the bottom is not on the way.
  `
  ..........................
  ..........................
  ..........................
  ..........................
  ..........................
  ..........................
  ..........................
  .................f........
  ................====......
  ..........................
  ...........===............
  ..o....b........f.........
  ##########......==..######
  ##########..........######
  ##########..........######`,
  // Towers with thorns between them.
  `
  .......................
  .......................
  .......................
  .......................
  .......................
  .......................
  .......................
  ...........f...........
  ...........BB..........
  ......BB...BB...BB.....
  ......BB...BB...BB.....
  .b....BB^^^BB^^^BB..b..
  #######################
  #######################
  #######################`,
  // The last gap, and the gate.
  `
  ........................
  ........................
  ........................
  ........................
  ........................
  ........................
  ........................
  ........................
  ........................
  .........f..............
  .......#####............
  ..f....#####...f...X....
  ####...#################
  ####...#################
  ####...#################`,
);

const GLASSHOUSE = beside(
  `
  ......................
  ......................
  ......................
  ......................
  ......................
  ......................
  ......................
  ......................
  ..............f.......
  ............=====.....
  ......................
  ...S..............b.f.
  ##########...#########
  ##########...#########
  ##########...#########`,
  // Up along the bricks, with a beetle on each step.
  `
  ........................
  ........................
  ........................
  ........................
  ................f.......
  ..............BBBBB.....
  ..............BBBBB.....
  .............b.BBBB.....
  ...........BBBBBBBB.....
  .........b.BBBBBBBB.....
  .......BBBBBBBBBBBB.....
  .......BBBBBBBBBBBB^^^^.
  ########################
  ########################
  ########################`,
  // From mushroom to mushroom.
  `
  ............................
  ............................
  ............................
  .............f..............
  ...........====.............
  ............................
  .......................f....
  ......................====..
  ............................
  ............................
  .......m....................
  ..o....#............m.......
  #########....##....###...###
  #########....##....###...###
  #########....##....###...###`,
  // Pipes over thorns.
  `
  ..........................
  ..........................
  ..........................
  ..........................
  ..........................
  ..........................
  ............f.............
  ...........===.....f......
  ..................===.....
  ....====..................
  ..........................
  .b.^^^^^^^^^^^^^^^^^^^..f.
  ##########################
  ##########################
  ##########################`,
  // A last climb.
  `
  ...........................
  ...........................
  ...........................
  ...........................
  ..............f..b.........
  ............######.........
  ............######.........
  ............######.........
  ............######.........
  ............######.........
  ............######.........
  ..o.....m...######.f...X...
  #####...###################
  #####...###################
  #####...###################`,
);

/** Pieces of a level next to each other. */
function beside(...pieces: string[]): string[] {
  const cut = pieces.map((piece) => {
    const rows = piece
      .trim()
      .split('\n')
      .map((row) => row.trim());
    const wide = Math.min(...rows.map((r) => r.length));
    return rows.map((r) => r.slice(0, wide));
  });
  return (cut[0] ?? []).map((_, r) => cut.map((piece) => piece[r] ?? '').join(''));
}

const THINGS = ['f', 'b', 'm', 'o'];
/** What a map can be written with: one letter for each number of a tile. */
const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';

/** The two maps of a level, as rows of letters: the tiles, and the signs of what is put into it. Also where the robot, the gate and the words are. */
function level(name: string, rows: readonly string[], fresh = false) {
  const [wide, high] = [rows[0]?.length ?? 0, rows.length];
  const at = (c: number, r: number): string => rows[r]?.[Math.min(Math.max(c, 0), wide - 1)] ?? (r < 0 ? '.' : '#');
  const tiles = rows.map(() => new Array<number>(wide).fill(-1));
  const put = (c: number, r: number, tile: number): void => {
    const row = tiles[r];
    if (row) row[c] = fresh && tile < 32 && tile % 16 < FRESHER ? tile + FRESHER : tile;
  };
  const dice = chance(name);
  for (let r = 0; r < high; r++)
    for (let c = 0; c < wide; c++) {
      const [here, left, right, above] = [at(c, r), at(c - 1, r), at(c + 1, r), at(c, r - 1)];
      const ends = (one: string): number => (left === one ? (right === one ? 1 : 2) : right === one ? 0 : 3);
      if (here === '#') put(c, r, (above === '#' ? TILE.earthLeft : TILE.left) + ends('#'));
      if (here === '=') put(c, r, TILE.pipeLeft + ends('='));
      if (here === 'B') put(c, r, dice() < 0.5 ? TILE.brick : TILE.brickToo);
      if (here === '^') put(c, r, TILE.thorns);
      if (here !== '.' && !THINGS.includes(here)) continue;
      // Plants on free ground, a bush where there is room for one, and vines under pipes.
      if (at(c, r + 1) === '#' && (tiles[r]?.[c] ?? -1) < 0 && here === '.') {
        const one = dice();
        if (one < 0.1 && at(c + 1, r) === '.' && at(c + 1, r + 1) === '#') {
          put(c, r, TILE.bushLeft);
          put(c + 1, r, TILE.bushRight);
        } else if (one < 0.5) put(c, r, [TILE.tuft, TILE.grass, TILE.grass, TILE.daisy, TILE.reed, TILE.fern][Math.floor(dice() * 6)] as number);
      }
      if (above === '=' && dice() < 0.3) put(c, r, TILE.vine);
    }
  // A gap is dark from the row under its lower edge on.
  const top = (c: number): number => rows.findIndex((_, r) => at(c, r) === '#' && at(c, high - 1) === '#');
  for (let c = 0; c < wide; c++) {
    if (at(c, high - 1) === '#') continue;
    let [a, b] = [c, c];
    while (at(a, high - 1) !== '#') a--;
    while (at(b, high - 1) !== '#') b++;
    const from = Math.max(top(a), top(b)) + 1;
    for (let r = from; r < high; r++) put(c, r, r === from ? TILE.holeTop : TILE.hole);
  }
  const places = new Map<string, [number, number]>();
  for (const [r, row] of rows.entries())
    for (const [c, letter] of [...row].entries()) if (/[SX\d]/.test(letter)) places.set(letter, [c * 16 + 8, (r + 1) * 16]);
  return {
    size: [wide * 16, high * 16] as [number, number],
    ground: tiles.map((row) => row.map((t) => (t < 0 ? '.' : LETTERS[t])).join('')),
    things: rows.map((row) => [...row].map((letter) => (THINGS.includes(letter) ? letter : '.')).join('')),
    place: (letter: string): [number, number] => places.get(letter) ?? [0, 0],
  };
}

/** What the test of the whole game looks at on the way: as soon as the robot has come to a column of a scene, this has to be so. */
const MOMENTS: readonly (readonly [scene: string, column: number, name: string, assert: Json[]])[] = [
  [
    'main',
    12,
    'the first flower is open, and the title is gone',
    [
      { var: 'flowers', equals: 1 },
      { entity: { name: 'Title' }, component: 'Text2D', path: '/visible', equals: false },
    ],
  ],
  [
    'main',
    50,
    'the robot jumped on the first beetle',
    [
      { count: { tag: 'beetle' }, equals: 3 },
      { var: 'hearts', equals: 3 },
    ],
  ],
  [
    'main',
    63,
    'a mushroom threw it onto the wall that is too high for it',
    [
      { entity: { name: 'Robot' }, component: 'Transform2D', path: '/position/1', lt: 100 },
      { var: 'flowers', gte: 5 },
    ],
  ],
  ['main', 76, 'the fountain runs, and the robot would come back to it', [{ var: 'backX', equals: 1192 }]],
  ['main', 138, 'enough flowers are open, so the gate is, too', [{ var: 'flowers', equals: 13 }]],
  [
    'glasshouse',
    8,
    'the second garden is dry, and the flowers of the first one are not forgotten',
    [
      { var: 'flowers', equals: 0 },
      { var: 'allFlowers', equals: 13 },
      { var: 'hearts', equals: 3 },
    ],
  ],
  ['glasshouse', 100, 'it came over the thorns without being hurt', [{ var: 'hearts', equals: 3 }]],
];

const LEGEND = Object.fromEntries([...LETTERS].slice(0, TILE.hole + 1).map((letter, n) => [letter, n]));

export const tinGarden: Template = {
  id: 'tin-garden',
  name: 'Tin Garden',
  kind: '2d',
  runs: [
    {
      name: 'both-gardens',
      says: 'The robot waters every flower of both gardens, jumps on the beetles in its way, is never hurt, and goes through both gates.',
      play(p) {
        p.play({}, 60);
        const moments = [...MOMENTS];
        while (p.vars().scene !== 'end' && p.steps < 7000) {
          const [x = 0, jump = 0] = (p.vars().bot ?? []) as number[];
          p.play({ ...(x === 0 ? {} : { move: [x * 127, 0] }), ...(jump === 0 ? {} : { buttons: ['jump'] }) });
          const [scene, column, name, assert] = moments[0] ?? [];
          const at = p.look('Robot')?.Transform2D?.position as [number, number];
          if (scene === p.vars().scene && at[0] >= (column ?? 0) * 16) {
            p.check(name ?? '', assert ?? []);
            moments.shift();
          }
        }
        p.play({}, 240);
      },
      ends: [
        { status: 'scene', equals: 'end' },
        { var: 'allFlowers', equals: 23 },
        { var: 'allOf', equals: 23 },
        { var: 'falls', equals: 0 },
        { entity: { name: 'Again' }, component: 'Text2D', path: '/visible', equals: true },
      ],
    },
  ],
  async build(kit: Kit) {
    await kit.call('project.update', {
      settings: {
        simulation: { seed: 11 },
        render2d: { virtualWidth: WIDE, virtualHeight: HIGH, displayAspect: 'square', scaling: 'fit' },
        input: { actions: { attack: null } },
      },
    });
    await kit.variables({
      started: 'bool',
      state: 'text',
      next: 'text',
      hearts: 'int',
      most: 'int',
      flowers: 'int',
      of: 'int',
      allFlowers: 'int',
      allOf: 'int',
      falls: 'int',
      gate: 'text',
      thrown: 'bool',
      backX: 'number',
      backY: 'number',
      seconds: 'number',
      clock: 'text',
      shake: 'number',
    });

    // -- pictures
    await kit.sheet('robot', art.robotPicture(), {
      cell: [32, 32],
      pivot: [15, 32],
      clips: {
        wait: { frames: [0, 0, 0, 1, 1, 0, 0, 3, 1, 2], fps: 5 },
        walk: { frames: [4, 5, 6, 7, 8, 9], fps: 14 },
        up: { frames: [10] },
        down: { frames: [11] },
        land: { frames: [12] },
        water: { frames: [13] },
        hurt: { frames: [14] },
        glad: { frames: [15] },
      },
    });
    const solid = Array.from({ length: 16 }, (_, i) => i);
    await kit.sheet('garden', art.gardenPicture(), {
      cell: [16, 16],
      pivot: 'top-left',
      solid: [
        { frames: [...solid, TILE.brick, TILE.brickToo], bounds: [0, 0, 16, 16] },
        { frames: [TILE.pipeLeft, TILE.pipe, TILE.pipeRight, TILE.pipeAlone], bounds: [0, 0, 16, 9] },
      ],
    });
    await kit.sheet('things', art.thingsPicture(), { cell: [16, 16], pivot: 'top-left' });
    const colour = (name: string, first: number) => ({
      // What a clip leads to has to be there before it.
      [`blooms-${name}`]: { frames: [first + 4, first + 4, first + 5, first + 5], fps: 3 },
      [`opens-${name}`]: { frames: [first + 2, first + 3], fps: 10, loop: false, next: `blooms-${name}` },
    });
    await kit.sheet('flower', art.flowerPicture(), {
      cell: [24, 32],
      pivot: 'bottom-center',
      clips: { dry: { frames: [0, 0, 0, 1], fps: 2 }, ...colour('rose', 0), ...colour('sun', 6), ...colour('sky', 12) },
    });
    await kit.sheet('beetle', art.beetlePicture(), {
      cell: [24, 18],
      pivot: 'bottom-center',
      clips: { walks: { frames: [0, 1, 2, 3], fps: 9 }, flat: { frames: [4, 4], fps: 2, loop: false } },
    });
    await kit.sheet('mushroom', art.mushroomPicture(), {
      cell: [30, 24],
      pivot: 'bottom-center',
      clips: { stands: { frames: [0] }, throws: { frames: [1, 2, 3, 3, 4], fps: 16, loop: false, next: 'stands' } },
    });
    await kit.sheet('fountain', art.fountainPicture(), {
      cell: [40, 47],
      pivot: 'bottom-center',
      clips: { dry: { frames: [0] }, runs: { frames: [1, 2, 3, 4], fps: 9 } },
    });
    await kit.sheet('gate', art.gatePicture(), {
      cell: [56, 60],
      pivot: 'bottom-center',
      clips: { shut: { frames: [0] }, opens: { frames: [1, 2, 3], fps: 6, loop: false } },
    });
    await kit.sheet('bits', art.bitsPicture(), {
      cell: [16, 16],
      pivot: 'center',
      clips: { drops: { frames: [2, 3, 4, 5], fps: 12, loop: false }, dust: { frames: [6, 7, 8, 9], fps: 14, loop: false } },
    });
    await kit.sheet('sky', art.skyPicture(), { cell: [64, HIGH], pivot: 'top-left' });
    await kit.sheet('clouds', art.cloudsPicture(), { cell: [WIDE, 96], pivot: 'top-left' });
    await kit.sheet('hills', art.hillsPicture(), { cell: [WIDE, 120], pivot: 'top-left' });
    await kit.sheet('trees', art.treesPicture(), { cell: [WIDE, 176], pivot: 'top-left' });
    await kit.sheet('glass', art.glassPicture(), { cell: [WIDE, HIGH], pivot: 'top-left' });
    await kit.sheet('palms', art.palmsPicture(), { cell: [WIDE, 160], pivot: 'top-left' });
    await kit.call('asset.add', { id: 'letters', kind: 'atlas', source: 'builtin:letters' });
    await kit.scripts();

    // -- what the signs in a level stand for. Whoever changes one of these changes it everywhere.
    await kit.prefab('flower', 'Flower', {
      Transform2D: {},
      SpriteRenderer: { atlas: 'flower', layer: 1 },
      SpriteAnimator: { clip: 'dry' },
      Collider2D: { shape: 'rect', size: [14, 24], offset: [0, -12], trigger: true },
      Script: { script: 'flower-script' },
      Tags: ['flower'],
    });
    await kit.prefab('beetle', 'Beetle', {
      Transform2D: {},
      SpriteRenderer: { atlas: 'beetle', layer: 2 },
      SpriteAnimator: { clip: 'walks' },
      Collider2D: { shape: 'rect', size: [16, 12], offset: [0, -6], trigger: true },
      Script: { script: 'beetle-script', props: { speed: 26 } },
      Tags: ['beetle'],
    });
    await kit.prefab('mushroom', 'Mushroom', {
      Transform2D: {},
      SpriteRenderer: { atlas: 'mushroom', layer: 1 },
      SpriteAnimator: { clip: 'stands' },
      Collider2D: { shape: 'rect', size: [24, 10], offset: [0, -10], trigger: true },
      Script: { script: 'mushroom-script', props: { power: 470 } },
      Tags: ['mushroom'],
    });
    await kit.prefab('fountain', 'Fountain', {
      Transform2D: {},
      SpriteRenderer: { atlas: 'fountain', layer: 1 },
      SpriteAnimator: { clip: 'dry' },
      Collider2D: { shape: 'rect', size: [26, 40], offset: [0, -20], trigger: true },
      Script: { script: 'fountain-script' },
      Tags: ['fountain'],
    });
    await kit.prefab('ripple', 'Ripple', { Transform2D: {}, Script: { script: 'ripple-script', props: { reach: 7, speed: 16, plants: 0.4 } } });
    const once = (atlas: string, clip: string, pivot: [number, number]): Json => ({
      Transform2D: {},
      SpriteRenderer: { atlas, layer: 4, pivot },
      SpriteAnimator: { clip },
      Script: { script: 'once-script' },
    });
    await kit.prefab('flat-beetle', 'Flat beetle', once('beetle', 'flat', [12, 18]));
    await kit.prefab('drops', 'Drops', once('bits', 'drops', [8, 8]));
    await kit.prefab('dust', 'Dust', once('bits', 'dust', [8, 16]));

    // -- the scenes
    await garden(kit, level('garden', GARDEN), { first: true, needs: 9, next: 'glasshouse', evening: false });
    const at = GARDEN_WORDS;
    const signs = level('garden', GARDEN);
    for (const [i, words] of at.entries()) await kit.text(`Words ${i + 1}`, signs.place(String(i + 1)), words, { align: 'center', space: 'world', layer: 3 });
    await kit.text('Title', [WIDE / 2, 50], 'TIN GARDEN', { align: 'center', valign: 'middle', tint: '#d9fff0' }, 4, ['title']);
    await kit.text('How to play', [WIDE / 2, 76], 'Water the flowers to bring the garden back', { align: 'center' }, 1, ['title']);
    await kit.text('Keys', [WIDE / 2, 90], 'Walk: arrows or stick   Jump: space or A', { align: 'center', tint: '#ffe58a' }, 1, ['title']);

    await kit.call('scene.create', { id: 'glasshouse', name: 'Glasshouse' });
    kit.scene = 'glasshouse';
    await garden(kit, level('glasshouse', GLASSHOUSE), { first: false, needs: 8, next: 'end', evening: true });

    await kit.call('scene.create', { id: 'end', name: 'The end' });
    kit.scene = 'end';
    await ending(kit);

    await kit.sounds(['jump', 'land', 'hit', 'hurt', 'lose', 'magic', 'splash', 'door', 'adventure', 'calm', 'power-up', 'mystery'], {
      main: { music: 'adventure' },
      glasshouse: { music: 'mystery', echo: { seconds: 1.6, amount: 0.3 } },
      end: { music: 'calm' },
    });
  },
};

const GARDEN_WORDS = ['Hold the button to jump higher', 'Mushrooms throw you up'];

type Level = ReturnType<typeof level>;

/** A picture far away that repeats to the left and to the right, twice: dry, and in front of it with water. How much of that is seen, a script says. */
async function twice(
  kit: Kit,
  name: string,
  atlas: string,
  frames: [number | undefined, number],
  y: number,
  factor: number,
  layer: number,
  wide = WIDE,
): Promise<void> {
  const [dry, fresh] = frames;
  const parts = { Transform2D: { position: [0, y] }, Parallax2D: { factor: [factor, factor / 2], repeat: [wide, 0] } };
  if (dry !== undefined) await kit.entity(`${name}, dry`, { ...parts, SpriteRenderer: { atlas, frame: dry, layer } });
  await kit.entity(`${name}, fresh`, {
    ...parts,
    SpriteRenderer: { atlas, frame: fresh, layer: layer + 1, tint: '#ffffff00' },
    Script: { script: 'fresh-script', props: { slow: 1 } },
  });
}

async function curtain(kit: Kit): Promise<void> {
  await kit.entity('Curtain', {
    Transform2D: { position: [WIDE / 2, HIGH / 2], scale: [WIDE / 16, HIGH / 16] },
    SpriteRenderer: { atlas: 'bits', frame: 15, space: 'screen', layer: 200, tint: '#1b143000' },
  });
}

async function garden(kit: Kit, it: Level, { first, needs, next, evening }: { first: boolean; needs: number; next: string; evening: boolean }): Promise<void> {
  const { scene } = kit;
  // The first scene of a project has a camera, the others get one.
  if (scene !== 'main') await kit.entity('Camera', { Transform2D: {}, Camera2D: {} });
  const camera = await kit.idOf('Camera');
  await kit.call('component.set', { scene, entity: camera, name: 'Transform2D', value: { position: [WIDE / 2, HIGH / 2] } });
  await kit.call('component.set', { scene, entity: camera, name: 'Camera2D', value: { bounds: [0, 0, ...it.size] } });
  await kit.call('component.set', { scene, entity: camera, name: 'Script', value: { script: 'camera-script', props: { ahead: 28, shake: 4 } } });
  await kit.entity('Game', { Transform2D: {}, Script: { script: 'game-script', props: { first } } });
  await kit.entity('Robot', {
    Transform2D: { position: it.place('S') },
    SpriteRenderer: { atlas: 'robot', layer: 3 },
    SpriteAnimator: { clip: 'wait' },
    Collider2D: { shape: 'rect', size: [12, 20], offset: [0, -10] },
    CharacterController2D: { speed: 115, acceleration: 900, jumpSpeed: 330, gravity: 950, maxFallSpeed: 380, coyoteTime: 0.09 },
    Script: { script: 'robot-script', props: { hearts: 3, safe: 1.5, thorns: TILE.thorns, floor: it.size[1] + 34 } },
    Tags: ['robot'],
  });
  await kit.call('tilemap.create', { scene, name: 'Garden', atlas: 'garden', at: [0, 0], rows: it.ground, legend: LEGEND });
  await kit.call('tilemap.create', { scene, name: 'Things', atlas: 'things', at: [0, 0], rows: it.things, legend: { f: 0, b: 1, m: 2, o: 3 } });
  const things = await kit.idOf('Things');
  await kit.call('component.set', { scene, entity: things, name: 'Tilemap2D', value: { solid: false, layer: 5 } });
  const [columns, rows] = it.size.map((s) => s / 16);
  await kit.call('component.set', { scene, entity: things, name: 'Script', value: { script: 'things-script', props: { columns, rows } } });
  const [x, y] = it.place('X');
  await kit.entity('Gate', {
    Transform2D: { position: [x, y] },
    SpriteRenderer: { atlas: 'gate', layer: 1 },
    SpriteAnimator: { clip: 'shut' },
    Collider2D: { shape: 'rect', size: [24, 40], offset: [0, -20], trigger: true },
    Script: { script: 'gate-script', props: { needs, next } },
  });
  await kit.text('Gate words', [x, y - 74], '{gate}', { align: 'center', space: 'world', layer: 4, tint: '#ffe58a' });

  // Far things first: they move the least when the camera moves.
  await twice(kit, 'Sky', 'sky', evening ? [2, 3] : [0, 1], 0, 0, -100, 64);
  if (evening) {
    await twice(kit, 'Glass', 'glass', [0, 1], 0, 0.25, -80);
    await twice(kit, 'Palms', 'palms', [0, 1], 84, 0.5, -60);
    await kit.call('component.set', { scene, entity: await kit.idOf('Garden'), name: 'Tilemap2D', value: { tint: '#e2d6f2' } });
  } else {
    await twice(kit, 'Clouds', 'clouds', [undefined, 0], 6, 0.0625, -90);
    await twice(kit, 'Hills', 'hills', [0, 1], 62, 0.125, -80);
    await twice(kit, 'Trees', 'trees', [0, 1], 74, 0.4, -60);
  }

  // -- what is written on the screen
  for (let i = 0; i < 5; i++)
    await kit.entity(`Heart ${i + 1}`, {
      Transform2D: { position: [16 + i * 13, 16] },
      SpriteRenderer: { atlas: 'bits', space: 'screen', layer: 100, visible: false },
      Tags: ['heart'],
    });
  await kit.entity('Flower sign', { Transform2D: { position: [WIDE - 16, 16] }, SpriteRenderer: { atlas: 'bits', frame: 14, space: 'screen', layer: 100 } });
  await kit.text('Flowers', [WIDE - 28, 10], '{flowers}/{of}', { align: 'right' });
  await curtain(kit);
}

/** The last scene: the same garden, and everything in it is in flower. */
async function ending(kit: Kit): Promise<void> {
  const { scene } = kit;
  await kit.entity('Camera', { Transform2D: { position: [WIDE / 2, HIGH / 2] }, Camera2D: {} });
  await kit.entity('Ending', { Transform2D: {}, Script: { script: 'ending-script' } });
  const rows = [...new Array<string>(11).fill('.'.repeat(20)), ...new Array<string>(3).fill('#'.repeat(20))];
  await kit.call('tilemap.create', { scene, name: 'Garden', atlas: 'garden', at: [0, 0], rows: level('end', rows, true).ground, legend: LEGEND });
  const far = async (name: string, atlas: string, frame: number, y: number, layer: number): Promise<void> => {
    await kit.entity(name, {
      Transform2D: { position: [0, y] },
      SpriteRenderer: { atlas, frame, layer },
      ...(atlas === 'sky' ? { Parallax2D: { factor: [0, 0], repeat: [64, 0] } } : {}),
    });
  };
  await far('Sky', 'sky', 1, 0, -100);
  await far('Clouds', 'clouds', 0, 6, -90);
  await far('Hills', 'hills', 1, 60, -80);
  await far('Trees', 'trees', 1, 72, -60);
  for (const [i, x] of [22, 48, 78, 104, 128, 196, 222, 250, 276, 302].entries())
    await kit.entity(`Flower ${i + 1}`, {
      Transform2D: { position: [x, 176] },
      SpriteRenderer: { atlas: 'flower', layer: 1 },
      SpriteAnimator: { clip: `blooms-${['rose', 'sun', 'sky'][i % 3]}` },
    });
  await kit.entity('Robot', {
    Transform2D: { position: [162, 176] },
    SpriteRenderer: { atlas: 'robot', layer: 3 },
    SpriteAnimator: { clip: 'wait' },
    Collider2D: { shape: 'rect', size: [12, 20], offset: [0, -10] },
    CharacterController2D: { speed: 0, jumpSpeed: 200, gravity: 950 },
  });
  await kit.text('The end', [WIDE / 2, 40], 'THE GARDEN IS AWAKE', { align: 'center', valign: 'middle', tint: '#ffffff', visible: false }, 2, ['words']);
  await kit.text('All flowers', [WIDE / 2, 62], '{allFlowers} of {allOf} flowers', { align: 'center', visible: false }, 1, ['words']);
  await kit.text('Time', [WIDE / 2, 76], 'in {clock}', { align: 'center', visible: false }, 1, ['words']);
  await kit.text('Again', [WIDE / 2, 96], 'Press jump to play again', { align: 'center', tint: '#ffe58a', visible: false }, 1, ['words']);
  await curtain(kit);
}
