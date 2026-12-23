/** The pictures of Tin Garden: a robot that is a watering can, a garden that is dry and one that is not, and the beetles in it. Drawn by this file and by nothing else. */
import type { ImageData8 } from '@retro32/runtime';
import { type Colour, chance, colours, fading, frames, letters, limb, mix, type Paint, type Painter, ridge, tube } from './art.ts';

const C = colours({
  line: '#22303f',
  tin: '#46b3a6',
  tinLight: '#8fe3cf',
  tinDark: '#2b7f86',
  tinDeep: '#1f5f6e',
  metal: '#c8d5dc',
  metalLight: '#f3f8f7',
  metalDark: '#8395a5',
  screen: '#1c2b3b',
  eye: '#d9fff0',
  sprout: '#7fd45a',
  sproutLight: '#b8f07e',
  sproutDark: '#3f9a4d',
  drop: '#6fd0f5',
  dropLight: '#d6f6ff',
  dropDark: '#3a93cf',
  rust: '#c9623c',
  rustLight: '#f09a5e',
  rustDark: '#8a3b34',
  dust: '#d9c79c',
  dustDark: '#a98f66',
  cap: '#e4574f',
  capLight: '#ff9180',
  capDark: '#a8344a',
  cream: '#fff0d4',
  creamDark: '#d9bd95',
  wasp: '#f6bd3a',
  waspLight: '#ffe58a',
  waspDark: '#c47f22',
  wing: '#e6f7ff',
  stone: '#b9b7b0',
  stoneLight: '#e2ded2',
  stoneDark: '#837f86',
  stoneDeep: '#5d5a68',
  bramble: '#7c4a8c',
  brambleLight: '#b583c4',
  brambleDark: '#53326a',
  heart: '#ee4d64',
  heartLight: '#ff9fa9',
  white: '#ffffff',
  iron: '#3d5a5e',
  ironLight: '#6f9490',
  ironDark: '#26393f',
});

// -- the robot ---------------------------------------------------------------------------------------------

interface Pose {
  /** Where the two feet are from the middle of the body. */
  feet: readonly [readonly [number, number], readonly [number, number]];
  /** How far the body is above where it stands. */
  lift?: number;
  /** How far the body leans forward at its top. */
  lean?: number;
  /** Which way the sprout on its head bends: back when it is positive. */
  sprout?: number;
  eyes?: 'open' | 'shut' | 'hurt' | 'glad';
  /** How much wider and lower it is than usual. */
  squash?: number;
  /** The end of the spout goes down to pour. */
  pour?: boolean;
}

/** The robot in a frame of 32 by 32, looking to the right; its feet are at the bottom. */
function robot({ feet, lift = 0, lean = 0, sprout = 0, eyes = 'open', squash = 0, pour = false }: Pose): Painter {
  return (p) => {
    const [x, bottom] = [15, 27 - lift];
    const [half, high] = [7.5 + squash, 14 - squash * 1.4];
    const top = bottom - high;
    // The far foot is darker.
    for (const [i, c] of [
      [0, C.tinDeep],
      [1, C.metalDark],
    ] as const) {
      const [fx, fy] = feet[i] as readonly [number, number];
      const [ax, ay] = [x + (i === 0 ? 1.5 : -1.5) + fx, Math.min(30, 30 - fy)];
      limb(p, x + (i === 0 ? 2 : -2), bottom - 1, ax, ay - 1, 2, c);
      p.box(ax - 2, ay - 1, 5, 2, i === 0 ? C.tinDeep : C.line);
      p.box(ax - 2, ay - 1, 4, 1, i === 0 ? C.tinDeep : C.metalDark);
    }
    const slant = (y: number): number => (lean * (bottom - y)) / high;
    // The handle behind it.
    tube(
      p,
      [
        [x - half + 2 + slant(top), top + 1.5],
        [x - half - 6 + slant(top + 6), top + 4],
        [x - half + 1, bottom - 3],
      ],
      [1.1, 1.1, 1.1],
      C.metal,
    );
    // The spout in front of it, with a rose at its end that is wider than the pipe.
    const [sx, sy, tx, ty] = pour ? [x + half + 4, bottom - 5, 0.8, 0.6] : [x + half + 3.6 + lean * 0.4, top + 6, 0.62, -0.78];
    tube(
      p,
      [
        [x + half - 2, bottom - 4],
        [x + half + 1.6, bottom - 4.4],
        [sx, sy],
      ],
      [2, 1.5, 1.2],
      C.metalDark,
    );
    const rose = (from: number, to: number, wide: number, c: Colour): void => {
      const [ax, ay, bx, by] = [sx + tx * from, sy + ty * from, sx + tx * to, sy + ty * to];
      p.shape([ax - ty, ay + tx, ax + ty, ay - tx, bx + ty * wide, by - tx * wide, bx - ty * wide, by + tx * wide], c);
    };
    rose(0, 2.6, 3, C.metal);
    rose(2.2, 4, 3.4, C.metalLight);
    // The can: light from above and from the left.
    for (let y = Math.round(top); y < Math.round(bottom); y++) {
      const part = (y - top) / high;
      const round = part < 0.16 ? 1.6 - part * 8 : part > 0.88 ? (part - 0.88) * 12 : 0;
      const [l, r] = [Math.round(x - half + round + slant(y)), Math.round(x + half - round + slant(y))];
      for (let i = l; i < r; i++) p.dot(i, y, part > 0.86 ? C.tinDeep : i > r - 3 ? C.tinDark : C.tin);
      p.box(l, y, 2, 1, part > 0.86 ? C.tinDark : C.tinLight);
    }
    const s = Math.round(slant(top));
    p.box(x - half + 2 + s, top + 1, half * 2 - 4, 1, C.tinLight);
    p.box(x - half + 1, bottom - 4, half * 2 - 2, 1, C.tinDark);
    // The screen that it looks out of.
    const [ex, ey] = [Math.round(x - 1 + slant(top + 6)), Math.round(top + 3 - squash * 0.3)];
    p.box(ex, ey + 1, 9, 5, C.screen).box(ex + 1, ey, 7, 7, C.screen);
    if (eyes === 'open') p.box(ex + 2, ey + 2, 2, 3, C.eye).box(ex + 6, ey + 2, 2, 3, C.eye);
    else if (eyes === 'shut') p.box(ex + 2, ey + 4, 2, 1, C.eye).box(ex + 6, ey + 4, 2, 1, C.eye);
    else for (const eye of [0, 4]) letters(p, eyes === 'hurt' ? ['x.x', '.x.', 'x.x'] : ['.x.', 'x.x'], { x: C.eye }, ex + 1 + eye, ey + 2);
    p.box(ex + 1, ey, 3, 1, mix(C.screen, C.metal, 0.35));
    p.edge(C.line);
    // The sprout is thin and has no line around it, only a dark side.
    const [hx, hy] = [Math.round(x - 1 + slant(top)), Math.round(top) - 1];
    const [mx, my] = [hx - Math.round(sprout), hy - 3];
    limb(p, hx, hy, mx, my, 1, C.sproutDark);
    const leaf = (side: -1 | 1, up: number): void => {
      for (let i = 0; i < 4; i++) {
        const y = Math.round(my - up * (i === 3 ? 2 : i > 0 ? 1 : 0));
        p.box(mx + side * i, y - 1, 1, 2, i < 3 ? C.sprout : C.sproutLight).dot(mx + side * i, y - 1, C.sproutLight);
        p.dot(mx + side * i, y + 1, C.sproutDark);
      }
    };
    leaf(-1, sprout > 0 ? -0.6 : 0.8);
    leaf(1, sprout < 0 ? -0.6 : 0.8);
  };
}

