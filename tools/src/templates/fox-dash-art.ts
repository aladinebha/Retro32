/** The pictures of Fox Dash: a fox that runs, the forest at dusk, berries and crows. Drawn by this file and by nothing else. */
import { type Colour, chance, colours, frames, letters, limb, mix, type Paint, type Painter, ridge, turned } from './art.ts';

const C = colours({
  fur: '#f08a3c',
  furLight: '#ffb066',
  furDark: '#c45f2c',
  cream: '#ffe9cf',
  sock: '#5a2f3a',
  line: '#3a1f33',
  white: '#ffffff',
  skyTop: '#2a2350',
  skyMiddle: '#8a4a86',
  skyLow: '#f2935c',
  skyGlow: '#ffd28a',
  sun: '#fff0b8',
  far: '#6a4f8f',
  farRim: '#8f6aa5',
  hill: '#4a3f7a',
  hillRim: '#5f5190',
  near: '#322c5c',
  nearRim: '#40397a',
  grass: '#6fc26b',
  grassLight: '#a6e07a',
  grassDark: '#3c8f63',
  earth: '#6b4256',
  earthDark: '#543149',
  earthLight: '#85566a',
  rock: '#a99bc4',
  rockLight: '#d2c8e4',
  rockDark: '#75668f',
  bark: '#7d4a45',
  barkDark: '#5b3340',
  wood: '#e0a672',
  berry: '#e8415f',
  berryLight: '#ff9aa8',
  leaf: '#58b368',
  crow: '#2b2547',
  crowLight: '#4d4478',
  beak: '#f7b03c',
  spark: '#fff3c4',
  sparkDark: '#ffc75f',
  cap: '#e0505a',
});

// -- the fox -------------------------------------------------------------------------------------------

interface Pose {
  /** Where the feet are from their hips: back, back, front, front. */
  feet: readonly (readonly [number, number])[];
  /** How far the body is up. */
  lift?: number;
  /** Which way the body and the head point: up when it is positive. */
  tilt?: number;
  tail?: number;
  eye?: 'open' | 'shut' | 'hurt';
}

/** A fox in a frame of 36 by 30; its feet are at the bottom. */
function fox({ feet, lift = 0, tilt = 0, tail = 0, eye = 'open' }: Pose): Painter {
  return (p) => {
    const y = 17 - lift;
    const hips = [
      [12, y + 3 + tilt],
      [14, y + 3 + tilt],
      [22, y + 3 - tilt],
      [24, y + 3 - tilt],
    ] as const;
    const leg = (i: number, c: Colour): void => {
      const [hx, hy] = hips[i] as readonly [number, number];
      const [fx, fy] = feet[i] as readonly [number, number];
      const [x1, y1] = [hx + fx, Math.min(28, hy + fy)];
      const [kx, ky] = [(hx + x1) / 2 + (i < 2 ? 1 : -1), (hy + y1) / 2];
      limb(p, hx, hy, kx, ky, 3, c);
      limb(p, kx, ky, x1, y1, 2, C.sock);
      p.box(x1 - 1, y1, 3, 1, C.sock);
    };
    leg(0, C.furDark);
    leg(3, C.furDark);
    // The tail: three ovals that get smaller, with a white end.
    const [tx, ty] = [10, y + tilt];
    p.oval(tx - 2, ty - tail * 0.3, 4, 3, C.fur);
    p.oval(tx - 5, ty - tail * 0.7, 4, 3.4, C.fur);
    p.oval(tx - 7.5, ty - tail, 2.6, 2.6, C.cream);
    // Body and chest.
    p.oval(14, y + tilt * 0.5, 6, 4.6, C.fur);
    p.oval(20, y - tilt * 0.5, 7, 4.4, C.fur);
    p.oval(15, y - 2.4 + tilt * 0.4, 6, 1.6, C.furLight);
    p.oval(22, y + 2.4 - tilt * 0.4, 5, 2, C.cream);
    leg(1, C.fur);
    leg(2, C.fur);
    // The head, with ears that are dark at their ends.
    const hy = y - 5 - tilt;
    p.shape([23, hy - 2, 23.5, hy - 8, 27, hy - 3], C.furDark);
    p.shape([26, hy - 3, 28.5, hy - 8.5, 30, hy - 2], C.fur);
    p.box(28, hy - 8, 1, 2, C.sock).box(23, hy - 8, 1, 2, C.sock);
    p.oval(26.5, hy, 4.6, 4, C.fur);
    p.shape([28, hy - 1, 34.5, hy + 1.6, 28, hy + 4], C.cream);
    p.oval(27, hy + 2.6, 3, 1.6, C.cream);
    p.box(33, hy + 1, 2, 1, C.line);
    if (eye === 'open') p.box(28, hy - 1, 1, 2, C.line);
    else if (eye === 'shut') p.box(27, hy, 3, 1, C.line);
    else letters(p, ['x.x', '.x.', 'x.x'], { x: C.line }, 27, Math.round(hy) - 1);
    p.edge(C.line);
  };
}

