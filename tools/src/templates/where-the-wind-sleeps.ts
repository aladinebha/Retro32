/** Where the Wind Sleeps: a small 3D explorer. An island in the fog, eight little breezes that hide on it, and somebody very large who sleeps at the top. */

import { chance } from './art.ts';
import type { Film, Json, Kit, Run, Template } from './kit.ts';
import * as art from './where-the-wind-sleeps-art.ts';
import { footsteps, round, type Triple, theBreezes, theHero, theMiller, theWind, turned } from './where-the-wind-sleeps-people.ts';

const [WIDE, HIGH] = [320, 240];

/** What blocks are made of: the colour of their top and that of their foot, with a gradient between them. */
const MADE_OF = {
  sand: ['#ffdf9e', '#b08050'],
  grass: ['#8cc25c', '#5e4430'],
  moss: ['#62a06a', '#463a34'],
  rock: ['#b3b0a6', '#6f6d70'],
} as const;
type Ground = keyof typeof MADE_OF;

/** The sea is a little lower than the beach. */
const SEA = -0.35;

/**
 * How high the wood and the three parts of the hill are. The hero jumps 1 m high, and 0.15 m more with every breeze. So it takes three of them to get up the first
 * edge, five to get up the others, and all seven that are somewhere else to get up the pillar in the wood.
 */
const WOOD = 1.2;
const FIRST = WOOD + 1.37;
const SECOND = FIRST + 1.67;
const TOP = SECOND + 1.67;
const PILLAR = WOOD + 1.97;

/*
 * The island, from the beach in the south to the top in the north. The camera looks north, so whoever plays walks into the picture, and every step up is seen.
 * A block goes from `x[0]` to `x[1]`, from `z[0]` to `z[1]`, and from `foot` up to `top`. Its colour changes on the way from the one to the other.
 */
interface Block {
  name: string;
  x: [number, number];
  z: [number, number];
  top: number;
  foot: number;
  of: Ground;
}
const block = (name: string, of: Ground, x: [number, number], z: [number, number], top: number, foot = -2.5): Block => ({ name, of, x, z, top, foot });

const ISLAND: Block[] = [
  // The beach, with the shallow water around it. Four steps lead to the meadow.
  block('Shallows', 'sand', [-11.5, 11.5], [-9, 7.5], -0.55),
  block('Beach', 'sand', [-9.5, 9.5], [-10.2, 5], 0),
  block('Flat rock', 'rock', [5.2, 7.2], [-3.4, -1.4], 0.8),
  block('High rock', 'rock', [6.6, 9.2], [-6.4, -3.4], 1.65),
  ...[0.25, 0.5, 0.75, 1].map((top, i) => block(`Step ${i + 1}`, 'rock', [-1.5, 1.5], [-10.4, -9 - i * 0.35], top)),
  // The meadow with the mill.
  block('Meadow', 'grass', [-11, 11], [-26, -10.2], 1, -0.8),
  // The pond, and the stones that lead over it. Two more lead to an island of its own.
  block('Stone 1', 'rock', [-0.9, 0.9], [-28.6, -27], 0.95),
  block('Stone 2', 'rock', [0.7, 2.4], [-31.2, -29.6], 1),
  block('Stone 3', 'rock', [-1.3, 0.4], [-33.8, -32.2], 0.9),
  block('Stone 4', 'rock', [0.2, 1.9], [-36.2, -34.8], 1.05),
  block('Stone 5', 'rock', [3.6, 5], [-31.6, -30.2], 1),
  block('Islet', 'moss', [6.2, 10], [-33.4, -29.4], 1.15, -0.8),
  // The wood.
  block('Wood', 'moss', [-12, 12], [-54, -37.2], WOOD, -0.8),
  block('Hiding rock', 'rock', [-11.6, -8.2], [-48.4, -46.8], 3),
  block('Pillar', 'rock', [8.4, 10.4], [-46.6, -44.8], PILLAR),
  // The hill: edges that are too high for somebody whom no breeze carries.
  block('Cliff', 'rock', [-11.4, 11.4], [-83, -54.2], 1.15),
  block('First terrace', 'grass', [-11, 11], [-60.5, -54], FIRST, 0.9),
  block('Second cliff', 'rock', [-9.3, 9.3], [-82.6, -60.7], FIRST - 0.05),
  block('Second terrace', 'grass', [-9, 9], [-66.5, -60.5], SECOND, 2.3),
  block('Third cliff', 'rock', [-10.2, 10.2], [-82.4, -66.7], SECOND - 0.1),
  block('Top', 'grass', [-10, 10], [-82, -66.5], TOP, 4),
];