const STAND: Pose['feet'] = [
  [0, 0],
  [0, 0],
];

/** Six pictures of small quick steps. */
const RUN: readonly Pose[] = [
  {
    feet: [
      [5, 0],
      [-5, 2],
    ],
    lean: 1,
    sprout: 1,
  },
  {
    feet: [
      [3, 0],
      [-3, 4],
    ],
    lift: 0,
    lean: 1.5,
    sprout: 2,
  },
  {
    feet: [
      [-1, 0],
      [2, 4],
    ],
    lift: 1,
    lean: 1,
    sprout: 1,
  },
  {
    feet: [
      [-5, 2],
      [5, 0],
    ],
    lift: 0,
    lean: 1,
    sprout: 1,
  },
  {
    feet: [
      [-3, 4],
      [3, 0],
    ],
    lift: 0,
    lean: 1.5,
    sprout: 2,
  },
  {
    feet: [
      [2, 4],
      [-1, 0],
    ],
    lift: 1,
    lean: 1,
    sprout: 1,
  },
];

/** Frames: 0 to 3 wait, 4 to 9 run, 10 up, 11 down, 12 lands, 13 pours, 14 hurt, 15 glad. */
export const robotPicture = (): ImageData8 =>
  frames(
    32,
    32,
    [
      robot({ feet: STAND }),
      robot({ feet: STAND, lift: -1, squash: 0.4, sprout: 0.6 }),
      robot({ feet: STAND, eyes: 'shut' }),
      robot({ feet: STAND, sprout: -1 }),
      ...RUN.map(robot),
      robot({
        feet: [
          [2, 1],
          [-3, -1],
        ],
        lift: 3,
        lean: 0.5,
        sprout: 2,
        squash: -0.5,
      }),
      robot({
        feet: [
          [3, 4],
          [-3, 5],
        ],
        lift: 3,
        lean: 0,
        sprout: -2,
      }),
      robot({
        feet: [
          [2, 0],
          [-2, 0],
        ],
        lift: -1,
        squash: 1.6,
        sprout: 1,
        eyes: 'shut',
      }),
      robot({
        feet: [
          [1, 0],
          [-2, 0],
        ],
        lean: 2,
        sprout: -1,
        eyes: 'glad',
        pour: true,
      }),
      robot({
        feet: [
          [4, 3],
          [-4, 4],
        ],
        lift: 3,
        lean: -2,
        sprout: -2,
        eyes: 'hurt',
      }),
      robot({
        feet: [
          [2, 5],
          [-2, 5],
        ],
        lift: 4,
        sprout: 0,
        eyes: 'glad',
        squash: -0.5,
      }),
    ],
    8,
  );

// -- the ground and what grows on it --------------------------------------------------------------------------

/** What a garden looks like: one that is dry, and one that is not. */
interface Garden {
  grass: Colour;
  grassLight: Colour;
  grassDark: Colour;
  earth: Colour;
  earthLight: Colour;
  earthDark: Colour;
  earthDeep: Colour;
  petals: readonly [Colour, Colour, Colour];
}

const DRY: Garden = {
  ...colours({
    grass: '#c9a45c',
    grassLight: '#ead08a',
    grassDark: '#96713f',
    earth: '#8f7360',
    earthLight: '#a88b74',
    earthDark: '#735a4f',
    earthDeep: '#57434a',
  }),
  petals: [C.dustDark, C.dustDark, C.dustDark],
};

const FRESH: Garden = {
  ...colours({
    grass: '#58b95a',
    grassLight: '#a5e06a',
    grassDark: '#2f8a5a',
    earth: '#9a5b45',
    earthLight: '#bd7852',
    earthDark: '#74404a',
    earthDeep: '#50304a',
  }),
  petals: [C.white, C.capLight, C.waspLight],
};

/** The numbers of the tiles. A tile of the dry garden and the same one of the fresh garden are `FRESHER` apart. */
export const TILE = {
  // Ground that has air above it: its left end, its middle, its right end, and a single column.
  left: 0,
  top: 1,
  right: 2,
  alone: 3,
  // The same without air above it.
  earthLeft: 4,
  earth: 5,
  earthRight: 6,
  earthAlone: 7,
  // What grows on the ground. One can walk through it.
  tuft: 16,
  grass: 17,
  daisy: 18,
  bushLeft: 19,
  bushRight: 20,
  reed: 21,
  fern: 22,
  vine: 23,
  // These look the same in both gardens.
  pipeLeft: 32,
  pipe: 33,
  pipeRight: 34,
  pipeAlone: 35,
  brick: 36,
  brickToo: 37,
  thorns: 38,
  stones: 39,
  // The dark of a gap, which one falls through: where it begins, and further down.
  holeTop: 40,
  hole: 41,
} as const;
export const FRESHER = 8;

/** Ground: earth with light and dark stones in it, grass on it if there is air above, and dark edges where there is air beside it. */
const ground =
  (garden: Garden, { grass, left, right, seed }: { grass: boolean; left: boolean; right: boolean; seed: string }): Painter =>
  (p) => {
    const dice = chance(seed);
    p.box(0, 0, 16, 16, garden.earth);
    for (let i = 0; i < 5; i++) {
      const [x, y, wide] = [Math.floor(dice() * 13), 1 + Math.floor(dice() * 13), 2 + Math.floor(dice() * 3)];
      p.box(x, y, wide, 2, garden.earthLight).box(x, y + 1, wide, 1, garden.earthDark);
    }
    for (let i = 0; i < 7; i++) p.dot(Math.floor(dice() * 16), Math.floor(dice() * 16), dice() < 0.5 ? garden.earthDark : garden.earthLight);
    if (left) p.box(0, 0, 1, 16, garden.earthDeep).box(1, 0, 1, 16, garden.earthDark);
    if (right) p.box(15, 0, 1, 16, garden.earthDeep).box(14, 0, 1, 16, garden.earthDark);
    if (!grass) return;
    // The earth under the grass is dark; then the grass hangs over it in teeth of different lengths.
    p.box(0, 5, 16, 3, garden.earthDark);
    const teeth = [6, 7, 5, 6, 8, 6, 5, 7, 6, 5, 7, 8, 6, 5, 6, 7];
    for (let x = 0; x < 16; x++) {
      const deep = teeth[x] as number;
      p.box(x, 0, 1, deep, garden.grass)
        .box(x, deep - 2, 1, 2, garden.grassDark)
        .box(x, 0, 1, 2, garden.grassLight);
      if ((x * 5) % 7 < 2) p.dot(x, 3, garden.grassLight);
    }
    // The ends are round.
    if (left) {
      p.dot(0, 0, NONE).dot(0, 1, garden.grass).box(0, 7, 1, 2, garden.grassDark);
      p.box(0, 2, 1, 5, garden.grassDark);
    }
    if (right) {
      p.dot(15, 0, NONE).dot(15, 1, garden.grass).box(15, 7, 1, 2, garden.grassDark);
      p.box(15, 2, 1, 5, garden.grassDark);
    }
  };

const NONE: Colour = [0, 0, 0, 0];

/** A blade that starts at the bottom of the tile and bends to one side. */
const blade = (p: Paint, x: number, high: number, bend: number, c: Colour): void => {
  for (let i = 0; i < high; i++) p.dot(Math.round(x + bend * (i / high) ** 2), 15 - i, c);
};

