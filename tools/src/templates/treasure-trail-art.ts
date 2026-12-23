/** The pictures of Treasure Trail: an island, the squares of the board, four animals that look for a treasure, a die. Drawn by this file and by nothing else. */
import { type Colour, colours, frames, letters, limb, mix, type Paint, type Painter } from './art.ts';

const C = colours({
  line: '#2c2240',
  white: '#ffffff',
  deep: '#2f7fb8',
  sea: '#3f97cc',
  shallow: '#6cc7dd',
  foam: '#e8fbff',
  wet: '#d9b877',
  sand: '#f4dda0',
  sandDark: '#e3c384',
  grass: '#86c95f',
  grassLight: '#a9de78',
  grassDark: '#5aa552',
  grassRim: '#47894c',
  bark: '#8a5a3c',
  barkDark: '#6a4230',
  leaf: '#3f9e58',
  leafLight: '#6cc56a',
  leafDark: '#2b7a4b',
  rock: '#9a96ad',
  rockLight: '#c4c0d2',
  rockDark: '#6f6a86',
  plate: '#f7ead0',
  plateEdge: '#b99a72',
  plateDark: '#8a6c50',
  red: '#e0505a',
  redDark: '#a8344a',
  blue: '#3f79d8',
  blueDark: '#2a4f9e',
  green: '#4bab5c',
  greenDark: '#2f7a48',
  yellow: '#f5c542',
  yellowDark: '#c98a2a',
  violet: '#8a62c8',
  violetDark: '#5d3f94',
  gold: '#ffd75e',
  goldDark: '#d89a2c',
  wood: '#a9713f',
  woodDark: '#7a4c2c',
  sail: '#fbf4e2',
  cat: '#f0a050',
  catDark: '#c97a34',
  rabbit: '#efe6ea',
  rabbitDark: '#c9b8c6',
  frog: '#7cc35a',
  frogDark: '#549a44',
  bear: '#a5714a',
  bearDark: '#7c5236',
  cream: '#fff0d8',
  pink: '#f5a3ae',
});

// -- the island ---------------------------------------------------------------------------------------

/**
 * Tiles where one kind of ground ends and another begins. Each has four corners that are the one or the other, so there are 16 of them; the number
 * of a tile is 1 for its upper left corner, 2 for the upper right, 4 for the lower left and 8 for the lower right one.
 */
const shore = (corners: number, paint: (part: number, x: number, y: number) => Colour | undefined): Painter => {
  return (p) => {
    const at = [1, 2, 4, 8].map((bit) => (corners & bit ? 1 : 0)) as [number, number, number, number];
    for (let y = 0; y < 16; y++)
      for (let x = 0; x < 16; x++) {
        const [u, v] = [(x + 0.5) / 16, (y + 0.5) / 16];
        // Between the corners it goes over smoothly, and a little wobble makes it a coast. The wobble is none at the rim, so that tiles fit.
        const wobble = Math.sin(x * 1.9 + corners) * Math.cos(y * 1.7 + corners * 2) * 0.06 * Math.sin(u * Math.PI) * Math.sin(v * Math.PI);
        const part = (at[0] * (1 - u) + at[1] * u) * (1 - v) + (at[2] * (1 - u) + at[3] * u) * v + wobble;
        const c = paint(part, x, y);
        if (c) p.dot(x, y, c);
      }
  };
};

const beach = (corners: number): Painter =>
  shore(corners, (part, x, y) => {
    if (part > 0.62) return (x * 7 + y * 11) % 29 === 0 ? C.sandDark : C.sand;
    if (part > 0.5) return C.wet;
    if (part > 0.43) return C.foam;
    if (part > 0.2) return C.shallow;
    return C.sea;
  });

const meadow = (corners: number): Painter =>
  shore(corners, (part, x, y) => {
    if (part > 0.6) return (x * 5 + y * 7) % 31 === 0 ? C.grassLight : (x * 3 + y * 13) % 37 === 0 ? C.grassDark : C.grass;
    if (part > 0.5) return C.grassDark;
    if (part > 0.44) return C.grassRim;
    return (x * 7 + y * 11) % 29 === 0 ? C.sandDark : C.sand;
  });

