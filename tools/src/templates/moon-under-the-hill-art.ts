/** The pictures of Moon Under the Hill: an island by night, a cave, a mouse with a needle, a toad, slimes and their king. Drawn by this file and by nothing else. */
import type { ImageData8 } from '@retro32/runtime';
import { type Colour, chance, colours, frames, grain, letters, limb, mix, Paint, type Painter, tube, turned } from './art.ts';

const C = colours({
  line: '#141a33',
  grass: '#2f6d5f',
  grassLight: '#4b9272',
  grassDark: '#255651',
  path: '#8f869c',
  pathLight: '#aea7b6',
  pathDark: '#6c657f',
  water: '#1f4d80',
  waterLight: '#3f82b4',
  waterDark: '#183a68',
  foam: '#94c9da',
  rock: '#6d6c97',
  rockLight: '#9897bf',
  rockDark: '#4b4b75',
  rockDeep: '#33345b',
  leaf: '#2c7a5a',
  leafLight: '#58a86e',
  leafDark: '#1e5650',
  leafDeep: '#163d45',
  bark: '#6a4b5c',
  barkDark: '#46314b',
  wood: '#a8785c',
  woodLight: '#d3a578',
  woodDark: '#6f4a4e',
  lamp: '#ffd27a',
  lampLight: '#fff4c4',
  lampDark: '#e08a4a',
  fur: '#cdbcc8',
  furLight: '#f4eaee',
  furDark: '#927f98',
  ear: '#f0a3b0',
  cloak: '#d04a5c',
  cloakLight: '#f0808a',
  cloakDark: '#8c2d50',
  steel: '#dfeaff',
  steelDark: '#8fa3cf',
  white: '#ffffff',
  slime: '#6fce7c',
  slimeLight: '#c2f59a',
  slimeDark: '#3c9468',
  king: '#6d86ea',
  kingLight: '#aac4ff',
  kingDark: '#4552b0',
  gold: '#f5c04a',
  goldLight: '#ffeb9a',
  goldDark: '#b97a2e',
  toad: '#a3ac5c',
  toadLight: '#cdd183',
  toadDark: '#6c7846',
  belly: '#ece3b2',
  cap: '#7a5fc0',
  capLight: '#a98fe6',
  capDark: '#51408c',
  pot: '#c9dbe8',
  potLight: '#f4fbff',
  potDark: '#8a9dbd',
  potDeep: '#5d6b95',
  heart: '#ee4d64',
  heartLight: '#ffa9b1',
  heartDark: '#96284f',
  ash: '#5a5470',
  cream: '#e6dcd2',
  floor: '#4c4a72',
  floorLight: '#5f5d88',
  floorDark: '#3b3a5e',
  crystal: '#7fd6e8',
  crystalLight: '#dafaff',
  crystalDark: '#3f8fb8',
});

const see = (c: Colour, solid: number): Colour => [c[0], c[1], c[2], solid];

// -- the island, tile by tile ----------------------------------------------------------------------------------

/** Two kinds of ground that meet: the nine tiles of a patch, and the four with a corner of the other kind in them. */
export const EDGES = ['nw', 'n', 'ne', 'w', '', 'e', 'sw', 's', 'se', 'NW', 'NE', 'SW', 'SE'] as const;

/** How far a pixel is from the nearest edge of the patch, with a wave in it that goes on from tile to tile. */
function fromEdge(edge: (typeof EDGES)[number], x: number, y: number): number {
  const wave = (at: number): number => Math.round(0.9 * Math.sin((at / 16) * Math.PI * 4) + 0.7 * Math.sin((at / 16) * Math.PI * 2 + 1));
  const [n, s, w, e] = [y - wave(x), 15 - y - wave(x + 5), x - wave(y), 15 - x - wave(y + 5)];
  const round = (cx: number, cy: number): number => 11 - Math.hypot(cx - x, cy - y);
  switch (edge) {
    case 'n':
      return n;
    case 's':
      return s;
    case 'w':
      return w;
    case 'e':
      return e;
    case 'nw':
      return x < 11 && y < 11 ? round(11, 11) : Math.min(n, w);
    case 'ne':
      return x > 4 && y < 11 ? round(4, 11) : Math.min(n, e);
    case 'sw':
      return x < 11 && y > 4 ? round(11, 4) : Math.min(s, w);
    case 'se':
      return x > 4 && y > 4 ? round(4, 4) : Math.min(s, e);
    case 'NW':
      return Math.hypot(x, y) - 2;
    case 'NE':
      return Math.hypot(15 - x, y) - 2;
    case 'SW':
      return Math.hypot(x, 15 - y) - 2;
    case 'SE':
      return Math.hypot(15 - x, 15 - y) - 2;
    default:
      return 99;
  }
}

const grass =
  (seed: string, blades = 5): Painter =>
  (p) => {
    p.box(0, 0, 16, 16, C.grass);
    const dice = chance(seed);
    for (let i = 0; i < blades; i++) {
      const [x, y] = [1 + Math.floor(dice() * 13), 2 + Math.floor(dice() * 12)];
      p.dot(x, y, C.grassLight)
        .dot(x + 1, y + 1, C.grassDark)
        .dot(x + 2, y, C.grassLight);
    }
    for (let i = 0; i < 3; i++) p.box(Math.floor(dice() * 14), Math.floor(dice() * 15), 2, 1, C.grassDark);
  };

const path =
  (edge: (typeof EDGES)[number]): Painter =>
  (p) => {
    grass(`under ${edge}`, 3)(p);
    const dice = chance(`path ${edge}`);
    for (let y = 0; y < 16; y++)
      for (let x = 0; x < 16; x++) {
        const far = fromEdge(edge, x, y);
        if (far < 2) continue;
        p.dot(x, y, far < 3 ? C.pathDark : C.path);
      }
    for (let i = 0; i < 7; i++) {
      const [x, y] = [1 + Math.floor(dice() * 13), 1 + Math.floor(dice() * 13)];
      if (fromEdge(edge, x, y) < 5) continue;
      p.box(x, y, 2, 1, i % 2 === 0 ? C.pathLight : C.pathDark).dot(x, y + 1, i % 2 === 0 ? C.pathDark : C.path);
    }
  };

const water =
  (edge: (typeof EDGES)[number]): Painter =>
  (p) => {
    grass(`shore ${edge}`, 2)(p);
    for (let y = 0; y < 16; y++)
      for (let x = 0; x < 16; x++) {
        const far = fromEdge(edge, x, y);
        if (far < 2) continue;
        p.dot(x, y, far < 3 ? C.grassDark : far < 4 ? C.foam : far < 6 ? C.waterLight : C.water);
      }
    const dice = chance(`waves ${edge}`);
    for (let i = 0; i < 4; i++) {
      const [x, y] = [1 + Math.floor(dice() * 10), 2 + Math.floor(dice() * 12)];
      if (fromEdge(edge, x, y) < 7 || fromEdge(edge, x + 4, y) < 7) continue;
      p.box(x, y, 4, 1, i === 0 ? C.waterLight : C.waterDark);
    }
  };

const stones = (p: Paint, seed: string, c: { mid: Colour; light: Colour; dark: Colour; deep: Colour }): void => {
  p.box(0, 0, 16, 16, c.mid);
  const dice = chance(seed);
  for (const [y, xs] of [
    [0, [0, 9]],
    [5, [-4, 5, 12]],
    [11, [0, 8]],
  ] as const) {
    p.box(0, y + 5, 16, 1, c.dark);
    for (const x of xs) {
      p.box(x, y, 1, 5, c.dark).box(x + 1, y, 4 + Math.floor(dice() * 3), 1, c.light);
      if (dice() < 0.5) p.box(x + 3, y + 2, 2, 1, c.dark);
    }
  }
};
const HILL = { mid: C.rock, light: C.rockLight, dark: C.rockDark, deep: C.rockDeep };

/** The top of the hill: grass that ends in an edge of stone. */
const hill =
  (edge: (typeof EDGES)[number]): Painter =>
  (p) => {
    grass(`hill ${edge}`, 3)(p);
    for (let y = 0; y < 16; y++)
      for (let x = 0; x < 16; x++) {
        const far = fromEdge(edge, x, y);
        if (far < 1) p.dot(x, y, edge.includes('s') ? C.rockDark : C.grassDark);
        else if (far < 3) p.dot(x, y, C.rockLight);
        else if (far < 4) p.dot(x, y, C.rockDark);
      }
  };

/** The side of the hill below its edge: two rows of stone, the lower one with grass at its foot. */
const cliff =
  (side: 'l' | 'c' | 'r', lower: boolean): Painter =>
  (p) => {
    stones(p, `cliff ${side} ${lower}`, HILL);
    if (!lower) p.box(0, 0, 16, 2, C.rockDark);
    if (side === 'l') p.box(0, 0, 2, 16, C.rockLight);
    if (side === 'r') p.box(13, 0, 3, 16, C.rockDark);
    if (!lower) return;
    for (let x = 0; x < 16; x++) {
      const high = 2 + ((x * 7) % 4);
      p.box(x, 16 - high, 1, high, C.grassDark).dot(x, 16 - high, x % 3 === 0 ? C.grassLight : C.grass);
    }
    p.box(0, 11, 16, 1, C.rockDeep);
  };

const over =
  (below: Painter, paint: Painter): Painter =>
  (p) => {
    below(p);
    paint(p);
  };

