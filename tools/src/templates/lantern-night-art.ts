/** The pictures of "Lantern Night": a town by a river at night and in the morning, a rabbit, a bear, and many paper lanterns. */
import type { ImageData8 } from '@retro32/runtime';
import { type Colour, chance, colours, fading, frames, grain, type Lamp, layer, limb, mix, type Paint, type Painter, ridge, rim, shine, tube } from './art.ts';

export const WIDTH = 256;
export const HEIGHT = 224;

const C = colours({
  ink: '#120e26',
  night: '#0b0d2b',
  dusk: '#1d1b4e',
  violet: '#43296b',
  rose: '#7d3a6e',
  star: '#dfe6ff',
  moon: '#fff4d0',
  moonShade: '#ead9a4',
  far: '#251f52',
  near: '#1a1740',
  wall: '#4a3a55',
  wallLight: '#5f4a62',
  wood: '#3a2438',
  woodLight: '#5b3846',
  roof: '#131029',
  roofLight: '#221c44',
  roofEdge: '#6b4a5c',
  window: '#ffcf6b',
  windowDeep: '#e58a3c',
  stone: '#342b52',
  stoneLight: '#463a68',
  water: '#141a45',
  waterLight: '#2b3a78',
  waterDeep: '#0c1030',
  glow: '#ffb45a',
  red: '#e2543f',
  redLight: '#ff8d5c',
  orange: '#f08a35',
  orangeLight: '#ffc566',
  yellow: '#f5c14d',
  yellowLight: '#fff0a8',
  cream: '#f0dcb4',
  creamLight: '#fffbe4',
  cap: '#31203a',
  reed: '#17323c',
  reedLight: '#2d5a50',
  reedDark: '#0d1c2a',
  sun: '#fff1b8',
  dawnTop: '#3b4a86',
  dawnHigh: '#8a6aa0',
  dawnLow: '#ee9a86',
  dawnEdge: '#ffd59a',
  hillFar: '#8a6a92',
  hillNear: '#5a4a7a',
  brick: '#6b4a62',
  brickLight: '#8a6070',
  train: '#a8443f',
  trainLight: '#d86a50',
  trainRoof: '#4a3550',
  grass: '#4d6a55',
  grassLight: '#7f9a62',
  grassDark: '#33473f',
});

/** The paper of the lanterns: the middle, and the sides. */
const PAPERS: readonly (readonly [Colour, Colour])[] = [
  [C.orangeLight, C.orange],
  [C.redLight, C.red],
  [C.yellowLight, C.yellow],
  [C.creamLight, C.cream],
];

/** A round paper lantern around a place, `r` pixels from the middle to the side. */
function lantern(p: Paint, x: number, y: number, r: number, paper: number, lean = 0): void {
  const [light, side] = PAPERS[paper % PAPERS.length] as readonly [Colour, Colour];
  if (r < 2) {
    p.box(x, y, Math.max(1, Math.round(r * 1.4)), Math.max(1, Math.round(r * 1.4)), light);
    return;
  }
  const high = r * 1.12;
  for (let j = -Math.round(high); j < high; j++) {
    const wide = r * Math.sqrt(Math.max(0, 1 - ((j + 0.5) / high) ** 2));
    const shift = Math.round(lean * j);
    const rib = r >= 5 && (j + 40) % 3 === 0;
    for (let i = Math.round(-wide); i < Math.round(wide); i++) {
      const out = Math.hypot(i + 0.5, j * 0.8) / r;
      p.dot(Math.round(x) + i + shift, Math.round(y) + j, mix(mix(light, side, Math.min(1, out ** 1.5)), C.cap, rib ? 0.14 : 0));
    }
  }
  if (r < 4) return;
  const lid = Math.max(2, Math.round(r * 0.5));
  const top = Math.round(high);
  p.box(x - lid + lean * -top, y - top - 1, lid * 2, 2, C.cap);
  p.box(x - lid + lean * top, y + top - 1, lid * 2, 2, C.cap);
}

/** A lantern of a picture: its place, its size and its paper. */
type Light = readonly [x: number, y: number, r: number, paper: number];

/** What a lantern gives to the things near it: walls and stones get more of it than the air. */
const onThings = ([x, y, r]: Light): Lamp => [x, y, 16 + r * 6, C.glow, 0.26];
const inTheAir = ([x, y, r]: Light): Lamp => [x, y, 4 + r * 3.2, C.glow, 0.5];

/** Lets the lanterns shine and then paints them, so that they are not lit by themselves. In every step some of them are a little weaker. */
function lightUp(p: Paint, lights: readonly Light[], t: number): void {
  const flicker = ([x, y, reach, c, power]: Lamp, i: number): Lamp => [x, y, reach, c, power * ((i * 7 + t) % 4 === 0 ? 0.75 : 1)];
  shine(p, lights.map(inTheAir).map(flicker));
  for (const [x, y, r, paper] of lights) lantern(p, x, y, r, paper);
}

/** A cord with lanterns on it, which hangs down in its middle: its pixels, and the lanterns. */
function garland(
  [x0, y0]: [number, number],
  [x1, y1]: [number, number],
  sag: number,
  r: number,
  count: number,
  first: number,
): { cord: [number, number][]; lights: Light[] } {
  const at = (t: number): [number, number] => [Math.round(x0 + (x1 - x0) * t), Math.round(y0 + (y1 - y0) * t + sag * 4 * t * (1 - t))];
  const cord = Array.from({ length: 400 }, (_, i) => at(i / 399));
  const places = Array.from({ length: count }, (_, i) => at((i + 0.5) / count));
  for (const [x, y] of places) cord.push([x, y + 1], [x, y + 2]);
  return { cord, lights: places.map(([x, y], i) => [x, y + r + 3, r, first + i]) };
}

/** The sky at night with its stars, down to the line where the land begins. */
function nightSky(p: Paint, down: number, seed: string, t: number): void {
  fading(p, 0, 0, p.width, down, [C.night, C.dusk, C.violet, C.rose], 14);
  const next = chance(`stars ${seed}`);
  for (let i = 0; i < 110; i++) {
    const [x, y, size, phase] = [Math.floor(next() * p.width), Math.floor(next() ** 1.4 * down * 0.9), next(), Math.floor(next() * 4)];
    const light = (1 - y / down) * (size > 0.8 && phase === t ? 0.35 : 0.85);
    p.dot(x, y, mix(p.at(x, y), C.star, light));
    if (size > 0.95)
      for (const [dx, dy] of [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ] as const)
        p.dot(x + dx, y + dy, mix(p.at(x + dx, y + dy), C.star, light * 0.4));
  }
}

