/** Moon Under the Hill: an adventure that is seen from above. A mouse with a needle gets the moon back from the king of the slimes. */

import { chance } from './art.ts';
import type { Film, Json, Kit, Template } from './kit.ts';
import * as art from './moon-under-the-hill-art.ts';
import type { Player } from './player.ts';

const [WIDE, HIGH] = [256, 224];
const { ISLAND, CAVE, BITS } = art;

/*
 * The island. A letter is a tile of 16 by 16 pixels:
 *
 *   .  grass     ,  path      ~  water    ^  the top of the hill   #  its side, two rows below its edge
 *   Tt a tree    b  a bush    o  a stone  u  a stump   *  flowers  =  planks to walk over water, and | the other way
 *   Yy a tree on the hill        X  where the moon fell in        D  the way into the hill
 *   s  a slime   k  the golden one    l  a lantern    w  a firefly
 *   M  the mouse    G  the toad    H  its house    N  the needle   C  the chest    1 2  signposts
 *
 * The edges of the path, the water and the hill are put there by `island`, and so are the crowns of the trees and what grows in the grass. Paths and
 * water are at least two tiles wide, because there are no pictures for less.
 */
const HILL_AND_SEA = `
~~~~~^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^~~~~~
~~~~~^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^~~~~~
~~~~^^^^Yy^^^^^^^^^^^X^^^^^^^^^^^Yy^^^^^~~~~
~~~~^^^^^^^^Yy^^^^^^^^^^^^^^^^Yy^^^^^^^^~~~~
~~~~^^Yy^^^^^^^^^####DD####^^^^^^^^Yy^^^~~~~
~~~~^^^^^^^^^^Yy^####DD####^^^Yy^^^^^^^^~~~~
~~~~^^^^Yy^^^^^^^..l.,,.l..^^^^^^^Yy^^^^~~~~
~~~~^^^^^^^^^^^^^....,,....^^^^^^^^^^^^^~~~~
~~~~#############....,,....#############~~~~
~~~~#############....,,2...#############~~~~
~~~..Tt......b.......,,......Tt......Tt..~~~
~~~......w...b...w...,,,,................~~~
~~...C.......b.......,,,,....*.......s....~~
~~...........b.........,,.o...............~~
~~oTtTtTtTtTtb.........,,...TtTtTtTtTtTtoo~~
~~...................,,,,...b..........*..~~
~~...~~~~~~~~~.....*.,,,,...b.............~~
~~..~~~~~~~~~~~......,,.....b......s......~~
~~..~~~~~~~~~~~......,,.....b........w....~~
~~..~~~~...~~~~......,,,,,,,b..o..........~~
~~..~~~~.N.====,,,,,,,,,,,,,b....k........~~
~~..~~~~...~~~~,,,,,,,,.....b.............~~
~~..~~~~~~~~~~~...1..,,.....b.............~~
~~..~~~~~~~~~~~......,,.....b..s......s...~~
~~...~~~~~~~~~..w..,,,,..*..b.......o.....~~
~~........*........,,,,.....b.............~~
~~~................,,.......TtTtTtTtTtTto~~~
~~~..Tt.....w......,,....................~~~
~~~................,,,,......w....*......~~~
~~~..........H...G.,,,,.l....Tt......Tt..~~~
~~~~.................,,.................~~~~
~~~~....*......*.....,,..Tt...*.........~~~~
~~~~~~...............M,...............~~~~~~
~~~~~~~~~............,,............~~~~~~~~~
~~~~~~~~~~~~~~~~~~~~~||~~~~~~~~~~~~~~~~~~~~~
~~~~~~~~~~~~~~~~~~~~~||~~~~~~~~~~~~~~~~~~~~~
~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~
~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~`;

/*
 * The cave:
 *
 *   #  rock. Where there is floor below it, one sees its side, two rows high     .  floor      _  slabs
 *   x  a crystal     ^  a spike of stone     $  coins     o  what slimes leave behind     D  the stone in front of the king     E  steps to the outside
 *   s  a slime       f  a bowl for fire      M  where the mouse comes in          K  the king
 */
const UNDER_THE_HILL = `
################################
################################
################################
################################
################################
#######__________________#######
#######_$$____________$$_#######
#######_$______________$_#######
#######____o_____________#######
#######__________________#######
#######________K_________#######
#######_____________o____#######
#######___o______________#######
#######_x______________x_#######
#######__________________#######
########________________########
###############__###############
###############DD###############
###############DD###############
###..........................###
###.f......................f.###
###........s........s........###
###......##..........##......###
###......##..........##......###
###..^.s.##..........##.s.x..###
###..........................###
###......##..........##......###
###......##..........##......###
###..x...##..........##...^..###
###..........................###
###.f..........M...........f.###
#####......................#####
###############EE###############
###############EE###############
################################
################################`;

/** What is said on the island and in the hill. It can be changed in the Story tab. */
const TALK = `# Each passage is what somebody says, or what stands on something. A thing plays the passage that its setting "says" names.
You should not be here.

== toad
[if quiet-nights is done] -> quiet
[if hill_open] -> under-way
[if key] -> has-key
[if needle] -> has-needle
[if asked] -> again
Toad: Ribbit! Is that you, little mouse?
Toad (sad): You did not see it? Then listen.
[cinematic the-moon-falls]
Toad (sad): Now it is in the hill, and nobody dares to go in.
- I will bring it back! -> brave
- What can a mouse do? -> small

== brave
Toad (glad): Ha! Spoken like a knight.
-> needle-tale

== small
Toad: A mouse fits where others do not. And you are not afraid of the dark.
-> needle-tale

== needle-tale
[set asked]
Toad: My grandmother left her needle on the small island in the pond. West of here, over the bridge.
Toad (glad): In your hand it is a sword!

== again
Toad: The needle is on the small island in the pond, west of here.

== has-needle
Toad (glad): It suits you!
Toad: The door in the hill is locked. A golden slime has swallowed the key.
Toad: I saw it in the meadow, behind the hedge in the east. A needle cuts a hedge, you know.
-> too-loud

== too-loud
Toad (sad): I used to sing at night. But with all the splashing out there, I cannot hear my own voice.
Toad: If only {slimes_wanted} slimes were gone! You have made puddles of {slimes}.

== has-key
Toad (glad): The key! Now go north, to the door in the hill.
Toad: And make some light in there. The moon is afraid of the dark.

== under-way
Toad: You have been in there? And you came out again!
-> too-loud

== quiet
Toad (glad): Listen! No plop, no splash. It is quiet, at last.
Toad (glad): When the moon is up there again, I will sing. For you, little mouse.
[if not key] -> has-needle
[if not hill_open] -> has-key

== crossing
West, the pond. East, the meadow. North, the hill.

== hill
THE HILL. Please knock.
Below it, somebody has written: "Nobody opens."

== locked
The door is locked. The lock looks like a slime.

== cold
The stone does not move. There is a moon on it, and it is as cold as the four bowls in this cave.

== needle
You have a needle!
The button swings it, when there is nobody to talk to.

== key
The key to the hill! It is a little sticky.

== more
There is a heart in the chest. Now you have one more!

== king
King Blub: MINE! Round and shiny and MINE!
King Blub: You want it? Then come and get it, crumb!

== moon
Moon: Oh! It was so dark in there.
Moon: Thank you, little mouse. Hold on tight, we are going up!
`;