const ball = (p: Paint, x: number, y: number, rx: number, ry: number, seed: string): void => {
  p.oval(x, y, rx, ry, C.leafDeep)
    .oval(x - 0.3, y - 0.6, rx - 1, ry - 1, C.leafDark)
    .oval(x - rx * 0.12, y - ry * 0.2, rx * 0.78, ry * 0.7, C.leaf);
  const dice = chance(seed);
  for (let i = 0; i < rx * ry * 0.5; i++) {
    const [turn, far] = [dice() * Math.PI * 2, Math.sqrt(dice()) * 0.86];
    const [px, py] = [Math.round(x + Math.cos(turn) * far * rx), Math.round(y + Math.sin(turn) * far * ry)];
    const lit = py < y - ry * 0.1 && px < x + rx * 0.45;
    p.box(px, py, 2, 1, lit ? C.leafLight : i % 2 === 0 ? C.leafDark : C.leaf);
  }
};

const bush: Painter = (p) => {
  p.oval(8, 13.4, 6.5, 2.4, C.grassDark);
  ball(p, 8, 8.4, 7.4, 6.8, 'bush');
  for (const [x, y] of [
    [5, 6],
    [10, 5],
    [8, 10],
    [12, 9],
    [4, 11],
  ] as const)
    p.dot(x, y, C.cloakLight).dot(x + 1, y, C.cloak);
};

/** A tree of two by three tiles: four of its crown, which are in front of whoever walks behind it, and two of its trunk. */
const tree = (column: number, row: number): Painter => {
  const whole: Painter = (p) => {
    p.oval(16, 43, 12, 3.6, C.grassDark);
    p.shape([12, 28, 20, 28, 21, 42, 25, 45, 7, 45, 11, 42], C.barkDark).shape([13, 28, 17, 28, 17, 43, 11, 44], C.bark);
    ball(p, 16, 17, 15.5, 16, 'tree');
    ball(p, 11, 11, 8.6, 8, 'tree top');
  };
  return (p) => {
    const own = new Paint(frames(32, 48, [whole])).part(column * 16, row * 16, 16, 16);
    for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) if (own.has(x, y)) p.dot(x, y, own.at(x, y));
  };
};

/** The numbers of the tiles of the island. A patch of path, water or hill is nine tiles and four corners, in the order of `EDGES`. */
export const ISLAND = {
  grass: 0,
  flowers: 4,
  tuft: 5,
  pebbles: 6,
  clover: 7,
  path: 8,
  planks: 21,
  planksDown: 22,
  water: 24,
  lily: 37,
  reeds: 38,
  hill: 40,
  cliff: 53,
  cliffFoot: 56,
  trunkLeft: 59,
  trunkRight: 60,
  bush: 61,
  cut: 62,
  stone: 63,
  crown: 64,
  crownRight: 65,
  crownLow: 66,
  crownLowRight: 67,
  fence: 68,
  stump: 69,
  nightFlower: 70,
  /** The way into the hill: it is dark in there. */
  inside: 71,
} as const;

export const islandPicture = (): ImageData8 =>
  frames(
    16,
    16,
    [
      grass('a', 4),
      grass('b', 6),
      grass('c', 2),
      grass('d', 5),
      over(grass('e', 2), (p) => {
        for (const [x, y, c] of [
          [4, 4, C.white],
          [11, 6, C.lamp],
          [6, 11, C.capLight],
          [12, 12, C.white],
        ] as const) {
          p.dot(x, y + 2, C.leafLight)
            .dot(x - 1, y, c)
            .dot(x + 1, y, c)
            .dot(x, y - 1, c)
            .dot(x, y + 1, c)
            .dot(x, y, C.lampDark);
        }
      }),
      over(grass('f', 1), (p) => {
        for (const [x, high, bend] of [
          [4, 6, -2],
          [6, 9, -1],
          [8, 10, 1],
          [10, 7, 2],
          [12, 5, 3],
        ] as const)
          for (let i = 0; i < high; i++) p.dot(Math.round(x + bend * (i / high) ** 2), 14 - i, i > high / 2 ? C.leafLight : C.leaf);
      }),
      over(grass('g', 3), (p) => {
        for (const [x, y, w] of [
          [3, 5, 3],
          [10, 4, 2],
          [7, 10, 4],
          [12, 12, 2],
        ] as const)
          p.box(x, y, w, 2, C.rock)
            .box(x, y, w - 1, 1, C.rockLight)
            .box(x, y + 2, w, 1, C.grassDark);
      }),
      over(grass('h', 1), (p) => {
        const dice = chance('clover');
        for (let i = 0; i < 9; i++) {
          const [x, y] = [1 + Math.floor(dice() * 13), 1 + Math.floor(dice() * 13)];
          p.box(x, y, 2, 2, C.leaf).dot(x, y, C.leafLight);
        }
      }),
      ...EDGES.map(path),
      // Planks over water, to walk to the right or down.
      (p) => {
        p.box(0, 0, 16, 16, C.woodDark);
        for (let x = 0; x < 16; x += 4)
          p.box(x, 1, 3, 13, C.wood)
            .box(x, 1, 1, 13, C.woodLight)
            .dot(x + 1, 3, C.barkDark)
            .dot(x + 1, 11, C.barkDark);
        p.box(0, 0, 16, 1, C.barkDark).box(0, 14, 16, 2, C.waterDark);
      },
      (p) => {
        p.box(0, 0, 16, 16, C.woodDark);
        for (let y = 0; y < 16; y += 4)
          p.box(1, y, 14, 3, C.wood)
            .box(1, y, 14, 1, C.woodLight)
            .dot(3, y + 1, C.barkDark)
            .dot(12, y + 1, C.barkDark);
        p.box(0, 0, 1, 16, C.barkDark).box(15, 0, 1, 16, C.barkDark);
      },
      grass('spare', 4),
      ...EDGES.map(water),
      over(water(''), (p) => {
        p.oval(8, 9, 5.4, 3.8, C.leafDark).oval(7.6, 8.4, 4.8, 3.2, C.leaf).shape([8, 8, 14, 5, 14, 9], C.water).box(5, 7, 3, 1, C.leafLight);
        p.oval(6, 7, 1.8, 1.5, C.ear).dot(6, 6, C.white);
      }),
      over(water(''), (p) => {
        for (const [x, high] of [
          [3, 11],
          [6, 14],
          [9, 10],
          [12, 13],
        ] as const) {
          for (let i = 0; i < high; i++) p.dot(x + (i > high * 0.7 ? 1 : 0), 15 - i, i % 3 === 0 ? C.leafLight : C.leaf);
          p.box(x, 15 - high, 2, 4, C.bark);
        }
      }),
      water(''),
      ...EDGES.map(hill),
      ...(['l', 'c', 'r'] as const).map((side) => cliff(side, false)),
      ...(['l', 'c', 'r'] as const).map((side) => cliff(side, true)),
      over(grass('t', 2), tree(0, 2)),
      over(grass('u', 2), tree(1, 2)),
      over(grass('v', 1), bush),
      over(grass('w', 2), (p) => {
        for (const [x, y] of [
          [6, 11],
          [8, 9],
          [10, 11],
          [8, 12],
        ] as const)
          p.box(x, y, 1, 3, C.bark).dot(x, y, C.woodLight);
        for (const [x, y] of [
          [3, 12],
          [12, 13],
          [5, 14],
        ] as const)
          p.box(x, y, 2, 1, C.leaf);
      }),
      over(grass('x', 2), (p) => {
        p.oval(8, 13, 7, 2.6, C.grassDark).oval(8, 9, 6.6, 5.4, C.rockDeep).oval(7.6, 8.4, 5.8, 4.6, C.rock).oval(6, 6.6, 3, 1.8, C.rockLight);
        p.box(9, 10, 3, 1, C.rockDark).box(5, 11, 2, 1, C.rockDark);
      }),
      tree(0, 0),
      tree(1, 0),
      tree(0, 1),
      tree(1, 1),
      over(grass('y', 2), (p) => {
        p.box(0, 5, 16, 2, C.wood).box(0, 5, 16, 1, C.woodLight).box(0, 10, 16, 2, C.wood).box(0, 10, 16, 1, C.woodLight);
        for (const x of [2, 10]) p.box(x, 2, 4, 12, C.woodDark).box(x, 2, 2, 12, C.wood).box(x, 1, 4, 1, C.woodLight);
      }),
      over(grass('z', 2), (p) => {
        p.oval(8, 12, 7, 3.4, C.barkDark).box(2, 7, 12, 5, C.bark).box(2, 7, 4, 5, C.wood);
        p.oval(8, 7, 6.2, 3, C.woodLight).oval(8, 7, 4, 1.8, C.wood).oval(8, 7, 1.8, 0.8, C.woodDark);
      }),
      // A flower that shines at night.
      over(grass('n', 2), (p) => {
        limb(p, 8, 9, 8, 14, 1, C.leafLight);
        p.oval(8, 7, 3.4, 3, C.capDark).oval(8, 6.6, 2.6, 2.2, C.capLight).box(7, 6, 2, 2, C.lampLight).dot(5, 12, C.leaf).dot(11, 13, C.leaf);
      }),
      (p) => p.box(0, 0, 16, 16, C.line),
    ],
    8,
  );

// -- the mouse -------------------------------------------------------------------------------------------------

interface Stand {
  look: 'down' | 'side' | 'up';
  /** Which foot is in front, when it walks. */
  step?: -1 | 0 | 1;
  /** Where the hand with the needle is. */
  arm?: 'rest' | 'back' | 'out' | 'up';
  eyes?: 'open' | 'shut' | 'hurt' | 'glad';
}