function moon(p: Paint, x: number, y: number, r: number): void {
  shine(p, [[x, y, r * 4.5, C.moonShade, 0.26]], 24);
  p.oval(x, y, r, r, C.moon);
  for (const [dx, dy, s] of [
    [-0.35, -0.2, 0.22],
    [0.3, 0.25, 0.28],
    [0.1, -0.5, 0.14],
    [-0.2, 0.5, 0.16],
  ] as const)
    p.oval(x + dx * r, y + dy * r, s * r, s * r, C.moonShade);
}

/** Land far away: everything below a line of hills. */
function hills(p: Paint, base: number, waves: Parameters<typeof ridge>[2], to: number, c: Colour, light?: Colour): void {
  const line = ridge(p.width * 1.7, base, waves);
  for (let x = 0; x < p.width; x++) {
    const top = Math.round(line(x));
    p.box(x, top, 1, to - top, c);
    if (light) p.dot(x, top, light);
  }
}

/** Water from one line to another, with short waves that go on in four steps. */
function water(p: Paint, from: number, to: number, stops: readonly Colour[], wave: Colour, seed: string, t: number): void {
  fading(p, 0, from, p.width, to - from, stops, 10);
  const next = chance(`waves ${seed}`);
  for (let y = from + 2; y < to; y += 2 + Math.floor((y - from) / 18)) {
    const near = (y - from) / (to - from);
    for (let k = 0; k < 9; k++) {
      const [x, phase] = [next() * (p.width + 40) - 20, Math.floor(next() * 4)];
      const long = (3 + near * 13) * [0.5, 1, 0.8, 0.3][(phase + t) % 4]!;
      p.box(x - long / 2 + ((phase + t) % 4) * near, y, long, 1, mix(p.at(Math.max(0, Math.min(p.width - 1, Math.round(x))), y), wave, 0.25 + near * 0.3));
    }
  }
}

/** The light of something that is mirrored in the water below it: broken lines that get shorter and paler. */
function mirror(p: Paint, x: number, y: number, wide: number, long: number, c: Colour, t: number, part = 0.7): void {
  for (let j = 0; j < long; j++) {
    const k = (j + t) % 4;
    if (k === 3 && j > 2) continue;
    const w = Math.max(1, Math.round(wide * (1 - (j / long) * 0.6) * [1, 0.7, 0.45][k % 3]!));
    const left = Math.round(x - w / 2 + ((j >> 1) % 2 === 0 ? 0 : 1) * (wide > 3 ? 1 : 0));
    for (let i = 0; i < w; i++) p.dot(left + i, y + j, mix(p.at(left + i, y + j), c, part * (1 - j / long)));
  }
}

/** Lanterns that float on the water, small ones far away and large ones in front: from the line `from` to the line `to`, up to `largest` pixels in size. */
function fleet(p: Paint, t: number, o: { seed: string; count: number; from: number; to: number; largest?: number; between?: [number, number] }): Light[] {
  const next = chance(`fleet ${o.seed}`);
  const [left, right] = o.between ?? [0, WIDTH];
  return Array.from({ length: o.count }, (_, i): Light => {
    const near = ((i + next() * 0.8) / o.count) ** 1.7;
    // Far away they are close together, in the middle of the river.
    const across = ((i * 0.618 + next() * 0.25) % 1) - 0.5;
    const x = Math.round((left + right) / 2 + across * (right - left) * (0.18 + near * 0.95));
    const y = Math.round(o.from + (o.to - o.from) * near);
    const [paper, phase] = [Math.floor(next() * 4), Math.floor(next() * 4)];
    const r = 0.8 + near * ((o.largest ?? 8) - 0.8);
    mirror(p, x, Math.round(y + r), Math.max(1, r * 1.5), Math.round(3 + r * 3.2), (PAPERS[paper] as readonly [Colour, Colour])[1], t, 0.75);
    return [x, y - (r > 3 && (phase + t) % 4 === 0 ? 1 : 0), r, paper];
  });
}

// -- the street ------------------------------------------------------------------------------------------------

/** A house whose front we see: a wall with beams, windows of paper, and a roof that is wider than it. */
function house(p: Paint, lamps: Lamp[], x: number, ground: number, wide: number, high: number, seed: string): void {
  const next = chance(`house ${seed}`);
  const top = ground - high;
  p.box(x, top, wide, high, C.wall);
  for (let j = top; j < ground; j++) for (let i = x; i < x + wide; i++) if (grain(i, j) < 0.22) p.dot(i, j, C.wallLight);
  const beam = Math.max(2, Math.round(wide / 18));
  for (const bx of [x, x + Math.round(wide / 2 - beam / 2), x + wide - beam]) p.box(bx, top, beam, high, C.wood);
  p.box(x, top + Math.round(high * 0.52), wide, beam, C.wood);
  const cell = Math.round(wide / 2 - beam * 1.5);
  for (const [k, wy] of [0.16, 0.64].entries())
    for (const side of [0, 1]) {
      const [w, h] = [Math.round(cell * 0.62), Math.round(high * (k === 0 ? 0.26 : 0.3))];
      const wx = x + beam + side * (cell + beam) + Math.round((cell - w) / 2);
      const y = top + Math.round(high * wy);
      const light = next() < 0.78;
      p.box(wx - 1, y - 1, w + 2, h + 2, C.wood);
      if (light) {
        fading(p, wx, y, w, h, [C.window, C.windowDeep], 5);
        lamps.push([wx + w / 2, y + h / 2, 10 + w, C.glow, 0.22]);
      } else p.box(wx, y, w, h, C.far);
      for (let i = wx + 3; i < wx + w; i += 4) p.box(i, y, 1, h, mix(C.windowDeep, C.wood, 0.55));
      p.box(wx, y + Math.round(h / 2), w, 1, mix(C.windowDeep, C.wood, 0.55));
    }
  // The roof bends up at its ends, and its edge gets some light from below.
  const over = Math.round(wide * 0.14) + 3;
  const tall = Math.round(wide * 0.34) + 4;
  for (let j = 0; j < tall; j++) {
    const reach = wide * 0.26 + (wide * 0.24 + over) * (j / (tall - 1)) ** 1.8;
    const y = top - tall + 3 + j;
    for (let i = Math.round(x + wide / 2 - reach); i < Math.round(x + wide / 2 + reach); i++)
      p.dot(i, y, (i + (j >> 2) * 3) % 6 === 0 || j % 4 === 3 ? C.roof : C.roofLight);
  }
  p.box(x + wide * 0.22, top - tall + 1, wide * 0.56, 3, C.roof);
  p.box(x - over + 1, top + 2, wide + over * 2 - 2, 1, C.roofEdge);
  p.box(x - over + 2, top + 3, wide + over * 2 - 4, 2, C.ink);
}