/** What the toad tells. It is played in the middle of the talk, by the line `[cinematic the-moon-falls]`. */
export const THE_MOON_FALLS: Film = {
  id: 'the-moon-falls',
  name: 'The moon falls',
  seconds: 8,
  bars: 0.12,
  tracks: [
    {
      id: 'camera',
      type: 'camera',
      back: 0.6,
      shots: [
        {
          time: 0,
          name: 'The night before',
          keys: [
            { time: 0, centre: [336, 110], zoom: 1 },
            { time: 2.4, centre: [336, 46], zoom: 1 },
          ],
        },
        { time: 2.8, name: 'It falls in', shake: { strength: 4 }, keys: [{ time: 0, centre: [336, 46], zoom: 1 }] },
        {
          time: 3.3,
          name: 'The hole',
          keys: [
            { time: 0, centre: [336, 46], zoom: 1 },
            { time: 2, centre: [336, 60], zoom: 1.7 },
          ],
        },
        { time: 5.6, name: 'The toad', blend: 1, keys: [{ time: 0, centre: [300, 488], zoom: 1.6 }] },
      ],
    },
    {
      id: 'move',
      type: 'move',
      entity: 'Falling moon',
      interpolation: 'linear',
      keys: [
        { time: 1.2, position: [196, -90], rotation: 0 },
        { time: 2.8, position: [336, 36], rotation: 5 },
      ],
    },
    {
      id: 'show',
      type: 'show',
      entity: 'Falling moon',
      items: [
        { time: 0, visible: false },
        { time: 1.2, visible: true },
        { time: 2.8, visible: false },
      ],
    },
    {
      id: 'show-2',
      type: 'show',
      entity: 'Hole',
      items: [
        { time: 0, visible: false },
        { time: 2.8, visible: true },
      ],
    },
    {
      id: 'show-3',
      type: 'show',
      entity: 'Light in the hole',
      items: [
        { time: 0, visible: false },
        { time: 2.8, visible: true },
      ],
    },
    {
      id: 'text',
      type: 'text',
      entity: 'Subtitles',
      items: [
        { time: 0.8, seconds: 1.9, text: 'Last night the moon fell out of the sky.' },
        { time: 3.4, seconds: 2.1, text: 'It rolled into the hill, and it did not come out again.' },
        { time: 5.8, seconds: 2.1, text: 'Since then it is dark, and slimes come out of the ground.' },
      ],
    },
    {
      id: 'sound',
      type: 'sound',
      items: [
        { time: 1.2, sound: 'magic' },
        { time: 2.8, sound: 'break' },
      ],
    },
    {
      id: 'look',
      type: 'look',
      keys: [
        { time: 0, fade: 1, glow: 0, light: '#8494d8', clearColor: '#10142c' },
        { time: 0.8, fade: 0 },
        { time: 2.8, glow: 0 },
        { time: 2.9, glow: 3 },
        { time: 3.8, glow: 0 },
        { time: 7, light: '#8494d8' },
        { time: 8, light: '#ffffff' },
      ],
    },
  ],
};

type Rows = readonly string[];
const rowsOf = (text: string): Rows => text.trim().split('\n');

/** The letter at a place; beyond the edge it goes on as it was at the edge. */
const reader = (rows: Rows) => {
  const [wide, high] = [rows[0]?.length ?? 0, rows.length];
  const wrong = rows.findIndex((row) => row.length !== wide);
  if (wrong >= 0) throw new Error(`row ${wrong} has ${rows[wrong]?.length} letters and not ${wide}`);
  const at = (c: number, r: number): string => rows[Math.min(Math.max(r, 0), high - 1)]?.[Math.min(Math.max(c, 0), wide - 1)] ?? '.';
  const where = (letter: string): [number, number] => {
    const r = rows.findIndex((row) => row.includes(letter));
    if (r < 0) throw new Error(`there is no "${letter}" in the map`);
    return [(rows[r] as string).indexOf(letter) * 16 + 8, (r + 1) * 16];
  };
  return { wide, high, at, where };
};

/** Which of the thirteen tiles of a patch belongs here: that depends on which neighbours are of the same kind. */
function patch(same: (dc: number, dr: number) => boolean, where: string): number {
  const [n, s, w, e] = [same(0, -1), same(0, 1), same(-1, 0), same(1, 0)];
  if ((!n && !s) || (!w && !e)) throw new Error(`${where} is only one tile wide`);
  const name = `${n ? '' : 'n'}${s ? '' : 's'}${w ? '' : 'w'}${e ? '' : 'e'}`;
  if (name !== '') return art.EDGES.indexOf(name as (typeof art.EDGES)[number]);
  const corner = (
    [
      ['NW', -1, -1],
      ['NE', 1, -1],
      ['SW', -1, 1],
      ['SE', 1, 1],
    ] as const
  ).find(([, dc, dr]) => !same(dc, dr));
  return art.EDGES.indexOf(corner?.[0] ?? '');
}

/** The tiles of the island, and the crowns of its trees. */
function island(rows: Rows): { ground: number[][]; crowns: number[][] } {
  const { at, wide, high } = reader(rows);
  const ground = rows.map(() => new Array<number>(wide).fill(0));
  const crowns = rows.map(() => new Array<number>(wide).fill(-1));
  const dice = chance('island');
  const path = ',MD=|';
  const water = '~=|';
  const hill = '^XYy';
  for (let r = 0; r < high; r++)
    for (let c = 0; c < wide; c++) {
      const here = at(c, r);
      const among =
        (kind: string) =>
        (dc: number, dr: number): boolean =>
          kind.includes(at(c + dc, r + dr));
      const place = `"${here}" in column ${c} of row ${r}`;
      let tile: number;
      if (here === '~') {
        tile = ISLAND.water + patch(among(water), place);
        const one = dice();
        if (tile === ISLAND.water + 4 && one < 0.05 && c > 3 && c < 15 && r > 15 && r < 25) tile = ISLAND.lily;
        else if (tile === ISLAND.water + 4 && one < 0.1 && c > 3 && c < 15 && r > 15 && r < 25) tile = ISLAND.reeds;
      } else if (here === ',' || here === 'M') tile = ISLAND.path + patch(among(path), place);
      else if (here === '=') tile = ISLAND.planks;
      else if (here === '|') tile = ISLAND.planksDown;
      else if (here === '^' || here === 'X') tile = ISLAND.hill + patch(among(hill), place);
      else if (here === '#') {
        const lower = at(c, r - 1) === '#';
        // It has an end only where one can stand beside it, or where the sea is.
        const end = (dc: number): boolean => !`#D${hill}`.includes(at(c + dc, r));
        tile = (lower ? ISLAND.cliffFoot : ISLAND.cliff) + (end(-1) ? 0 : end(1) ? 2 : 1);
      } else if (here === 'D') tile = ISLAND.inside;
      else if ('TY'.includes(here)) tile = ISLAND.trunkLeft;
      else if ('ty'.includes(here)) tile = ISLAND.trunkRight;
      else if (here === 'b') tile = ISLAND.bush;
      else if (here === 'o') tile = ISLAND.stone;
      else if (here === 'N') tile = ISLAND.grass;
      else if (here === '*') tile = ISLAND.nightFlower;
      else {
        const one = dice();
        const grows = [ISLAND.flowers, ISLAND.tuft, ISLAND.tuft, ISLAND.pebbles, ISLAND.clover, ISLAND.clover];
        tile = one < 0.16 && here === '.' ? (grows[Math.floor(dice() * grows.length)] as number) : ISLAND.grass + Math.floor(dice() * 4);
      }
      (ground[r] as number[])[c] = tile;
      const tops = [ISLAND.crownLow, ISLAND.crown];
      if ('TtYy'.includes(here)) for (const [i, top] of tops.entries()) (crowns[r - 1 - i] as number[])[c] = top + ('TY'.includes(here) ? 0 : 1);
    }
  return { ground, crowns };
}