const plants = (g: Garden, dry: boolean): Painter[] => [
  // A tuft.
  (p) => {
    for (const [x, high, bend, c] of [
      [3, 5, -3, g.grassDark],
      [5, 8, -2, g.grass],
      [7, 10, 1, g.grassLight],
      [8, 7, 2, g.grassDark],
      [10, 9, 3, g.grass],
      [12, 5, 3, g.grassDark],
    ] as const)
      blade(p, x, high, bend, c);
  },
  // Low grass along the whole tile.
  (p) => {
    for (let x = 0; x < 16; x++) blade(p, x, 2 + ((x * 7) % 5), ((x * 3) % 5) - 2, [g.grassDark, g.grass, g.grassLight][(x * 5) % 3] as Colour);
  },
  // Daisies. In a dry garden they let their heads hang.
  (p) => {
    for (const [i, [x, high]] of (
      [
        [3, 7],
        [8, 11],
        [12, 6],
      ] as const
    ).entries()) {
      blade(p, x, high, dry ? 3 : i - 1, g.grassDark);
      const [hx, hy] = [Math.round(x + (dry ? 3 : i - 1)), 15 - high + (dry ? 2 : 0)];
      if (dry) p.box(hx, hy, 2, 2, g.petals[i] as Colour);
      else p.box(hx - 1, hy - 1, 3, 3, g.petals[i] as Colour).dot(hx, hy, i === 2 ? C.capDark : C.wasp);
    }
    blade(p, 5, 4, -2, g.grass);
    blade(p, 10, 4, 2, g.grass);
  },
  ...([0, -16] as const).map(
    (shift): Painter =>
      // A bush that is two tiles wide.
      (p) => {
        for (const [x, y, rx, ry, c] of [
          [8, 11, 7, 6, g.grassDark],
          [24, 11, 7, 6, g.grassDark],
          [16, 8, 9, 7, g.grassDark],
          [15, 8, 7, 5.5, g.grass],
          [8, 10.5, 5, 4, g.grass],
          [24, 11, 5, 4, g.grass],
        ] as const)
          p.oval(x + shift, y, rx, ry, c);
        const dice = chance(dry ? 'dry bush' : 'fresh bush');
        for (let i = 0; i < 26; i++) {
          const [x, y] = [Math.floor(3 + dice() * 26) + shift, Math.floor(2 + dice() * 9)];
          if (p.has(x, y - 1) && p.has(x + 1, y - 1)) p.box(x, y, 2, 1, i % 3 === 0 ? g.grassLight : i % 3 === 1 ? g.grass : g.grassDark);
        }
        if (!dry)
          for (const [x, y, i] of [
            [7, 8, 1],
            [14, 5, 0],
            [20, 8, 2],
            [26, 10, 1],
          ] as const)
            p.box(x + shift, y, 2, 2, g.petals[i]);
        p.box(1 + shift, 15, 30, 1, g.grassDark);
      },
  ),
  // Reeds.
  (p) => {
    for (const [x, high, bend] of [
      [4, 12, -1],
      [8, 15, 1],
      [11, 10, 2],
    ] as const) {
      blade(p, x, high, bend, g.grassDark);
      p.box(x + bend - 1, 15 - high, 2, 5, dry ? g.earthDark : g.earth).dot(x + bend - 1, 15 - high, g.earthLight);
    }
    blade(p, 6, 7, -3, g.grass);
    blade(p, 10, 6, 4, g.grass);
  },
  // A fern.
  (p) => {
    for (const [bend, high] of [
      [-7, 7],
      [-4, 11],
      [4, 11],
      [7, 7],
      [0, 12],
    ] as const)
      for (let i = 0; i < high; i++) {
        const x = Math.round(8 + bend * (i / high) ** 1.4);
        p.dot(x, 15 - i, g.grassDark);
        if (i > 1 && i % 2 === 0) p.dot(x - 1, 15 - i, g.grass).dot(x + 1, 15 - i, g.grassLight);
      }
  },
  // A vine that hangs down from what is above it.
  (p) => {
    for (const [x, long, step] of [
      [4, 13, 0],
      [9, 9, 1],
      [12, 15, 2],
    ] as const)
      for (let y = 0; y < long; y++) {
        p.dot(x + (Math.floor((y + step) / 3) % 2), y, g.grassDark);
        if ((y + step) % 3 === 1) p.box(x - 1 + ((y + step) % 2) * 2, y, 2, 1, y % 2 === 0 ? g.grass : g.grassLight);
      }
  },
];

const pipe =
  (left: boolean, right: boolean): Painter =>
  (p) => {
    for (const [y, c] of [C.line, C.metalLight, C.metal, C.metal, C.metalDark, C.metalDark, C.tinDeep, C.line].entries()) p.box(0, y, 16, 1, c);
    // The ends have a collar, and in the middle there are rivets.
    for (const [end, x] of [
      [left, 0],
      [right, 11],
    ] as const)
      if (end) {
        p.box(x, 0, 5, 10, C.line);
        for (const [i, c] of [C.metalLight, C.metal, C.metal, C.metal, C.metalDark, C.metalDark, C.metalDark, C.tinDeep].entries())
          p.box(x + 1, 1 + i, 3, 1, c);
      }
    if (!left && !right) p.box(7, 2, 2, 2, C.metalDark).dot(7, 2, C.white);
  };

const brick =
  (seed: string): Painter =>
  (p) => {
    const dice = chance(seed);
    p.box(0, 0, 16, 16, C.stoneDeep);
    for (const [y, xs] of [
      [0, [0, 8]],
      [5, [-4, 4, 12]],
      [10, [0, 8]],
    ] as const)
      for (const x of xs) {
        const c = mix(C.stone, C.stoneDark, Math.floor(dice() * 3) * 0.22);
        p.box(x, y, 7, y === 10 ? 5 : 4, c).box(x, y, 7, 1, C.stoneLight);
        p.box(x + 6, y + 1, 1, 3, C.stoneDark);
        if (dice() < 0.4) p.box(x + 1 + Math.floor(dice() * 3), y + 2, 2, 1, C.stoneDark);
      }
  };

/** Brambles: two dark stems that cross, with pale thorns. */
const thorns: Painter = (p) => {
  tube(
    p,
    [
      [1, 15],
      [3, 1],
      [14, 15],
    ],
    [1.6, 1.8, 1.6],
    C.brambleDark,
  );
  tube(
    p,
    [
      [2, 15],
      [12, 2],
      [15, 15],
    ],
    [1.6, 1.8, 1.6],
    C.bramble,
  );
  tube(
    p,
    [
      [5, 15],
      [7, 6],
      [10, 15],
    ],
    [1.4, 1.6, 1.4],
    C.bramble,
  );
  for (const [x, y] of [
    [6, 8],
    [10, 8],
    [12, 11],
    [4, 11],
    [8, 11],
  ] as const)
    p.dot(x, y, C.brambleLight);
  p.edge(C.line);
  for (const [x, y, dx, dy] of [
    [4, 6, -1, -1],
    [7, 5, 0, -1],
    [11, 6, 1, -1],
    [2, 10, -1, -1],
    [14, 10, 1, -1],
    [9, 9, 0, -1],
  ] as const)
    p.dot(x, y, C.creamDark)
      .dot(x + dx, y + dy, C.cream)
      .dot(x + dx * 2, y + dy * 2, C.white);
};

const stones: Painter = (p) => {
  p.oval(5, 13, 4.5, 3.5, C.stoneDark).oval(4.5, 12.4, 3.4, 2.4, C.stone).box(3, 10, 3, 1, C.stoneLight);
  p.oval(12, 14, 3, 2.5, C.stoneDark).oval(11.6, 13.4, 2, 1.4, C.stone);
};