const street =
  (t: number): Painter =>
  (p) => {
    nightSky(p, 124, 'street', t);
    moon(p, 128, 34, 13);
    hills(
      p,
      104,
      [
        [3, 7, 1],
        [7, 3, 2],
      ],
      140,
      C.far,
    );
    // The river at the end of the street.
    water(p, 118, 134, [C.waterLight, C.water], C.star, 'end', t);
    lightUp(p, fleet(p, t, { seed: 'end', count: 16, from: 119, to: 126, largest: 1.9, between: [92, 164] }), t);

    const garlands = [garland([78, 82], [180, 84], 9, 3, 9, 1), garland([40, 62], [216, 60], 14, 5, 9, 2), garland([-10, 22], [266, 26], 26, 8, 8, 0)];
    const stall: Light[] = [
      [222, 127, 6, 2],
      [238, 131, 7, 0],
      [252, 126, 6, 1],
      [226, 153, 5, 3],
      [240, 152, 6, 1],
      [253, 153, 5, 2],
    ];
    const lights = [...garlands.flatMap((g) => g.lights), ...stall];
    layer(p, (q) => {
      const windows: Lamp[] = [];
      q.box(0, 134, 100, 90, C.stone).box(156, 134, 100, 90, C.stone);
      // The stones of the street, larger the nearer they are.
      q.shape([100, 130, 156, 130, 330, 224, -74, 224], C.stone);
      const next = chance('stones');
      for (let y = 131, row = 0; y < 224; row++) {
        const near = (y - 130) / 94;
        const high = 2 + near * 7;
        const [from, to] = [100 - near * 174, 156 + near * 174];
        const long = 5 + near * 22;
        for (let x = from + ((row % 2) * long) / 2 - long; x < to; x += long)
          if (next() < 0.72)
            q.box(
              Math.max(from, x) + 1,
              y,
              Math.min(long, to - x) - 1 - near,
              Math.max(1, high - 1),
              next() < 0.3 ? mix(C.stoneLight, C.wall, 0.4) : C.stoneLight,
            );
        y += high;
      }
      house(q, windows, 74, 146, 26, 42, 'c');
      house(q, windows, 156, 146, 26, 40, 'd');
      house(q, windows, 34, 166, 46, 74, 'b');
      house(q, windows, 176, 164, 46, 68, 'e');
      house(q, windows, -34, 204, 76, 128, 'a');
      // Juna's stall: a table with lanterns.
      q.box(214, 116, 60, 45, C.wood);
      q.box(212, 104, 3, 100, C.woodLight);
      q.box(212, 160, 60, 4, C.woodLight);
      q.box(214, 164, 60, 46, C.wood);
      for (let i = 218; i < 256; i += 8) q.box(i, 166, 1, 42, C.woodLight);
      const weak = stall.map(onThings).map(([x, y, reach, c, power]): Lamp => [x, y, reach, c, power * 0.45]);
      shine(q, [...windows, ...garlands.flatMap((g) => g.lights).map(onThings), ...weak]);
    });
    // Its roof is a striped cloth.
    for (let i = 0; i < 8; i++) {
      const c = i % 2 === 0 ? C.red : C.cream;
      p.shape([204 + i * 8, 112, 212 + i * 8, 112, 216 + i * 8, 92, 209 + i * 8, 92], c);
      p.oval(208 + i * 8, 112, 4, 4, c, 'lower');
    }
    for (const x of [222, 238, 252]) p.box(x, 116, 1, 8, C.cap);
    for (const { cord } of garlands) for (const [x, y] of cord) p.dot(x, y, C.cap);
    lightUp(p, lights, t);
  };

export const streetPicture = (): ImageData8 => frames(WIDTH, HEIGHT, [0, 1, 2, 3].map(street), 2);

// -- the bridge ------------------------------------------------------------------------------------------------

/** A boat, seen from the side: `x` and `y` are the middle of its line in the water. */
function boat(p: Paint, x: number, y: number, long: number): void {
  const high = long * 0.15;
  p.shape(
    [
      x - long * 0.5,
      y - high * 1.5,
      x - long * 0.36,
      y - high * 0.75,
      x + long * 0.34,
      y - high * 0.75,
      x + long * 0.52,
      y - high * 1.8,
      x + long * 0.4,
      y + 2,
      x - long * 0.38,
      y + 2,
    ],
    C.wood,
  );
  p.shape(
    [
      x - long * 0.5,
      y - high * 1.5,
      x - long * 0.36,
      y - high * 0.75,
      x + long * 0.34,
      y - high * 0.75,
      x + long * 0.52,
      y - high * 1.8,
      x + long * 0.5,
      y - high * 1.2,
      x + long * 0.35,
      y - high * 0.2,
      x - long * 0.37,
      y - high * 0.2,
      x - long * 0.48,
      y - high,
    ],
    C.woodLight,
  );
  for (const part of [-0.18, 0.14]) p.box(x + long * part, y - high * 0.95, long * 0.05, 2, C.woodLight);
}

/** Branches of a willow that hang down from the top. */
function willow(p: Paint, from: number, to: number, seed: string, t: number): void {
  const next = chance(`willow ${seed}`);
  for (let x = from; x < to; x += 5) {
    const long = 26 + next() * 58 * (1 - Math.abs((x - from) / (to - from) - 0.35));
    const sway = Math.sin(t * 1.57 + x * 0.12) * 1.4;
    for (let j = 0; j < long; j++) {
      const at = Math.round(x + sway * (j / long) ** 2 + Math.sin(j * 0.09 + x) * 1.2);
      p.dot(at, j, C.reedLight);
      if (j > 6 && (j + x) % 4 === 0) p.box(at - 2, j, 2, 1, C.reed).box(at + 1, j + 1, 2, 1, C.reedLight);
    }
  }
}

const bridge =
  (t: number): Painter =>
  (p) => {
    nightSky(p, 112, 'bridge', t);
    moon(p, 188, 32, 14);
    hills(
      p,
      92,
      [
        [2, 9, 2],
        [5, 4, 0],
      ],
      116,
      C.far,
    );
    hills(
      p,
      102,
      [
        [3, 5, 4],
        [8, 2, 1],
      ],
      116,
      C.near,
    );
    water(p, 112, 224, [C.waterLight, C.water, C.waterDeep], C.star, 'bridge', t);
    mirror(p, 188, 114, 26, 92, C.moon, t, 0.5);
    lightUp(p, fleet(p, t, { seed: 'bridge', count: 22, from: 114, to: 126, largest: 2.6, between: [10, 150] }), t);

    const arch = (x: number): number => 112 - 34 * Math.sin(((x + 24) / 250) * Math.PI);
    const lights: Light[] = [];
    for (const [i, x] of [6, 44, 82, 120, 158, 196].entries()) lights.push([x, Math.round(arch(x)) - 13, 4.5, i]);
    const boatLight: Light = [206, 150, 6, 0];
    for (const [x, y, r, paper] of lights)
      mirror(p, x, y + 52 + Math.round((112 - arch(x)) * 0.8), r * 1.6, 26, (PAPERS[paper % 4] as readonly [Colour, Colour])[1], t, 0.45);
    mirror(p, 206, 186, 10, 30, C.orange, t, 0.7);
    layer(p, (q) => {
      // The bridge: a bow of wood on legs, with a railing.
      for (const x of [30, 74, 128, 172]) q.box(x, arch(x), 5, 138 - arch(x) - Math.abs(x - 100) * 0.05, C.wood).box(x, arch(x), 1, 130 - arch(x), C.woodLight);
      for (let x = 0; x < 232; x++) {
        const y = Math.round(arch(x));
        q.box(x, y, 1, 8, C.wood);
        q.dot(x, y, C.woodLight);
        q.dot(x, y + 3, x % 9 === 0 ? C.ink : C.woodLight);
        if (x < 226) q.box(x, y - 11, 1, 2, C.woodLight).dot(x, y - 6, C.wood);
        if (x % 12 === 6 && x < 226) q.box(x - 1, y - 13, 2, 13, C.woodLight);
      }
      // The bank on the right, and the boat that is tied to it.
      q.oval(266, 134, 44, 30, C.reedDark).oval(268, 176, 38, 56, C.reedDark);
      boat(q, 176, 186, 92);
      q.box(205, 146, 2, 34, C.woodLight);
      q.box(200, 144, 8, 1, C.woodLight);
      shine(q, [...lights.map(onThings), onThings(boatLight)]);
    });
    lightUp(p, [...lights, boatLight], t);
    reeds(p, 226, 262, 196, 60, 'bank', t, 0.6);
    willow(p, -4, 62, 'left', t);
  };