/** The tiles of the cave. */
function cave(rows: Rows): number[][] {
  const { at, wide } = reader(rows);
  const dice = chance('cave');
  const isRock = (c: number, r: number): boolean => at(c, r) === '#';
  const isWall = (c: number, r: number): boolean => isRock(c, r) && (!isRock(c, r + 1) || !isRock(c, r + 2));
  return rows.map((_, r) =>
    Array.from({ length: wide }, (__, c) => {
      const here = at(c, r);
      if (here === '#') {
        if (isWall(c, r)) {
          const end = (dc: number): boolean => !isRock(c + dc, r) && at(c + dc, r) !== 'D';
          const side = end(-1) ? (end(1) ? 3 : 0) : end(1) ? 2 : 1;
          return (isRock(c, r + 1) ? CAVE.wall : CAVE.foot) + side;
        }
        return CAVE.rock + (isRock(c, r - 1) ? 0 : 1) + (isRock(c + 1, r) || isWall(c + 1, r) ? 0 : 2) + (isRock(c - 1, r) || isWall(c - 1, r) ? 0 : 4);
      }
      const things: Record<string, number> = { x: CAVE.crystal, '^': CAVE.spike, $: CAVE.coins, o: CAVE.spot, E: CAVE.steps };
      const thing = things[here];
      if (thing !== undefined) return thing;
      const one = dice();
      if ('_KD'.includes(here)) return one < 0.5 ? CAVE.slab : CAVE.slabToo;
      return one < 0.04 ? CAVE.cracks : one < 0.06 ? CAVE.bones : one < 0.11 ? CAVE.moss : one < 0.13 ? CAVE.puddle : Math.floor(dice() * 4);
    }),
  );
}

/** Tiles as the command for maps wants them: one letter for each number. */
const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789!$%&()*+-/:;<=>?@[]_{|}';
const LEGEND = Object.fromEntries([...LETTERS].map((letter, n) => [letter, n]));
const written = (tiles: number[][]): string[] => tiles.map((row) => row.map((t) => (t < 0 ? '.' : LETTERS[t])).join(''));

/** The signs in the map "Things", in the order of its picture. */
const SIGNS = 'skflw';

/** How many slimes have to go before the toad can sing again. */
const QUIET = 12;

/**
 * What the game is about, on one page: two chapters, and an end that depends on the slimes. Nothing switches these. They follow from the variables
 * that the things in the game set anyway.
 */
async function theStory(kit: Kit): Promise<void> {
  const parts: Json[] = [
    {
      id: 'the-dark-island',
      kind: 'chapter',
      label: 'The dark island',
      about: 'The moon has fallen into the hill. The mouse looks for a way in.',
    },
    { id: 'find-the-needle', kind: 'quest', in: 'the-dark-island', label: 'Find the needle', about: 'It is on the small island in the pond.', done: 'needle' },
    {
      id: 'find-the-key',
      kind: 'quest',
      in: 'the-dark-island',
      label: 'Get the key',
      about: 'The golden slime has swallowed it.',
      needs: 'needle',
      done: 'key',
    },
    { id: 'open-the-hill', kind: 'quest', in: 'the-dark-island', label: 'Open the hill', needs: 'key', done: 'hill_open' },
    {
      id: 'quiet-nights',
      kind: 'quest',
      in: 'the-dark-island',
      optional: true,
      label: 'Quiet nights',
      about: `The toad can sing again when ${QUIET} slimes are gone. They come back when the mouse has been somewhere else.`,
      done: `slimes >= ${QUIET}`,
    },
    {
      id: 'under-the-hill',
      kind: 'chapter',
      label: 'Under the hill',
      about: 'It is dark in there, and the king of the slimes has the moon.',
      needs: 'the-dark-island is done',
    },
    { id: 'light-the-fires', kind: 'quest', in: 'under-the-hill', label: 'Light the four fires', done: 'light' },
    { id: 'free-the-moon', kind: 'quest', in: 'under-the-hill', label: 'Free the moon', needs: 'light', done: 'free' },
    {
      id: 'the-moon-is-back',
      kind: 'ending',
      label: 'The moon is back',
      about: 'The mouse and the toad look at it. Nobody sings.',
      needs: 'under-the-hill is done',
      done: 'home and quiet-nights is not done',
    },
    {
      id: 'the-toad-sings',
      kind: 'ending',
      label: 'The toad sings',
      about: 'The moon is back, the nights are quiet, and the toad sings.',
      needs: 'under-the-hill is done',
      done: 'home and quiet-nights is done',
    },
  ];
  for (const part of parts) await kit.call('progress.set', part);
}

/** What the test of the whole game looks at on the way: as soon as something has happened, something has to be so. */
const MOMENTS: readonly (readonly [name: string, when: (vars: Json, player: Player) => boolean, assert: Json[]])[] = [
  [
    'the toad has told where the needle is, and the title is gone',
    (v) => v.asked === true,
    [
      { var: 'needle', equals: false },
      { entity: { name: 'Title' }, component: 'Text2D', path: '/visible', equals: false },
    ],
  ],
  [
    'the mouse holds up the needle',
    (v) => v.needle === true,
    [
      { var: 'hearts', equals: 3 },
      { count: { tag: 'slime' }, equals: 5 },
    ],
  ],
  [
    'behind the bushes there was a chest with one more heart',
    (v) => v.most === 4,
    [
      { var: 'hearts', equals: 4 },
      { var: 'chest_open', equals: true },
      { entity: { name: 'Chest' }, exists: false },
    ],
  ],
  [
    'the golden slime had the key',
    (v) => v.key === true,
    [
      { count: { tag: 'golden' }, equals: 0 },
      { var: 'hill_open', equals: false },
    ],
  ],
  [
    'the key opened the door, and it is dark behind it',
    (v) => v.scene === 'cave' && v.state === 'play',
    [
      { var: 'hill_open', equals: true },
      { var: 'lit', equals: 0 },
      { var: 'fires', equals: 4 },
    ],
  ],
  [
    'the stone does not move as long as the bowls are cold',
    (_, player) => player.look('Talk')?.DialoguePlayer?.passage === 'cold',
    [{ entity: { name: 'Stone' }, exists: true }],
  ],
  [
    'four fires burn, and the stone is gone',
    (v) => v.stone_open === true,
    [
      { var: 'lit', equals: 4 },
      { var: 'light', equals: true },
      { entity: { name: 'Stone' }, exists: false },
    ],
  ],
  [
    'the king wakes up and says whose moon it is',
    (v) => v.met === true,
    [
      { var: 'free', equals: false },
      { entity: { name: 'King' }, component: 'Transform2D', path: '/position/0', equals: 256 },
    ],
  ],
  [
    'the king is a puddle, and the moon is free',
    (v) => v.free === true,
    [
      { count: { tag: 'slime' }, equals: 0 },
      { entity: { name: 'Moon' }, exists: true },
      { var: 'falls', equals: 0 },
    ],
  ],
];