/** The numbers of the tiles that are only there to look at. */
export const EXTRA = { waves: 32, sparkle: 33, shell: 34, star: 35, tufts: 36, flowers: 37, stone: 38, deep: 39 } as const;

/** 0 to 15: from the sea to the beach. 16 to 31: from the beach to the grass. Then the ones of `EXTRA`. */
export const islandPicture = () =>
  frames(
    16,
    16,
    [
      ...Array.from({ length: 16 }, (_, i) => beach(i)),
      ...Array.from({ length: 16 }, (_, i) => meadow(i)),
      (p) => {
        beach(0)(p);
        for (const [x, y] of [
          [2, 5],
          [9, 11],
        ] as const)
          letters(p, ['.ww..', 'w..ww'], { w: C.shallow }, x, y);
      },
      (p) => {
        beach(0)(p);
        p.box(4, 4, 3, 1, C.foam).box(11, 9, 2, 1, C.foam).box(6, 12, 2, 1, C.shallow);
      },
      (p) => {
        beach(15)(p);
        p.oval(8, 9, 3, 2.5, C.pink, 'upper')
          .box(5, 8, 6, 1, mix(C.pink, C.red, 0.3))
          .box(7, 6, 1, 3, C.white);
      },
      (p) => {
        beach(15)(p);
        letters(p, ['...r...', '..rrr..', 'rrrrrrr', '.rrrrr.', '.rr.rr.', '.r...r.'], { r: C.red }, 5, 5);
      },
      (p) => {
        meadow(15)(p);
        for (const [x, y] of [
          [3, 4],
          [10, 7],
          [5, 12],
        ] as const)
          letters(p, ['g.g', 'ggg'], { g: C.grassDark }, x, y);
      },
      (p) => {
        meadow(15)(p);
        for (const [x, y, c] of [
          [3, 3, C.white],
          [11, 5, C.yellow],
          [6, 11, C.pink],
        ] as const)
          letters(p, ['.f.', 'fyf', '.f.'], { f: c, y: C.goldDark }, x, y);
      },
      (p) => {
        beach(15)(p);
        p.oval(8, 10, 5, 3.5, C.rock).oval(7, 9, 3, 1.6, C.rockLight).box(4, 13, 8, 1, C.rockDark);
      },
      (p) => p.box(0, 0, 16, 16, C.deep),
    ],
    8,
  );

// -- the squares of the board ---------------------------------------------------------------------------

/** The numbers of the squares, as the script knows them. */
export const SQUARE = { start: 0, plain: 1, forward: 2, back: 3, again: 4, rest: 5, card: 6, treasure: 7 } as const;

const plate = (top: Colour, edge: Colour, sign?: Painter): Painter => {
  return (p) => {
    const rounded = (y: number, c: Colour): void => {
      p.box(4, y, 24, 24, c)
        .box(3, y + 1, 26, 22, c)
        .box(2, y + 2, 28, 20, c);
    };
    p.box(3, 27, 27, 3, [44, 34, 64, 70]).box(5, 30, 22, 1, [44, 34, 64, 70]);
    rounded(5, C.line);
    rounded(4, edge);
    p.box(4, 3, 24, 1, C.line).box(3, 4, 1, 1, C.line).box(28, 4, 1, 1, C.line).box(2, 5, 1, 1, C.line).box(29, 5, 1, 1, C.line);
    p.box(1, 6, 1, 19, C.line).box(30, 6, 1, 19, C.line);
    p.box(4, 4, 24, 20, top).box(3, 5, 26, 18, top).box(2, 6, 28, 16, top);
    p.box(4, 4, 24, 1, mix(top, C.white, 0.6)).box(2, 6, 1, 14, mix(top, C.white, 0.35));
    sign?.(p);
  };
};