export const bridgePicture = (): ImageData8 => frames(WIDTH, HEIGHT, [0, 1, 2, 3].map(bridge), 2);

// -- the river -------------------------------------------------------------------------------------------------

/** The river in the evening of the lanterns; also the picture behind the title. */
const river =
  (t: number): Painter =>
  (p) => {
    nightSky(p, 108, 'river', t);
    // The Milky Way.
    const next = chance('milky way');
    for (let i = 0; i < 900; i++) {
      const along = next();
      const off = (next() + next() + next() - 1.5) * 20;
      const [x, y] = [Math.round(along * 300 - 20 + off * 0.5), Math.round(96 - along * 112 + off)];
      if (y < 98) p.dot(x, y, mix(p.at(x, y), i % 3 === 0 ? C.star : C.rose, 0.18 + next() * 0.22));
    }
    hills(
      p,
      90,
      [
        [2, 10, 0.4],
        [5, 4, 2],
      ],
      110,
      C.far,
    );
    hills(
      p,
      101,
      [
        [3, 5, 1],
        [7, 2, 3],
      ],
      110,
      C.near,
    );
    water(p, 108, 224, [C.waterLight, C.water, C.waterDeep], C.star, 'river', t);
    lightUp(p, fleet(p, t, { seed: 'river', count: 64, from: 110, to: 214, largest: 9 }), t);
  };

export const riverPicture = (): ImageData8 => frames(WIDTH, HEIGHT, [0, 1, 2, 3].map(river), 2);

// -- the reeds -------------------------------------------------------------------------------------------------

/** Reeds that grow up from a line, some with a brown head. They bend a little in the wind. */
function reeds(p: Paint, from: number, to: number, ground: number, high: number, seed: string, t: number, dense = 1): void {
  const next = chance(`reeds ${seed}`);
  for (let x = from; x < to; x += (1.5 + next() * 3) / dense) {
    const tall = high * (0.55 + next() * 0.55);
    const bend = (next() - 0.5) * 16 + Math.sin(t * 1.57 + x * 0.05) * 1.5;
    const c = [C.reed, C.reedLight, C.reedDark][Math.floor(next() * 3)] as Colour;
    const thick = high > 70 && next() < 0.5 ? 2 : 1;
    for (let j = 0; j < tall; j++) p.box(x + bend * (j / tall) ** 2, ground - j, j < tall * 0.7 ? thick : 1, 1, c);
    if (next() < 0.16) p.box(x + bend - 1, ground - tall - 7, 3, 9, C.woodLight).box(x + bend, ground - tall - 10, 1, 3, C.reedLight);
  }
}

const reedsAtNight =
  (t: number): Painter =>
  (p) => {
    nightSky(p, 74, 'reeds', t);
    hills(
      p,
      62,
      [
        [2, 6, 1],
        [6, 3, 2],
      ],
      84,
      C.near,
    );
    water(p, 76, 224, [C.waterLight, C.water, C.waterDeep], C.star, 'reeds', t);
    // Four rows of reeds, and what got stuck between them.
    const next = chance('stuck');
    for (const [row, [ground, high, count, r]] of (
      [
        [92, 34, 15, 2.4],
        [120, 52, 11, 4],
        [156, 74, 8, 6],
        [200, 96, 5, 8.5],
      ] as const
    ).entries()) {
      const lights = Array.from({ length: count }, (_, i): Light => {
        const x = Math.round(((i + 0.2 + next() * 0.6) / count) * WIDTH);
        return [x, Math.round(ground - r * 0.8 + (next() - 0.4) * r * 3), r * (0.75 + next() * 0.4), Math.floor(next() * 4)];
      });
      for (const [x, y, size, paper] of lights)
        mirror(p, x, Math.round(y + size), size * 1.5, Math.round(size * 2.6), (PAPERS[paper] as readonly [Colour, Colour])[1], t, 0.7);
      layer(p, (q) => {
        reeds(q, -6, WIDTH + 6, ground + 4, high, `back ${row}`, t, 0.8);
        shine(q, lights.map(onThings));
      });
      shine(p, lights.map(inTheAir));
      for (const [i, [x, y, size, paper]] of lights.entries()) lantern(p, x, y, size, paper, ((i * 5) % 7) / 14 - 0.2);
      layer(p, (q) => {
        reeds(q, -6, WIDTH + 6, ground + 9 + row * 2, high * 0.5, `front ${row}`, t, 0.35);
        shine(q, lights.map(onThings));
      });
    }
  };

export const reedsPicture = (): ImageData8 => frames(WIDTH, HEIGHT, [0, 1, 2, 3].map(reedsAtNight), 2);

// -- the morning -----------------------------------------------------------------------------------------------

/** The sky before the sun is up, or just after, and the river below it. */
function morning(p: Paint, seed: string, t: number, sun: [number, number]): void {
  fading(p, 0, 0, p.width, 112, [C.dawnTop, C.dawnHigh, C.dawnLow, C.dawnEdge], 18);
  shine(p, [[...sun, 130, C.sun, 0.4]], 24);
  p.oval(...sun, 12, 12, C.sun);
  // Some long clouds.
  const next = chance(`clouds ${seed}`);
  for (let i = 0; i < 9; i++) {
    const [x, y, long] = [next() * p.width, 18 + next() * 62, 26 + next() * 60];
    for (const [dy, part] of [
      [0, 0.6],
      [1, 1],
      [2, 0.8],
    ] as const)
      for (let k = -long * part * 0.5; k < long * part * 0.5; k++)
        p.dot(Math.round(x + k), Math.round(y) + dy, mix(p.at(Math.round(x + k), Math.round(y) + dy), dy === 2 ? C.dawnEdge : C.dawnHigh, 0.45));
  }
  hills(
    p,
    88,
    [
      [2, 9, 1.4],
      [5, 4, 3],
    ],
    114,
    C.hillFar,
  );
  hills(
    p,
    101,
    [
      [3, 6, 0.6],
      [7, 2, 1],
    ],
    114,
    C.hillNear,
  );
  water(p, 112, 224, [C.dawnEdge, C.dawnLow, C.dawnHigh, C.dawnTop], C.sun, seed, t);
  mirror(p, sun[0], 114, 24, 80, C.sun, t, 0.6);
}