/** Six pictures of a gallop: the legs fly apart, land, and gather under the body. */
const RUN: readonly Pose[] = [
  {
    feet: [
      [-7, 5],
      [-5, 6],
      [6, 5],
      [8, 4],
    ],
    lift: 1,
    tilt: 0,
    tail: 2,
  },
  {
    feet: [
      [-8, 3],
      [-7, 4],
      [4, 8],
      [6, 7],
    ],
    lift: 0,
    tilt: -1,
    tail: 3,
  },
  {
    feet: [
      [-5, 2],
      [-3, 3],
      [0, 9],
      [2, 8],
    ],
    lift: 0,
    tilt: -1,
    tail: 2,
  },
  {
    feet: [
      [4, 4],
      [6, 5],
      [-5, 7],
      [-3, 8],
    ],
    lift: 1,
    tilt: 0,
    tail: 0,
  },
  {
    feet: [
      [6, 8],
      [7, 7],
      [-6, 4],
      [-4, 4],
    ],
    lift: 1,
    tilt: 1,
    tail: -1,
  },
  {
    feet: [
      [0, 9],
      [2, 9],
      [-1, 3],
      [2, 3],
    ],
    lift: 0,
    tilt: 1,
    tail: 0,
  },
];
const STAND: Pose = {
  feet: [
    [0, 9],
    [1, 9],
    [0, 9],
    [1, 9],
  ],
};

/** The fox as a ball, a quarter further round for each `turn`. */
const ball = (turn: number): Painter =>
  turned(36, 30, turn, (p) => {
    p.oval(18, 16, 9.5, 9, C.fur);
    p.oval(15, 13, 6, 4, C.furLight);
    p.oval(20, 20, 6.5, 4.5, C.furDark);
    p.shape([22, 8, 28, 5, 27, 12], C.fur).box(26, 6, 2, 2, C.sock);
    p.oval(24, 15, 3.4, 3, C.fur).box(24, 14, 3, 1, C.line).oval(25, 18, 3, 1.6, C.cream);
    p.oval(13, 22, 5, 3, C.fur).oval(19, 24, 4, 2.4, C.cream);
    p.box(9, 14, 3, 5, C.sock);
    p.edge(C.line);
  });

/** Frames: 0 to 5 run, 6 up, 7 down, 8 and 9 wait, 10 hurt, 11 to 14 a somersault. */
export const foxPicture = () =>
  frames(
    36,
    30,
    [
      ...RUN.map(fox),
      fox({
        feet: [
          [-6, 6],
          [-4, 7],
          [4, 3],
          [7, 3],
        ],
        lift: 2,
        tilt: 2,
        tail: -3,
      }),
      fox({
        feet: [
          [-3, 3],
          [0, 4],
          [5, 6],
          [7, 5],
        ],
        lift: 2,
        tilt: -2,
        tail: 5,
      }),
      fox({ ...STAND, tail: 1 }),
      fox({ ...STAND, tail: 3, eye: 'shut' }),
      fox({
        feet: [
          [-7, 4],
          [-5, 6],
          [6, 5],
          [8, 3],
        ],
        lift: 2,
        tilt: 1,
        tail: 5,
        eye: 'hurt',
      }),
      ...[0, 1, 2, 3].map(ball),
    ],
    6,
  );

// -- the forest ---------------------------------------------------------------------------------------