const chevrons = (c: Colour, shade: Colour, left: boolean): Painter => {
  return (p) => {
    for (const [dy, colour] of [
      [1, shade],
      [0, c],
    ] as const)
      for (const at of [9, 16])
        for (let i = 0; i < 5; i++)
          for (const j of [i, 8 - i]) {
            const x = at + (left ? 4 - i : i);
            p.box(x, 9 + j + dy, 3, 1, colour);
          }
  };
};

/** The squares, in the order of `SQUARE`. */
export const squaresPicture = () =>
  frames(32, 32, [
    plate(C.plate, C.plateEdge, (p) => {
      p.box(11, 7, 2, 15, C.woodDark);
      p.shape([13, 7, 24, 10.5, 13, 14], C.red).shape([13, 11, 20, 12, 13, 14], C.redDark);
    }),
    plate(C.plate, C.plateEdge, (p) => {
      p.oval(16, 14, 3, 2.5, C.sandDark);
    }),
    plate(C.green, C.greenDark, chevrons(C.white, C.greenDark, false)),
    plate(C.red, C.redDark, chevrons(C.white, C.redDark, true)),
    plate(C.yellow, C.yellowDark, (p) => {
      p.box(10, 8, 13, 13, C.yellowDark).box(10, 7, 12, 12, C.white).box(10, 18, 12, 1, C.rabbitDark);
      for (const [x, y] of [
        [12, 9],
        [18, 9],
        [15, 12],
        [12, 15],
        [18, 15],
      ] as const)
        p.box(x, y, 2, 2, C.line);
    }),
    plate(C.blue, C.blueDark, (p) => {
      p.oval(15, 14, 7, 7, C.gold).oval(18.5, 12.5, 6, 6, C.blue);
      letters(p, ['www', '..w', '.w.', 'www'], { w: C.white }, 20, 7);
      letters(p, ['ww', '.w', 'ww'], { w: C.white }, 25, 5);
    }),
    plate(C.violet, C.violetDark, (p) => {
      const sign = ['.wwwww.', 'www.www', 'ww...ww', '....www', '...www.', '...ww..', '...ww..', '.......', '...ww..', '...ww..'];
      letters(p, sign, { w: C.violetDark }, 13, 10);
      letters(p, sign, { w: C.white }, 13, 8);
    }),
    plate(C.gold, C.goldDark, (p) => {
      for (const [dy, c] of [
        [1, C.redDark],
        [0, C.red],
      ] as const) {
        limb(p, 10, 9 + dy, 21, 18 + dy, 4, c);
        limb(p, 21, 9 + dy, 10, 18 + dy, 4, c);
      }
    }),
  ]);

// -- the animals ---------------------------------------------------------------------------------------

interface Animal {
  fur: Colour;
  dark: Colour;
  /** What it wears: its colour in the game. */
  cloth: Colour;
  clothDark: Colour;
  ears(p: Paint, y: number): void;
  face?(p: Paint, y: number): void;
}
type Doing = 'stand' | 'blink' | 'crouch' | 'hop' | 'cheer' | 'cheerToo' | 'sad';