/** The train at six goes over the bridge. In every step its smoke is a little further. */
const train =
  (t: number): Painter =>
  (p) => {
    morning(p, 'train', t, [196, 92]);
    // A bridge of stone with round arches, and what the water shows of it.
    p.box(0, 98, WIDTH, 7, C.brickLight).box(0, 105, WIDTH, 3, C.brick);
    for (let y = 108; y < 136; y++)
      for (let x = 0; x < WIDTH; x++) {
        const [dx, dy] = [((x + 14) % 44) - 22, y - 126];
        const open = Math.abs(dx) < 17 && (dy > 0 || Math.hypot(dx, dy * 1.05) < 17);
        if (!open) p.dot(x, y, (x + ((y >> 2) % 2) * 3) % 7 === 0 || y % 4 === 0 ? C.brick : C.brickLight);
      }
    for (let x = -14; x < WIDTH; x += 44) mirror(p, x + 22 - 22, 137, 11, 26, C.brick, t, 0.7);
    for (let i = 0; i < 14; i++) p.box(i * 20, 95, 1, 3, C.brick);
    p.box(0, 94, WIDTH, 1, C.brick);
    // An engine and three cars.
    for (const [k, left] of [28, 80, 132].entries()) {
      p.box(left, 74, 48, 19, C.train)
        .box(left, 86, 48, 2, C.dawnEdge)
        .box(left - 1, 71, 50, 4, C.trainRoof)
        .box(left + 48, 88, 4, 2, C.trainRoof);
      for (let i = 0; i < 5; i++) p.box(left + 4 + i * 9, 77, 6, 6, i === 2 && k === 1 ? C.window : C.dawnEdge).box(left + 4 + i * 9, 77, 6, 1, C.trainRoof);
      for (const w of [7, 15, 33, 41]) p.oval(left + w, 94, 3, 3, C.ink);
    }
    p.box(184, 77, 34, 14, C.trainRoof).box(184, 68, 13, 23, C.train).box(182, 66, 17, 3, C.trainRoof).box(187, 71, 7, 7, C.window);
    p.oval(218, 84, 4, 7, C.trainRoof).box(208, 69, 5, 9, C.trainRoof).box(206, 68, 9, 2, C.ink).box(200, 74, 4, 4, C.dawnEdge);
    for (const w of [189, 200, 210]) p.oval(w, 93, 5, 5, C.ink).oval(w, 93, 2, 2, C.trainLight);
    for (let i = 0; i < 9; i++) {
      const back = i * 13 + t * 3;
      p.oval(209 - back, 60 - Math.sqrt(back) * 3.2, 4 + i * 0.9, 3 + i * 0.6, mix(C.sun, C.dawnHigh, 0.18 + i * 0.05));
    }
    // The bank in front, with the last lantern of the night.
    bank(p, 196, 'train');
    lantern(p, 52, 196, 9, 0, 0.18);
  };

/** A bank of grass in front. */
function bank(p: Paint, top: number, seed: string): void {
  const line = ridge(WIDTH * 1.4, top, [
    [2, 5, 1],
    [5, 2, 0],
  ]);
  const next = chance(`bank ${seed}`);
  for (let x = 0; x < WIDTH; x++) {
    const y = Math.round(line(x));
    p.box(x, y, 1, HEIGHT - y, C.grass);
    for (let j = 0; j < 3 + next() * 4; j++) p.dot(x, y - j, j === 0 ? C.grassLight : C.grass);
    if (next() < 0.4) p.box(x, y + 4 + next() * 22, 1, 3, next() < 0.5 ? C.grassLight : C.grassDark);
  }
}

/** Lanterns that hang on lines in the first sun, to dry for the next year. */
const drying =
  (t: number): Painter =>
  (p) => {
    morning(p, 'drying', t, [64, 86]);
    // The boat has come home.
    mirror(p, 200, 158, 60, 12, C.wood, t, 0.5);
    boat(p, 200, 154, 84);
    bank(p, 186, 'drying');
    for (const [x, top] of [
      [18, 40],
      [240, 30],
    ] as const)
      p.box(x, top, 4, 190 - top, C.wood)
        .box(x, top, 1, 190 - top, C.woodLight)
        .box(x - 5, top + 3, 14, 3, C.woodLight);
    const lines = [garland([20, 46], [242, 36], 14 + (t % 2), 10, 9, 0), garland([20, 92], [242, 86], 12 + ((t + 1) % 2), 8, 11, 2)];
    for (const { cord, lights } of lines) {
      for (const [x, y] of cord) p.dot(x, y, C.cap);
      for (const [i, [x, y, r, paper]] of lights.entries()) {
        lantern(p, x, y, r, paper, (((i * 3 + t) % 4) - 1.5) * 0.04);
        // The sun comes from the left, so their right sides are darker.
        for (let v = -r; v < r; v++)
          for (let u = Math.round(r * 0.2); u < Math.sqrt(r * r - v * v) - 1; u++)
            if (u / r - 0.2 > grain(x + u, y + v)) p.dot(x + u, y + v, mix(p.at(x + u, y + v), C.dawnHigh, 0.35));
      }
    }
  };

export const trainPicture = (): ImageData8 => frames(WIDTH, HEIGHT, [0, 1, 2, 3].map(train), 2);
export const dryingPicture = (): ImageData8 => frames(WIDTH, HEIGHT, [0, 1, 2, 3].map(drying), 2);

// -- the people ------------------------------------------------------------------------------------------------

/** What a face does. `lid`: how the eyes are; `brow`: -1 is worried, 1 is cross; `mouth`: the ends go up or down. */
interface Mood {
  eyes: 'open' | 'glad' | 'wide' | 'aside' | 'low';
  brow: number;
  mouth: 'smile' | 'flat' | 'sad' | 'small';
  /** Ears that hang, from 0 to 1. */
  hang?: number;
  blush?: number;
}

/** The four pictures of a mood: as it is, with closed eyes, and with a mouth that is half and wide open. */
type Moment = 'still' | 'blink' | 'half' | 'open';
const MOMENTS: readonly Moment[] = ['still', 'blink', 'half', 'open'];