const middle = ([a, b]: [number, number]): number => (a + b) / 2;
/** Something that is seen: a shape at a place, with its colour or its picture. */
interface Look {
  at?: Triple;
  size?: Triple;
  degrees?: Triple;
  tint?: string;
  texture?: string;
  /** Metres that the picture covers. */
  covers?: number;
  unlit?: boolean;
  both?: boolean;
  /** A box that nobody walks through, in metres around the middle of the thing; `true` for one as large as the shape. */
  solid?: Triple | true;
}
async function thing(kit: Kit, name: string, mesh: string, look: Look, more: Json = {}, parent?: number): Promise<number> {
  const { at = [0, 0, 0], size, degrees, tint, texture, covers, unlit, both, solid } = look;
  return kit.entity(
    name,
    {
      Transform3D: { position: at.map(round), ...(degrees ? { rotation: turned(degrees) } : {}), ...(size ? { scale: size } : {}) },
      MeshRenderer: {
        mesh,
        ...(texture ? { texture } : {}),
        ...(covers ? { textureScale: covers } : {}),
        ...(tint ? { tint } : {}),
        ...(unlit ? { unlit } : {}),
        ...(both ? { doubleSided: true } : {}),
      },
      ...(solid ? { Collider3D: { shape: 'box', size: solid === true ? size : solid } } : {}),
      ...more,
    },
    parent,
  );
}

/** A tree: a trunk that stops who runs into it, and cones of leaves. */
async function tree(kit: Kit, name: string, [x, y, z]: Triple, high: number, tint: string): Promise<void> {
  const trunk = await kit.entity(name, {
    Transform3D: { position: [x, y, z] },
    MeshRenderer: { mesh: 'trunk', texture: 'planks', tint: '#a08468' },
    Collider3D: { shape: 'box', size: [0.5, 2, 0.5], offset: [0, 1, 0] },
  });
  for (const [i, [at, wide]] of (
    [
      [0.42, 1],
      [0.72, 0.74],
    ] as const
  ).entries())
    await thing(
      kit,
      `${name} leaves ${i + 1}`,
      'leaves-cone',
      { at: [0, high * at, 0], size: [high * 0.42 * wide, high * 0.46, high * 0.42 * wide], degrees: [0, i * 40, 0], tint, texture: 'leaves', covers: 1.6 },
      {},
      trunk,
    );
}

/** A lamp by the way. In the fog the next one is just in sight. */
async function lamp(kit: Kit, i: number, [x, y, z]: Triple): Promise<void> {
  const post = await thing(kit, `Lamp ${i}`, 'post', { at: [x, y, z], texture: 'planks', tint: '#8a7468' });
  await thing(kit, `Light ${i}`, 'cube', { at: [0, 1.55, 0], size: [0.26, 0.3, 0.26], degrees: [0, 45, 0], tint: '#ffd27a', unlit: true }, {}, post);
  await thing(kit, `Hat ${i}`, 'roof', { at: [0, 1.8, 0], size: [0.46, 0.22, 0.46], degrees: [0, 45, 0], tint: '#5d4a48' }, {}, post);
}

/** Where the breezes hide. The first is easy to find, and the last one only by somebody whom all the others carry. */
const HIDDEN: Triple[] = [
  [-6.4, 0, -4],
  [8.1, 1.65, -5.1],
  [6.9, 1, -21.6],
  [-7.8, 2.83, -19.7],
  [8.7, 1.15, -31.9],
  [-9.9, WOOD, -49.7],
  [-9.5, FIRST, -59.2],
  [9.4, PILLAR, -45.7],
];

/** Once around, for the sails of the mill. */
const TURN = [
  {
    property: 'rotation.z',
    keys: [
      [0, 0],
      [6, -2 * Math.PI],
    ],
  },
];