/** What happens beside that when the mouse sees to it that the toad can sing. */
const SONG: typeof MOMENTS = [
  [
    'twelve slimes are gone, and it is quiet',
    (v) => Number(v.slimes) >= QUIET,
    [
      { node: 'the-dark-island', is: 'done' },
      { node: 'under-the-hill', is: 'open' },
    ],
  ],
  [
    'the toad hears that it is quiet',
    (_, player) => player.look('Talk')?.DialoguePlayer?.passage === 'quiet',
    [
      { node: 'quiet-nights', is: 'done' },
      { status: 'scene', equals: 'main' },
    ],
  ],
];

/** Does what the bot says until the last page is there, and has a look at everything that happens on the way. */
function follow(p: Player, looks: typeof MOMENTS): void {
  p.play({}, 60);
  const moments = [...looks];
  while (p.vars().scene !== 'end' && p.steps < 20_000) {
    const [x = 0, y = 0, press = 0] = (p.vars().bot ?? []) as number[];
    p.play({ ...(x === 0 && y === 0 ? {} : { move: [Math.round(x * 127), Math.round(y * 127)] }), ...(press === 0 ? {} : { buttons: ['interact'] }) });
    const [name = '', when, assert = []] = moments[0] ?? [];
    if (!when?.(p.vars(), p)) continue;
    p.check(name, [...assert]);
    moments.shift();
  }
  if (moments.length > 0) throw new Error(`it never came to this: ${moments[0]?.[0]}`);
  p.play({}, 540);
}

/** What is so on the last page, whichever ending it is. */
const HOME: Json[] = [
  { status: 'scene', equals: 'end' },
  { var: 'free', equals: true },
  { node: 'the-dark-island', is: 'done' },
  { node: 'under-the-hill', is: 'done' },
  { entity: { name: 'Again' }, component: 'Text2D', path: '/visible', equals: true },
];