/** A line that bends: up in the middle for a glad eye, down for a closed one or a smile. */
function bow(p: Paint, x: number, y: number, reach: number, high: number, c: Colour, thick = 1): void {
  for (let i = -reach; i <= reach; i++) p.box(Math.round(x + i), Math.round(y - high * (1 - (i / reach) ** 2)), 1, thick, c);
}

const F = colours({
  outline: '#241a3a',
  fur: '#fbf4ee',
  furShade: '#d5c6d8',
  furDeep: '#a593b6',
  pink: '#f4a9ad',
  pinkDeep: '#d87d8e',
  eye: '#2c1a30',
  iris: '#7d3f3a',
  irisLight: '#d98a58',
  white: '#ffffff',
  mouth: '#6e2a40',
  tongue: '#ee8290',
  robe: '#33509c',
  robeDark: '#243a74',
  robeLight: '#6f92dd',
  collar: '#fff6e6',
  collarShade: '#d3c4c6',
  sash: '#e98f36',
  sashDark: '#b8602c',
  sashLight: '#ffc873',
  petal: '#ea5a48',
  petalLight: '#ff9a7a',
  warm: '#ffb866',
  cool: '#4a4f9c',
});

export const JUNA = [112, 142] as const;

/** Juna, who makes lanterns: a white rabbit in a blue robe, with one ear that has a bend. */
const juna =
  ({ eyes, brow, mouth, hang = 0, blush = 0.35 }: Mood, moment: Moment): Painter =>
  (p) => {
    const between = (a: number, b: number): number => a + (b - a) * hang;
    // The ears: long, pink inside, lower when she is sad.
    const ear = (side: -1 | 1): void => {
      const root: [number, number] = [56 + side * 13, 56];
      const middle: [number, number] = [56 + side * between(20, 34), between(28, 26)];
      const tip: [number, number] = [56 + side * between(25, 43), between(9, 46)];
      tube(p, [root, middle, tip], [7, 11, 4], F.furShade);
      tube(
        p,
        [
          [root[0] - side, root[1]],
          [middle[0] - side * 2, middle[1]],
          [tip[0] - side, tip[1] + 1],
        ],
        [5, 9, 3],
        F.fur,
      );
      tube(
        p,
        [
          [root[0] + side, root[1] - 4],
          [middle[0] + side, middle[1] + 3],
          [tip[0], tip[1] + 6],
        ],
        [3, 5, 1.5],
        F.pink,
      );
    };
    ear(-1);
    ear(1);
    // The end of the right ear falls over.
    if (hang < 0.5) {
      tube(
        p,
        [
          [80, between(14, 40)],
          [88, 8],
          [96, 24],
        ],
        [5, 7, 3],
        F.furShade,
      );
      tube(
        p,
        [
          [80, between(14, 40)],
          [88, 7],
          [95, 21],
        ],
        [4, 5, 2],
        F.fur,
      );
    }
    // The robe, with a pattern of small stars.
    p.shape([12, 142, 16, 124, 26, 111, 44, 104, 68, 104, 86, 111, 96, 124, 100, 142], F.robe);
    for (let y = 108, row = 0; y < 142; y += 7, row++)
      for (let x = 14 + (row % 2) * 5; x < 100; x += 10)
        if (p.has(x - 1, y) && p.has(x + 2, y))
          p.box(x, y, 1, 1, F.robeLight)
            .box(x - 1, y + 1, 3, 1, F.robeLight)
            .box(x, y + 2, 1, 1, F.robeLight);
    for (const side of [-1, 1]) limb(p, 56 + side * 31, 120, 56 + side * 28, 141, 2, F.robeDark);
    // The neck and the collars that cross.
    p.shape([44, 98, 68, 98, 64, 112, 56, 120, 48, 112], F.furShade);
    p.shape([66, 99, 74, 105, 56, 130, 48, 130], F.robeDark);
    p.shape([64, 99, 70, 102, 54, 126, 50, 121], F.collar);
    p.shape([46, 99, 38, 105, 58, 132, 66, 130], F.robeDark);
    p.shape([48, 99, 42, 102, 59, 127, 63, 124], F.collar);
    limb(p, 43, 103, 60, 128, 1, F.collarShade);
    p.box(26, 131, 60, 11, F.sash).box(26, 131, 60, 2, F.sashLight).box(26, 137, 60, 1, F.sashDark).box(26, 141, 60, 1, F.sashDark);
    p.box(51, 129, 11, 13, F.sashDark).box(52, 130, 9, 11, F.sash).box(52, 130, 9, 2, F.sashLight);
    // The head, with fuller cheeks.
    p.oval(56, 76, 27, 25, F.furShade).oval(56, 85, 31, 17, F.furShade);
    p.oval(57, 74, 26, 24, F.fur).oval(57, 83, 29, 15, F.fur);
    p.shape([44, 56, 45, 46, 50, 51, 53, 41, 57, 50, 62, 43, 63, 52, 69, 49, 67, 60], F.fur);
    limb(p, 53, 45, 55, 56, 1, F.furShade);
    limb(p, 62, 47, 60, 57, 1, F.furShade);
    // The eyes.
    for (const side of [-1, 1]) {
      const [x, y] = [56 + side * 14, 77];
      if (moment === 'blink' && eyes !== 'glad') {
        bow(p, x, y + 1, 6, -3, F.eye, 2);
      } else if (eyes === 'glad') {
        bow(p, x, y + 2, 6, 6, F.eye, 2);
      } else {
        const [rx, ry] = eyes === 'wide' ? [6.5, 8.5] : [6, 7.5];
        const look = eyes === 'aside' ? -2 : 0;
        p.oval(x, y, rx, ry, F.eye);
        p.oval(x + look, y + 2.5, rx - 2, ry - 3.5, F.iris).oval(x + look, y + 4.5, rx - 3, ry - 5.5, F.irisLight);
        p.box(x + look - 3, y - 5, 3, 4, F.white).box(x + look + 2, y + 2, 2, 2, F.white);
        if (eyes === 'low') {
          // The lids are lower on the outside.
          p.shape([x - side * 8, y - 9, x + side * 8, y - 9, x + side * 8, y - 1, x - side * 8, y - 5], F.fur);
          limb(p, x - side * 5, y - 5, x + side * 6, y - 2, 2, F.eye);
        } else p.box(x + side * 6 - 1, y - 6, 2, 2, F.eye);
      }
      // The brow: its inner end is higher when she is worried.
      const lift = eyes === 'wide' ? -4 : 0;
      limb(p, x - side * 4, 64 + lift + brow * 2, x + side * 4, 64 + lift - brow * 2, 2, F.furDeep);
      p.oval(56 + side * 24, 88, 5.5, 3, mix(F.fur, F.pinkDeep, blush));
    }
    // The nose and the mouth.
    p.shape([52, 85, 60, 85, 56, 90], F.pinkDeep).box(53, 85, 3, 1, F.pink);
    p.box(56, 89, 1, 2, F.furDeep);
    if (moment === 'half' || moment === 'open') {
      const high = moment === 'open' ? 5 : 2.5;
      p.oval(56, 92, moment === 'open' ? 5 : 4, high, F.mouth, 'lower').box(52, 91, 8, 1, F.mouth);
      if (moment === 'open') p.oval(56, 97, 3, 2, F.tongue, 'upper');
      p.box(54, 91, 4, 2, F.white);
    } else if (mouth === 'smile' || mouth === 'flat') {
      const deep = mouth === 'smile' ? -3 : -2;
      bow(p, 52, 91, 4, deep, F.furDeep);
      bow(p, 60, 91, 4, deep, F.furDeep);
    } else if (mouth === 'sad') bow(p, 56, 95, 5, 2, F.furDeep);
    else p.oval(56, 93, 2.5, 2.5, F.mouth);
    // A flower at the ear.
    for (let i = 0; i < 5; i++)
      p.oval(78 + Math.cos(i * 1.257 - 1.57) * 5, 58 + Math.sin(i * 1.257 - 1.57) * 5, 3.4, 3.4, i % 2 === 0 ? F.petal : F.petalLight);
    p.oval(78, 58, 2.5, 2.5, F.sashLight);
    // The lanterns shine from the right, the night from the left.
    rim(p, [2, 0], F.warm, 0.45);
    rim(p, [1, -1], F.warm, 0.35);
    rim(p, [-2, 0], F.cool, 0.28);
    p.edge(F.outline);
  };