/** The mouse in a frame of 24 by 24; its feet are at the bottom. "side" looks to the right. */
function mouse({ look, step = 0, arm = 'rest', eyes = 'open' }: Stand): Painter {
  return (p) => {
    const up = step === 0 ? 0 : 1;
    const [x, head, waist] = [12, 9 - up, 17 - up];
    const lean = look === 'side' && arm === 'out' ? 2 : look === 'side' && arm === 'back' ? -1 : 0;
    const down = look === 'down' && arm === 'out' ? 1 : look === 'up' && arm === 'out' ? -1 : 0;
    // The tail is behind it when it looks at us.
    const tail = (points: [number, number][]): void => tube(p, points, [0.9, 0.8, 0.6], C.ear);
    if (look === 'down')
      tail([
        [x + 3, 20],
        [x + 9, 21 - step],
        [x + 8, 15],
      ]);
    if (look === 'side')
      tail([
        [x - 4, 19],
        [x - 10, 20 + step],
        [x - 9, 13],
      ]);
    // Its feet.
    if (look === 'side') {
      p.box(x - 3 - step * 2, 20 + (step < 0 ? -1 : 0), 4, 2, C.furDark);
      p.box(x + step * 2, 20 + (step > 0 ? -1 : 0), 4, 2, C.fur);
    } else {
      p.box(x - 4, 20 - (step > 0 ? 1 : 0), 3, 2, C.furDark);
      p.box(x + 1, 20 - (step < 0 ? 1 : 0), 3, 2, C.furDark);
    }
    // The cloak: wide at its hem.
    const [top, hem] = [waist - 4 + down, 20 - up + down];
    p.shape([x - 3 + lean, top, x + 3 + lean, top, x + 6 + (lean > 0 ? 0 : 0), hem, x - 6, hem], C.cloak);
    p.shape([x - 3 + lean, top, x - 1 + lean, top, x - 3, hem, x - 6, hem], C.cloakLight);
    p.box(x - 5, hem - 1, 10, 1, C.cloakDark);
    if (look === 'down') p.box(x - 1, top, 2, hem - top, C.cloakDark).box(x - 1, top + 1, 2, 2, C.gold);
    // The hand that holds the needle.
    const hand = (hx: number, hy: number): void => {
      p.box(hx - 1, hy - 1, 3, 3, C.fur).dot(hx - 1, hy - 1, C.furLight);
    };
    const [hx, hy] = [x + lean, head + down];
    const ear = (ex: number, ey: number, r: number, inside: boolean): void => {
      p.oval(ex, ey, r, r, C.fur);
      p.oval(ex - 0.5, ey - 0.7, r - 0.9, r - 0.9, inside ? C.furLight : C.fur);
      if (inside) p.oval(ex, ey + 0.3, r - 1.5, r - 1.4, C.ear);
    };
    if (look === 'side') {
      ear(hx - 1, hy - 5, 3.6, true);
      p.oval(hx + 0.4, hy + 0.6, 6.4, 5.2, C.fur).oval(hx, hy - 0.2, 5.4, 4.2, C.furLight);
      // Its nose points to where it goes.
      p.shape([hx + 3, hy - 1, hx + 9, hy + 2, hx + 8, hy + 4, hx + 2, hy + 5], C.furLight);
      p.box(hx + 1, hy + 4, 6, 1, C.fur).box(hx + 8, hy + 1, 2, 2, C.ear);
      ear(hx - 3, hy - 4, 4, true);
    } else {
      ear(hx - 6, hy - 4, 3.8, look === 'down');
      ear(hx + 6, hy - 4, 3.8, look === 'down');
      p.oval(hx, hy + 0.6, 7, 5.6, C.fur).oval(hx - 0.4, hy - 0.2, 6, 4.6, C.furLight);
    }
    if (arm === 'up') {
      hand(x - 9, 7);
      hand(x + 9, 7);
    } else if (look === 'side') hand(arm === 'out' ? x + 8 : arm === 'back' ? x - 5 : x + 2, arm === 'rest' ? waist - 1 : waist - 2);
    else if (arm === 'out' && look === 'down') hand(x - 2, 21);
    else if (arm !== 'rest') hand(arm === 'back' ? x + (look === 'down' ? -7 : 7) : x + 2, arm === 'back' ? waist - 2 : 3);
    p.edge(C.line);
    if (look === 'up') {
      // Its tail hangs over the cloak.
      tail([
        [x, 17 - up],
        [x + 3 * (step || 1), 20],
        [x + 1, 22],
      ]);
      p.box(hx - 3, hy + 3, 6, 1, C.fur);
    }
    if (look === 'down') {
      p.box(hx - 5, hy + 4, 10, 1, C.fur);
      if (eyes === 'open')
        p.box(hx - 4, hy, 2, 3, C.line)
          .box(hx + 2, hy, 2, 3, C.line)
          .dot(hx - 4, hy, C.white)
          .dot(hx + 2, hy, C.white);
      if (eyes === 'shut') p.box(hx - 5, hy + 2, 3, 1, C.line).box(hx + 2, hy + 2, 3, 1, C.line);
      if (eyes === 'glad') for (const ex of [hx - 5, hx + 2]) letters(p, ['.x.', 'x.x'], { x: C.line }, ex, hy + 1);
      if (eyes === 'hurt') for (const ex of [hx - 5, hx + 2]) letters(p, ['x.x', '.x.', 'x.x'], { x: C.line }, ex, hy);
      p.box(hx - 1, hy + 3, 2, 1, C.ear)
        .dot(hx - 6, hy + 3, C.ear)
        .dot(hx + 5, hy + 3, C.ear);
    }
    if (look === 'side') {
      if (eyes === 'open') p.box(hx + 3, hy, 2, 3, C.line).dot(hx + 3, hy, C.white);
      else p.box(hx + 2, hy + 2, 3, 1, C.line);
    }
  };
}

/** Five frames for each side that it looks at: it stands, two steps, and two of its swing. Then what it does only when it looks at us. */
export const mousePicture = (): ImageData8 =>
  frames(
    24,
    24,
    [
      ...(['down', 'side', 'up'] as const).flatMap((look) => [
        mouse({ look }),
        mouse({ look, step: 1 }),
        mouse({ look, step: -1 }),
        mouse({ look, arm: 'back' }),
        mouse({ look, arm: 'out' }),
      ]),
      mouse({ look: 'down', eyes: 'shut' }),
      mouse({ look: 'down', arm: 'up', eyes: 'glad' }),
      mouse({ look: 'down', eyes: 'hurt', step: 1 }),
    ],
    6,
  );

// -- the toad, and the faces of those who talk ---------------------------------------------------------------------

interface Croak {
  eyes?: 'open' | 'shut' | 'sad' | 'glad';
  mouth?: 'shut' | 'open';
  /** How far its throat is blown up. */
  throat?: number;
}

/** The old toad with its night cap, as large as one likes. The place is the middle of its lower edge. */
function toad(p: Paint, x: number, bottom: number, size: number, { eyes = 'open', mouth = 'shut', throat = 0 }: Croak): void {
  const at = (dx: number): number => x + dx * size;
  const up = (dy: number): number => bottom - dy * size;
  const s = size;
  // Its feet, its body, and a belly that is lighter.
  for (const side of [-1, 1]) p.oval(at(side * 9), up(2), 5 * s, 2.4 * s, C.toadDark);
  p.oval(at(0), up(8.5), 12 * s, 8.6 * s, C.toadDark).oval(at(-0.6), up(9.2), 11 * s, 7.8 * s, C.toad);
  p.oval(at(0), up(5.6), 7.6 * s, 5.4 * s, C.belly);
  if (throat > 0)
    p.oval(at(0), up(7), 8.4 * s, 5.6 * s, C.toadDark)
      .oval(at(0), up(7), 7.6 * s, 5 * s, C.belly)
      .oval(at(-2.4), up(9), 2 * s, 1.4 * s, C.furLight);
  for (const [dx, dy, r] of [
    [-9, 11, 1.3],
    [9.4, 9, 1.4],
    [-10, 7, 0.9],
    [7.6, 13, 0.9],
  ] as const)
    p.oval(at(dx), up(dy), r * s, r * s, C.toadLight);
  // Eyes that stand on its head.
  for (const side of [-1, 1]) {
    p.oval(at(side * 6.4), up(16.6), 4 * s, 3.9 * s, C.toadDark).oval(at(side * 6.4 - 0.3), up(17), 3.5 * s, 3.4 * s, C.toad);
    if (eyes === 'open' || eyes === 'sad') {
      p.oval(at(side * 6.4), up(16.4), 2.6 * s, 2.5 * s, C.lampLight);
      p.box(at(side * 6.4 - 0.9), up(17.6), 2 * s, 2.6 * s, C.line);
      if (eyes === 'sad') p.shape([at(side * 9.6), up(18), at(side * 3.4), up(20.6), at(side * 9.6), up(20.6)], C.toad);
    } else if (eyes === 'shut') p.box(at(side * 6.4 - 2.4), up(16.4), 4.8 * s, Math.max(1, s), C.line);
    else
      tube(
        p,
        [
          [at(side * 6.4 - 2.4), up(15.8)],
          [at(side * 6.4), up(19.4)],
          [at(side * 6.4 + 2.4), up(15.8)],
        ],
        [s * 0.6, s * 0.6, s * 0.6],
        C.line,
      );
  }
  // A mouth from one side to the other.
  if (mouth === 'open') p.oval(at(0), up(10.6), 5 * s, 2.4 * s, C.cloakDark).oval(at(0), up(9.8), 3.4 * s, 1.2 * s, C.ear);
  else {
    const bend = eyes === 'sad' ? -1.4 : 1.4;
    tube(
      p,
      [
        [at(-6.6), up(11 + bend * 0.8)],
        [at(0), up(11 - bend)],
        [at(6.6), up(11 + bend * 0.8)],
      ],
      [s * 0.5, s * 0.5, s * 0.5],
      C.line,
    );
  }
  // The night cap hangs down on one side.
  p.shape(
    [at(-5), up(19), at(5), up(19.4), at(4), up(23), at(9), up(24), at(13), up(19), at(10.6), up(18.6), at(8), up(21), at(4), up(26.4), at(-2), up(25.6)],
    C.cap,
  );
  p.shape([at(-4), up(20), at(-1), up(20), at(1), up(25), at(-1.6), up(24.6)], C.capLight);
  p.oval(at(0), up(19.4), 6 * s, 1.7 * s, C.furLight).oval(at(12.4), up(17.6), 2 * s, 2 * s, C.furLight);
}