export const moonUnderTheHill: Template = {
  id: 'moon-under-the-hill',
  name: 'Moon Under the Hill',
  kind: '2d',
  runs: [
    {
      name: 'the-moon-is-back',
      says: 'The mouse talks to the toad, finds the needle, one more heart and the key, lights the fires of the cave, and gets the moon back from the king.',
      play: (p) => follow(p, MOMENTS),
      ends: [...HOME, { node: 'the-moon-is-back', is: 'done' }, { node: 'quiet-nights', is: 'open' }, { node: 'the-toad-sings', is: 'open' }],
    },
    {
      name: 'the-toad-sings',
      says: 'As before, but the mouse goes back to the meadow until twelve slimes are gone. So the toad sings in the end.',
      bot: { sings: true },
      play: (p) => follow(p, [...MOMENTS.slice(0, 5), ...SONG, ...MOMENTS.slice(5)]),
      ends: [
        ...HOME,
        { node: 'the-toad-sings', is: 'done' },
        { node: 'the-moon-is-back', is: 'open' },
        { entity: { name: 'Toad sings' }, component: 'Text2D', path: '/visible', equals: true },
      ],
    },
  ],
  async build(kit: Kit) {
    await kit.call('project.update', {
      settings: {
        simulation: { seed: 7 },
        render2d: { virtualWidth: WIDE, virtualHeight: HIGH, displayAspect: 'square', scaling: 'fit' },
        input: { actions: { jump: null, attack: null, interact: { keys: ['Space', 'Enter', 'KeyE', 'KeyX'], gamepad: ['A', 'X'] } } },
      },
    });
    await kit.variables({
      started: 'bool',
      state: 'text',
      next: 'text',
      place: 'text',
      hearts: 'int',
      most: 'int',
      needle: 'bool',
      key: 'bool',
      light: 'bool',
      free: 'bool',
      met: 'bool',
      asked: 'bool',
      hill_open: 'bool',
      stone_open: 'bool',
      chest_open: 'bool',
      home: 'bool',
      proud: 'bool',
      slimes: 'int',
      slimes_wanted: 'int',
      fires: 'int',
      lit: 'int',
      falls: 'int',
      front: 'int',
      used: 'int',
      hurtBy: 'int',
      seconds: 'number',
      clock: 'text',
      shake: 'number',
    });
    const found = ['needle', 'key', 'light', 'free', 'met', 'asked', 'hill_open', 'stone_open', 'chest_open', 'home'];
    await kit.starts({
      ...Object.fromEntries(['started', ...found].map((name) => [name, false])),
      ...{ place: '', slimes: 0, slimes_wanted: QUIET, falls: 0, seconds: 0 },
    });

    // -- pictures
    const sides = ['down', 'side', 'up'].flatMap((side, i): [string, Json][] => [
      [`wait-${side}`, { frames: side === 'down' ? [0, 0, 0, 0, 0, 15] : [i * 5], fps: 3 }],
      [`walk-${side}`, { frames: [i * 5 + 1, i * 5, i * 5 + 2, i * 5], fps: 9 }],
      [`swing-${side}`, { frames: [i * 5 + 3, i * 5 + 4, i * 5 + 4], fps: 16, loop: false }],
    ]);
    await kit.sheet('mouse', art.mousePicture(), {
      cell: [24, 24],
      pivot: [12, 22],
      clips: { ...Object.fromEntries(sides), proud: { frames: [16] }, hurt: { frames: [17] } } as never,
    });
    await kit.sheet('swing', art.swingPicture(), {
      cell: [40, 40],
      clips: {
        'swing-side': { frames: [0, 1, 2, 3], fps: 22, loop: false },
        'swing-down': { frames: [4, 5, 6, 7], fps: 22, loop: false },
        'swing-up': { frames: [8, 9, 10, 11], fps: 22, loop: false },
      },
    });
    // The needle turns around the mouse, and the mouse is 14 pixels behind the place where the needle is.
    for (const [frames, pivot] of [
      [
        [0, 1, 2, 3],
        [34, 20],
      ],
      [
        [4, 5, 6, 7],
        [20, 34],
      ],
      [
        [8, 9, 10, 11],
        [20, 6],
      ],
    ])
      await kit.call('sprite.setFrameMetadata', { id: 'swing', frames, pivot });
    const jumps = (name: string, first: number) => ({
      [`${name}sits`]: { frames: [first, first, first + 1, first + 1], fps: 5 },
      [`${name}flat`]: { frames: [first + 1, first + 2], fps: 8, loop: false },
      [`${name}hops`]: { frames: [first + 3, first + 4, first + 4, first + 4, first + 3], fps: 12, loop: false },
      [`${name}hurt`]: { frames: [first + 5] },
      [`${name}gone`]: { frames: [first + 6, first + 7, first + 8], fps: 7, loop: false },
    });
    await kit.sheet('slime', cutOut(art.slimePicture(), 0, 28), { cell: [24, 28], pivot: [12, 26], clips: jumps('', 0) as never });
    await kit.sheet('golden-slime', cutOut(art.slimePicture(), 28, 28), { cell: [24, 28], pivot: [12, 26], clips: jumps('', 0) as never });
    await kit.sheet('king', art.kingPicture(), {
      cell: [64, 60],
      pivot: [32, 56],
      clips: {
        sleeps: { frames: [4, 4, 2, 2], fps: 2 },
        sits: { frames: [0, 1], fps: 4 },
        flat: { frames: [1, 2], fps: 6, loop: false },
        hops: { frames: [3] },
        lands: { frames: [4] },
        spits: { frames: [2, 1, 6, 6, 6, 6], fps: 8, loop: false },
        hurt: { frames: [5] },
        melts: { frames: [5, 7, 8, 9], fps: 5, loop: false },
      },
    });
    await kit.sheet('toad', art.toadPicture(), {
      cell: [32, 32],
      pivot: [16, 30],
      clips: { sits: { frames: [0, 0, 0, 0, 1, 0, 0, 2, 2, 0, 0, 1], fps: 3 } },
    });
    await kit.sheet('toad-face', art.toadFacePicture(), {
      cell: [44, 44],
      pivot: 'bottom-center',
      clips: {
        normal: { frames: [0, 0, 0, 0, 0, 1], fps: 3 },
        'normal-talk': { frames: [0, 2], fps: 9 },
        sad: { frames: [3] },
        'sad-talk': { frames: [3, 4], fps: 9 },
        glad: { frames: [5] },
        'glad-talk': { frames: [5, 6], fps: 9 },
      },
    });
    await kit.sheet('king-face', art.kingFacePicture(), {
      cell: [44, 44],
      pivot: 'bottom-center',
      clips: { normal: { frames: [0] }, 'normal-talk': { frames: [0, 1], fps: 9 } },
    });
    await kit.sheet('moon-face', art.moonFacePicture(), {
      cell: [44, 44],
      pivot: 'bottom-center',
      clips: { normal: { frames: [1, 1, 1, 1, 1, 0], fps: 3 }, 'normal-talk': { frames: [1, 2], fps: 9 } },
    });
    const every = (from: number, to: number): number[] => Array.from({ length: to - from + 1 }, (_, i) => from + i);
    await kit.sheet('island', art.islandPicture(), {
      cell: [16, 16],
      pivot: 'top-left',
      solid: [
        { frames: [...every(ISLAND.water, ISLAND.reeds), ...every(ISLAND.hill, ISLAND.cliffFoot + 2)], bounds: [0, 0, 16, 16] },
        // Trees next to each other are a wall.
        { frames: [ISLAND.trunkLeft, ISLAND.trunkRight, ISLAND.bush, ISLAND.stone, ISLAND.fence, ISLAND.stump], bounds: [0, 0, 16, 16] },
      ],
    });
    await kit.sheet('cave', art.cavePicture(), {
      cell: [16, 16],
      pivot: 'top-left',
      solid: [
        { frames: every(CAVE.rock, CAVE.foot + 3), bounds: [0, 0, 16, 16] },
        { frames: [CAVE.crystal, CAVE.spike], bounds: [1, 4, 14, 12] },
      ],
    });
    await kit.sheet('things', art.thingsPicture(), { cell: [16, 16], pivot: 'top-left' });
    await kit.sheet('items', art.itemsPicture(), { cell: [16, 16], pivot: [8, 14], clips: { mark: { frames: [6, 7], fps: 3 } } });
    await kit.sheet('chest', art.chestPicture(), { cell: [20, 20], pivot: [10, 19] });
    await kit.sheet('door', art.doorPicture(), {
      cell: [32, 32],
      pivot: 'bottom-center',
      clips: { 'door-opens': { frames: [0, 1, 1], fps: 6, loop: false }, 'stone-opens': { frames: [3, 4, 4], fps: 6, loop: false } },
    });
    await kit.sheet('brazier', art.brazierPicture(), {
      cell: [20, 30],
      pivot: [10, 28],
      clips: { cold: { frames: [0] }, burns: { frames: [1, 2, 3, 4], fps: 9 } },
    });
    await kit.sheet('signs', art.signPicture(), { cell: [20, 28], pivot: 'bottom-center', clips: { lantern: { frames: [2, 2, 3, 2, 3], fps: 4 } } });
    await kit.sheet('house', art.housePicture(), { cell: [56, 56], pivot: [28, 51] });
    await kit.sheet('hole', art.holePicture(), { cell: [80, 44], pivot: [40, 30] });
    await kit.sheet('moon', art.moonPicture(), { cell: [40, 40], pivot: 'center' });
    await kit.sheet('glow', art.glowPicture(), { cell: [96, 96], pivot: 'center' });
    await kit.sheet('dark', art.darkPicture(), { cell: [512, 448], pivot: 'center' });
    await kit.sheet('bits', art.bitsPicture(), {
      cell: [24, 24],
      pivot: 'center',
      clips: {
        leaves: { frames: [0, 1, 2, 3], fps: 12, loop: false },
        drops: { frames: [4, 5, 6, 7], fps: 12, loop: false },
        dust: { frames: [8, 9, 10, 11], fps: 12, loop: false },
        flash: { frames: [12, 13, 14], fps: 20, loop: false },
        firefly: { frames: [15, 16], fps: 3 },
      },
    });
    await kit.sheet('sky', art.skyPicture(), { cell: [WIDE, HIGH], pivot: 'top-left' });
    await kit.sheet('sea', art.seaPicture(), { cell: [WIDE, HIGH], pivot: 'top-left', clips: { waves: { frames: [0, 1, 2, 1], fps: 2 } } });
    await kit.sheet('glitter', art.glitterPicture(), { cell: [96, 76], pivot: [48, 0], clips: { glitters: { frames: [0, 1, 2], fps: 4 } } });
    await kit.sheet('friends', art.friendsPicture(), { cell: [96, 56], pivot: 'bottom-center', clips: { sit: { frames: [0, 0, 0, 1, 1], fps: 2 } } });
    await kit.call('asset.add', { id: 'letters', kind: 'atlas', source: 'builtin:letters' });
    await kit.scripts();

    // -- the story
    await theStory(kit);
    await kit.film(THE_MOON_FALLS);
    await kit.call('dialogue.write', { id: 'island', text: TALK });
    await kit.call('dialogue.setCharacter', { id: 'toad', name: 'Toad', color: '#c3d27a', atlas: 'toad-face' });
    await kit.call('dialogue.setCharacter', { id: 'king-blub', name: 'King Blub', color: '#aac4ff', atlas: 'king-face' });
    await kit.call('dialogue.setCharacter', { id: 'moon', name: 'Moon', color: '#ffeb9a', atlas: 'moon-face' });

    await prefabs(kit);
    await theIsland(kit);
    await kit.call('scene.create', { id: 'cave', name: 'Under the hill' });
    kit.scene = 'cave';
    await theCave(kit);
    await kit.call('scene.create', { id: 'end', name: 'The end' });
    kit.scene = 'end';
    await theEnd(kit);
    // Where the chapters begin: those scenes were not there before.
    await kit.call('progress.set', { id: 'the-dark-island', start: { scene: 'main' } });
    await kit.call('progress.set', { id: 'under-the-hill', start: { scene: 'cave', at: 'At the steps' } });

    await kit.sounds(
      [
        'slash',
        'hit',
        'hurt',
        'break',
        'coin',
        'power-up',
        ['door-sound', 'door'],
        'magic',
        'land',
        'splash',
        'confirm',
        'talk-high',
        'talk-low',
        'calm',
        ['sea-sound', 'sea'],
        'mystery',
        'battle',
        'victory',
        'defeat',
      ],
      {
        main: { music: 'calm', ambience: 'sea-sound' },
        cave: { music: 'mystery', echo: { seconds: 2.4, amount: 0.35 } },
        end: { music: 'victory', ambience: 'sea-sound' },
      },
    );
    // It names a sound, so the sounds are there first.
    kit.scene = 'main';
    await kit.direct(THE_MOON_FALLS);
    for (const [id, voice] of Object.entries({ toad: 'talk-low', 'king-blub': 'talk-low', moon: 'talk-high' }))
      await kit.call('dialogue.setCharacter', { id, voice });
  },
};