/** What is said. `found` and `missing` are variables of the game; whoever is met for the first time says more. */
const TALK = `== ama
[if missing == 0] -> all-of-them
[if found >= 5] -> enough
[if found > 0] -> some
[if met] -> look
[set met]
Ama: There you are! Mind the edges. In this fog nobody sees their own feet.
Ama: The wind has fallen asleep, up there on the hill.
[cinematic where-she-sleeps]
Ama: So my mill stands still, and the fog stays where it is.
Ama: Her little ones wanted to play hide-and-seek. That was a week ago, and nobody has found them.
- I will find them! -> find
- Where are they? -> look

== find
Ama: Each one blows some of the fog away. And they carry you a little when you jump!

== look
Ama: Look on top of things, and behind them. The lamps show the way to the hill.

== some
Ama: {found} already? The fog is thinner, do you see? Go on, {missing} are still hiding.

== enough
Ama: So many! With them you get up the hill. Go and wake their mother.

== all-of-them
Ama: All of them! Look at my mill! Now bring them home, up on the hill.

== asleep
She is as large as a house, and she sleeps. In her sleep she looks for somebody.
`;

/** What Ama tells. It is played in the middle of the talk, by the line `[cinematic where-she-sleeps]`. */
export const WHERE_SHE_SLEEPS: Film = {
  id: 'where-she-sleeps',
  name: 'Where she sleeps',
  seconds: 9,
  bars: 0.14,
  tracks: [
    {
      id: 'camera',
      type: 'camera',
      view: '3d',
      back: 0.8,
      shots: [
        {
          time: 0,
          name: 'Over the island',
          blend: 1,
          keys: [
            { time: 0, eye: [3, 6, -12], target: [2, 2, -28], fovY: 52 },
            { time: 4.5, eye: [0, 9, -40], target: [0, 4, -60], fovY: 52 },
          ],
        },
        {
          time: 5,
          name: 'There she sleeps',
          keys: [
            { time: 0, eye: [-7, 9.5, -62], target: [0, 7, -73], fovY: 52 },
            { time: 3, eye: [-3.5, 8.4, -65.5], target: [0, 6.6, -73.5], fovY: 52 },
          ],
        },
      ],
    },
    {
      id: 'text',
      type: 'text',
      entity: 'Subtitles',
      items: [
        { time: 1, seconds: 3.2, text: 'Over the pond, through the wood and up the hill:' },
        { time: 5.3, seconds: 3.2, text: 'that is where the wind has fallen asleep.' },
      ],
    },
    {
      id: 'look',
      type: 'look',
      keys: [
        { time: 0, fogNear: 8, fogFar: 60 },
        { time: 1.5, fogNear: 25, fogFar: 110 },
        { time: 8, fogNear: 25, fogFar: 110 },
        { time: 9, fogNear: 8, fogFar: 60 },
      ],
    },
  ],
};

/** What the tests of the recorded games look at on the way: as soon as something has happened, something has to be so. */
const MOMENTS: readonly (readonly [name: string, when: (vars: Json) => boolean, assert: Json[]])[] = [
  [
    'Ama is telling what happened, and the title is gone',
    (v) => v.met === true,
    [
      { var: 'found', equals: 0 },
      { entity: { name: 'Title 2' }, component: 'Text2D', path: '/visible', equals: false },
    ],
  ],
  [
    'the first breeze sat on the beach',
    (v) => v.missing === 7,
    [
      { var: 'found', equals: 1 },
      { entity: { name: 'Count' }, component: 'Text2D', path: '/visible', equals: true },
    ],
  ],
  ['another one was on the roof of the shed', (v) => v.found === 4, [{ entity: { name: 'Hero' }, component: 'Transform3D', path: '/position/1', gte: 2.8 }]],
  [
    'five carry the hero up the hill, and the wind wakes up',
    (v) => v.state === 'home',
    [{ entity: { name: 'Hero' }, component: 'Transform3D', path: '/position/1', gte: 5.9 }],
  ],
];