const croaks: Croak[] = [{}, { eyes: 'shut' }, { throat: 1 }, { mouth: 'open' }, { eyes: 'glad' }];
/** The toad as it sits on the island: it looks, blinks, croaks, talks, and is glad. */
export const toadPicture = (): ImageData8 =>
  frames(
    32,
    32,
    croaks.map((one) => (p: Paint) => {
      p.oval(16, 29, 13, 2.6, see(C.line, 90));
      const own = new Paint(frames(32, 32, [(q) => toad(q, 15, 30, 1, one)]));
      own.edge(C.line);
      for (let y = 0; y < 32; y++) for (let x = 0; x < 32; x++) if (own.has(x, y)) p.dot(x, y, own.at(x, y));
    }),
  );

/** A face in the box with the words: 44 by 44, on a round window of the night. */
const face =
  (from: Colour, to: Colour, paint: Painter): Painter =>
  (p) => {
    const own = new Paint(frames(44, 44, [paint]));
    own.edge(C.line);
    for (let y = 0; y < 44; y++)
      for (let x = 0; x < 44; x++) {
        const corner = Math.max(0, Math.abs(x - 21.5) - 17.5) + Math.max(0, Math.abs(y - 21.5) - 17.5);
        if (corner > 5) continue;
        p.dot(x, y, own.has(x, y) ? own.at(x, y) : mix(from, to, Math.floor((y / 43) * 6 + grain(x, y)) / 6));
        if (corner > 4 || x === 0 || y === 0 || x === 43 || y === 43) p.dot(x, y, C.steelDark);
      }
  };
const night = [C.waterDark, C.water] as const;
export const toadFacePicture = (): ImageData8 =>
  frames(
    44,
    44,
    (
      [
        {},
        { eyes: 'shut' },
        { mouth: 'open' },
        { eyes: 'sad' },
        { eyes: 'sad', mouth: 'open' },
        { eyes: 'glad' },
        { eyes: 'glad', mouth: 'open' },
      ] satisfies Croak[]
    ).map((one) => face(...night, (p) => toad(p, 21, 47, 1.55, one))),
  );

// -- the slimes ----------------------------------------------------------------------------------------------------

interface Blob {
  wide: number;
  high: number;
  /** How far it is above the ground. */
  lift?: number;
  eyes?: 'open' | 'shut' | 'hurt' | 'none' | 'angry';
  mouth?: 'open' | 'shut' | 'none';
  /** What it has swallowed. */
  inside?: Painter;
  /** How high its eyes are, and how far from its middle, as parts of its size. */
  eyesAt?: readonly [number, number];
}
interface Jelly {
  mid: Colour;
  light: Colour;
  dark: Colour;
}
const GREEN: Jelly = { mid: C.slime, light: C.slimeLight, dark: C.slimeDark };
const GOLDEN: Jelly = { mid: C.gold, light: C.goldLight, dark: C.goldDark };
const BLUE: Jelly = { mid: C.king, light: C.kingLight, dark: C.kingDark };

/** A drop that sits on the ground: round above, flat below, and one can see into it. */
function slime(
  p: Paint,
  x: number,
  ground: number,
  c: Jelly,
  { wide, high, lift = 0, eyes = 'open', mouth = 'none', inside, eyesAt = [0.46, 0.42] }: Blob,
): void {
  p.oval(x, ground - 1, (wide / 2) * (1 - lift / 60), 2.4 * (1 - lift / 40), see(C.line, 90));
  const own = new Paint(frames(p.width, p.height, [() => undefined]));
  const bottom = ground - lift;
  const half = wide / 2;
  for (let j = 0; j < high; j++) {
    const part = (j + 0.5) / high;
    // Wide at a quarter of its height, and round at its top.
    const reach = half * (part < 0.72 ? Math.sqrt(1 - ((0.72 - part) / 0.72) ** 2) ** 0.92 : 1 - ((part - 0.72) / 0.28) ** 2 * 0.14);
    const y = Math.round(bottom - high + j);
    for (let i = Math.round(x - reach); i < Math.round(x + reach); i++) {
      const side = (i + 0.5 - x) / reach;
      const shade = part > 0.88 || side * 0.9 + part * 0.55 > 1.02 ? c.dark : c.mid;
      own.dot(i, y, see(shade, 226));
    }
  }
  own.edge(C.line);
  inside?.(own.part(0, 0, p.width, p.height));
  // Light on its upper left.
  own.oval(x - half * 0.42, bottom - high * 0.7, half * 0.24, high * 0.12, c.light);
  own.oval(x - half * 0.62, bottom - high * 0.46, half * 0.08, high * 0.09, c.light);
  const s = Math.max(1, Math.round(wide / 18));
  const [ey, gap] = [Math.round(bottom - high * eyesAt[0]), Math.round(half * eyesAt[1])];
  for (const side of [-1, 1]) {
    const ex = Math.round(x + side * gap + (side < 0 ? -s : 0) + half * 0.06);
    if (eyes === 'open') own.box(ex, ey - s, s + 1, s * 2 + 1, C.line).dot(ex, ey - s, C.white);
    if (eyes === 'angry') {
      own.box(ex, ey - s, s + 1, s * 2 + 1, C.line).dot(ex, ey - s + 1, C.white);
      for (let i = -1; i <= s + 1; i++) own.box(ex + i, ey - s - 2 + Math.round((side < 0 ? i : s - i) * 0.7), 1, 2, C.line);
    }
    if (eyes === 'shut') own.box(ex - 1, ey + 1, s + 2, 1, C.line);
    if (eyes === 'hurt') for (let i = -s; i <= s; i++) own.box(ex + i, ey + i, 1, s, C.line).box(ex + i, ey - i, 1, s, C.line);
  }
  if (mouth === 'shut') own.box(x - s, ey + s * 2 + 2, s * 2 + 1, 1, C.line);
  if (mouth === 'open') own.oval(x + 0.5, ey + s * 4, s * 2.6, s * 1.9, C.cloakDark).oval(x + 0.5, ey + s * 4 + 1, s * 1.5, s * 0.8, C.ear);
  for (let y = 0; y < p.height; y++) for (let i = 0; i < p.width; i++) if (own.has(i, y)) p.dot(i, y, own.at(i, y));
}

const KEY = ['.kkk....', 'kk.kk...', 'k...kkkk', 'kk.kk.kk', '.kkk..kk'];
const puddle = (p: Paint, x: number, ground: number, wide: number, c: Jelly, part: number): void => {
  const dice = chance(`puddle ${wide}`);
  p.oval(x, ground - 2, (wide / 2) * (0.7 + part * 0.5), 3.4 - part * 1.4, see(c.dark, Math.round(230 - part * 120)));
  p.oval(x - 1, ground - 2.6, (wide / 2) * (0.5 + part * 0.45), 2.2 - part, see(c.mid, Math.round(230 - part * 120)));
  for (let i = 0; i < 6; i++) {
    const [turn, far] = [dice() * Math.PI, (0.4 + dice() * 0.6) * part];
    const [dx, dy] = [Math.cos(turn) * wide * far, Math.sin(turn) * wide * 0.6 * far - part * part * 6];
    if (part < 0.95) p.box(x + dx, ground - 4 - Math.max(0, dy), 2, 2, c.light).dot(Math.round(x + dx) + 1, Math.round(ground - 3 - Math.max(0, dy)), c.mid);
  }
};

const jumper = (c: Jelly, key = false): Painter[] => {
  const one =
    (blob: Blob): Painter =>
    (p) => {
      if (!key) slime(p, 12, 26, c, blob);
      else
        slime(p, 12, 26, c, {
          ...blob,
          wide: blob.wide + 1,
          high: blob.high + 2,
          eyesAt: [0.66, 0.46],
          inside: (q) => letters(q, KEY, { k: C.white }, 8, 19 - (blob.lift ?? 0)),
        });
    };
  return [
    one({ wide: 18, high: 13 }),
    one({ wide: 19, high: 12 }),
    one({ wide: 21, high: 9 }),
    one({ wide: 15, high: 16, lift: 2 }),
    one({ wide: 17, high: 14, lift: 8 }),
    one({ wide: 19, high: 12, eyes: 'hurt' }),
    (p) => puddle(p, 12, 26, 18, c, 0.2),
    (p) => puddle(p, 12, 26, 18, c, 0.6),
    (p) => puddle(p, 12, 26, 18, c, 1),
  ];
};

/** A slime in nine frames: it sits (two), makes itself flat, jumps up, is in the air, is hurt, and is gone (three). First the green one, then the one with the key. */
export const slimePicture = (): ImageData8 => frames(24, 28, [...jumper(GREEN), ...jumper(GOLDEN, true)], 9);