/** Some rows of a picture as one of their own. */
function cutOut(picture: ReturnType<typeof art.slimePicture>, top: number, high: number): ReturnType<typeof art.slimePicture> {
  const from = top * picture.width * 4;
  return { width: picture.width, height: high, data: picture.data.slice(from, from + high * picture.width * 4) } as ReturnType<typeof art.slimePicture>;
}

/** What is there more than once, and what comes and goes. Whoever changes one of these changes it everywhere. */
async function prefabs(kit: Kit): Promise<void> {
  // The needle, and everything that is there only for a moment.
  const once = (atlas: string, clip: string, more: Json = {}, sprite: Json = {}): Json => ({
    Transform2D: {},
    SpriteRenderer: { atlas, layer: 5, ...sprite },
    SpriteAnimator: { clip },
    Script: { script: 'once-script' },
    ...more,
  });
  await kit.prefab('swing', 'Needle', once('swing', 'swing-side', { Collider2D: { shape: 'rect', size: [22, 22], trigger: true }, Tags: ['needle'] }));
  await kit.prefab('leaves', 'Leaves', once('bits', 'leaves'));
  await kit.prefab('drops', 'Drops', once('bits', 'drops'));
  await kit.prefab('dust', 'Dust', once('bits', 'dust'));
  await kit.prefab('flash', 'Flash', once('bits', 'flash'));
  await kit.prefab('puddle', 'Puddle', once('slime', 'gone', {}, { layer: 1 }));
  await kit.prefab('golden-puddle', 'Golden puddle', once('golden-slime', 'gone', {}, { layer: 1 }));
  await kit.prefab('door-opens', 'Door that opens', once('door', 'door-opens', {}, { layer: 2 }));
  await kit.prefab('stone-opens', 'Stone that opens', once('door', 'stone-opens', {}, { layer: 2 }));

  // Slimes are on a collision layer of their own, so that nobody stops at them.
  const slime = (atlas: string, props: Json, tags: string[]): Json => ({
    Transform2D: {},
    SpriteRenderer: { atlas, layer: 3 },
    SpriteAnimator: { clip: 'sits' },
    Collider2D: { shape: 'rect', size: [14, 9], offset: [0, -5], layer: 1 },
    CharacterController2D: { view: 'top', acceleration: 0 },
    Script: { script: 'slime-script', props },
    Tags: tags,
  });
  await kit.prefab('slime', 'Slime', slime('slime', { hearts: 2, hop: 75, rest: 0.8, sees: 90, leaves: 'heart', luck: 0.4 }, ['slime']));
  await kit.prefab('small-slime', 'Small slime', slime('slime', { hearts: 1, hop: 85, rest: 0.5, sees: 400, leaves: 'heart', luck: 0.5 }, ['slime']));
  await kit.prefab(
    'golden-slime',
    'Golden slime',
    slime('golden-slime', { hearts: 4, hop: 105, rest: 0.5, sees: 110, leaves: 'key', luck: 1 }, ['slime', 'golden']),
  );

  const item = (frame: number, props: Json): Json => ({
    Transform2D: {},
    SpriteRenderer: { atlas: 'items', frame, layer: 3 },
    Collider2D: { shape: 'rect', size: [14, 14], offset: [0, -5], trigger: true },
    Script: { script: 'item-script', props },
    Tags: ['item'],
  });
  await kit.prefab('heart', 'Heart', item(0, { gives: 'heart', says: '', stays: 10 }));
  await kit.prefab('key', 'Key', item(2, { gives: 'key', says: 'key', stays: 0 }));
  await kit.prefab('more-heart', 'One heart more', item(4, { gives: 'more', says: 'more', stays: 0 }));

  await kit.prefab('brazier', 'Brazier', {
    Transform2D: {},
    SpriteRenderer: { atlas: 'brazier', layer: 3 },
    SpriteAnimator: { clip: 'cold' },
    ...solid(14, 10),
    Script: { script: 'brazier-script' },
    Tags: ['thing'],
  });
  const lamp = (props: Json): Json => ({ Script: { script: 'lamp-script', props } });
  await kit.prefab('fire', 'Fire', {
    Transform2D: {},
    SpriteRenderer: { atlas: 'brazier', layer: 3 },
    SpriteAnimator: { clip: 'burns' },
    ...solid(14, 10),
    ...lamp({ glow: 'glow', above: 20 }),
  });
  await kit.prefab('lantern', 'Lantern', {
    Transform2D: {},
    SpriteRenderer: { atlas: 'signs', layer: 3 },
    SpriteAnimator: { clip: 'lantern' },
    ...solid(8, 6),
    ...lamp({ glow: 'small-glow', above: 19 }),
  });
  // The blending "additive" makes brighter what is under it. That is what light does.
  const glow = (size: number, tint: string): Json => ({
    Transform2D: { scale: [size, size] },
    SpriteRenderer: { atlas: 'glow', layer: 8, blend: 'additive', tint },
  });
  await kit.prefab('glow', 'Glow', glow(1.4, '#ffffffc0'));
  await kit.prefab('small-glow', 'Small glow', glow(0.7, '#ffffff70'));
  await kit.prefab('open-chest', 'Open chest', { Transform2D: {}, SpriteRenderer: { atlas: 'chest', frame: 1, layer: 3 }, ...solid(18, 12) });
  await kit.prefab('firefly', 'Firefly', {
    Transform2D: {},
    SpriteRenderer: { atlas: 'bits', layer: 9, blend: 'additive' },
    SpriteAnimator: { clip: 'firefly' },
    Script: { script: 'firefly-script', props: { far: 18 } },
  });
  await kit.prefab('moon', 'Moon', { Transform2D: {}, SpriteRenderer: { atlas: 'moon', layer: 9 }, Script: { script: 'moon-script' } });
}