/** An animal in a frame of 24 by 34, its feet at the bottom. */
const animal = (a: Animal, doing: Doing): Painter => {
  return (p) => {
    const low = doing === 'crouch' ? 3 : doing === 'sad' ? 1 : 0;
    const up = doing === 'hop' || doing === 'cheerToo' ? 2 : 0;
    const y = 16 + low - up;
    // Feet and body.
    if (doing === 'hop') p.oval(8, 31, 2.5, 1.8, a.dark).oval(16, 30, 2.5, 1.8, a.dark);
    else p.oval(9, 32, 2.6, 1.6, a.dark).oval(15, 32, 2.6, 1.6, a.dark);
    p.oval(12, y + 11, 5.5, 6, a.fur).oval(12, y + 12.5, 3.4, 3.8, C.cream);
    // Arms.
    if (doing === 'cheer' || doing === 'cheerToo' || doing === 'hop') {
      limb(p, 7, y + 9, 3.5, y + 5 - (doing === 'cheerToo' ? 2 : 0), 3, a.fur);
      limb(p, 17, y + 9, 20.5, y + 5 - (doing === 'cheerToo' ? 2 : 0), 3, a.fur);
    } else {
      limb(p, 7, y + 9, 5, y + 13, 3, a.dark);
      limb(p, 17, y + 9, 19, y + 13, 3, a.dark);
    }
    a.ears(p, y);
    p.oval(12, y, 8, 7, a.fur);
    // The scarf that says who it is, tied at the side.
    p.box(6, y + 6, 12, 2, a.cloth)
      .box(7, y + 8, 10, 1, a.clothDark)
      .box(16, y + 7, 2, 4, a.cloth)
      .box(17, y + 10, 1, 1, a.clothDark);
    // The face.
    p.oval(12, y + 3.2, 4, 2.6, C.cream).box(11, y + 1.4, 2, 1, C.line);
    const eyes: Record<Doing, string[]> = {
      stand: ['wl....wl', 'll....ll', 'll....ll'],
      blink: ['........', 'lll..lll'],
      crouch: ['wl....wl', 'll....ll', 'll....ll'],
      hop: ['wl....wl', 'll....ll', 'll....ll'],
      cheer: ['.l....l.', 'l.l..l.l'],
      cheerToo: ['.l....l.', 'l.l..l.l'],
      sad: ['d......d', '........', 'l......l', 'l......l'],
    };
    letters(p, eyes[doing], { l: C.line, w: C.white, d: a.dark }, 8, y - (doing === 'sad' ? 2 : 1));
    if (doing === 'cheer' || doing === 'cheerToo') p.box(11, y + 3, 3, 2, C.redDark);
    else if (doing === 'sad') p.box(11, y + 4, 2, 1, C.line);
    else
      p.box(10, y + 3, 1, 1, C.line)
        .box(13, y + 3, 1, 1, C.line)
        .box(11, y + 4, 2, 1, C.line);
    a.face?.(p, y);
    p.edge(C.line);
  };
};

const cat: Animal = {
  fur: C.cat,
  dark: C.catDark,
  cloth: C.red,
  clothDark: C.redDark,
  ears(p, y) {
    p.shape([4, y - 2, 4.5, y - 10, 11, y - 5], C.cat).shape([20, y - 2, 19.5, y - 10, 13, y - 5], C.cat);
    p.shape([5.5, y - 4, 5.8, y - 8, 9, y - 5], C.pink).shape([18.5, y - 4, 18.2, y - 8, 15, y - 5], C.pink);
  },
  face(p, y) {
    p.box(11, y - 7, 1, 3, C.catDark)
      .box(13, y - 7, 1, 2, C.catDark)
      .box(9, y - 6, 1, 2, C.catDark);
    p.box(3, y + 2, 3, 1, C.cream).box(18, y + 2, 3, 1, C.cream);
  },
};
const rabbit: Animal = {
  fur: C.rabbit,
  dark: C.rabbitDark,
  cloth: C.blue,
  clothDark: C.blueDark,
  ears(p, y) {
    p.oval(8, y - 8, 2.4, 6, C.rabbit).oval(16, y - 8, 2.4, 6, C.rabbit);
    p.oval(8, y - 8, 1, 4, C.pink).oval(16, y - 8, 1, 4, C.pink);
  },
  face(p, y) {
    p.box(5, y + 2, 2, 1, C.pink).box(17, y + 2, 2, 1, C.pink);
  },
};
const frog: Animal = {
  fur: C.frog,
  dark: C.frogDark,
  cloth: C.yellow,
  clothDark: C.yellowDark,
  ears(p, y) {
    p.oval(7.5, y - 6, 3.4, 3.4, C.frog).oval(16.5, y - 6, 3.4, 3.4, C.frog);
  },
  face(p, y) {
    p.box(6, y + 2, 2, 1, C.pink).box(16, y + 2, 2, 1, C.pink);
  },
};
const bear: Animal = {
  fur: C.bear,
  dark: C.bearDark,
  cloth: C.green,
  clothDark: C.greenDark,
  ears(p, y) {
    p.oval(6, y - 5.5, 3, 3, C.bear)
      .oval(18, y - 5.5, 3, 3, C.bear)
      .oval(6, y - 5, 1.5, 1.5, C.pink)
      .oval(18, y - 5, 1.5, 1.5, C.pink);
  },
};