/** The numbers of the tiles, as the course builder uses them. */
export const TILE = {
  grass: 0,
  grassToo: 1,
  start: 2,
  end: 3,
  earth: 4,
  earthToo: 5,
  earthStart: 6,
  earthEnd: 7,
  rock: 8,
  logLeft: 9,
  logRight: 10,
  stump: 11,
  tuft: 12,
  flower: 13,
  mushroom: 14,
  fern: 15,
  ledgeLeft: 16,
  ledge: 17,
  ledgeRight: 18,
  bush: 19,
} as const;

/** Earth with some stones in it, always the same for the same word. */
const earth = (word: string, side?: 'left' | 'right'): Painter => {
  return (p) => {
    const dice = chance(word);
    p.box(0, 0, 16, 16, C.earth);
    for (let i = 0; i < 9; i++)
      p.box(Math.floor(dice() * 15), Math.floor(dice() * 16), 1 + Math.floor(dice() * 2), 1, dice() < 0.5 ? C.earthDark : C.earthLight);
    if (dice() < 0.6) {
      const [x, y] = [3 + Math.floor(dice() * 8), 4 + Math.floor(dice() * 8)];
      p.box(x, y, 3, 2, C.rockDark).box(x, y, 2, 1, C.rock);
    }
    if (side) p.box(side === 'left' ? 0 : 14, 0, 2, 16, C.earthDark).box(side === 'left' ? 0 : 15, 0, 1, 16, C.line);
  };
};

const turf = (word: string, side?: 'left' | 'right'): Painter => {
  return (p) => {
    earth(word, side)(p);
    const dice = chance(`grass ${word}`);
    for (let x = 0; x < 16; x++) {
      const deep = 4 + Math.floor(dice() * 3) - (x % 4 === 0 ? 1 : 0);
      p.box(x, 0, 1, deep, C.grass);
      p.dot(x, deep, C.grassDark);
      p.dot(x, deep + 1, C.earthDark);
      p.dot(x, 0, C.grassLight);
      if (dice() < 0.35) p.dot(x, 1, C.grassLight);
      if (dice() < 0.25) p.dot(x, 3, C.grassDark);
    }
    if (side) p.box(side === 'left' ? 0 : 15, 0, 1, 7, C.grassDark).dot(side === 'left' ? 0 : 15, 0, [0, 0, 0, 0]);
  };
};

/** Something that stands on the grass, with a dark line around it. */
const standing = (paint: Painter, line: Colour = C.line): Painter => {
  return (p) => {
    paint(p);
    p.edge(line);
  };
};

const log = (part: 'left' | 'right'): Painter => {
  return (p) => {
    const own = part === 'left' ? 1 : 0;
    p.box(own, 4, 16 - own, 11, C.bark);
    p.box(own, 4, 16 - own, 2, mix(C.bark, C.wood, 0.35));
    p.box(own, 12, 16 - own, 3, C.barkDark);
    for (const [x, y, w] of [
      [3, 8, 6],
      [10, 10, 4],
      [6, 6, 3],
    ] as const)
      p.box(x, y, w, 1, C.barkDark);
    if (part === 'right') {
      p.oval(11.5, 9.5, 4, 5.5, C.wood);
      p.oval(11.5, 9.5, 2.6, 3.8, mix(C.wood, C.bark, 0.4));
      p.oval(11.5, 9.5, 1.4, 2.2, C.wood);
      p.box(0, 2, 5, 2, C.grass).box(0, 2, 5, 1, C.grassLight);
    }
    p.box(own, 3, 16 - own - (part === 'right' ? 4 : 0), 1, C.line).box(own, 15, 16 - own - (part === 'right' ? 4 : 0), 1, C.line);
    if (part === 'left') p.box(0, 4, 1, 11, C.line);
  };
};

const ledge = (side?: 'left' | 'right'): Painter => {
  return (p) => {
    const [from, to] = [side === 'left' ? 2 : 0, side === 'right' ? 14 : 16];
    p.box(from, 0, to - from, 4, C.grass)
      .box(from, 0, to - from, 1, C.grassLight)
      .box(from, 4, to - from, 4, C.bark)
      .box(from, 7, to - from, 1, C.barkDark);
    for (let x = from + 1; x < to - 1; x += 3) p.box(x, 4, 1, 1 + (x % 2), C.grassDark);
    for (let x = from + 2; x < to - 2; x += 5) p.box(x, 8, 1, 2 + (x % 3), C.leaf);
    if (side === 'left') p.box(1, 1, 1, 6, C.line);
    if (side === 'right') p.box(14, 1, 1, 6, C.line);
  };
};