export const gardenPicture = (): ImageData8 =>
  frames(
    16,
    16,
    [
      ...([DRY, FRESH] as const).flatMap((g) =>
        [true, false].flatMap((grass) =>
          (
            [
              [true, false],
              [false, false],
              [false, true],
              [true, true],
            ] as const
          ).map(([left, right], i) => ground(g, { grass, left, right, seed: `earth ${i} ${grass}` })),
        ),
      ),
      ...plants(DRY, true),
      ...plants(FRESH, false),
      pipe(true, false),
      pipe(false, false),
      pipe(false, true),
      pipe(true, true),
      brick('one'),
      brick('two'),
      thorns,
      stones,
      (p) => fading(p, 0, 0, 16, 16, [[...C.line.slice(0, 3), 0] as unknown as Colour, [...C.line.slice(0, 3), 150] as unknown as Colour], 6),
      (p) => fading(p, 0, 0, 16, 16, [[...C.line.slice(0, 3), 150] as unknown as Colour, [...C.line.slice(0, 3), 235] as unknown as Colour], 6),
    ],
    8,
  );

// -- what is put into the garden -----------------------------------------------------------------------------

const PETALS = [
  colours({ dark: '#c2386f', middle: '#f0679a', light: '#ffb3cd', heart: '#ffe07a' }),
  colours({ dark: '#d98a1f', middle: '#ffc93c', light: '#fff0a0', heart: '#a8553a' }),
  colours({ dark: '#4a62c8', middle: '#7b9cf5', light: '#cfe0ff', heart: '#fff3b0' }),
] as const;

/** A flower on its stem. `open` goes from 0, a bud, to 1; `sway` moves its head to one side. */
const flower =
  (petals: (typeof PETALS)[number], { open, sway = 0, dry = false }: { open: number; sway?: number; dry?: boolean }): Painter =>
  (p) => {
    const g = dry ? DRY : FRESH;
    const [hx, hy] = dry ? [17 + sway, 15] : [12 + sway, 21 - Math.round(open * 11)];
    // The stem bends over when there is no water.
    if (dry)
      tube(
        p,
        [
          [12, 31],
          [11, 6],
          [hx, hy - 2],
        ],
        [1, 0.9, 0.8],
        g.grassDark,
      );
    else
      tube(
        p,
        [
          [12, 31],
          [12 - sway, 22],
          [hx, hy + 2],
        ],
        [1.1, 1, 0.9],
        g.grassDark,
      );
    for (const side of [-1, 1] as const) {
      const [lx, ly] = [12 + side * (dry ? 3 : 5), dry ? 28 : 25];
      p.oval(lx, ly, dry ? 2.6 : 3.6, dry ? 1.6 : 2, g.grassDark).oval(lx, ly - 0.6, dry ? 1.8 : 2.8, 1, side < 0 ? g.grassLight : g.grass);
    }
    if (open < 0.3) {
      const c = dry ? [g.earthDark, g.grassDark, g.grass] : [petals.dark, petals.middle, petals.light];
      p.oval(hx, hy + 1, 3, 4, c[0] as Colour)
        .oval(hx - 0.5, hy + 0.6, 2, 3, c[1] as Colour)
        .box(hx - 1, hy - 1, 1, 2, c[2] as Colour);
      p.box(hx - 2, dry ? hy - 3 : hy + 4, 4, 1, g.grassDark);
    } else {
      const reach = 2 + open * 4;
      for (let i = 0; i < 6; i++) {
        const turn = (i / 6) * Math.PI * 2 + 0.5;
        const [x, y] = [hx + Math.cos(turn) * reach, hy + Math.sin(turn) * reach * 0.85];
        p.oval(x, y, 1.6 + open * 1.9, 1.5 + open * 1.7, petals.dark);
      }
      for (let i = 0; i < 6; i++) {
        const turn = (i / 6) * Math.PI * 2 + 0.5;
        const [x, y] = [hx + Math.cos(turn) * (reach - 0.4), hy + Math.sin(turn) * (reach - 0.4) * 0.85 - 0.4];
        p.oval(x, y, 1 + open * 1.5, 0.9 + open * 1.4, i > 2 ? petals.light : petals.middle);
      }
      p.oval(hx, hy, 1.6 + open * 1.4, 1.5 + open * 1.2, petals.heart).dot(Math.round(hx) - 1, Math.round(hy) - 1, C.white);
    }
    p.edge(C.line);
  };

/** Six frames for each colour: dry, dry and moving, a bud, half open, open, open and moving. */
export const flowerPicture = (): ImageData8 =>
  frames(
    24,
    32,
    PETALS.flatMap((c) => [
      flower(c, { open: 0, dry: true }),
      flower(c, { open: 0, dry: true, sway: 1 }),
      flower(c, { open: 0.1 }),
      flower(c, { open: 0.5 }),
      flower(c, { open: 1 }),
      flower(c, { open: 1, sway: 1 }),
    ]),
    6,
  );

/** A beetle that is made of rust. It looks to the left. */
const beetle =
  ({ step, flat = false }: { step: number; flat?: boolean }): Painter =>
  (p) => {
    const base = 15;
    if (flat) {
      for (const x of [4, 9, 15, 19]) p.box(x, 13, 3, 2, C.line);
      p.oval(12.5, 13, 9.5, 2.6, C.rustDark).oval(12.5, 12.4, 8.5, 1.6, C.rust).box(8, 11, 7, 1, C.rustLight);
      p.edge(C.line);
      return;
    }
    // Six legs, three of them on the ground at a time.
    for (const [i, x] of [8, 13, 18].entries()) {
      const swing = Math.round(Math.sin((step / 4 + i / 3) * Math.PI * 2) * 2);
      limb(p, x, base - 4, x + swing, base - 1, 1, C.line);
      p.box(x + swing - 1, base - 1, 2, 1, C.line);
    }
    const up = step % 2;
    p.oval(14, base - 6.5 - up, 8.2, 5.5, C.rustDark).oval(13.4, base - 7.2 - up, 7, 4.6, C.rust);
    p.oval(11.4, base - 9 - up, 3.4, 1.8, C.rustLight).box(9, base - 10 - up, 3, 1, C.cream);
    // The line between its wings, spots, and an edge along the bottom.
    for (let i = 0; i < 8; i++) p.dot(15 + (i > 5 ? 1 : 0), base - 11 - up + i, C.rustDark);
    p.oval(18, base - 7 - up, 1.6, 1.6, C.rustDark).oval(11, base - 5 - up, 1.4, 1.4, C.rustDark);
    p.box(8, base - 3 - up, 13, 1, C.rustDark);
    // The head, a cross eye and two feelers.
    p.oval(5.6, base - 4 - up, 3.2, 3.4, C.iron).oval(5, base - 4.6 - up, 2.2, 2.2, C.ironLight);
    p.box(3, base - 6 - up, 3, 3, C.white).box(3, base - 5 - up, 2, 2, C.line);
    for (let i = 0; i < 4; i++) p.dot(3 + i, base - 7 - up, C.ironDark);
    limb(p, 4, base - 8 - up, 1, base - 11 + up, 1, C.ironDark);
    limb(p, 6, base - 8 - up, 5, base - 12 + up, 1, C.ironDark);
    p.edge(C.line);
  };

export const beetlePicture = (): ImageData8 => frames(24, 18, [...[0, 1, 2, 3].map((step) => beetle({ step })), beetle({ step: 0, flat: true })]);