const DOING: readonly Doing[] = ['stand', 'blink', 'crouch', 'hop', 'cheer', 'cheerToo', 'sad'];
const sheetOf = (a: Animal) => () =>
  frames(
    24,
    34,
    DOING.map((d) => animal(a, d)),
  );
export const catPicture = sheetOf(cat);
export const rabbitPicture = sheetOf(rabbit);
export const frogPicture = sheetOf(frog);
export const bearPicture = sheetOf(bear);

/** Their heads alone, for the line that shows how far everybody is. */
export const headsPicture = () =>
  frames(
    24,
    22,
    [cat, rabbit, frog, bear].map((a): Painter => {
      return (p) => {
        a.ears(p, 15);
        p.oval(12, 15, 7.5, 6, a.fur).oval(12, 17.6, 3.6, 2.2, C.cream).box(8, 13, 2, 3, C.line).box(14, 13, 2, 3, C.line).box(11, 16, 2, 1, C.line);
        p.edge(C.line);
      };
    }),
  );

// -- things ---------------------------------------------------------------------------------------------

/** Which of nine places on a die has a dot, for each number. */
const DOTS = ['....x....', 'x.......x', 'x...x...x', 'x.x...x.x', 'x.x.x.x.x', 'x.xx.xx.x'];

/** Frames 0 to 5: the numbers. 6 to 9: the die while it rolls. */
export const diePicture = () =>
  frames(
    32,
    32,
    [
      ...DOTS.map((dots): Painter => {
        return (p) => {
          p.box(5, 3, 22, 26, C.rabbitDark).box(4, 4, 24, 24, C.rabbitDark).box(5, 3, 22, 22, C.white).box(4, 4, 24, 20, C.white).box(5, 24, 22, 1, C.white);
          for (const [i, d] of [...dots].entries())
            if (d === 'x') p.oval(9.5 + (i % 3) * 6.5, 7.5 + Math.floor(i / 3) * 6.5, 2.4, 2.4, dots === DOTS[0] ? C.red : C.line);
          p.edge(C.line);
        };
      }),
      ...[0, 1, 2, 3].map((i): Painter => {
        return (p) => {
          const turn = (i * Math.PI) / 8 + 0.3;
          const corner = [0, 1, 2, 3].flatMap((k) => [16 + Math.cos(turn + (k * Math.PI) / 2) * 15, 15 + Math.sin(turn + (k * Math.PI) / 2) * 13.5]);
          p.shape(
            corner.map((v, k) => (k % 2 === 1 ? v + 2 : v)),
            C.rabbitDark,
          ).shape(corner, C.white);
          for (const k of [0, 1, 2, 3, 4].slice(0, 2 + i)) p.oval(16 + Math.cos(turn * 2 + k * 1.4) * 6, 15 + Math.sin(turn * 2 + k * 1.4) * 5, 2, 2, C.line);
          p.edge(C.line);
        };
      }),
    ],
    5,
  );

export const palmPicture = () =>
  frames(48, 52, [
    (p) => {
      p.oval(24, 49, 12, 2.5, [44, 34, 64, 70]);
      for (let i = 0; i < 28; i++) {
        const x = 22 + Math.round(Math.sin(i / 14) * 5);
        p.box(x, 48 - i, 4, 1, i % 5 === 0 ? C.barkDark : C.bark).dot(x + 3, 48 - i, C.barkDark);
      }
      const [x, y] = [28, 19];
      for (const [dx, dy, c] of [
        [-20, 6, C.leafDark],
        [18, 8, C.leafDark],
        [-16, -8, C.leaf],
        [16, -7, C.leaf],
        [-3, -15, C.leafLight],
        [-11, 14, C.leaf],
        [10, 15, C.leaf],
      ] as const)
        for (let i = 0; i <= 20; i++) {
          const [t, w] = [i / 20, 3.2 * (1 - i / 26)];
          p.oval(x + dx * t, y + dy * t + (t * t - t) * -10 * (dy < 0 ? -0.4 : 0.9) - (1 - t) * 0, w, w * 0.75, c);
          if (i % 4 === 2) p.box(Math.round(x + dx * t), Math.round(y + dy * t + (t * t - t) * -10 * (dy < 0 ? -0.4 : 0.9) + w * 0.6), 1, 2, C.leafDark);
        }
      p.oval(26, 21, 2, 2, C.woodDark).oval(30, 22, 2, 2, C.woodDark);
      p.part(0, 0, 48, 47).edge(C.line);
    },
  ]);