/** The tile set, in the order of `TILE`. */
export const forestPicture = () =>
  frames(
    16,
    16,
    [
      turf('a'),
      turf('b'),
      turf('c', 'left'),
      turf('d', 'right'),
      earth('e'),
      earth('f'),
      earth('g', 'left'),
      earth('h', 'right'),
      standing((p) => {
        p.shape([1, 15, 2, 8, 6, 3, 11, 3, 14, 8, 15, 15], C.rock);
        p.shape([4, 9, 7, 4, 11, 4, 9, 8], C.rockLight);
        p.shape([10, 15, 12, 7, 14, 9, 15, 15], C.rockDark);
        p.box(3, 14, 11, 1, C.rockDark).box(5, 11, 3, 1, C.rockDark);
        p.box(5, 3, 4, 1, C.grass).box(1, 14, 2, 1, C.grass);
      }),
      log('left'),
      log('right'),
      standing((p) => {
        p.box(3, 6, 10, 9, C.bark).box(2, 13, 12, 2, C.bark).box(10, 7, 3, 8, C.barkDark).box(5, 9, 1, 5, C.barkDark);
        p.oval(8, 5.5, 5.5, 2.5, C.wood).oval(8, 5.5, 3, 1.2, mix(C.wood, C.bark, 0.5));
      }),
      (p) => {
        for (const [x, h] of [
          [2, 4],
          [4, 7],
          [6, 5],
          [8, 8],
          [10, 5],
          [12, 6],
          [13, 3],
        ] as const)
          p.box(x, 16 - h, 1, h, x % 4 === 0 ? C.grassLight : C.grass);
      },
      (p) => {
        p.box(5, 9, 1, 7, C.grassDark).box(11, 11, 1, 5, C.grassDark).dot(4, 13, C.grass);
        letters(p, ['.w.', 'wyw', '.w.'], { w: C.cream, y: C.sparkDark }, 4, 7);
        letters(p, ['.r.', 'ryr', '.r.'], { r: C.berryLight, y: C.spark }, 10, 9);
      },
      standing((p) => {
        p.box(7, 11, 3, 5, C.cream);
        p.oval(8.5, 11, 5, 4, C.cap, 'upper')
          .box(6, 8, 2, 1, C.white)
          .box(10, 9, 1, 1, C.white)
          .box(4, 10, 9, 1, mix(C.cap, C.line, 0.3));
      }),
      (p) => {
        for (const [x, h] of [
          [3, 5],
          [5, 8],
          [7, 11],
          [9, 10],
          [11, 7],
          [13, 4],
        ] as const) {
          p.box(x, 16 - h, 1, h, C.grassDark);
          for (let y = 16 - h; y < 15; y += 2) p.box(x - 1, y, 3, 1, C.leaf);
        }
      },
      ledge('left'),
      ledge(),
      ledge('right'),
      standing((p) => {
        p.oval(8, 14, 7.5, 6, C.grassDark, 'upper')
          .oval(5, 12, 4, 4, C.leaf)
          .oval(11, 11, 4, 4, C.leaf)
          .oval(8, 9, 4, 4, C.grass)
          .oval(6, 9, 2, 1.5, C.grassLight)
          .box(1, 13, 14, 3, C.grassDark);
        p.box(4, 11, 1, 1, C.berry).box(10, 9, 1, 1, C.berry).box(12, 13, 1, 1, C.berry);
      }, C.grassDark),
    ],
    8,
  );

// -- far away -----------------------------------------------------------------------------------------

const [WIDE, HIGH] = [256, 180];

/** The sky at dusk, in bands with a row of dots between them, as if the console had few colours. */
export const skyPicture = () =>
  frames(32, HIGH, [
    (p) => {
      const stops = [
        C.skyTop,
        mix(C.skyTop, C.skyMiddle, 0.55),
        C.skyMiddle,
        mix(C.skyMiddle, C.skyLow, 0.5),
        C.skyLow,
        mix(C.skyLow, C.skyGlow, 0.6),
        C.skyGlow,
      ];
      const each = 21;
      for (const [i, c] of stops.entries()) {
        p.box(0, i * each, 32, i === stops.length - 1 ? HIGH - i * each : each, c);
        const next = stops[i + 1];
        if (next)
          for (let x = 0; x < 32; x++)
            for (const [y, step] of [
              [-1, 2],
              [-3, 4],
            ] as const)
              if (x % step === (y === -1 ? 0 : 1)) p.dot(x, (i + 1) * each + y, next);
      }
    },
  ]);