/** A mushroom that throws up whoever lands on it; `press` is how far its cap is pressed down. */
const mushroom =
  (press: number): Painter =>
  (p) => {
    const top = 9 + press;
    p.box(11, top + 4, 7, 24 - top - 4, C.creamDark)
      .box(12, top + 4, 4, 24 - top - 4, C.cream)
      .box(12, top + 4, 5, 1, C.creamDark);
    p.oval(14.5, 23, 5, 1.6, C.creamDark);
    const [wide, high] = [12 + press * 0.35, Math.max(3, 9 - press * 0.7)];
    p.oval(14.5, top + 5, wide, high, C.capDark, 'upper').oval(14.5, top + 4.6, wide, 2.2, C.capDark);
    p.oval(14, top + 4.2, wide - 1.6, high - 1.2, C.cap, 'upper').oval(14, top + 4, wide - 2, 1.4, C.cap);
    p.oval(9, top + 4 - high * 0.55, 2.8, Math.max(1, high * 0.2), C.capLight);
    for (const [x, y, r] of [
      [14, 0.62, 2],
      [20, 0.35, 1.7],
      [6.5, 0.12, 1.5],
      [22.5, 0, 1.2],
    ] as const)
      p.oval(x, top + 4 - high * y, r, Math.max(0.8, r * (high / 9)), C.cream);
    p.edge(C.line);
  };

export const mushroomPicture = (): ImageData8 => frames(30, 24, [mushroom(0), mushroom(7), mushroom(3), mushroom(-3), mushroom(1)]);

/** A fountain: a bowl on a foot, with a stone bird on top. `water` is the picture of the running water; nothing for a dry one. */
const fountain =
  (water?: number): Painter =>
  (p) => {
    p.box(8, 42, 24, 5, C.stoneDark).box(8, 42, 24, 1, C.stoneLight).box(9, 43, 20, 2, C.stone);
    p.box(17, 28, 6, 14, C.stoneDark).box(17, 28, 4, 14, C.stone).box(18, 28, 1, 14, C.stoneLight);
    p.oval(20, 26, 14, 5, C.stoneDark, 'lower')
      .oval(19, 26, 12, 3.6, C.stone, 'lower')
      .box(5, 24, 30, 3, C.stone)
      .box(5, 24, 30, 1, C.stoneLight)
      .box(26, 25, 9, 2, C.stoneDark);
    p.box(18, 12, 4, 12, C.stoneDark).box(18, 12, 2, 12, C.stone);
    // The bird looks up; the water comes out of its beak.
    p.oval(20, 9, 4, 3.6, C.stoneDark).oval(19.4, 8.6, 3, 2.8, C.stone);
    p.oval(22.4, 5.6, 2.2, 2.2, C.stone).dot(23, 5, C.line);
    p.shape([23.5, 3, 27, 2, 24.6, 6], C.wasp);
    p.shape([17, 8, 12.6, 6.4, 17, 11], C.stoneDark);
    p.edge(C.line);
    if (water === undefined) {
      for (const [x, y] of [
        [9, 23],
        [13, 23],
        [29, 23],
      ] as const)
        p.box(x, y, 3, 1, DRY.grass).dot(x + 1, y - 1, DRY.grassLight);
      return;
    }
    p.box(6, 24, 28, 1, C.dropLight).box(7, 25, 26, 1, C.drop);
    for (const side of [-1, 1] as const)
      for (let i = 0; i < 12; i++) {
        const t = i / 11;
        const [x, y] = [27 + (side < 0 ? -18 : 5) * t, 2 - Math.sin(Math.min(1, t * 1.2) * 2.4) * 3 + t * t * 22];
        if ((i + water * 2) % 4 < 3) p.box(x, y, 2, 2, (i + water) % 3 === 0 ? C.dropLight : C.drop);
      }
    for (const x of [6, 33]) for (let i = 0; i < 15; i++) if ((i + water * 2) % 5 < 4) p.box(x, 27 + i, 2, 1, (i + water) % 4 === 0 ? C.dropLight : C.drop);
    for (const [i, x] of [4, 12, 27, 34].entries()) if ((i + water) % 2 === 0) p.dot(x, 40 - ((water + i) % 3), C.dropLight);
  };

/** Frames: dry, and four of the water. */
export const fountainPicture = (): ImageData8 => frames(40, 47, [fountain(), fountain(0), fountain(1), fountain(2), fountain(3)]);

/** The gate at the end of a garden: an arch of stone with two wings of iron. `open` is 0 for shut and 1 for open. */
const gate =
  (open: number): Painter =>
  (p) => {
    // What is behind it: light.
    const warm = colours({ a: '#fff7c9', b: '#ffe58a' });
    for (let y = 8; y < 60; y++)
      for (let x = 12; x < 44; x++)
        if ((x - 28) ** 2 / 256 + Math.min(0, y - 26) ** 2 / 300 < 1) p.dot(x, y, mix(C.ironDark, (x + y) % 2 === 0 ? warm.a : warm.b, open));
    const wide = Math.max(2, Math.round(16 * (1 - open * 0.8)));
    for (const side of [-1, 1] as const)
      for (let x = 0; x < wide; x++) {
        const at = side < 0 ? 12 + x : 43 - x;
        const top = 26 - Math.round(Math.sqrt(Math.max(0, 1 - ((at - 28) / 16) ** 2)) * 15);
        const bar = x % 4 === 0 || x === wide - 1;
        for (let y = top; y < 60; y++)
          if (bar || y === top || y === 34 || y === 35 || y === 58) p.dot(at, y, x % 4 === 0 && y % 7 === 0 ? C.ironLight : bar ? C.iron : C.ironLight);
      }
    if (open < 0.3) p.box(26, 32, 4, 6, C.wasp).box(26, 32, 4, 1, C.waspLight).box(27, 34, 2, 2, C.line);
    // The stones around it.
    const stone = (x: number, y: number, w: number, h: number, i: number): void => {
      const c = mix(C.stone, C.stoneDark, (i % 3) * 0.2);
      p.box(x, y, w, h, c)
        .box(x, y, w, 1, C.stoneLight)
        .box(x + w - 1, y, 1, h, C.stoneDark)
        .box(x, y + h - 1, w, 1, C.stoneDeep);
    };
    for (let i = 0; i < 6; i++) {
      stone(4 - (i === 5 ? 1 : 0), 24 + i * 6, 8 + (i === 5 ? 2 : 0), 6, i);
      stone(44 - (i === 5 ? 1 : 0), 24 + i * 6, 8 + (i === 5 ? 2 : 0), 6, i + 1);
    }
    for (let i = 0; i <= 40; i++) {
      const turn = Math.PI + (i / 40) * Math.PI;
      const [x, y] = [28 + Math.cos(turn) * 20, 26 + Math.sin(turn) * 19];
      p.oval(x, y, 4.4, 4.4, Math.floor(i / 4) % 2 === 0 ? C.stone : mix(C.stone, C.stoneDark, 0.35));
    }
    for (let i = 0; i <= 40; i += 4) {
      const turn = Math.PI + (i / 40) * Math.PI;
      p.box(28 + Math.cos(turn) * 22 - 1, 26 + Math.sin(turn) * 21, 2, 1, C.stoneLight);
    }
    p.shape([24, 0, 32, 0, 31, 11, 25, 11], C.stoneLight).shape([26, 1, 32, 1, 31, 11, 27, 11], C.stone);
    p.edge(C.line);
    // Two leaves of ivy hang from it.
    for (const [x, y] of [
      [6, 20],
      [9, 14],
      [47, 17],
      [50, 23],
      [43, 9],
      [5, 28],
      [50, 30],
    ] as const)
      p.box(x, y, 3, 2, FRESH.grassDark).box(x, y, 2, 1, FRESH.grass).dot(x, y, FRESH.grassLight);
  };