const moonFace = (p: Paint, x: number, y: number, r: number, eyes: 'shut' | 'open'): void => {
  p.oval(x, y, r, r, C.lamp).oval(x - r * 0.08, y - r * 0.1, r * 0.9, r * 0.88, C.lampLight);
  for (const [dx, dy, size] of [
    [0.5, -0.5, 0.2],
    [-0.62, 0.36, 0.15],
    [0.3, 0.66, 0.13],
  ] as const)
    p.oval(x + dx * r, y + dy * r, size * r, size * r, C.lamp);
  const s = Math.max(1, Math.round(r / 7));
  for (const side of [-1, 1]) {
    const ex = Math.round(x + side * r * 0.36 - (side < 0 ? s : 0));
    if (eyes === 'open') p.box(ex, y - s, s, s * 2, C.goldDark);
    else p.box(ex - (side < 0 ? 1 : 0), y, s + 1, 1, C.goldDark);
  }
  p.box(x - s, y + r * 0.36, s * 2, 1, C.goldDark);
  if (r > 10) p.dot(Math.round(x - s) - 1, Math.round(y + r * 0.36) - 1, C.goldDark).dot(Math.round(x + s), Math.round(y + r * 0.36) - 1, C.goldDark);
};

const crown = (p: Paint, x: number, y: number, tilt = 0): void => {
  const own = new Paint(frames(p.width, p.height, [() => undefined]));
  own.shape([x - 9, y, x - 10, y - 9, x - 5, y - 4, x, y - 11, x + 5, y - 4, x + 10, y - 9, x + 9, y], C.gold);
  own
    .box(x - 9, y - 2, 18, 2, C.goldDark)
    .box(x - 8, y - 4, 4, 2, C.goldLight)
    .box(x - 1, y - 6, 2, 3, C.cloak);
  own.edge(C.line);
  for (let j = 0; j < p.height; j++) for (let i = 0; i < p.width; i++) if (own.has(i, j)) p.dot(i, j + Math.round((i - x) * tilt), own.at(i, j));
};

/** The king of the slimes has swallowed the moon. It sits (two), makes itself flat, jumps, lands, is hurt, opens its mouth, and melts (three). */
export const kingPicture = (): ImageData8 => {
  const one =
    (blob: Blob, tilt = 0): Painter =>
    (p) => {
      const top = 56 - (blob.lift ?? 0) - blob.high;
      slime(p, 32, 56, BLUE, { eyesAt: [0.52, 0.56], ...blob, inside: (q) => moonFace(q, 32, 46 - (blob.lift ?? 0), 8, 'shut') });
      crown(p, 32, top + 4, tilt);
    };
  return frames(
    64,
    60,
    [
      one({ wide: 46, high: 36, eyes: 'angry' }),
      one({ wide: 48, high: 34, eyes: 'angry' }),
      one({ wide: 54, high: 26, eyes: 'angry' }),
      one({ wide: 40, high: 40, lift: 6, eyes: 'angry' }),
      one({ wide: 56, high: 23, eyes: 'shut' }, 0.1),
      one({ wide: 48, high: 33, eyes: 'hurt' }, -0.2),
      one({ wide: 46, high: 36, eyes: 'open', mouth: 'open' }),
      (p) => {
        puddle(p, 32, 56, 48, BLUE, 0.2);
        crown(p, 30, 50, 0.2);
      },
      (p) => {
        puddle(p, 32, 56, 48, BLUE, 0.6);
        crown(p, 30, 54, 0.1);
      },
      (p) => {
        puddle(p, 32, 56, 48, BLUE, 1);
        crown(p, 30, 55, 0);
      },
    ],
    5,
  );
};

/** Its face in the box: at rest, and with its mouth open. */
export const kingFacePicture = (): ImageData8 =>
  frames(
    44,
    44,
    (['shut', 'open'] as const).map((mouth) =>
      face(C.floorDark, C.rockDeep, (p) => {
        slime(p, 22, 48, BLUE, { wide: 40, high: 34, eyes: 'angry', mouth });
        crown(p, 22, 18);
      }),
    ),
  );

// -- the needle, the moon, and what one finds ----------------------------------------------------------------------

/** The needle goes around the mouse: a bright line, and the way that it has gone. To the right; the other sides are the same picture, turned. */
const swing =
  (from: number, to: number): Painter =>
  (p) => {
    const [x, y] = [20, 20];
    for (let i = 0; i <= 60; i++) {
      const part = i / 60;
      const turn = from + (to - from) * part;
      for (let far = 11; far < 19; far += 0.5)
        if (far > 19 - part * 9)
          p.dot(
            Math.round(x + Math.cos(turn) * far),
            Math.round(y + Math.sin(turn) * far),
            see(part > 0.75 ? C.steel : C.steelDark, Math.round(40 + part * 170)),
          );
    }
    limb(p, x + Math.cos(to) * 6, y + Math.sin(to) * 6, x + Math.cos(to) * 20, y + Math.sin(to) * 20, 2, C.steelDark);
    limb(p, x + Math.cos(to) * 7, y + Math.sin(to) * 7, x + Math.cos(to) * 20, y + Math.sin(to) * 20, 1, C.white);
    p.box(Math.round(x + Math.cos(to) * 6) - 1, Math.round(y + Math.sin(to) * 6) - 1, 3, 3, C.gold);
  };
const cuts = [swing(-1.5, -0.9), swing(-1.5, 0.1), swing(-1.1, 0.95), swing(0.3, 1.1)];
export const swingPicture = (): ImageData8 =>
  frames(40, 40, [...cuts, ...cuts.map((one) => turned(40, 40, 1, one)), ...cuts.map((one) => turned(40, 40, 3, one))], 4);

const FULL = ['.xx.xx.', 'xooxxxx', 'xoxxxxx', 'xxxxxxx', '.xxxxx.', '..xxx..', '...x...'];
const heart = (p: Paint, x: number, y: number, full: boolean): void => {
  const own = new Paint(frames(16, 16, [(q) => letters(q, FULL, full ? { x: C.heart, o: C.heartLight } : { x: C.rockDeep, o: C.rockDark }, x, y)]));
  own.edge(C.line);
  for (let j = 0; j < 16; j++) for (let i = 0; i < 16; i++) if (own.has(i, j)) p.dot(i, j, own.at(i, j));
};
const lined =
  (paint: Painter): Painter =>
  (p) => {
    paint(p);
    p.edge(C.line);
  };
const bigKey: Painter = lined((p) => {
  p.oval(5.5, 8, 3.6, 3.6, C.gold).oval(5, 7.4, 2.6, 2.4, C.goldLight).oval(5.5, 8, 1.6, 1.6, C.goldDark).dot(5, 8, C.line).dot(5, 7, C.line);
  p.box(9, 7, 6, 2, C.gold).box(9, 7, 6, 1, C.goldLight).box(11, 9, 1, 2, C.gold).box(13, 9, 2, 3, C.gold);
});

/** What the mouse finds, and what is written on the screen with it: a heart, an empty one, the key, the needle, a large heart, the lights of the cave. */
export const itemsPicture = (): ImageData8 =>
  frames(16, 16, [
    (p) => heart(p, 4, 4, true),
    (p) => heart(p, 4, 4, false),
    bigKey,
    lined((p) => {
      limb(p, 4, 12, 13, 3, 2, C.steelDark);
      limb(p, 4, 12, 13, 3, 1, C.white);
      p.box(2, 11, 4, 4, C.gold).box(3, 12, 1, 1, C.line).box(2, 11, 4, 1, C.goldLight);
    }),
    lined((p) => {
      p.oval(5, 6, 3.6, 3.4, C.heart)
        .oval(11, 6, 3.6, 3.4, C.heart)
        .shape([1.6, 7, 14.4, 7, 8, 14.5], C.heart)
        .oval(4.4, 5, 1.6, 1.3, C.heartLight)
        .box(10, 9, 2, 2, C.heartDark);
    }),
    lined((p) => {
      p.shape([4, 9, 12, 9, 10, 14, 6, 14], C.rock).shape([8, 1, 12, 8, 4, 8], C.lampDark).shape([8, 4, 10, 8, 6, 8], C.lampLight);
    }),
    // What stands over a thing that something can be done with.
    lined((p) => {
      p.oval(8, 7, 6, 5, C.white).shape([6, 10, 10, 10, 8, 14], C.white);
      p.box(7, 4, 2, 4, C.cloak).box(7, 9, 2, 2, C.cloak);
    }),
    lined((p) => {
      p.oval(8, 6, 6, 5, C.white).shape([6, 9, 10, 9, 8, 13], C.white);
      p.box(7, 3, 2, 4, C.cloak).box(7, 8, 2, 2, C.cloak);
    }),
  ]);

/** Where the moon has fallen into the hill: a hole with stones around it, and a little light in it. */
export const holePicture = (): ImageData8 =>
  frames(80, 44, [
    (p) => {
      p.oval(40, 24, 36, 16, C.grassDark)
        .oval(40, 23, 33, 14.4, C.barkDark)
        .oval(40, 24, 30, 12.6, C.rockDeep)
        .oval(40, 26, 26, 9.6, C.line)
        .oval(40, 29, 17, 5, C.barkDark)
        .oval(40, 30.4, 11, 2.8, C.lampDark);
      const dice = chance('hole');
      for (let i = 0; i < 26; i++) {
        const turn = (i / 26) * Math.PI * 2 + dice() * 0.1;
        const [x, y, r] = [40 + Math.cos(turn) * (33 + dice() * 4), 23.4 + Math.sin(turn) * (14 + dice() * 3), 1.6 + dice() * 2];
        p.oval(x, y + 1, r + 0.8, r + 0.4, C.rockDeep)
          .oval(x, y, r, r * 0.9, C.rock)
          .oval(x - 0.6, y - 0.8, r * 0.5, r * 0.4, C.rockLight);
      }
    },
  ]);

/** The moon, free again: its eyes are shut, and then they are open. */
export const moonPicture = (): ImageData8 => frames(40, 40, [(p) => moonFace(p, 20, 20, 16, 'shut'), (p) => moonFace(p, 20, 20, 16, 'open')]);