export const bushPicture = () =>
  frames(28, 22, [
    (p) => {
      p.oval(14, 19, 12, 2, [44, 34, 64, 70]);
      p.oval(8, 14, 6.5, 6, C.leafDark).oval(20, 14, 6.5, 6, C.leafDark).oval(14, 11, 8, 8, C.leaf).oval(11, 8, 4, 3, C.leafLight).oval(20, 12, 3, 2.4, C.leaf);
      p.box(8, 13, 2, 2, C.red).box(18, 8, 2, 2, C.red).box(14, 15, 2, 2, C.red);
      p.part(0, 0, 28, 19).edge(C.line);
    },
  ]);

/** Two pictures of a ship that rocks a little. */
export const shipPicture = () =>
  frames(
    72,
    72,
    [0, 1].map((down): Painter => {
      return (p) => {
        const y = down;
        p.box(34, 8 + y, 3, 42, C.woodDark);
        p.shape([14, 14 + y, 56, 12 + y, 60, 40 + y, 12, 40 + y], C.sail).shape([48, 12 + y, 56, 12 + y, 60, 40 + y, 52, 40 + y], C.plate);
        p.oval(35, 25 + y, 7, 6, C.line)
          .box(31, 30 + y, 9, 3, C.line)
          .box(32, 23 + y, 2, 3, C.sail)
          .box(37, 23 + y, 2, 3, C.sail)
          .box(33, 30 + y, 1, 2, C.sail)
          .box(36, 30 + y, 1, 2, C.sail);
        p.shape([37, 1 + y, 52, 4 + y, 37, 8 + y], C.red).box(35, 1 + y, 2, 8, C.woodDark);
        p.shape([4, 44 + y, 66, 44 + y, 58, 61 + y, 14, 61 + y], C.wood).shape([4, 44 + y, 66, 44 + y, 65, 48 + y, 6, 48 + y], C.woodDark);
        for (const x of [20, 33, 46]) p.oval(x + 2, 53 + y, 2.6, 2.6, C.line).oval(x + 2, 53 + y, 1.4, 1.4, C.gold);
        p.part(0, 0, 72, 62 + y).edge(C.line);
        p.box(8, 61, 56, 2, C.foam)
          .box(4 + down * 2, 64, 24, 2, C.shallow)
          .box(36 - down * 2, 65, 30, 2, C.shallow);
      };
    }),
  );

/** Frames: a chest that is closed, one that is open. */
export const chestPicture = () =>
  frames(
    32,
    32,
    [false, true].map((open): Painter => {
      return (p) => {
        p.oval(16, 29, 13, 2.5, [44, 34, 64, 70]);
        if (open) {
          p.box(4, 5, 24, 9, C.woodDark).box(5, 4, 22, 2, C.gold).box(6, 7, 20, 7, C.line);
          p.oval(16, 15, 10, 4.5, C.gold, 'upper');
          for (const [x, y] of [
            [9, 11],
            [15, 9],
            [21, 11],
            [12, 12],
            [19, 12],
          ] as const)
            p.box(x, y, 2, 1, C.white);
        } else p.oval(16, 14, 12.5, 9, C.wood, 'upper').box(4, 12, 24, 2, C.woodDark).box(9, 6, 2, 8, C.gold).box(21, 6, 2, 8, C.gold);
        p.box(4, 14, 24, 13, C.wood).box(4, 14, 24, 2, C.gold).box(4, 25, 24, 2, C.woodDark).box(9, 14, 2, 13, C.gold).box(21, 14, 2, 13, C.gold);
        p.box(14, 14, 4, 6, C.goldDark).box(15, 16, 2, 2, C.line);
        p.part(0, 0, 32, 28).edge(C.line);
      };
    }),
  );