const B = colours({
  fur: '#80563a',
  furLight: '#a3744c',
  furShade: '#5a3a2c',
  muzzle: '#d9b48a',
  muzzleShade: '#ad8662',
  grey: '#e2ddd6',
  greyShade: '#aaa3ac',
  nose: '#22151c',
  shine: '#8a7480',
  coat: '#3c4f6e',
  coatDark: '#28364e',
  coatLight: '#5f7899',
  brass: '#e0b050',
  scarf: '#b8472f',
  scarfDark: '#84302b',
  cap: '#28304e',
  capLight: '#465280',
  capDark: '#181d33',
  rope: '#c9a56a',
  ropeDark: '#8a6a42',
});

export const BRAM = [124, 142] as const;

/** Bram, who has the boat: an old bear with a grey beard, a cap and a coat against the wind. */
const bram =
  ({ eyes, brow, mouth }: Mood, moment: Moment): Painter =>
  (p) => {
    // The coat.
    p.shape([1, 142, 4, 122, 16, 109, 42, 100, 82, 100, 108, 109, 120, 122, 123, 142], B.coat);
    for (const side of [-1, 1]) {
      limb(p, 62 + side * 44, 118, 62 + side * 40, 141, 2, B.coatDark);
      p.shape([62 + side * 4, 118, 62 + side * 30, 100, 62 + side * 36, 112, 62 + side * 14, 136], B.coatDark);
      p.shape([62 + side * 5, 116, 62 + side * 29, 99, 62 + side * 34, 109, 62 + side * 14, 131], B.coatLight);
      for (const y of [128, 138]) p.oval(62 + side * 9, y, 2.5, 2.5, B.brass).box(62 + side * 9 - 1, y - 1, 1, 1, F.white);
    }
    p.box(61, 120, 2, 22, B.coatDark);
    // A rope over his shoulder.
    for (let i = 0; i < 34; i++) p.oval(18 + i * 0.55, 109 + i, 3.5, 2.5, i % 4 < 2 ? B.rope : B.ropeDark);
    // The scarf.
    p.oval(62, 103, 28, 10, B.scarfDark).oval(62, 101, 27, 8, B.scarf);
    for (let x = 38; x < 88; x += 6) limb(p, x, 98, x + 3, 108, 1, B.scarfDark);
    // The ears and the head.
    for (const side of [-1, 1])
      p.oval(62 + side * 33, 42, 11, 11, B.furShade)
        .oval(62 + side * 33 - 1, 41, 10, 10, B.fur)
        .oval(62 + side * 34, 43, 5, 6, B.muzzleShade);
    p.oval(62, 64, 38, 32, B.furShade).oval(62, 76, 40, 23, B.furShade);
    p.oval(63, 62, 37, 31, B.fur).oval(63, 73, 38, 20, B.fur);
    for (const side of [-1, 1]) p.oval(62 + side * 26, 72, 9, 7, B.furLight);
    // The beard, in tufts.
    p.oval(62, 86, 31, 19, B.greyShade);
    for (const [i, x] of [34, 42, 51, 62, 73, 82, 90].entries()) p.shape([x - 6, 92, x + 6, 92, x + (i - 3), 103 + (3 - Math.abs(i - 3)) * 3], B.greyShade);
    p.oval(62, 84, 29, 17, B.grey);
    for (const x of [40, 49, 75, 84]) limb(p, x, 90, x + (x < 62 ? 2 : -2), 98, 1, B.greyShade);
    p.oval(62, 76, 19, 12, B.muzzleShade).oval(62, 75, 18, 11, B.muzzle);
    // The mouth is between the beard and the moustache.
    if (moment === 'half' || moment === 'open') {
      const high = moment === 'open' ? 6 : 3;
      p.oval(62, 89, 7, high, F.mouth, 'lower').box(55, 88, 14, 1, F.mouth);
      if (moment === 'open') p.oval(62, 95, 4, 2, F.tongue, 'upper');
    } else if (mouth === 'smile') bow(p, 62, 90, 9, -3, B.nose, 2);
    else if (mouth === 'sad') bow(p, 62, 93, 7, 3, B.nose, 1);
    else p.box(56, 91, 13, 1, B.nose);
    for (const side of [-1, 1]) {
      p.shape([62, 80, 62 + side * 12, 79, 62 + side * 22, 88, 62 + side * 20, 91, 62 + side * 8, 90, 62, 87], B.greyShade);
      p.shape([62, 79, 62 + side * 12, 78, 62 + side * 21, 87, 62 + side * 8, 88, 62, 85], B.grey);
    }
    // The nose.
    p.oval(62, 71, 9, 6, B.nose).box(57, 67, 5, 2, B.shine);
    // The eyes are small, with lines of laughter beside them, under thick brows.
    for (const side of [-1, 1]) {
      const [x, y] = [62 + side * 17, 61];
      if (moment === 'blink' && eyes !== 'glad') bow(p, x, y + 1, 4, -2, B.nose, 2);
      else if (eyes === 'glad') bow(p, x, y + 2, 5, 4, B.nose, 2);
      else {
        const r = eyes === 'wide' ? 5 : 4;
        p.oval(x, y, r, r + 1, B.nose)
          .box(x - 2, y - 3, 2, 2, F.white)
          .box(x + 1, y + 2, 1, 1, B.shine);
        if (eyes === 'low') p.box(x - 6, y - 6, 12, 5, B.fur).box(x - 5, y - 2, 10, 1, B.nose);
      }
      limb(p, x + side * 7, y + 3, x + side * 10, y + 5, 1, B.furShade);
      limb(p, x + side * 7, y + 1, x + side * 11, y + 1, 1, B.furShade);
      const lift = eyes === 'wide' ? -3 : 0;
      for (let i = -7; i <= 7; i += 2)
        p.oval(x + i, 51 + lift + (i * side > 0 ? -1 : 1) * brow * Math.abs(i) * 0.45, 2.6, 3, B.greyShade).oval(
          x + i,
          50 + lift + (i * side > 0 ? -1 : 1) * brow * Math.abs(i) * 0.45,
          2.2,
          2.4,
          B.grey,
        );
    }
    // The cap of a ferryman.
    p.shape([30, 42, 26, 30, 36, 17, 62, 12, 88, 17, 98, 30, 94, 42], B.cap);
    p.shape([34, 30, 40, 19, 62, 14, 84, 19, 92, 29, 62, 25], B.capLight);
    p.box(30, 35, 65, 7, B.capDark).box(30, 35, 65, 1, B.brass);
    p.shape([30, 41, 94, 41, 88, 48, 62, 51, 36, 48], B.capDark).shape([36, 42, 88, 42, 82, 45, 62, 47, 42, 45], B.cap);
    p.oval(62, 32, 6, 6, B.brass).oval(62, 32, 4, 4.5, B.scarf).box(61, 27, 2, 10, B.brass).box(58, 32, 8, 1, B.brass);
    rim(p, [2, 0], F.warm, 0.4);
    rim(p, [1, -1], F.warm, 0.3);
    rim(p, [-2, 0], F.cool, 0.3);
    p.edge(F.outline);
  };