/** Its face in the box: its eyes are shut, open, and it talks. */
export const moonFacePicture = (): ImageData8 =>
  frames(
    44,
    44,
    [0, 1, 2].map((n) =>
      face(...night, (p) => {
        moonFace(p, 22, 22, 17, n === 0 ? 'shut' : 'open');
        if (n === 2) p.oval(22, 28, 3, 2.4, C.lampDark);
      }),
    ),
  );

/** Light around lamps, for sprites with the blending "additive": they make what is under them brighter. */
export const glowPicture = (): ImageData8 =>
  frames(96, 96, [
    (p) => {
      for (let y = 0; y < 96; y++)
        for (let x = 0; x < 96; x++) {
          const far = Math.hypot(x - 47.5, y - 47.5) / 48;
          if (far >= 1) continue;
          const level = Math.floor((1 - far) ** 1.8 * 10 + grain(x, y)) / 10;
          if (level > 0) p.dot(x, y, see(C.lamp, Math.round(level * 200)));
        }
    },
  ]);

// -- things --------------------------------------------------------------------------------------------------------

/** A chest: shut, and open. */
export const chestPicture = (): ImageData8 =>
  frames(20, 20, [
    lined((p) => {
      p.box(2, 5, 16, 13, C.wood).box(2, 5, 16, 5, C.woodLight).box(2, 10, 16, 1, C.woodDark).box(2, 16, 16, 2, C.woodDark);
      for (const x of [3, 15]) p.box(x, 5, 2, 13, C.steelDark).box(x, 5, 1, 13, C.steel);
      p.box(8, 8, 4, 5, C.gold).box(8, 8, 4, 1, C.goldLight).box(9, 10, 2, 2, C.line);
    }),
    lined((p) => {
      p.box(2, 1, 16, 7, C.woodDark).box(3, 2, 14, 4, C.barkDark).box(2, 8, 16, 10, C.wood).box(3, 8, 14, 3, C.line).box(2, 16, 16, 2, C.woodDark);
      for (const x of [3, 15]) p.box(x, 11, 2, 7, C.steelDark).box(x, 11, 1, 7, C.steel);
      p.box(8, 11, 4, 3, C.gold);
    }),
  ]);

/** The door of the hill, and the stone in the cave, two tiles wide and high: shut, half open, open. */
export const doorPicture = (): ImageData8 => {
  const arch = (p: Paint, light: Colour, mid: Colour, dark: Colour): void => {
    p.box(0, 0, 32, 32, mid).box(0, 0, 32, 2, light).box(0, 0, 2, 32, light).box(29, 0, 3, 32, dark);
    for (const y of [8, 16, 24]) p.box(0, y, 5, 1, dark).box(27, y, 5, 1, dark);
    p.box(4, 9, 24, 23, C.line).oval(16, 10, 12, 7, C.line);
  };
  const leaf = (p: Paint, open: number): void => {
    // Two wings that turn to the inside.
    const wide = Math.round(11 * (1 - open));
    for (const [x, w] of [
      [5, wide],
      [27 - wide, wide],
    ] as const) {
      if (w < 1) continue;
      const own = new Paint(frames(32, 32, [(q) => q.box(5, 10, 22, 22, C.wood).oval(16, 11, 11, 6, C.wood)]));
      for (let y = 0; y < 32; y++)
        for (let i = x; i < x + w; i++) {
          if (!own.has(i, y)) continue;
          const plank = (i - x) % 4;
          p.dot(i, y, open > 0 ? C.woodDark : plank === 0 ? C.woodDark : plank === 1 ? C.woodLight : C.wood);
        }
    }
    if (open > 0) return;
    p.box(5, 13, 22, 2, C.steelDark).box(5, 13, 22, 1, C.steel).box(5, 25, 22, 2, C.steelDark).box(5, 25, 22, 1, C.steel);
    // The lock looks like a slime.
    p.oval(16, 20, 4, 3.6, C.goldDark).oval(16, 19.6, 3.4, 3, C.gold).box(15, 18, 2, 4, C.line).dot(14, 17, C.goldLight);
  };
  const stone = (p: Paint, up: number): void => {
    for (let y = 4; y < 32 - up; y++)
      for (let x = 4; x < 28; x++) {
        const round = Math.hypot((x - 15.5) / 12, Math.min(0, y - 11) / 8);
        if (round > 1) continue;
        p.dot(x, y, (y + up) % 9 === 0 ? C.rockDark : x < 7 ? C.rockLight : x > 24 ? C.rockDark : C.rock);
      }
    // A small moon is cut into it.
    const y = 18 - up;
    if (y > 8)
      p.oval(16, y, 5, 5, C.crystalDark)
        .oval(16, y, 4, 4, C.crystal)
        .oval(18.4, y - 1, 3.6, 3.6, C.rock);
  };
  return frames(
    32,
    32,
    [
      ...[0, 0.55, 1].map(
        (open): Painter =>
          (p) => {
            arch(p, C.rockLight, C.rock, C.rockDark);
            leaf(p, open);
          },
      ),
      ...[0, 12, 25].map(
        (up): Painter =>
          (p) => {
            arch(p, C.floorLight, C.rockDark, C.rockDeep);
            stone(p, up);
            p.box(0, 0, 32, 3, C.rockDark).box(0, 0, 32, 1, C.floorLight);
          },
      ),
    ],
    3,
  );
};

/** A bowl on a foot of stone: cold, and with fire in it (four). */
export const brazierPicture = (): ImageData8 =>
  frames(
    20,
    30,
    [0, 1, 2, 3, 4].map(
      (n): Painter =>
        (p) => {
          p.oval(10, 27, 8, 2.4, see(C.line, 90));
          const own = new Paint(
            frames(20, 30, [
              (q) => {
                q.shape([7, 18, 13, 18, 12, 26, 15, 28, 5, 28, 8, 26], C.rockDark).box(8, 18, 2, 9, C.rock);
                q.shape([2, 12, 18, 12, 15, 19, 5, 19], C.rock)
                  .box(2, 11, 16, 2, C.rockLight)
                  .box(13, 13, 3, 5, C.rockDark)
                  .box(4, 12, 12, 1, n === 0 ? C.ash : C.lampDark);
                if (n === 0) return;
                const [tip, side] = [[0, 2, -1, 1][n - 1] as number, [-2, 1, 2, -1][n - 1] as number];
                q.shape([4, 12, 5, 6 + tip, 8, 8, 10 + side, tip, 13, 8, 15, 5 - tip, 16, 12], C.lampDark);
                q.shape([6, 12, 7, 8, 10 + side * 0.6, 3 + tip, 13, 8, 14, 12], C.lamp).shape([8, 12, 10, 7, 12, 12], C.lampLight);
              },
            ]),
          );
          own.edge(C.line);
          for (let y = 0; y < 30; y++) for (let x = 0; x < 20; x++) if (own.has(x, y)) p.dot(x, y, own.at(x, y));
        },
    ),
  );

/** What stands on the island: a signpost, the needle in the stump, a lantern (two), and the house of the toad. */
export const signPicture = (): ImageData8 =>
  frames(20, 28, [
    lined((p) => {
      p.box(9, 12, 3, 15, C.woodDark).box(9, 12, 1, 15, C.wood);
      p.shape([1, 5, 16, 5, 19, 9, 16, 13, 1, 13], C.wood).box(1, 5, 15, 1, C.woodLight).box(4, 8, 9, 1, C.barkDark).box(4, 10, 6, 1, C.barkDark);
    }),
    (p) => {
      limb(p, 10, 25, 13, 6, 2, C.steelDark);
      limb(p, 10, 25, 13, 6, 1, C.white);
      p.oval(13.4, 4.6, 2.8, 3, C.gold).oval(13.4, 4.6, 1.1, 1.4, C.barkDark).dot(12, 3, C.goldLight);
    },
    ...[0, 1].map((n) =>
      lined((p) => {
        p.box(9, 13, 2, 14, C.rockDark).box(9, 13, 1, 14, C.rock).box(6, 26, 8, 1, C.rockDark);
        p.box(5, 4, 10, 9, n === 0 ? C.lamp : C.lampLight)
          .box(8, 5, 4, 7, n === 0 ? C.lampLight : C.lamp)
          .box(5, 4, 1, 9, C.rock)
          .box(14, 4, 1, 9, C.rockDark);
        p.shape([10, 0, 17, 4, 3, 4], C.rock).box(4, 13, 12, 1, C.rockDark);
      }),
    ),
  ]);

/** The toad lives in a mushroom. */
export const housePicture = (): ImageData8 =>
  frames(56, 56, [
    (p) => {
      p.oval(28, 51, 21, 4, C.grassDark);
      const own = new Paint(
        frames(56, 56, [
          (q) => {
            q.shape([14, 24, 42, 24, 45, 50, 11, 50], C.potDark).shape([14, 24, 34, 24, 34, 50, 11, 50], C.belly);
            q.oval(28, 40, 6.4, 9.6, C.woodDark)
              .box(22, 40, 13, 10, C.woodDark)
              .oval(28, 40.6, 5, 8, C.wood)
              .box(23, 41, 10, 9, C.wood)
              .box(27, 34, 1, 16, C.woodDark)
              .box(31, 42, 2, 2, C.gold);
            q.oval(39.5, 36, 3.6, 4, C.woodDark)
              .oval(39.5, 36, 2.6, 3, C.lamp)
              .box(39, 33, 1, 6, C.woodDark)
              .box(16, 34, 4, 5, C.lamp)
              .box(17, 34, 1, 5, C.woodDark);
            q.oval(28, 22, 26, 19, C.cloakDark, 'upper')
              .oval(28, 22, 26, 6.4, C.cloakDark, 'lower')
              .oval(27, 21, 24.4, 17.6, C.cloak, 'upper')
              .oval(27, 21, 24.4, 4.4, C.cloak, 'lower');
            for (const [x, y, rx, ry] of [
              [14, 14, 4.4, 3.6],
              [28, 8, 5, 3],
              [41, 15, 4, 3.6],
              [27, 19, 3.6, 2.8],
              [7, 21, 2.4, 1.8],
            ] as const)
              q.oval(x, y, rx, ry, C.furLight);
            q.oval(17, 7.4, 5, 1.3, C.cloakLight);
          },
        ]),
      );
      own.edge(C.line);
      for (let y = 0; y < 56; y++) for (let x = 0; x < 56; x++) if (own.has(x, y)) p.dot(x, y, own.at(x, y));
    },
  ]);