/** Frames: shut, three that open it, open. */
export const gatePicture = (): ImageData8 => frames(56, 60, [gate(0), gate(0.35), gate(0.7), gate(1)]);

const HEART = ['.xx...xx.', 'xooxxxoox', 'xowoooooX', 'xoooooooX', '.xoooooX.', '..xoooX..', '...xoX...', '....X....'];

/** Small things of 16 by 16: 0 a heart, 1 a lost heart, 2 to 5 drops of water, 6 to 9 dust, 10 to 13 a sparkle, 14 a flower for the counter, 15 plain white for the curtain. */
export const bitsPicture = (): ImageData8 =>
  frames(
    16,
    16,
    [
      (p) => {
        letters(p, HEART, { x: C.capDark, X: C.capDark, o: C.heart, w: C.white }, 3, 4);
        p.box(5, 6, 1, 2, C.heartLight).edge(C.line);
      },
      (p) => {
        letters(p, HEART, { x: C.line, X: C.line, o: C.stoneDeep, w: C.stoneDark }, 3, 4);
        p.edge(C.line);
      },
      ...[0, 1, 2, 3].map(
        (i): Painter =>
          (p) => {
            const dice = chance('drops');
            for (let k = 0; k < 7; k++) {
              const turn = Math.PI * (1.1 + dice() * 0.8);
              const [far, big] = [3 + i * 2 + dice() * 2, k % 3 === 0 && i < 3];
              const [x, y] = [8 + Math.cos(turn) * far, 13 + Math.sin(turn) * far * 1.1 + i * i * 0.5];
              p.box(x, y, big ? 2 : 1, big ? 3 : 2, C.drop).dot(Math.round(x), Math.round(y), C.dropLight);
            }
          },
      ),
      ...[0, 1, 2, 3].map(
        (i): Painter =>
          (p) => {
            for (const [side, x] of [
              [-1, 6],
              [1, 10],
              [1, 8],
            ] as const)
              p.oval(x + side * i * 1.4, 13.5 - i * 0.8, Math.max(0.8, 2.4 - i * 0.5), Math.max(0.8, 2.2 - i * 0.5), i < 2 ? C.cream : C.creamDark);
          },
      ),
      ...[0, 1, 2, 3].map(
        (i): Painter =>
          (p) => {
            const long = [2, 4, 5, 6][i] as number;
            for (let k = i; k <= long; k++)
              for (const [dx, dy] of [
                [1, 0],
                [-1, 0],
                [0, 1],
                [0, -1],
              ] as const)
                p.dot(8 + dx * k, 8 + dy * k, k === long ? C.waspLight : C.white);
            if (i < 3) p.box(8 - (i === 0 ? 1 : 0), 8 - (i === 0 ? 1 : 0), i === 0 ? 3 : 1, i === 0 ? 3 : 1, C.white);
          },
      ),
      (p) => {
        const petals = PETALS[0];
        for (let i = 0; i < 6; i++) p.oval(8 + Math.cos(i * 1.047) * 3.6, 8 + Math.sin(i * 1.047) * 3.4, 2.4, 2.3, i > 2 ? petals.light : petals.middle);
        p.oval(8, 8, 2.4, 2.2, petals.heart).edge(C.line);
      },
      (p) => p.box(0, 0, 16, 16, C.white),
    ],
    8,
  );

// -- far away: every picture twice, dry and fresh -------------------------------------------------------------

/** The size of the screen. The pictures of what is far away are as wide as it and repeat. */
export const WIDE = 320;
export const HIGH = 224;

interface Air {
  /** The colours of the sky from the top down. */
  sky: readonly Colour[];
  /** What things far away take on: the colour of the air. */
  haze: Colour;
}

const air = (haze: string, ...sky: string[]): Air => ({
  haze: colours({ haze }).haze,
  sky: Object.values(colours(Object.fromEntries(sky.map((c, i) => [`c${i}`, c])))),
});
const DAY = [air('#e6d2a6', '#bfa67c', '#d9c293', '#ecd9ad', '#f6e8c6'), air('#a9ddea', '#3f97d6', '#6fbdea', '#a8dcf0', '#e2f5ea')] as const;
const DUSK = [air('#a98479', '#574a63', '#876570', '#b98672', '#dcae82'), air('#8c6ab0', '#2c3275', '#5f4a9c', '#c56f9d', '#ffb27d')] as const;

const sky =
  ({ sky: stops }: Air): Painter =>
  (p) =>
    fading(p, 0, 0, p.width, p.height, stops, 24);

/** Frames: a dry day, a fresh day, a dry evening, a fresh evening. */
export const skyPicture = (): ImageData8 => frames(64, HIGH, [sky(DAY[0]), sky(DAY[1]), sky(DUSK[0]), sky(DUSK[1])]);

export const cloudsPicture = (): ImageData8 =>
  frames(WIDE, 96, [
    (p) => {
      const c = colours({ white: '#ffffff', light: '#e8f8fc', shade: '#bfe3f0' });
      for (const [x, y, big] of [
        [44, 30, 1],
        [150, 62, 0.7],
        [236, 24, 1.25],
        [300, 74, 0.6],
      ] as const) {
        const puffs = [
          [-20, 4, 9, 6],
          [-9, -2, 11, 9],
          [6, -5, 13, 11],
          [19, 2, 10, 8],
          [0, 5, 26, 5],
        ] as const;
        // A cloud over the edge goes on at the other side.
        for (const over of [0, -WIDE]) {
          for (const [dx, dy, rx, ry] of puffs) p.oval(x + over + dx * big, y + dy * big + 2, rx * big, ry * big, c.shade);
          for (const [dx, dy, rx, ry] of puffs) p.oval(x + over + dx * big, y + dy * big, rx * big, ry * big - 1, c.light);
          for (const [dx, dy, rx, ry] of puffs) p.oval(x + over + (dx - 2) * big, y + (dy - 2) * big, rx * big * 0.72, ry * big * 0.6, c.white);
          p.box(x + over - 40 * big, y + 10 * big, 80 * big, 4 * big, NONE);
        }
      }
    },
  ]);

/** Land under a line, with a light edge along it. */
const land = (p: Paint, top: (x: number) => number, c: Colour, light: Colour, thick = 2): void => {
  for (let x = 0; x < p.width; x++) {
    const y = Math.round(top(x));
    p.box(x, y, 1, p.height - y, c).box(x, y, 1, thick, light);
  }
};

/** Paints something that is near the edge a second time on the other side, so that the picture repeats without a seam. */
const around = (p: Paint, x: number, reach: number, paint: (x: number) => void): void => {
  paint(x);
  if (x - reach < 0) paint(x + p.width);
  if (x + reach > p.width) paint(x - p.width);
};