export const starsPicture = () =>
  frames(WIDE, 96, [
    (p) => {
      const dice = chance('stars');
      for (let i = 0; i < 70; i++) {
        const [x, y, big] = [Math.floor(dice() * WIDE), Math.floor(dice() ** 1.4 * 92) + 1, dice() < 0.14];
        p.dot(x, y, C.white);
        if (big)
          for (const [dx, dy] of [
            [1, 0],
            [-1, 0],
            [0, 1],
            [0, -1],
          ] as const)
            p.dot(x + dx, y + dy, mix(C.white, C.skyMiddle, 0.45));
      }
    },
  ]);

/** Frames: the sun, the moon. */
export const sunPicture = () =>
  frames(48, 48, [
    (p) => {
      p.oval(24, 24, 23, 23, [...C.skyGlow.slice(0, 3), 70] as unknown as Colour);
      p.oval(24, 24, 18, 18, [...C.skyGlow.slice(0, 3), 130] as unknown as Colour);
      p.oval(24, 24, 13, 13, C.sun);
      for (const y of [28, 31, 34]) p.box(8, y, 32, 1, [...C.skyLow.slice(0, 3), 150] as unknown as Colour);
    },
    (p) => {
      p.oval(24, 24, 14, 14, C.cream);
      p.oval(19, 20, 3, 3, mix(C.cream, C.far, 0.25))
        .oval(29, 27, 4, 4, mix(C.cream, C.far, 0.25))
        .oval(24, 32, 2, 2, mix(C.cream, C.far, 0.25))
        .oval(28, 17, 2, 2, mix(C.cream, C.far, 0.25));
    },
  ]);

const land = (p: Paint, top: (x: number) => number, c: Colour, rim: Colour, thick: number): void => {
  for (let x = 0; x < p.width; x++) {
    const y = Math.round(top(x));
    p.box(x, y, 1, p.height - y, c).box(x, y, 1, thick, rim);
  }
};

/** Mountains that are nearly as light as the sky behind them. */
export const farPicture = () =>
  frames(WIDE, 96, [
    (p) => {
      const top = ridge(WIDE, 46, [
        [2, 12, 0.4],
        [3, 9, 2.1],
        [7, 4, 1],
        [16, 1.5, 0],
      ]);
      land(p, top, C.far, C.farRim, 2);
      for (let y = 60; y < 96; y += 6) for (let x = y % 4; x < WIDE; x += 4) p.dot(x, y, C.farRim);
    },
  ]);

/** Hills with a wood on them that is only a jagged line. */
export const hillsPicture = () =>
  frames(WIDE, 80, [
    (p) => {
      const top = ridge(WIDE, 34, [
        [1, 10, 1.2],
        [3, 6, 0.2],
        [5, 3, 2],
      ]);
      const dice = chance('hills');
      const jag = Array.from({ length: WIDE / 4 }, () => dice() * 6);
      land(p, (x) => top(x) - (jag[Math.floor(x / 4)] as number) * (1 - Math.abs((x % 4) - 1.5) / 2), C.hill, C.hillRim, 1);
      for (let i = 0; i < 60; i++) {
        const x = Math.floor(dice() * WIDE);
        p.box(x, Math.round(top(x)) + 6 + Math.floor(dice() * 30), 2 + Math.floor(dice() * 5), 1, C.hillRim);
      }
    },
  ]);