// -- the cave ------------------------------------------------------------------------------------------------------

/** The numbers of the tiles of the cave. */
export const CAVE = {
  /** Four of them, and then some with more to see. */
  floor: 0,
  cracks: 4,
  bones: 5,
  moss: 6,
  puddle: 7,
  /** The rock from above, eight of them: 1 more if there is floor above it, 2 more if there is floor to its right, 4 more if there is floor to its left. */
  rock: 8,
  /** The side of the rock that one sees, upper and lower half; each with a left end, a middle, a right end, and one with both. */
  wall: 16,
  foot: 20,
  crystal: 24,
  spike: 25,
  slab: 26,
  slabToo: 27,
  spot: 28,
  coins: 29,
  steps: 30,
} as const;

const DEEP = { mid: C.rockDark, light: C.rock, dark: C.rockDeep, deep: C.line };
const caveFloor =
  (seed: string, more?: Painter): Painter =>
  (p) => {
    p.box(0, 0, 16, 16, C.floor);
    const dice = chance(`cave ${seed}`);
    for (let i = 0; i < 6; i++) {
      const [x, y] = [Math.floor(dice() * 14), Math.floor(dice() * 15)];
      p.box(x, y, 2 + Math.floor(dice() * 2), 1, i % 2 === 0 ? C.floorLight : C.floorDark);
    }
    more?.(p);
  };
const slab =
  (seed: string): Painter =>
  (p) => {
    p.box(0, 0, 16, 16, C.rockDark).box(0, 0, 16, 1, C.floorLight).box(0, 0, 1, 16, C.floorLight).box(0, 15, 16, 1, C.floorDark).box(15, 0, 1, 16, C.floorDark);
    const dice = chance(`slab ${seed}`);
    for (let i = 0; i < 4; i++) p.box(2 + Math.floor(dice() * 11), 2 + Math.floor(dice() * 12), 2, 1, i < 2 ? C.floorLight : C.floor);
  };
/** Rock from above. It is so dark that one looks at the floor; where it ends, its edge is lit. */
const rock =
  (sides: number): Painter =>
  (p) => {
    p.box(0, 0, 16, 16, C.rockDeep);
    const dice = chance(`rock ${sides}`);
    for (let i = 0; i < 4; i++) p.box(Math.floor(dice() * 13), Math.floor(dice() * 15), 3, 1, C.floorDark);
    if (sides & 1) p.box(0, 0, 16, 2, C.rock).box(0, 2, 16, 1, C.rockDark);
    if (sides & 2) p.box(13, 0, 3, 16, C.rockDark).box(14, 0, 2, 16, C.rock);
    if (sides & 4) p.box(0, 0, 3, 16, C.rockDark).box(0, 0, 2, 16, C.rock);
  };
const caveWall =
  (side: number, lower: boolean): Painter =>
  (p) => {
    stones(p, `cave wall ${side} ${lower}`, DEEP);
    if (!lower) p.box(0, 0, 16, 2, C.rock).box(0, 2, 16, 1, C.rockDeep);
    if (side === 0 || side === 3) p.box(0, 0, 2, 16, C.rock);
    if (side === 2 || side === 3) p.box(14, 0, 2, 16, C.rockDeep);
    if (lower) p.box(0, 13, 16, 3, C.rockDeep);
  };

export const cavePicture = (): ImageData8 =>
  frames(
    16,
    16,
    [
      caveFloor('a'),
      caveFloor('b'),
      caveFloor('c'),
      caveFloor('d'),
      caveFloor('e', (p) => {
        for (const [x0, y0, x1, y1] of [
          [2, 3, 7, 7],
          [7, 7, 6, 12],
          [7, 7, 13, 9],
          [13, 9, 14, 14],
        ] as const)
          limb(p, x0, y0, x1, y1, 1, C.floorDark);
      }),
      caveFloor('f', (p) => {
        letters(p, ['.oo....oo.', 'oooo..oooo', '.oooooooo.', '..o....o..'], { o: C.cream }, 3, 7);
        p.box(4, 11, 3, 1, C.floorDark);
      }),
      caveFloor('g', (p) => {
        const dice = chance('moss');
        for (let i = 0; i < 12; i++) p.oval(2 + dice() * 11, 3 + dice() * 10, 1.6, 1.2, i % 3 === 0 ? C.leaf : C.leafDark);
      }),
      caveFloor('h', (p) => p.oval(8, 9, 6.4, 4, C.floorDark).oval(8, 9, 5.4, 3.2, C.water).oval(7, 8, 3, 1, C.waterLight)),
      ...[0, 1, 2, 3, 4, 5, 6, 7].map(rock),
      ...[0, 1, 2, 3].map((side) => caveWall(side, false)),
      ...[0, 1, 2, 3].map((side) => caveWall(side, true)),
      caveFloor('i', (p) => {
        p.oval(8, 13.4, 6, 2, C.floorDark);
        const own = new Paint(
          frames(16, 16, [
            (q) => {
              q.shape([3, 13, 1, 7, 4, 4, 6, 13], C.crystalDark)
                .shape([5, 13, 6, 3, 8.5, 0.6, 11, 4, 10, 13], C.crystal)
                .shape([10, 13, 12, 7, 14.6, 9, 13, 13], C.crystalDark);
              q.shape([6, 12, 7, 4, 8.5, 1, 8, 12], C.crystalLight).shape([3, 11, 3, 6, 4, 5, 4, 11], C.crystal);
            },
          ]),
        );
        own.edge(C.line);
        for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) if (own.has(x, y)) p.dot(x, y, own.at(x, y));
      }),
      caveFloor('j', (p) => {
        p.oval(8, 13.4, 6.4, 2.2, C.floorDark);
        p.shape([2, 14, 5, 6, 7, 14], C.rockDark)
          .shape([5, 15, 9, 1, 12, 15], C.rock)
          .shape([6, 15, 9, 2, 9, 15], C.rockLight)
          .shape([10, 14, 13, 8, 15, 14], C.rockDark);
      }),
      slab('a'),
      slab('b'),
      (p) => {
        slab('c')(p);
        p.oval(8, 8, 6, 4.6, C.kingDark).oval(7.4, 7.4, 5, 3.6, C.king).oval(6, 6, 1.6, 1, C.kingLight).oval(13.4, 12.6, 1.6, 1.2, C.kingDark);
      },
      (p) => {
        slab('d')(p);
        for (const [x, y] of [
          [3, 9],
          [7, 11],
          [11, 9],
          [6, 7],
          [10, 5],
        ] as const)
          p.box(x, y, 4, 3, C.goldDark)
            .box(x, y, 4, 2, C.gold)
            .box(x + 1, y, 2, 1, C.goldLight);
        p.shape([12, 12, 14, 10, 16, 12, 14, 15], C.cloakLight);
      },
      (p) => {
        // Steps to the outside: the light of the night comes in.
        for (let i = 0; i < 4; i++)
          p.box(0, i * 4, 16, 4, mix(C.floor, C.waterLight, i * 0.14))
            .box(0, i * 4, 16, 1, mix(C.floorLight, C.foam, i * 0.2))
            .box(0, i * 4 + 3, 16, 1, C.floorDark);
      },
    ],
    8,
  );

/** What the signs look like that are painted into a map: a slime, the one with the key, a bowl for fire, a lantern, a firefly. */
export const thingsPicture = (): ImageData8 => {
  const small =
    (of: () => ImageData8, frame: number, [w, h]: readonly [number, number]): Painter =>
    (p) => {
      p.box(0, 0, 16, 16, see(C.line, 150)).box(1, 1, 14, 14, see(C.white, 60));
      const all = new Paint(of());
      const size = Math.max(w, h) / 14;
      for (let y = 0; y < 14; y++)
        for (let x = 0; x < 14; x++) {
          const c = all.at(Math.floor(frame * w + (x + 0.5) * size + (w - 14 * size) / 2), Math.floor((y + 0.5) * size + (h - 14 * size) / 2));
          if (c[3] > 120) p.dot(x + 1, y + 1, c);
        }
    };
  return frames(16, 16, [
    small(slimePicture, 0, [24, 28]),
    small(() => frames(24, 28, jumper(GOLDEN, true)), 0, [24, 28]),
    small(brazierPicture, 1, [20, 30]),
    small(signPicture, 2, [20, 28]),
    (p) => p.box(0, 0, 16, 16, see(C.line, 150)).box(1, 1, 14, 14, see(C.white, 60)).oval(8, 8, 4, 4, C.lampDark).oval(8, 8, 2.6, 2.6, C.lampLight),
  ]);
};