/** What both places have: the camera, the mouse, the box for talks, and what is written on the screen. */
async function people(kit: Kit, size: readonly [number, number], at: readonly [number, number], look: 'main' | 'cave'): Promise<void> {
  const { scene } = kit;
  if (scene !== 'main') await kit.entity('Camera', { Transform2D: {}, Camera2D: {} });
  const camera = await kit.idOf('Camera');
  await kit.entity('Game', { Transform2D: {}, Script: { script: 'game-script' } });
  const mouse = await kit.entity('Mouse', {
    Transform2D: { position: at },
    SpriteRenderer: { atlas: 'mouse', layer: 3 },
    SpriteAnimator: { clip: 'wait-down' },
    // It does not stop at slimes, which are on layer 1.
    Collider2D: { shape: 'rect', size: [10, 8], offset: [0, -4], mask: 0xfffffffd },
    CharacterController2D: { view: 'top', speed: 85, acceleration: 900 },
    Script: { script: 'mouse-script', props: { hearts: 3, safe: 1.2, again: 0.35, reach: 30, luck: 0.2 } },
    Tags: ['mouse', 'player'],
  });
  await kit.call('component.set', { scene, entity: camera, name: 'Transform2D', value: { position: at } });
  await kit.call('component.set', { scene, entity: camera, name: 'Camera2D', value: { follow: mouse, offset: [0, -8], bounds: [0, 0, ...size] } });
  await kit.call('component.set', { scene, entity: camera, name: 'Script', value: { script: 'camera-script', props: { shake: 4 } } });
  await kit.entity('Mark', {
    Transform2D: {},
    SpriteRenderer: { atlas: 'items', frame: 6, layer: 10, visible: false },
    SpriteAnimator: { clip: 'mark' },
    Script: { script: 'mark-script', props: { above: 34 } },
  });

  for (let i = 0; i < 8; i++)
    await kit.entity(`Heart ${i + 1}`, {
      Transform2D: { position: [15 + i * 11, 21] },
      SpriteRenderer: { atlas: 'items', space: 'screen', layer: 80, visible: false },
      Tags: ['heart-sign'],
    });
  // These are called like the game variables that say whether the mouse has them.
  for (const [i, name] of ['needle', 'key'].entries())
    await kit.entity(name, {
      Transform2D: { position: [WIDE - 16 - i * 18, 22] },
      SpriteRenderer: { atlas: 'items', frame: 3 - i, space: 'screen', layer: 80, visible: false },
      Tags: ['has'],
    });
  if (look === 'cave') {
    await kit.entity('Fire sign', { Transform2D: { position: [WIDE - 16, 42] }, SpriteRenderer: { atlas: 'items', frame: 5, space: 'screen', layer: 80 } });
    await kit.text('Fires', [WIDE - 26, 30], '{lit}/{fires}', { align: 'right', layer: 80 });
  }
  await kit.dialogue(
    { dialogue: 'island', layout: 'box', name: 'Talk', autoplay: false },
    {
      edge: '#0f1430',
      box: { line: '#8fa3cf', from: '#2a3a6cf2', to: '#182142f2' },
      button: { line: '#ffd27a', from: '#55447cf6', to: '#3a2e60f6' },
      mark: '#ffd27a',
    },
    '#f4eaee',
  );
  await curtain(kit);
}

async function curtain(kit: Kit): Promise<void> {
  await kit.entity('Curtain', {
    Transform2D: { position: [WIDE / 2, HIGH / 2], scale: [WIDE / 24, HIGH / 24] },
    SpriteRenderer: { atlas: 'bits', frame: BITS.white, space: 'screen', layer: 200, tint: '#0b0e2000' },
  });
}

/** The map with the signs, and the script that brings what they stand for. */
async function things(kit: Kit, rows: Rows): Promise<void> {
  const { scene } = kit;
  const { wide, high } = reader(rows);
  await kit.call('tilemap.create', {
    scene,
    name: 'Things',
    atlas: 'things',
    at: [0, 0],
    rows: rows.map((row) => [...row].map((letter) => (SIGNS.includes(letter) ? letter : '.')).join('')),
    legend: Object.fromEntries([...SIGNS].map((letter, n) => [letter, n])),
  });
  const entity = await kit.idOf('Things');
  await kit.call('component.set', { scene, entity, name: 'Tilemap2D', value: { solid: false, layer: 5 } });
  await kit.call('component.set', { scene, entity, name: 'Script', value: { script: 'things-script', props: { columns: wide, rows: high } } });
}

/** Something that stands somewhere; whoever is further down is in front of it. */
const standing = (at: readonly [number, number], atlas: string, frame: number, more: Json = {}): Json => ({
  Transform2D: { position: at },
  SpriteRenderer: { atlas, frame, layer: 3, order: Math.round(at[1]) },
  ...more,
});
const solid = (wide: number, high: number): Json => ({ Collider2D: { shape: 'rect', size: [wide, high], offset: [0, -high / 2] } });

/** A door in a wall: what is behind it, the door itself, and the way that begins there. */
async function door(kit: Kit, at: readonly [number, number], stone: boolean, props: Json, way?: Json): Promise<void> {
  const name = stone ? 'Stone' : 'Door';
  await kit.entity(`Way in`, { Transform2D: { position: at }, SpriteRenderer: { atlas: 'door', frame: stone ? 5 : 2, layer: 1 } });
  await kit.entity(name, {
    Transform2D: { position: at },
    SpriteRenderer: { atlas: 'door', frame: stone ? 3 : 0, layer: 2 },
    ...solid(32, 32),
    Script: { script: 'door-script', props },
    Tags: ['thing'],
  });
  if (way)
    await kit.entity('Way to the cave', {
      Transform2D: { position: [at[0], at[1] - 18] },
      Collider2D: { shape: 'rect', size: [32, 8], trigger: true },
      Script: { script: 'way-script', props: way },
    });
}

async function theIsland(kit: Kit): Promise<void> {
  const { scene } = kit;
  const rows = rowsOf(HILL_AND_SEA);
  const { wide, high, where } = reader(rows);
  const { ground, crowns } = island(rows);
  await kit.call('tilemap.create', { scene, name: 'Island', atlas: 'island', layer: -10, at: [0, 0], rows: written(ground), legend: LEGEND });
  await kit.call('tilemap.create', { scene, name: 'Crowns', atlas: 'island', layer: 6, solid: false, at: [0, 0], rows: written(crowns), legend: LEGEND });
  await people(kit, [wide * 16, high * 16], where('M'), 'main');
  await things(kit, rows);

  const talks = (says: string): Json => ({ Script: { script: 'talk-script', props: { says } }, Tags: ['thing'] });
  const [holeX, holeY] = where('X');
  await kit.entity('Hole', { Transform2D: { position: [holeX + 8, holeY] }, SpriteRenderer: { atlas: 'hole', layer: 1 } });
  await kit.entity('Light in the hole', {
    Transform2D: { position: [holeX + 8, holeY - 14] },
    SpriteRenderer: { atlas: 'glow', layer: 8, blend: 'additive', tint: '#ffffff90' },
  });
  await kit.entity('House', standing(where('H'), 'house', 0, solid(36, 18)));
  await kit.entity('Toad', { ...standing(where('G'), 'toad', 0, { ...solid(22, 12), ...talks('toad') }), SpriteAnimator: { clip: 'sits' } });
  await kit.entity('Signpost 1', standing(where('1'), 'signs', 0, { ...solid(8, 6), ...talks('crossing') }));
  await kit.entity('Signpost 2', standing(where('2'), 'signs', 0, { ...solid(8, 6), ...talks('hill') }));
  await kit.entity(
    'Chest',
    standing(where('C'), 'chest', 0, {
      ...solid(18, 12),
      Script: { script: 'chest-script', props: { holds: 'more-heart', keeps: 'chest_open' } },
      Tags: ['thing'],
    }),
  );
  await kit.entity(
    'Needle',
    standing(where('N'), 'items', 3, {
      Collider2D: { shape: 'rect', size: [14, 14], offset: [0, -5], trigger: true },
      Script: { script: 'item-script', props: { gives: 'needle', says: 'needle', stays: 0 } },
      Tags: ['item'],
    }),
  );
  const [x, y] = where('D');
  await door(
    kit,
    [x + 8, y + 16],
    false,
    { needs: 'key', keeps: 'hill_open', says: 'locked', opening: 'door-opens', alone: false },
    { next: 'cave', place: 'At the steps' },
  );
  await kit.entity('At the hill', { Transform2D: { position: [x + 8, y + 36] } });

  await kit.entity('Falling moon', { Transform2D: { position: [196, -90] }, SpriteRenderer: { atlas: 'moon', layer: 9, visible: false } });
  await kit.subtitles();

  await kit.text('Title', [WIDE / 2, 24], 'MOON UNDER', { align: 'center', valign: 'middle', tint: '#ffeb9a' }, 3, ['title']);
  await kit.text('Title, second line', [WIDE / 2, 50], 'THE HILL', { align: 'center', valign: 'middle', tint: '#ffeb9a' }, 3, ['title']);
  await kit.text('Keys', [WIDE / 2, 190], 'Walk: arrows or stick\nTalk: space or A', { align: 'center' }, 1, ['title']);
}