const hills =
  (g: Garden, { haze }: Air, dry: boolean): Painter =>
  (p) => {
    const far = (c: Colour, part: number): Colour => mix(c, haze, part);
    const back = ridge(WIDE, 34, [
      [1, 9, 0.4],
      [3, 5, 1.8],
    ]);
    land(p, back, far(g.grass, 0.72), far(g.grassLight, 0.6));
    // An old house with a tower on the hill at the back.
    const [hx, hy] = [214, Math.round(back(214)) + 1];
    const wall = far(C.stoneLight, 0.45);
    const roof = far(dry ? C.rustDark : C.capDark, 0.42);
    p.box(hx - 14, hy - 12, 28, 14, wall).shape([hx - 17, hy - 12, hx + 17, hy - 12, hx + 9, hy - 20, hx - 9, hy - 20], roof);
    p.box(hx + 9, hy - 26, 9, 28, far(C.stone, 0.45)).shape([hx + 7, hy - 26, hx + 20, hy - 26, hx + 13.5, hy - 37], roof);
    for (const [x, y] of [
      [-10, -8],
      [-3, -8],
      [4, -8],
      [12, -20],
    ] as const)
      p.box(hx + x, hy + y, 3, 4, far(dry ? C.stoneDeep : C.waspLight, 0.3));
    const front = ridge(WIDE, 58, [
      [2, 8, 2.6],
      [5, 3, 0.3],
    ]);
    // Slim trees stand along the hill in front of it.
    const dice = chance('cypress');
    for (let i = 0; i < 15; i++) {
      const [x, high] = [Math.round(i * 21.4 + dice() * 10), 15 + Math.floor(dice() * 14)];
      around(p, x, 6, (at) => {
        const foot = Math.round(front(x)) + 4;
        p.oval(at, foot - high / 2, 3.6, high / 2, far(g.grassDark, 0.46)).oval(at - 0.8, foot - high / 2 - 1, 2, high / 2 - 2, far(g.grass, 0.44));
      });
    }
    land(p, front, far(g.grass, 0.46), far(g.grassLight, 0.38));
    // Beds in rows.
    for (let x = 0; x < WIDE; x++)
      for (let y = Math.round(front(x)) + 5; y < p.height; y++)
        if ((y - Math.round(front(x))) % 9 < 2 && (x + y * 3) % 13 < 9) p.dot(x, y, far(y % 2 === 0 ? g.grassDark : g.grass, 0.5));
  };

export const hillsPicture = (): ImageData8 => frames(WIDE, 120, [hills(DRY, DAY[0], true), hills(FRESH, DAY[1], false)], 1);

const trees =
  (g: Garden, { haze }: Air, dry: boolean): Painter =>
  (p) => {
    const near = (c: Colour, part = 0.24): Colour => mix(c, haze, part);
    const [floor, dice] = [104, chance('old trees')];
    // The wall of the garden, with a coping of flat stones.
    p.box(0, floor - 26, WIDE, 42, near(C.stone, 0.4));
    for (let row = 0; row < 7; row++)
      for (let x = -8 + (row % 2) * 8; x < WIDE; x += 16) {
        p.box(x, floor - 24 + row * 6, 16, 1, near(C.stoneDark, 0.42)).box(x, floor - 24 + row * 6, 1, 6, near(C.stoneDark, 0.42));
        if (dice() < 0.3) p.box(x + 3, floor - 21 + row * 6, 5, 2, near(C.stoneLight, 0.4));
      }
    p.box(0, floor - 30, WIDE, 4, near(C.stoneLight, 0.34)).box(0, floor - 26, WIDE, 1, near(C.stoneDark, 0.3));
    // Trees that were cut into balls, and between them cones.
    for (const [x, kind, high] of [
      [30, 'ball', 58],
      [84, 'cone', 44],
      [132, 'ball', 72],
      [190, 'cone', 52],
      [238, 'ball', 62],
      [292, 'cone', 40],
    ] as const)
      around(p, x, 26, (at) => {
        const crown = floor - high;
        limb(p, at, floor + 6, at, crown + 6, 3, near(g.earthDeep));
        if (dry) {
          // Bare branches with a few leaves.
          for (const [bend, up, thick] of [
            [-16, 14, 2],
            [15, 16, 2],
            [-9, 24, 1],
            [8, 26, 1],
            [-21, 4, 1],
            [20, 5, 1],
          ] as const) {
            tube(
              p,
              [
                [at, crown + 22],
                [at + bend * 0.4, crown + 14],
                [at + bend, crown + 20 - up],
              ],
              [thick, thick * 0.8, 0.6],
              near(g.earthDeep),
            );
          }
          const leaves = chance(`leaves ${x}`);
          for (let i = 0; i < 16; i++) p.box(at - 20 + leaves() * 40, crown - 6 + leaves() * 22, 2, 1, near(i % 2 === 0 ? g.grass : g.grassLight, 0.15));
          return;
        }
        if (kind === 'ball') {
          p.oval(at, crown + 4, 21, 19, near(g.grassDark))
            .oval(at - 2, crown + 1, 18, 15, near(g.grass))
            .oval(at - 7, crown - 5, 9, 6, near(g.grassLight, 0.3));
          const leaves = chance(`leaves ${x}`);
          for (let i = 0; i < 46; i++) {
            const [turn, far] = [leaves() * Math.PI * 2, Math.sqrt(leaves()) * 17];
            const [lx, ly] = [at + Math.cos(turn) * far, crown + 3 + Math.sin(turn) * far * 0.9];
            p.box(lx, ly, 3, 1, near(i % 3 === 0 ? g.grassLight : g.grassDark, 0.3));
            if (i % 5 === 0) p.box(lx, ly + 2, 2, 2, near(i % 2 === 0 ? C.white : C.capLight, 0.12));
          }
        } else
          for (const [k, wide] of [17, 13, 9].entries()) {
            const y = crown + 26 - k * 13;
            p.shape([at - wide, y + 8, at + wide, y + 8, at, y - 14], near(g.grassDark));
            p.shape([at - wide + 3, y + 6, at + wide * 0.35, y + 6, at - 1, y - 12], near(g.grass));
            p.box(at - wide + 2, y + 6, wide * 2 - 4, 2, near(g.grassDark, 0.14));
          }
      });
    // Grass in front of the wall.
    for (let x = 0; x < WIDE; x++) {
      const high = 6 + Math.round(2.5 * Math.sin((x / WIDE) * Math.PI * 2 * 9) + 2 * Math.sin((x / WIDE) * Math.PI * 2 * 23 + 1)) + (x % 3);
      p.box(x, floor + 16 - high, 1, p.height, near(g.grassDark, 0.2)).box(x, floor + 16 - high, 1, 2, near(g.grass, 0.24));
    }
  };

/** Its lower part is only seen through gaps in the ground. */
export const treesPicture = (): ImageData8 => frames(WIDE, 176, [trees(DRY, DAY[0], true), trees(FRESH, DAY[1], false)], 1);