const JUNAS: Readonly<Record<string, Mood>> = {
  normal: { eyes: 'open', brow: 0, mouth: 'smile' },
  happy: { eyes: 'glad', brow: 0, mouth: 'smile', blush: 0.55 },
  sad: { eyes: 'low', brow: -1, mouth: 'sad', hang: 0.8, blush: 0.2 },
  surprised: { eyes: 'wide', brow: 0, mouth: 'small' },
  shy: { eyes: 'aside', brow: -0.6, mouth: 'flat', hang: 0.35, blush: 0.75 },
};
const BRAMS: Readonly<Record<string, Mood>> = {
  normal: { eyes: 'open', brow: 0, mouth: 'flat' },
  happy: { eyes: 'glad', brow: -0.3, mouth: 'smile' },
  sad: { eyes: 'low', brow: -0.9, mouth: 'sad' },
  earnest: { eyes: 'open', brow: 0.8, mouth: 'flat' },
};

const sheetOf =
  ([w, h]: readonly [number, number], who: (m: Mood, moment: Moment) => Painter, moods: Readonly<Record<string, Mood>>) =>
  (): ImageData8 =>
    frames(
      w,
      h,
      Object.values(moods).flatMap((m) => MOMENTS.map((moment) => who(m, moment))),
      MOMENTS.length,
    );

export const junaPicture = sheetOf(JUNA, juna, JUNAS);
export const bramPicture = sheetOf(BRAM, bram, BRAMS);

/** The clips of a sheet of faces: every mood blinks from time to time, and has a mouth that moves while its words are written. */
const clipsOf = (moods: Readonly<Record<string, Mood>>): Record<string, { frames: number[]; fps: number }> =>
  Object.fromEntries(
    Object.keys(moods).flatMap((name, i) => {
      const [still, blink, half, open] = [0, 1, 2, 3].map((k) => i * 4 + k) as [number, number, number, number];
      return [
        [name, { frames: [...Array<number>(20 + i * 3).fill(still), blink, ...Array<number>(9).fill(still), blink], fps: 7 }],
        [`${name}-talk`, { frames: [half, open, half, still], fps: 9 }],
      ];
    }),
  );
export const JUNA_CLIPS = clipsOf(JUNAS);
export const BRAM_CLIPS = clipsOf(BRAMS);

// -- small things ----------------------------------------------------------------------------------------------

/** The lanterns that float away on the title: every paper in five sizes, the smallest first, each with its light on the water. */
export const SIZES = 5;
export const FLOATING = [30, 52] as const;
export const floatingPicture = (): ImageData8 =>
  frames(
    ...FLOATING,
    PAPERS.flatMap(([, side], paper) =>
      [1, 2.2, 4, 6.2, 9].map(
        (r): Painter =>
          (p) => {
            const [x, y] = [15, 26];
            mirror(p, x, Math.round(y + r), Math.max(1, r * 1.5), Math.round(3 + r * 2.6), side, 0, 1);
            lantern(p, x, y, r, paper);
          },
      ),
    ),
    SIZES,
  );

/** A small lantern for every ending: dark until the ending was found. */
export const foundPicture = (): ImageData8 =>
  frames(16, 20, [
    (p) => {
      p.oval(8, 10, 6, 7, C.dusk).oval(8, 10, 4.5, 5.5, C.night).box(5, 2, 6, 2, C.violet).box(5, 16, 6, 2, C.violet);
      p.edge(C.ink);
    },
    (p) => {
      lantern(p, 8, 10, 6, 0);
      p.edge(C.ink);
    },
  ]);

/** The button of the title: as it is, and with the pointer on it. */
export const BUTTON = [116, 26] as const;
export const buttonPicture = (): ImageData8 =>
  frames(
    ...BUTTON,
    [C.creamLight, C.yellowLight].map(
      (light, i): Painter =>
        (p) => {
          const [w, h] = BUTTON;
          p.box(2, 0, w - 4, h, C.ink)
            .box(0, 2, w, h - 4, C.ink)
            .box(1, 1, w - 2, h - 2, C.ink);
          p.box(2, 2, w - 4, h - 4, i === 0 ? C.orange : C.red);
          p.bands(3, 3, w - 6, h - 7, light, i === 0 ? C.orangeLight : C.yellow, 5);
          p.box(6, 5, w - 12, 1, C.creamLight);
        },
    ),
    1,
  );

/** The button that hurries through lines: two arrows, brighter while it is held. */
export const hurryPicture = (): ImageData8 =>
  frames(
    22,
    16,
    [C.cream, C.sun].map(
      (c, i): Painter =>
        (p) => {
          p.box(1, 0, 20, 16, i === 0 ? [18, 14, 38, 170] : C.red).box(0, 1, 22, 14, i === 0 ? [18, 14, 38, 170] : C.red);
          for (const x of [5, 11]) p.shape([x, 3, x + 6, 8, x, 13], c);
        },
    ),
    1,
  );

/** What the curtain is made of. */
export const blackPicture = (): ImageData8 => frames(8, 8, [(p) => p.box(0, 0, 8, 8, C.ink)]);