/** Pine trees close by, dark against the light. */
export const pinesPicture = () =>
  frames(WIDE, 120, [
    (p) => {
      const dice = chance('pines');
      const pine = (x: number, base: number, high: number): void => {
        for (const at of [x, x - WIDE, x + WIDE]) {
          p.box(at - 1, base - 6, 3, 14, C.near);
          const layers = Math.max(3, Math.round(high / 12));
          for (let i = 0; i < layers; i++) {
            const [y, w] = [base - high + (high * i) / layers, 4 + (i * high) / layers / 4.5];
            p.shape([at, y - 2, at + w, y + high / layers + 2, at - w, y + high / layers + 2], C.near);
            for (let k = 0; k < w; k += 1) p.dot(Math.round(at - k * 0.92), Math.round(y - 1 + (k * (high / layers + 2)) / w), C.nearRim);
          }
        }
      };
      const ground = ridge(WIDE, 76, [
        [2, 3, 0],
        [5, 2, 1],
      ]);
      for (let x = 6; x < WIDE; x += 14 + Math.floor(dice() * 16)) pine(x, Math.round(ground(x)) + 4, 34 + Math.floor(dice() * 34));
      land(p, ground, C.near, C.nearRim, 1);
    },
  ]);

// -- what moves ---------------------------------------------------------------------------------------

/** A berry that swings a little: frames 0 to 3. */
export const berryPicture = () =>
  frames(
    14,
    16,
    [0, 1, 0, -1].map((lean, i) =>
      standing((p) => {
        const y = 10 - (i === 2 ? 1 : 0);
        p.box(7 + lean, y - 7, 1, 3, C.grassDark);
        p.oval(9 + lean, y - 6, 3, 1.5, C.leaf).box(8 + lean, y - 7, 2, 1, C.grassLight);
        p.oval(7, y, 4.5, 4.5, C.berry).oval(7, y + 2.5, 3, 1.6, mix(C.berry, C.line, 0.3));
        p.box(4, y - 2, 2, 2, C.berryLight).dot(4, y - 2, C.white);
      }),
    ),
  );

/** A crow that flies to the left: frames 0 to 3. */
export const crowPicture = () =>
  frames(
    28,
    22,
    [-8, -3, 5, -1].map((wing, i) =>
      standing((p) => {
        const y = 12 + (i === 2 ? -1 : 0);
        p.shape([18, y - 1, 27, y - 3, 26, y + 2, 18, y + 3], C.crow);
        p.oval(14, y, 7, 3.6, C.crow).oval(7.5, y - 2, 3.6, 3.4, C.crow);
        p.shape([5, y - 3, 0.5, y - 0.5, 5, y], C.beak);
        p.box(6, y - 4, 2, 2, C.white).dot(6, y - 3, C.line);
        p.shape([9, y - 1, 19, y - 1, 21, y + wing, 15, y + wing * 1.1], C.crowLight);
        p.shape([10, y - 1, 15, y - 1, 16, y + wing * 0.6], mix(C.crowLight, C.white, 0.15));
      }),
    ),
  );

/** Frames: 0 to 3 a sparkle, 4 to 7 dust, 8 a full heart, 9 an empty one. */
export const bitsPicture = () => {
  const heart = (fill: Colour, light: Colour): Painter =>
    standing((p) => {
      letters(p, ['.ff..ff.', 'flffffff', 'ffffffff', 'ffffffff', '.ffffff.', '..ffff..', '...ff...'], { f: fill, l: light }, 4, 5);
    });
  return frames(16, 16, [
    ...[2, 4, 6, 7].map((r, i): Painter => {
      return (p) => {
        for (const [dx, dy] of [
          [1, 0],
          [-1, 0],
          [0, 1],
          [0, -1],
        ] as const)
          for (let k = i; k < r; k++) p.dot(7 + dx * k, 7 + dy * k, i < 2 ? C.spark : C.sparkDark);
        if (i < 3)
          for (const [dx, dy] of [
            [1, 1],
            [-1, 1],
            [1, -1],
            [-1, -1],
          ] as const)
            p.dot(7 + dx * (i + 1), 7 + dy * (i + 1), C.sparkDark);
      };
    }),
    ...[0, 1, 2, 3].map((i): Painter => {
      return (p) => {
        for (const [x, y, r] of [
          [5, 13, 2.5],
          [9, 12, 3],
          [12, 13.5, 2],
        ] as const)
          if (r - i * 0.55 > 0.6) p.oval(x - i * 0.8, y - i * 1.2, r - i * 0.55, r - i * 0.55, mix(C.cream, C.earthLight, 0.2 + i * 0.15));
      };
    }),
    heart(C.berry, C.berryLight),
    heart(C.near, C.nearRim),
  ]);
};