async function theCave(kit: Kit): Promise<void> {
  const { scene } = kit;
  const rows = rowsOf(UNDER_THE_HILL);
  const { wide, high, where } = reader(rows);
  await kit.call('tilemap.create', { scene, name: 'Cave', atlas: 'cave', layer: -10, at: [0, 0], rows: written(cave(rows)), legend: LEGEND });
  const [x, y] = where('M');
  await people(kit, [wide * 16, high * 16], [x + 8, y], 'cave');
  await kit.entity('At the steps', { Transform2D: { position: [x + 8, y] } });
  await things(kit, rows);
  const [dx, dy] = where('D');
  await door(kit, [dx + 8, dy + 16], true, { needs: 'light', keeps: 'stone_open', says: 'cold', opening: 'stone-opens', alone: true });
  const [ex, ey] = where('E');
  await kit.entity('Way out', {
    Transform2D: { position: [ex + 8, ey + 8] },
    Collider2D: { shape: 'rect', size: [32, 8], trigger: true },
    Script: { script: 'way-script', props: { next: 'main', place: 'At the hill' } },
  });
  const [kx, ky] = where('K');
  await kit.entity('King', {
    Transform2D: { position: [kx + 8, ky] },
    SpriteRenderer: { atlas: 'king', layer: 3 },
    SpriteAnimator: { clip: 'sleeps' },
    Collider2D: { shape: 'rect', size: [42, 18], offset: [0, -9], layer: 1 },
    CharacterController2D: { view: 'top', acceleration: 0 },
    Script: { script: 'king-script', props: { hearts: 8, hop: 130, rest: 1.1, hops: 3, children: 2, sees: 62 } },
  });
  await kit.entity('Dark', {
    Transform2D: { position: [x + 8, y] },
    SpriteRenderer: { atlas: 'dark', layer: 7 },
    Script: { script: 'dark-script', props: { most: 1, least: 0.3 } },
  });
  // The hearts of the king, on the screen: a frame, and a red bar in it that gets shorter.
  await kit.entity('King frame', {
    Transform2D: { position: [WIDE / 2, HIGH - 12], scale: [100 / 24, 8 / 24] },
    SpriteRenderer: { atlas: 'bits', frame: BITS.white, space: 'screen', layer: 79, tint: '#0b0e20', visible: false },
    Tags: ['bar'],
  });
  await kit.entity('King bar', {
    Transform2D: { position: [WIDE / 2 - 48, HIGH - 12], scale: [4, 4 / 24] },
    SpriteRenderer: { atlas: 'bits', frame: BITS.white, space: 'screen', layer: 80, tint: '#ee4d64', pivot: [0, 12], visible: false },
    Tags: ['bar'],
  });
  await kit.text('King name', [WIDE / 2, HIGH - 30], 'King Blub', { align: 'center', layer: 80, tint: '#aac4ff', visible: false }, 1, ['bar']);
}

/** The last scene: the two of them on the pier, and the moon comes up. */
async function theEnd(kit: Kit): Promise<void> {
  await kit.entity('Camera', { Transform2D: { position: [WIDE / 2, HIGH / 2] }, Camera2D: {} });
  await kit.entity('Ending', { Transform2D: {}, Script: { script: 'ending-script', props: { rises: 6, height: 58 } } });
  await kit.entity('Sky', { Transform2D: {}, SpriteRenderer: { atlas: 'sky', layer: -10 } });
  await kit.entity('Moonlight', {
    Transform2D: { position: [168, 170], scale: [2, 2] },
    SpriteRenderer: { atlas: 'glow', layer: -9, blend: 'additive', tint: '#ffffffa0' },
  });
  await kit.entity('Moon', { Transform2D: { position: [168, 170] }, SpriteRenderer: { atlas: 'moon', frame: 1, layer: -8 } });
  await kit.entity('Sea', { Transform2D: {}, SpriteRenderer: { atlas: 'sea', layer: -7 }, SpriteAnimator: { clip: 'waves' } });
  await kit.entity('Shine', {
    Transform2D: { position: [168, 148] },
    SpriteRenderer: { atlas: 'glitter', layer: -6, blend: 'additive', tint: '#ffffff00' },
    SpriteAnimator: { clip: 'glitters' },
  });
  await kit.entity('Friends', { Transform2D: { position: [168, HIGH] }, SpriteRenderer: { atlas: 'friends', layer: 1 }, SpriteAnimator: { clip: 'sit' } });
  await kit.text('The end', [WIDE / 2, 24], 'THE MOON IS BACK', { align: 'center', valign: 'middle', tint: '#ffeb9a', visible: false }, 2, ['words']);
  await kit.text('Time', [WIDE / 2, 90], 'It took you {clock}', { align: 'center', visible: false }, 1, ['words']);
  await kit.text('Slimes', [WIDE / 2, 102], 'and {slimes} slimes are puddles now', { align: 'center', visible: false }, 1, ['words']);
  // The script shows one of these two, and that depends on the ending.
  await kit.text('Toad sings', [WIDE / 2, 114], 'and the toad sings again', { align: 'center', tint: '#c3d27a', visible: false }, 1, ['the-toad-sings']);
  await kit.text('Toad is quiet', [WIDE / 2, 114], 'It is still too loud for the toad to sing', { align: 'center', tint: '#cfdcf5', visible: false }, 1, [
    'the-moon-is-back',
  ]);
  await kit.text('Again', [WIDE / 2, 132], 'Press the button to play again', { align: 'center', tint: '#ffd27a', visible: false }, 1, ['words']);
  await curtain(kit);
}