/** A game that the bot wins, with so many of the breezes. */
const won = (name: string, says: string, finds: number): Run => ({
  name,
  says,
  bot: { finds },
  play(p) {
    p.play({}, 60);
    p.play({ buttons: ['jump'] }, 4);
    const moments = [...MOMENTS];
    while (moments.length > 0) {
      if (p.steps > 9000) throw new Error(`it never came to this: ${moments[0]?.[0]}`);
      follow(p);
      const [moment = '', when, assert = []] = moments[0] ?? [];
      if (!when?.(p.vars())) continue;
      p.check(moment, [...assert]);
      moments.shift();
    }
    p.play({}, 480);
  },
  ends: [
    { var: 'state', equals: 'home' },
    { var: 'found', equals: finds },
    { entity: { name: 'Again' }, component: 'Text2D', path: '/visible', equals: true },
  ],
});
/** Does what the bot says. */
function follow(p: Parameters<Run['play']>[0]): void {
  const [x = 0, y = 0, jump = 0] = (p.vars().bot ?? []) as number[];
  p.play({ ...(x === 0 && y === 0 ? {} : { move: [Math.round(x * 127), Math.round(y * 127)] }), ...(jump === 0 ? {} : { buttons: ['jump'] }) });
}

export const whereTheWindSleeps: Template = {
  id: 'where-the-wind-sleeps',
  name: 'Where the Wind Sleeps',
  kind: 'hybrid',
  runs: [
    won('five-are-enough', 'The hero talks to Ama, finds the five breezes on the beach, the meadow and the pond, gets up the hill and wakes the wind.', 5),
    won('all-of-them', 'All eight breezes are found, also the one on the pillar, to which only the seven others carry the hero.', 8),
    {
      name: 'nobody-was-found',
      says: 'Without a single breeze, the hero gets over the pond, but not up the first edge of the hill.',
      bot: { finds: 0 },
      play(p) {
        p.play({}, 60);
        p.play({ buttons: ['jump'] }, 4);
        while (p.steps < 1500) follow(p);
      },
      ends: [
        { var: 'found', equals: 0 },
        { var: 'state', equals: 'play' },
        { entity: { name: 'Hero' }, component: 'Transform3D', path: '/position/1', lte: 2.3 },
        { entity: { name: 'Hero' }, component: 'Transform3D', path: '/position/2', gte: -54 },
        { entity: { name: 'Hero' }, component: 'Transform3D', path: '/position/2', lte: -53 },
      ],
    },
  ],
  async build(kit: Kit) {
    await kit.call('project.update', {
      settings: {
        simulation: { seed: 8 },
        render2d: { virtualWidth: WIDE, virtualHeight: HIGH, displayAspect: 'square', scaling: 'fit' },
        render3d: { preset: 'authentic-3d-retro', internalWidth: WIDE, internalHeight: HIGH, affine: 0.3 },
        input: { actions: { attack: null } },
      },
    });
    await kit.variables({ state: 'text', found: 'int', all: 'int', missing: 'int', row: 'list', met: 'bool', glad: 'bool', seconds: 'number', clock: 'text' });

    // -- pictures and shapes
    const pictures = {
      ground: art.groundPicture(),
      planks: art.planksPicture(),
      wall: art.wallPicture(),
      shingles: art.shinglesPicture(),
      leaves: art.leavesPicture(),
      water: art.waterPicture(),
      cloth: art.clothPicture(),
      shadow: art.shadowPicture(),
    };
    for (const [id, image] of Object.entries(pictures)) await kit.texture(id, image);
    await kit.sheet('face', art.facePicture(), { cell: [16, 16], pivot: 'center' });
    await kit.sheet('white', art.whitePicture(), { cell: [16, 16], pivot: 'center' });
    await kit.film(WHERE_SHE_SLEEPS);
    await kit.call('dialogue.write', { id: 'island', text: TALK });
    await kit.call('dialogue.setCharacter', { id: 'ama', name: 'Ama', color: '#ffd9a0' });
    await kit.call('asset.add', { id: 'letters', kind: 'atlas', source: 'builtin:letters' });
    const shape = (id: string, primitive: string, more: Json = {}): Promise<Json> => kit.call('mesh.createPrimitive', { id, primitive, ...more });
    for (const [kind, colors] of Object.entries(MADE_OF)) await shape(kind, 'cube', { colors: [...colors] });
    await shape('cube', 'cube');
    await shape('roof', 'cone', { segments: 4 });
    await shape('round-roof', 'cone', { segments: 8 });
    await shape('leaves-cone', 'cone', { segments: 7, colors: ['#ffffff', '#8c9a86'] });
    await shape('trunk', 'cylinder', { size: [0.34, 2.4, 0.34], segments: 5, taper: [0.7, 0.7] });
    await shape('post', 'cylinder', { size: [0.12, 3, 0.12], segments: 5 });
    await shape('tower', 'cylinder', { size: [3.6, 5.4, 3.6], segments: 8, taper: [0.68, 0.68], colors: ['#ffffff', '#d5d0c4'] });
    await shape('cloud', 'sphere', { segments: 10, smooth: true, colors: ['#ffffff', '#b4c9da'] });
    await shape('hull', 'cube', { taper: [1.25, 1.12], colors: ['#ffffff', '#9a8f88'] });

    // -- the island
    const { scene } = kit;
    await kit.call('scene.update', { id: scene, name: 'The island', environment: { clearColor: '#93a7b4', fogColor: '#93a7b4', fogNear: 8, fogFar: 60 } });
    const camera = await kit.idOf('Camera');
    const sun = await kit.idOf('Sun');
    await kit.call('component.set', { scene, entity: sun, name: 'Light', value: { direction: [-0.45, -1, -0.55], color: '#c9d2da', ambient: '#66748a' } });
    for (const { name, x, z, top, foot, of } of ISLAND) {
      const size: Triple = [round(x[1] - x[0]), round(top - foot), round(z[1] - z[0])];
      await thing(kit, name, of, { at: [middle(x), (top + foot) / 2, middle(z)], size, texture: 'ground', covers: 2.5, solid: true });
    }
    await thing(kit, 'Sea', 'cube', { at: [0, SEA - 0.5, -38], size: [240, 1, 240], tint: '#5b8ea6', texture: 'water', covers: 4 });

    // The boat that the hero came in lies half in the water.
    const wood = { texture: 'planks', covers: 1.4, tint: '#c7805a' };
    const boat = await thing(
      kit,
      'Boat',
      'hull',
      { at: [-8.9, 0.15, -0.8], size: [1.5, 0.8, 3.2], degrees: [0, 24, -7], ...wood },
      { Collider3D: { shape: 'box', size: [2.2, 1.6, 3.2] } },
    );
    await thing(kit, 'Mast', 'post', { at: [0, 1.9, 0], size: [0.7, 1.2, 0.35], tint: '#8a6a50' }, {}, boat);
    await thing(kit, 'Sail', 'cube', { at: [0.42, 2.5, 0.1], size: [0.8, 2, 0.02], degrees: [0, 0, 3], texture: 'cloth', covers: 0.9 }, {}, boat);

    // The mill on the meadow. Its sails stand still without the wind.
    const mill = await thing(
      kit,
      'Mill',
      'tower',
      { at: [6.2, 3.7, -18.5], texture: 'wall', covers: 2 },
      { Collider3D: { shape: 'box', size: [3.2, 5.4, 3.2] } },
    );
    await thing(kit, 'Mill roof', 'round-roof', { at: [0, 3.6, 0], size: [3.2, 1.9, 3.2], tint: '#c05a48', texture: 'shingles', covers: 1.4 }, {}, mill);
    await thing(
      kit,
      'Mill door',
      'cube',
      { at: [-0.4, -1.85, 1.62], size: [0.9, 1.7, 0.2], degrees: [-6, 0, 0], tint: '#8a5a44', texture: 'planks', covers: 1.6 },
      {},
      mill,
    );
    await thing(kit, 'Mill window', 'cube', { at: [0, 0.5, 1.42], size: [0.55, 0.7, 0.2], degrees: [-6, 0, 0], tint: '#ffd27a', unlit: true }, {}, mill);
    const sails = await kit.entity('Sails', { Transform3D: { position: [6.2, 6.1, -16.7] } });
    await thing(kit, 'Axle', 'cube', { at: [0, 0, 0], size: [0.34, 0.34, 0.6], tint: '#6d5648' }, {}, sails);
    for (let i = 0; i < 4; i++) {
      const arm = await kit.entity(`Sail arm ${i + 1}`, { Transform3D: { rotation: turned([0, 0, i * 90]) } }, sails);
      await thing(kit, `Sail pole ${i + 1}`, 'cube', { at: [0, 1.4, 0.1], size: [0.1, 2.8, 0.08], tint: '#6d5648' }, {}, arm);
      await thing(kit, `Sail cloth ${i + 1}`, 'cube', { at: [0.32, 1.65, 0.1], size: [0.62, 2.1, 0.03], texture: 'cloth', covers: 0.7 }, {}, arm);
    }

    // A shed that can be climbed.
    await thing(kit, 'Shed', 'cube', {
      at: [-7.2, 1.85, -19.4],
      size: [3, 1.7, 2.4],
      texture: 'planks',
      covers: 1.5,
      tint: '#b98a68',
      solid: true,
    });
    await thing(kit, 'Shed roof', 'cube', { at: [-7.2, 2.76, -19.4], size: [3.4, 0.14, 2.8], texture: 'shingles', covers: 1.2, tint: '#7d6a86', solid: true });
    await thing(kit, 'Shed door', 'cube', { at: [-6.8, 1.65, -18.18], size: [0.9, 1.3, 0.06], texture: 'planks', covers: 1.2, tint: '#7a5a48' });
    await thing(kit, 'Crate', 'cube', { at: [-4.8, 1.5, -18.8], size: [1, 1, 1], texture: 'planks', covers: 1, tint: '#d8a870', solid: true });

    for (const [i, at] of (
      [
        [-1.9, 0, -7.4],
        [2, 1, -12.6],
        [-1.6, 1, -18.6],
        [1.8, 1, -24.6],
        [-1.8, WOOD, -38.6],
        [-4.6, WOOD, -44],
        [0.8, WOOD, -49.4],
        [-3, FIRST, -56.4],
        [2.6, SECOND, -62.4],
      ] as Triple[]
    ).entries())
      await lamp(kit, i + 1, at);

    const roll = chance('the wood');
    const greens = ['#6f9f58', '#5c8f5e', '#7dab55', '#4f8262'];
    const trees: Triple[] = [
      [-9.4, 1, -12.6],
      [-10, 1, -23.8],
      [9.8, 1, -12.4],
      [8.6, 1.15, -32.6],
      [-10.6, WOOD, -39],
      [-7.2, WOOD, -41],
      [-10.2, WOOD, -43.4],
      [4.6, WOOD, -39],
      [8.4, WOOD, -40.4],
      [2.6, WOOD, -43.6],
      [6, WOOD, -45.4],
      [-1.6, WOOD, -46.4],
      [-6.4, WOOD, -50.8],
      [-10.4, WOOD, -52.4],
      [4.4, WOOD, -51.2],
      [8.8, WOOD, -51.8],
      [10.8, WOOD, -48.6],
      [-9.6, FIRST, -56],
      [9.4, FIRST, -55.6],
      [7.4, SECOND, -62],
      [-7.8, SECOND, -65],
    ];
    for (const [i, at] of trees.entries()) await tree(kit, `Tree ${i + 1}`, at, 2.5 + roll() * 1.1, i % 9 === 4 ? '#d98a4a' : (greens[i % 4] as string));

    // -- what moves, who is there, and what is on the screen
    await kit.scripts();
    const script = (entity: number, name: string, props: Json): Promise<Json> =>
      kit.call('component.set', { scene, entity, name: 'Script', value: { script: `${name}-script`, props } });
    await script(sun, 'weather', { see: 8, further: 4 });
    await kit.call('animation3D.create', { scene, entity: sails, name: 'turn', duration: 6, interpolation: 'linear', tracks: TURN });
    const still = await kit.component(sails, 'AnimationPlayer');
    await kit.call('component.set', { scene, entity: sails, name: 'AnimationPlayer', value: { ...still, speed: 0 } });
    await script(sails, 'mill', { push: 0.12 });
    await script(await kit.entity('Game', { Transform3D: {} }), 'game', { deep: -1.2 });
    const hero = await theHero(kit);
    await thing(
      kit,
      'Shadow',
      'cube',
      { at: [0, 0.03, 1.5], size: [0.9, 0.001, 0.9], texture: 'shadow', unlit: true },
      { Script: { script: 'shadow-script', props: { wide: 0.9 } } },
    );
    const view = await kit.entity('View', { Transform3D: { position: [0, 0, 2.5] }, Script: { script: 'view-script', props: { quick: 8 } } });
    const looks = { follow: view, offset: [0, 4.6, 6.8], lookOffset: [0, 0.8, -1.4], fovY: 52, near: 0.2, far: 170 };
    await kit.call('component.set', { scene, entity: camera, name: 'Camera3D', value: looks });
    await theMiller(kit);
    await theBreezes(kit, HIDDEN);
    await theWind(kit, [0, TOP, -73.5]);
    await whisper(
      kit,
      'Whisper at the hill',
      [0, 2, -53],
      [22, 2.4, 1.6],
      'The edges of the hill are high. The more breezes are with you, the higher you jump.',
    );
    await whisper(kit, 'Whisper at the tail', [-5, TOP + 0.9, -67.6], [6, 2, 2.4], 'It is soft. And warm.');
    await theScreen(kit);

    await kit.sounds(['step', 'jump', 'land', 'magic', 'splash', 'talk-high', 'calm', 'wind', 'victory'], { main: { music: 'calm', ambience: 'wind' } });
    await kit.call('dialogue.setCharacter', { id: 'ama', voice: 'talk-high' });
    await footsteps(kit, hero);
    await kit.subtitles();
    await kit.direct(WHERE_SHE_SLEEPS);
  },
};