/** Bits of paper that fly about when somebody wins: four colours, two pictures of each. */
export const confettiPicture = () =>
  frames(
    8,
    8,
    [C.red, C.gold, C.blue, C.green].flatMap((c): Painter[] => [(p) => p.box(1, 3, 5, 2, c), (p) => p.box(3, 1, 2, 5, mix(c, C.white, 0.35))]),
  );

/** The panel at the bottom, 240 by 30. */
export const panelPicture = () =>
  frames(240, 30, [
    (p) => {
      p.box(2, 0, 236, 30, C.line).box(0, 2, 240, 26, C.line).box(1, 1, 238, 28, C.line);
      p.box(3, 2, 234, 26, C.plate).box(2, 3, 236, 24, C.plate).box(3, 25, 234, 3, C.plateEdge).box(3, 2, 234, 1, C.white);
    },
  ]);

/** Two planks on a rope, for the title and for who wins. */
export const signPicture = () =>
  frames(216, 84, [
    (p) => {
      for (const x of [40, 172]) for (let y = 0; y < 12; y++) p.box(x + (y % 4 < 2 ? 0 : 1), y, 3, 1, y % 2 === 0 ? C.plateEdge : C.plateDark);
      for (const [x, y, w] of [
        [4, 8, 208],
        [10, 44, 196],
      ] as const) {
        p.box(x, y, w, 34, C.wood)
          .box(x, y, w, 2, mix(C.wood, C.white, 0.35))
          .box(x, y + 30, w, 4, C.woodDark);
        for (const [dx, dy, l] of [
          [14, 9, 40],
          [70, 14, 54],
          [150, 8, 30],
          [30, 22, 36],
          [110, 24, 60],
          [4, 17, 8],
        ] as const)
          p.box(x + dx, y + dy, l, 1, mix(C.wood, C.woodDark, 0.5));
        for (const dx of [5, w - 8])
          p.box(x + dx, y + 6, 3, 3, C.woodDark)
            .box(x + dx, y + 6, 2, 2, C.rockLight)
            .box(x + dx, y + 22, 3, 3, C.woodDark)
            .box(x + dx, y + 22, 2, 2, C.rockLight);
        p.box(x, y, 2, 2, [0, 0, 0, 0])
          .box(x + w - 2, y, 2, 2, [0, 0, 0, 0])
          .box(x, y + 32, 2, 2, [0, 0, 0, 0])
          .box(x + w - 2, y + 32, 2, 2, [0, 0, 0, 0]);
      }
      for (const x of [40, 172]) p.box(x, 41, 3, 4, C.plateDark);
      p.edge(C.line);
    },
  ]);

/** The line at the top on which the heads go from left to right. */
export const trackPicture = () =>
  frames(240, 8, [
    (p) => {
      p.box(1, 1, 238, 6, C.line).box(0, 2, 240, 4, C.line).box(2, 2, 236, 4, C.plateDark).box(2, 2, 236, 1, C.plateEdge);
      for (let x = 12; x < 236; x += 12) p.box(x, 3, 1, 2, C.plateEdge);
    },
  ]);

/** A button, and the same button while it is chosen. */
export const buttonPicture = () =>
  frames(
    100,
    28,
    [false, true].map((chosen): Painter => {
      return (p) => {
        const [top, edge] = chosen ? [C.gold, C.goldDark] : [C.plate, C.plateEdge];
        p.box(2, 0, 96, 28, C.line).box(0, 2, 100, 24, C.line).box(1, 1, 98, 26, C.line);
        p.box(3, 2, 94, 24, edge).box(2, 3, 96, 22, edge).box(3, 2, 94, 20, top).box(2, 3, 96, 18, top).box(3, 2, 94, 1, C.white);
      };
    }),
  );