/** Leaves, drops and dust that fly for a moment (four each), a flash where something was hit (three), a firefly, and a white square for the curtain. */
export const bitsPicture = (): ImageData8 => {
  const flying =
    (word: string, part: number, paint: (p: Paint, x: number, y: number, i: number) => void): Painter =>
    (p) => {
      const dice = chance(word);
      for (let i = 0; i < 7; i++) {
        const [turn, far] = [dice() * Math.PI * 2, 3 + dice() * 8];
        paint(p, Math.round(12 + Math.cos(turn) * far * part), Math.round(13 + Math.sin(turn) * far * part * 0.8 - Math.sin(part * Math.PI) * 5), i);
      }
    };
  const parts = [0.25, 0.5, 0.75, 1];
  return frames(24, 24, [
    ...parts.map((t) =>
      flying('leaves', t, (p, x, y, i) => {
        if (t === 1 && i % 2 === 0) return;
        p.box(x, y, 3, 1, i % 2 === 0 ? C.leafLight : C.leaf).box(x + (i % 2), y + 1, 2, 1, C.leafDark);
      }),
    ),
    ...parts.map((t) =>
      flying('drops', t, (p, x, y, i) => {
        if (t === 1 && i % 2 === 0) return;
        p.box(x, y, 2, 2, i % 2 === 0 ? C.slimeLight : C.slime).dot(x + 1, y + 1, C.slimeDark);
      }),
    ),
    ...parts.map((t) =>
      flying('dust', t, (p, x, y, i) => {
        const r = (1 - t) * 3 + (i % 2);
        if (r > 0.6) p.oval(x, y + 4, r, r * 0.8, see(C.furLight, Math.round(200 - t * 130)));
      }),
    ),
    ...[3, 6, 8].map(
      (r, n): Painter =>
        (p) => {
          for (let i = 0; i < 8; i++) {
            const turn = (i / 8) * Math.PI * 2;
            limb(
              p,
              12 + Math.cos(turn) * r * (n === 2 ? 0.8 : 0.3),
              12 + Math.sin(turn) * r * (n === 2 ? 0.8 : 0.3),
              12 + Math.cos(turn) * r * (i % 2 ? 0.8 : 1.2),
              12 + Math.sin(turn) * r * (i % 2 ? 0.8 : 1.2),
              n === 1 ? 2 : 1,
              n === 2 ? C.lamp : C.white,
            );
          }
        },
    ),
    (p) => p.oval(12, 12, 3.4, 3.4, see(C.lamp, 90)).oval(12, 12, 1.4, 1.4, C.lampLight),
    (p) => p.oval(12, 12, 2, 2, see(C.lamp, 70)).box(11, 11, 2, 2, see(C.lampLight, 170)),
    (p) => p.box(0, 0, 24, 24, C.white),
  ]);
};
export const BITS = { hit: 12, firefly: 15, white: 17 } as const;

/** Darkness that goes around with the mouse: four screens large, with a hole in its middle. */
export const darkPicture = (): ImageData8 =>
  frames(512, 448, [
    (p) => {
      const black = mix(C.line, [0, 0, 0, 255], 0.55);
      for (let y = 0; y < 448; y++)
        for (let x = 0; x < 512; x++) {
          const far = Math.hypot(x - 255.5, (y - 223.5) * 1.06);
          const part = Math.min(1, Math.max(0, (far - 34) / 56));
          const level = Math.min(1, Math.floor(part * 7 + grain(x, y)) / 7);
          if (level > 0) p.dot(x, y, see(black, Math.round(level * 246)));
        }
    },
  ]);

// -- the end -------------------------------------------------------------------------------------------------------

/** The night sky over the sea, with all its stars. */
export const skyPicture = (): ImageData8 =>
  frames(256, 224, [
    (p) => {
      const stops = [C.line, C.waterDark, C.water, mix(C.waterLight, C.ear, 0.35)];
      for (let y = 0; y < 224; y++)
        for (let x = 0; x < 256; x++) {
          const part = Math.min(2.999, (Math.floor((y / 150) * 14 + grain(x, y)) / 14) * 3);
          p.dot(x, y, mix(stops[Math.floor(part)] as Colour, stops[Math.floor(part) + 1] as Colour, part - Math.floor(part)));
        }
      const dice = chance('stars');
      for (let i = 0; i < 90; i++) {
        const [x, y] = [Math.floor(dice() * 256), Math.floor(dice() * 120)];
        p.dot(x, y, i % 4 === 0 ? C.white : C.steel);
        if (i % 11 === 0)
          p.dot(x - 1, y, C.steelDark)
            .dot(x + 1, y, C.steelDark)
            .dot(x, y - 1, C.steelDark)
            .dot(x, y + 1, C.steelDark);
      }
    },
  ]);

/** The sea in front of it, with the hill on one side; three frames of waves. The sky is left out, so that the moon can come up behind it. */
export const seaPicture = (): ImageData8 =>
  frames(
    256,
    224,
    [0, 1, 2].map(
      (n): Painter =>
        (p) => {
          for (let y = 146; y < 224; y++)
            for (let x = 0; x < 256; x++) p.dot(x, y, mix(C.water, C.waterDark, Math.floor(((y - 146) / 78) * 6 + grain(x, y)) / 6));
          const dice = chance('sea');
          for (let i = 0; i < 90; i++) {
            const y = 147 + Math.floor(dice() ** 1.5 * 76);
            const wide = 3 + Math.floor((y - 146) / 9);
            p.box((dice() * 256 + n * (2 + (i % 3)) * (i % 2 ? 1 : -1) + 256) % 256, y, wide, 1, i % 3 === 0 ? C.waterLight : C.waterDark);
          }
          p.box(0, 146, 256, 1, C.waterLight);
          // The island: the hill, a few trees, and the house of the toad.
          const land = (x: number): number =>
            146 - Math.max(0, 62 * Math.exp(-(((x - 28) / 34) ** 2)) + 14 * Math.exp(-(((x - 74) / 22) ** 2)) - 3) - Math.round(1.4 * Math.sin(x * 0.7));
          for (let x = 0; x < 120; x++) {
            const top = Math.round(land(x));
            if (top >= 146) continue;
            for (let y = top; y < 148; y++) p.dot(x, y, y < top + 2 ? C.leafDark : C.leafDeep);
          }
          for (const [x, r] of [
            [52, 6],
            [62, 7],
            [84, 6],
            [93, 5],
          ] as const)
            p.box(x - 1, land(x) - r, 2, r + 2, C.barkDark)
              .oval(x, land(x) - r - 2, r, r, C.leafDeep)
              .oval(x + 1.4, land(x) - r - 3, r - 2, r - 2, C.leafDark);
          p.box(70, land(73) - 6, 7, 7, C.potDark)
            .oval(73.5, land(73) - 6, 7, 6, C.cloakDark, 'upper')
            .box(73, land(73) - 4, 2, 3, C.lamp);
        },
    ),
    1,
  );

/** The light of the moon on the water (three): for a sprite with the blending "additive". */
export const glitterPicture = (): ImageData8 =>
  frames(
    96,
    76,
    [0, 1, 2].map(
      (n): Painter =>
        (p) => {
          for (let y = 0; y < 76; y += 2) {
            const dice = chance(`glitter ${Math.floor(y / 2)} ${(n + Math.floor(y / 6)) % 3}`);
            const reach = 9 + y * 0.42;
            for (let i = 0; i < 4; i++) {
              const wide = 3 + dice() * (6 + y * 0.12);
              p.box(48 - reach + dice() * (reach * 2 - wide), y, wide, 1, see(i === 0 ? C.lampLight : C.lamp, Math.round(210 - y * 1.6)));
            }
          }
        },
    ),
  );

/** The two of them on the pier, from behind; the toad's throat goes up and down. */
export const friendsPicture = (): ImageData8 =>
  frames(
    96,
    56,
    [0, 1].map(
      (n): Painter =>
        (p) => {
          p.box(0, 34, 96, 9, C.wood).box(0, 34, 96, 1, C.woodLight).box(0, 41, 96, 2, C.woodDark);
          for (let x = 6; x < 96; x += 12) p.box(x, 34, 1, 8, C.woodDark);
          for (const x of [10, 44, 78]) p.box(x, 43, 6, 13, C.barkDark).box(x, 43, 2, 13, C.bark);
          const put = (from: ImageData8, w: number, h: number, column: number, row: number, x: number, y: number): void => {
            const own = new Paint(from).part(column * w, row * h, w, h);
            for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) if (own.has(i, j)) p.dot(x + i, y + j, own.at(i, j));
          };
          put(mousePicture(), 24, 24, 4, 1, 26, 13);
          // A toad from behind is a round back with a night cap.
          const own = new Paint(
            frames(40, 36, [
              (q) => {
                q.oval(18, 27, 13 + n, 8, C.toadDark)
                  .oval(17.4, 26, 12 + n, 7.4, C.toad)
                  .oval(10, 24, 1.4, 1.2, C.toadLight)
                  .oval(24, 26, 1.6, 1.4, C.toadLight)
                  .oval(17, 29, 1.2, 1, C.toadLight);
                q.oval(11.6, 16.6, 3.8, 3.6, C.toad).oval(24.4, 16.6, 3.8, 3.6, C.toad);
                q.shape([13, 15, 23, 15, 22, 11, 27, 10, 31, 15, 28.6, 15.4, 26, 13, 22, 7, 16, 8], C.cap)
                  .shape([14, 14, 17, 14, 19, 9, 16.4, 9.4], C.capLight)
                  .oval(18, 14.6, 6, 1.7, C.furLight)
                  .oval(30.4, 16.4, 2, 2, C.furLight);
              },
            ]),
          );
          own.edge(C.line);
          for (let j = 0; j < 36; j++) for (let i = 0; i < 40; i++) if (own.has(i, j)) p.dot(48 + i, 1 + j, own.at(i, j));
        },
    ),
  );