/** The glasshouse: arches of iron with panes between them. In a fresh one there are lamps, and plants hang from the roof. */
const glass =
  ({ haze }: Air, dry: boolean): Painter =>
  (p) => {
    const iron = mix(C.iron, haze, 0.3);
    const [ironLight, ironDark] = [mix(C.ironLight, haze, 0.35), mix(C.ironDark, haze, 0.25)];
    const pane = [...mix(haze, C.white, dry ? 0.12 : 0.25).slice(0, 3), dry ? 90 : 62] as unknown as Colour;
    const bay = 80;
    for (let x = 0; x < WIDE; x++)
      for (let y = 0; y < p.height; y++) {
        const at = (x % bay) - bay / 2 + 0.5;
        const arch = 92 - Math.sqrt(Math.max(0, 1 - (at / 40) ** 2)) * 60;
        const inside = y > arch;
        const shine = (x + y) % 53 < 9 && y % 28 > 4;
        if (inside || y < arch - 6) p.dot(x, y, shine ? ([...C.white.slice(0, 3), dry ? 60 : 82] as unknown as Colour) : pane);
        // Thin bars: rays above, upright ones below.
        if (inside && y > 92 && (x % 20 === 0 || y % 34 === 0)) p.dot(x, y, iron);
        if (inside && y <= 92 && (x % 20 === 0 || y === 92)) p.dot(x, y, iron);
        if (Math.abs(y - arch) < 2.6) p.dot(x, y, y < arch ? ironLight : iron);
        if (y < arch - 6 && (y % 22 === 0 || x % 40 === 0)) p.dot(x, y, iron);
      }
    // Columns with a foot and a head.
    for (let x = 0; x <= WIDE; x += bay) {
      p.box(x - 4, 88, 8, HIGH, iron)
        .box(x - 3, 88, 2, HIGH, ironLight)
        .box(x + 2, 88, 2, HIGH, ironDark);
      p.box(x - 7, 84, 14, 5, iron)
        .box(x - 7, 84, 14, 1, ironLight)
        .box(x - 6, 104, 12, 2, ironLight);
    }
    if (dry) return;
    const g = FRESH;
    for (let x = bay / 2; x < WIDE; x += bay) {
      // A lamp on a chain.
      p.box(x, 34, 1, 30, ironDark);
      p.oval(x + 0.5, 71, 13, 13, [255, 214, 130, 46]).oval(x + 0.5, 71, 8, 8, [255, 226, 150, 90]);
      p.shape([x - 5, 68, x + 6, 68, x + 3, 63, x - 2, 63], iron)
        .oval(x + 0.5, 70.5, 3.4, 3.6, C.waspLight)
        .oval(x + 0.5, 70, 1.6, 2, C.white);
    }
    for (const [x, long, seed] of [
      [14, 34, 1],
      [66, 26, 2],
      [98, 40, 3],
      [150, 30, 4],
      [176, 36, 5],
      [226, 24, 6],
      [262, 42, 7],
      [306, 30, 8],
    ] as const) {
      // A basket with a plant that hangs over its edge.
      p.box(x, 0, 1, long, ironDark).oval(x + 0.5, long + 2, 7, 6, mix(C.rustDark, haze, 0.25), 'lower');
      const leaves = chance(`basket ${seed}`);
      for (let i = 0; i < 9; i++) {
        const [dx, down] = [(leaves() - 0.5) * 22, 4 + leaves() * 16];
        tube(
          p,
          [
            [x, long],
            [x + dx, long - 5],
            [x + dx * 1.1, long + down],
          ],
          [1.6, 1.4, 0.7],
          mix(i % 2 === 0 ? g.grass : g.grassDark, haze, 0.22),
        );
      }
      for (let i = 0; i < 5; i++) p.box(x - 8 + leaves() * 16, long - 3 + leaves() * 6, 2, 2, mix(i % 2 === 0 ? C.capLight : C.white, haze, 0.1));
    }
  };

export const glassPicture = (): ImageData8 => frames(WIDE, HIGH, [glass(DUSK[0], true), glass(DUSK[1], false)], 1);

/** Palms and big leaves in the glasshouse. */
const palms =
  (g: Garden, { haze }: Air, dry: boolean): Painter =>
  (p) => {
    const c = (one: Colour, part = 0.34): Colour => mix(one, haze, part);
    const floor = 136;
    p.box(0, floor - 4, WIDE, p.height, c(g.earthDeep, 0.2));
    for (const [x, high, wide] of [
      [40, 92, 30],
      [128, 66, 26],
      [206, 104, 32],
      [284, 74, 27],
    ] as const)
      around(p, x, 44, (at) => {
        const top = floor - high;
        tube(
          p,
          [
            [at + 6, floor],
            [at - 5, floor - high / 2],
            [at, top],
          ],
          [4, 3.2, 2.6],
          c(g.earthDeep),
        );
        for (let y = floor; y > top; y -= 6)
          p.box(at - 2 + 6 * ((y - top) / high) ** 2 - 3 * Math.sin(((y - top) / high) * Math.PI), y, 5, 1, c(g.earthDark, 0.28));
        for (const [turn, long] of [
          [-2.9, 1],
          [-2.45, 1.05],
          [-1.95, 0.9],
          [-1.2, 0.9],
          [-0.7, 1.05],
          [-0.25, 1],
        ] as const) {
          // A leaf rises, bends and hangs; dry ones hang much more. It is a rib with a fringe under it.
          const [reach, sink] = [wide * long * (dry ? 0.75 : 1), dry ? 30 : 13];
          for (let i = 0; i <= 26; i++) {
            const t = i / 26;
            const lx = at + Math.cos(turn) * reach * t * 1.15;
            const ly = top + Math.sin(turn) * reach * 0.75 * t + t * t * sink;
            const fringe = Math.sin(t * Math.PI) * (dry ? 5 : 9) + 1;
            p.box(lx, ly, 2, fringe, c(i % 3 === 0 ? g.grass : g.grassDark, 0.3));
            p.box(lx, ly - 1, 2, 1, c(g.grassLight, 0.34));
          }
        }
      });
    // Leaves along the floor.
    const dice = chance('undergrowth');
    for (let i = 0; i < 46; i++) {
      const [x, high, bend] = [dice() * WIDE, 12 + dice() * 20, (dice() - 0.5) * (dry ? 34 : 24)];
      around(p, x, 24, (at) =>
        tube(
          p,
          [
            [at, floor],
            [at + bend * 0.2, floor - high],
            [at + bend, floor - high * (dry ? 0.35 : 0.9)],
          ],
          [2.6, 2.2, 0.8],
          c(i % 3 === 0 ? g.grass : g.grassDark, 0.26),
        ),
      );
    }
  };

export const palmsPicture = (): ImageData8 => frames(WIDE, 160, [palms(DRY, DUSK[0], true), palms(FRESH, DUSK[1], false)], 1);

/** Signs of 16 by 16 that stand for the things in a level while it is painted: a flower, a beetle, a mushroom, a fountain. */
export const thingsPicture = (): ImageData8 =>
  frames(16, 16, [
    (p) => {
      limb(p, 8, 9, 8, 15, 1, FRESH.grassDark);
      const petals = PETALS[0];
      for (let i = 0; i < 6; i++) p.oval(8 + Math.cos(i * 1.047) * 3.6, 6 + Math.sin(i * 1.047) * 3.4, 2.4, 2.3, i > 2 ? petals.light : petals.middle);
      p.oval(8, 6, 2.4, 2.2, petals.heart).oval(5, 13, 2, 1, FRESH.grass).oval(11, 13, 2, 1, FRESH.grassLight).edge(C.line);
    },
    (p) => {
      for (const x of [5, 9, 12]) p.box(x, 13, 1, 2, C.line);
      p.oval(9, 9.5, 5.6, 4.6, C.rustDark).oval(8.6, 9, 4.6, 3.6, C.rust).box(6, 6, 3, 1, C.rustLight).box(10, 5, 1, 8, C.rustDark);
      p.oval(3.6, 11, 2.2, 2.4, C.iron).box(2, 10, 2, 2, C.white).dot(2, 11, C.line).edge(C.line);
    },
    (p) => {
      p.box(6, 9, 4, 6, C.cream).box(9, 9, 1, 6, C.creamDark);
      p.oval(8, 9, 7, 7, C.capDark, 'upper').oval(7.6, 8.4, 6, 6, C.cap, 'upper').box(5, 4, 2, 2, C.cream).box(10, 5, 2, 2, C.cream).edge(C.line);
    },
    (p) => {
      p.box(3, 13, 10, 2, C.stone).box(7, 9, 3, 4, C.stone).box(1, 6, 14, 3, C.stone).box(1, 6, 14, 1, C.dropLight).box(9, 9, 1, 4, C.stoneDark);
      p.box(7, 2, 2, 4, C.drop).box(5, 1, 6, 1, C.dropLight).box(4, 2, 1, 3, C.drop).box(11, 2, 1, 3, C.drop).edge(C.line);
    },
  ]);