/** A place where some words appear. */
async function whisper(kit: Kit, name: string, position: Triple, size: Triple, says: string): Promise<void> {
  await kit.entity(name, {
    Transform3D: { position },
    Collider3D: { shape: 'box', size, trigger: true },
    Script: { script: 'whisper-script', props: { says, stays: 5, once: true } },
  });
}

/** What is written on the picture. */
async function theScreen(kit: Kit): Promise<void> {
  const [centre, gold] = [WIDE / 2, '#ffe58a'];
  const words = (tag: string, name: string, y: number, text: string, more: Json = {}, scale = 1): Promise<number> =>
    kit.text(name, [centre, y], text, { align: 'center', valign: 'middle', shadow: '#2a3a4e', visible: tag === 'title', ...more }, scale, [tag]);
  await words('title', 'Title 1', 44, 'Where the');
  await words('title', 'Title 2', 66, 'Wind Sleeps', {}, 3);
  await words('title', 'Begin', 212, 'Press jump to begin', { tint: gold });
  await words('end', 'The end', 182, 'The wind is awake', {}, 2);
  await words('end', 'Little ones', 201, '{found} of {all} little ones came home');
  await words('end', 'Time', 212, 'in {clock}');
  await words('end', 'Again', 228, 'Press jump to play again', { tint: gold });
  await kit.entity('Face', {
    Transform2D: { position: [18, 18] },
    SpriteRenderer: { atlas: 'face', space: 'screen', layer: 100, visible: false },
    Tags: ['count'],
  });
  await kit.text('Count', [30, 12], '{found}/{all}', { shadow: '#2a3a4e', visible: false }, 1, ['count']);
  await kit.text('Whisper', [centre, 206], '', { align: 'center', valign: 'middle', width: 260, shadow: '#2a3a4e' });
  await kit.dialogue(
    { dialogue: 'island', layout: 'box', name: 'Talk', autoplay: false },
    {
      edge: '#22304a',
      box: { line: '#cfe3ee', from: '#3d5a78f2', to: '#2a3f5cf2' },
      button: { line: '#ffe58a', from: '#5f7f9cf6', to: '#446482f6' },
      mark: '#ffe58a',
    },
    '#f4fbff',
  );
  await kit.entity('Curtain', {
    Transform2D: { position: [centre, HIGH / 2], scale: [WIDE / 16, HIGH / 16] },
    SpriteRenderer: { atlas: 'white', space: 'screen', layer: 200, tint: '#93a7b400' },
  });
}
