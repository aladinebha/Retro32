/**
 * Procedurally generated placeholder art for the demo and the sample games.
 * Everything is drawn in code so the repository ships no third-party assets.
 * The Phase 1 images (hero, tiles, crate, checker) must stay pixel-identical:
 * the Phase 1 golden images depend on them.
 */
import type { ImageData8 } from '@retro32/renderer/resources';

type RGBA = readonly [number, number, number, number];

class Pixels implements ImageData8 {
  data: Uint8Array<ArrayBuffer>;
  width: number;
  height: number;
  constructor(width: number, height: number) {
    this.width = width;
    this.height = height;
    this.data = new Uint8Array(width * height * 4);
  }
  set(x: number, y: number, c: RGBA): void {
    if (x < 0 || y < 0 || x >= this.width || y >= this.height) return;
    this.data.set(c, (y * this.width + x) * 4);
  }
  rect(x0: number, y0: number, w: number, h: number, c: RGBA): void {
    const x = Math.round(x0);
    const y = Math.round(y0);
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) this.set(x + i, y + j, c);
  }
  /** Fills pixels whose centres lie inside the ellipse at (cx, cy) with radii rx, ry. */
  ellipse(cx: number, cy: number, rx: number, ry: number, c: RGBA): void {
    for (let y = Math.floor(cy - ry); y <= Math.ceil(cy + ry); y++) {
      for (let x = Math.floor(cx - rx); x <= Math.ceil(cx + rx); x++) {
        const dx = (x + 0.5 - cx) / rx;
        const dy = (y + 0.5 - cy) / ry;
        if (dx * dx + dy * dy <= 1) this.set(x, y, c);
      }
    }
  }
  get(x: number, y: number): number {
    return this.data[(y * this.width + x) * 4 + 3]!;
  }
  /** Adds a 1px dark outline around opaque pixels inside a cell. */
  outline(cx: number, cy: number, w: number, h: number, c: RGBA): void {
    const mark: [number, number][] = [];
    for (let y = cy; y < cy + h; y++) {
      for (let x = cx; x < cx + w; x++) {
        if (this.get(x, y) !== 0) continue;
        const n = [
          [1, 0],
          [-1, 0],
          [0, 1],
          [0, -1],
        ].some(([dx, dy]) => {
          const nx = x + dx!;
          const ny = y + dy!;
          return nx >= cx && ny >= cy && nx < cx + w && ny < cy + h && this.get(nx, ny) !== 0;
        });
        if (n) mark.push([x, y]);
      }
    }
    for (const [x, y] of mark) this.set(x, y, c);
  }
}

const INK: RGBA = [24, 16, 40, 255];
const SKIN: RGBA = [248, 196, 144, 255];
const HAIR: RGBA = [64, 40, 120, 255];
const GI: RGBA = [228, 52, 60, 255];
const GI_SHADE: RGBA = [160, 28, 52, 255];
const BELT: RGBA = [40, 40, 56, 255];
const PANTS: RGBA = [56, 96, 200, 255];
const BOOT: RGBA = [72, 48, 32, 255];
const WHITE: RGBA = [255, 255, 255, 255];

/** 128x32 sheet: four 32x32 walk frames. */
export function heroAtlas(): ImageData8 {
  const p = new Pixels(128, 32);
  const legs: [number, number][] = [
    [-3, 3],
    [0, 0],
    [3, -3],
    [0, 0],
  ];
  const bob = [0, -1, 0, -1];
  for (let f = 0; f < 4; f++) {
    const ox = f * 32;
    const b = bob[f]!;
    const [l, r] = legs[f]!;
    // legs and boots
    p.rect(ox + 12 + l, 21 + b, 3, 7, PANTS);
    p.rect(ox + 17 + r, 21 + b, 3, 7, PANTS);
    p.rect(ox + 11 + l, 28, 4, 3, BOOT);
    p.rect(ox + 17 + r, 28, 4, 3, BOOT);
    // torso
    p.rect(ox + 11, 12 + b, 10, 9, GI);
    p.rect(ox + 11, 12 + b, 2, 9, GI_SHADE);
    p.rect(ox + 11, 19 + b, 10, 2, BELT);
    // arms swing opposite to legs
    p.rect(ox + 8 - l / 1.5, 13 + b, 3, 7, GI);
    p.rect(ox + 21 + r / 1.5, 13 + b, 3, 7, GI_SHADE);
    p.rect(ox + 8 - l / 1.5, 20 + b, 3, 2, SKIN);
    p.rect(ox + 21 + r / 1.5, 20 + b, 3, 2, SKIN);
    // head
    p.rect(ox + 12, 4 + b, 8, 8, SKIN);
    p.rect(ox + 11, 2 + b, 10, 4, HAIR);
    p.rect(ox + 11, 5 + b, 2, 3, HAIR);
    p.set(ox + 18, 7 + b, INK);
    p.rect(ox + 13, 3 + b, 6, 1, WHITE);
    p.outline(ox, 0, 32, 32, INK);
  }
  return p;
}

/** 64x16 strip: ground top, ground fill, hill, sparkle. */
export function tilesAtlas(): ImageData8 {
  const p = new Pixels(64, 16);
  const grass: RGBA = [72, 200, 88, 255];
  const grassDark: RGBA = [40, 140, 72, 255];
  const dirt: RGBA = [148, 92, 52, 255];
  const dirtDark: RGBA = [108, 64, 40, 255];
  p.rect(0, 0, 16, 16, dirt);
  p.rect(0, 0, 16, 4, grass);
  for (let x = 0; x < 16; x += 3) p.set(x, 4, grassDark);
  for (const [x, y] of [
    [3, 8],
    [10, 11],
    [6, 13],
    [13, 7],
  ])
    p.rect(x!, y!, 2, 1, dirtDark);
  p.rect(16, 0, 16, 16, dirt);
  for (const [x, y] of [
    [18, 2],
    [26, 5],
    [21, 9],
    [29, 12],
    [17, 14],
  ])
    p.rect(x!, y!, 2, 1, dirtDark);
  // hill silhouette (white, tinted per sprite)
  for (let x = 0; x < 16; x++) {
    const h = Math.round(8 + 6 * Math.sin((x / 16) * Math.PI));
    p.rect(32 + x, 16 - h, 1, h, WHITE);
  }
  // sparkle: 4-point star
  for (let i = 0; i < 8; i++) {
    p.set(48 + 7, 4 + i, WHITE);
    p.set(48 + 4 + i, 7, WHITE);
  }
  p.rect(48 + 6, 6, 3, 3, WHITE);
  p.set(48 + 7, 2, [255, 255, 255, 160]);
  p.set(48 + 7, 13, [255, 255, 255, 160]);
  p.set(48 + 2, 7, [255, 255, 255, 160]);
  p.set(48 + 13, 7, [255, 255, 255, 160]);
  return p;
}

/** 32x32 crate texture. */
export function crateTexture(): ImageData8 {
  const p = new Pixels(32, 32);
  const wood: RGBA = [196, 136, 64, 255];
  const woodDark: RGBA = [132, 84, 40, 255];
  const edge: RGBA = [92, 56, 28, 255];
  p.rect(0, 0, 32, 32, wood);
  for (let y = 0; y < 32; y += 8) p.rect(0, y, 32, 1, woodDark);
  p.rect(0, 0, 32, 3, edge);
  p.rect(0, 29, 32, 3, edge);
  p.rect(0, 0, 3, 32, edge);
  p.rect(29, 0, 3, 32, edge);
  for (let i = 3; i < 29; i++) {
    p.set(i, i, edge);
    p.set(i + 1, i, edge);
  }
  for (const [x, y] of [
    [1, 1],
    [30, 1],
    [1, 30],
    [30, 30],
  ])
    p.set(x!, y!, [220, 220, 220, 255]);
  return p;
}

/** 16x16 two-tone checker for the floor. */
export function checkerTexture(): ImageData8 {
  const p = new Pixels(16, 16);
  const a: RGBA = [90, 160, 110, 255];
  const b: RGBA = [60, 110, 90, 255];
  for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) p.set(x, y, (x >> 3) ^ (y >> 3) ? a : b);
  for (let x = 0; x < 16; x++) p.set(x, 0, [120, 190, 130, 255]);
  return p;
}

// -- Sample game art ------------------------------------------------------------

const OUTLINE: RGBA = [24, 16, 40, 255];
const GOLD: RGBA = [248, 200, 56, 255];
const GOLD_DARK: RGBA = [200, 136, 32, 255];
const GOLD_LIGHT: RGBA = [255, 240, 160, 255];

/** 160x32 strip of 32x32 cells: ground block, stone block, platform piece, bush, cloud. */
export function levelAtlas(): ImageData8 {
  const p = new Pixels(160, 32);
  const grass: RGBA = [72, 200, 88, 255];
  const grassLight: RGBA = [136, 232, 112, 255];
  const grassDark: RGBA = [40, 140, 72, 255];
  const dirt: RGBA = [148, 92, 52, 255];
  const dirtDark: RGBA = [108, 64, 40, 255];
  const dirtLight: RGBA = [180, 120, 72, 255];
  // 0: ground block (tiles seamlessly left to right; the top edge is the walkable surface)
  p.rect(0, 0, 32, 32, dirt);
  for (const y of [15, 23, 31]) p.rect(0, y, 32, 1, dirtDark);
  for (const [x, y] of [
    [16, 9],
    [8, 16],
    [24, 16],
    [0, 24],
    [16, 24],
  ])
    p.rect(x!, y!, 1, 7, dirtDark);
  for (const [x, y] of [
    [4, 12],
    [21, 11],
    [12, 19],
    [28, 20],
    [5, 27],
    [22, 28],
  ])
    p.rect(x!, y!, 2, 1, dirtLight);
  p.rect(0, 0, 32, 6, grass);
  p.rect(0, 0, 32, 1, grassLight);
  const fringe = [2, 1, 3, 1, 2, 0, 1, 2];
  for (let x = 0; x < 32; x++) {
    const h = fringe[x % 8]!;
    p.rect(x, 6, 1, h, grass);
    p.set(x, 6 + h, grassDark);
  }
  // 1: stone block (spare)
  const stone: RGBA = [150, 150, 170, 255];
  p.rect(32, 0, 32, 32, stone);
  p.rect(32, 0, 32, 2, [200, 200, 215, 255]);
  p.rect(32, 0, 2, 32, [200, 200, 215, 255]);
  p.rect(32, 30, 32, 2, [90, 90, 110, 255]);
  p.rect(62, 0, 2, 32, [90, 90, 110, 255]);
  for (let i = 0; i < 6; i++) p.set(44 + i, 10 + (i >> 1), [110, 110, 130, 255]);
  // 2: platform piece, top 12 px only (matches a 12 px tall collider)
  const wood: RGBA = [164, 104, 56, 255];
  const woodDark: RGBA = [120, 72, 36, 255];
  p.rect(64, 3, 32, 8, wood);
  p.rect(64, 7, 32, 1, woodDark);
  p.rect(64, 3, 1, 8, woodDark);
  p.rect(80, 3, 1, 8, woodDark);
  p.rect(64, 11, 32, 1, [92, 56, 28, 255]);
  p.rect(64, 0, 32, 3, grass);
  p.rect(64, 0, 32, 1, grassLight);
  for (let x = 64; x < 96; x += 2) p.set(x, 3, grassDark);
  // 3: bush, sitting on the bottom edge (bottom-centre pivot)
  const bush: RGBA = [40, 140, 72, 255];
  const bushLight: RGBA = [72, 184, 88, 255];
  p.ellipse(106, 25, 8, 7, bush);
  p.ellipse(118, 25, 8, 7, bush);
  p.ellipse(112, 21, 9, 8, bush);
  p.rect(99, 26, 26, 6, bush);
  p.ellipse(110, 19, 4, 3, bushLight);
  p.ellipse(104, 24, 3, 2, bushLight);
  p.ellipse(119, 23, 3, 2, bushLight);
  p.outline(96, 0, 32, 32, OUTLINE);
  // 4: cloud (centre pivot)
  const cloudShade: RGBA = [200, 220, 248, 255];
  p.ellipse(144, 21, 12, 3, cloudShade);
  p.ellipse(138, 18, 7, 5, WHITE);
  p.ellipse(150, 18, 7, 5, WHITE);
  p.ellipse(144, 13, 8, 7, WHITE);
  p.outline(128, 0, 32, 32, [112, 144, 216, 255]);
  return p;
}

/** 64x16 strip: four frames of a spinning coin (face, turning, edge, turning back). */
export function coinAtlas(): ImageData8 {
  const p = new Pixels(64, 16);
  const widths = [6.5, 4.5, 1.5, 4.5];
  for (let f = 0; f < 4; f++) {
    const cx = f * 16 + 8;
    const rx = widths[f]!;
    p.ellipse(cx, 8, rx, 7, GOLD_DARK);
    if (rx > 2) p.ellipse(cx, 8, rx - 1.25, 5.75, GOLD);
    if (f === 0) p.rect(cx - 1, 5, 2, 6, GOLD_DARK);
    if (f === 0 || f === 1) p.rect(Math.round(cx - rx / 2), 4, 1, 4, GOLD_LIGHT);
    if (f === 3) p.rect(Math.round(cx + rx / 2) - 1, 4, 1, 4, GOLD_LIGHT);
    p.outline(f * 16, 0, 16, 16, [88, 48, 0, 255]);
  }
  return p;
}

/** 64x48: two frames of the goal flag. The pole base is at (4, 48) in each cell. */
export function flagAtlas(): ImageData8 {
  const p = new Pixels(64, 48);
  const red: RGBA = [232, 56, 56, 255];
  const redLight: RGBA = [255, 128, 112, 255];
  const redDark: RGBA = [176, 32, 48, 255];
  for (let f = 0; f < 2; f++) {
    const ox = f * 32;
    p.rect(ox + 3, 6, 2, 42, [232, 232, 240, 255]);
    p.rect(ox + 4, 6, 1, 42, [150, 150, 170, 255]);
    p.ellipse(ox + 4, 4, 2.5, 2.5, GOLD);
    p.set(ox + 3, 3, GOLD_LIGHT);
    const wave = (x: number) => Math.round(1.5 * Math.sin((x / 21) * Math.PI * 2 + f * Math.PI) * (x / 21));
    for (let x = 0; x < 22; x++) {
      const y = 7 + wave(x);
      p.rect(ox + 5 + x, y, 1, 14, red);
      p.set(ox + 5 + x, y, redLight);
      p.set(ox + 5 + x, y + 13, redDark);
    }
    p.ellipse(ox + 16, 14 + wave(11), 3, 3, WHITE);
    p.outline(ox, 0, 32, 48, OUTLINE);
  }
  return p;
}

/**
 * Characters of the 8x8 font atlas, in frame order: digit d is frame d, '/'
 * is frame 10. Game rules address glyphs by these frame numbers.
 */
export const FONT_CHARSET = '0123456789/!-: ABCDEFGHIJKLMNOPQRSTUVWXYZ';

/** 5x7 glyphs, one 5-bit row per entry, most significant bit on the left. */
const GLYPHS: Record<string, readonly number[]> = {
  '0': [0x0e, 0x11, 0x13, 0x15, 0x19, 0x11, 0x0e],
  '1': [0x04, 0x0c, 0x04, 0x04, 0x04, 0x04, 0x0e],
  '2': [0x0e, 0x11, 0x01, 0x02, 0x04, 0x08, 0x1f],
  '3': [0x1f, 0x02, 0x04, 0x02, 0x01, 0x11, 0x0e],
  '4': [0x02, 0x06, 0x0a, 0x12, 0x1f, 0x02, 0x02],
  '5': [0x1f, 0x10, 0x1e, 0x01, 0x01, 0x11, 0x0e],
  '6': [0x06, 0x08, 0x10, 0x1e, 0x11, 0x11, 0x0e],
  '7': [0x1f, 0x01, 0x02, 0x04, 0x08, 0x08, 0x08],
  '8': [0x0e, 0x11, 0x11, 0x0e, 0x11, 0x11, 0x0e],
  '9': [0x0e, 0x11, 0x11, 0x0f, 0x01, 0x02, 0x0c],
  '/': [0x00, 0x01, 0x02, 0x04, 0x08, 0x10, 0x00],
  '!': [0x04, 0x04, 0x04, 0x04, 0x04, 0x00, 0x04],
  '-': [0x00, 0x00, 0x00, 0x1f, 0x00, 0x00, 0x00],
  ':': [0x00, 0x0c, 0x0c, 0x00, 0x0c, 0x0c, 0x00],
  ' ': [0, 0, 0, 0, 0, 0, 0],
  A: [0x0e, 0x11, 0x11, 0x11, 0x1f, 0x11, 0x11],
  B: [0x1e, 0x11, 0x11, 0x1e, 0x11, 0x11, 0x1e],
  C: [0x0e, 0x11, 0x10, 0x10, 0x10, 0x11, 0x0e],
  D: [0x1c, 0x12, 0x11, 0x11, 0x11, 0x12, 0x1c],
  E: [0x1f, 0x10, 0x10, 0x1e, 0x10, 0x10, 0x1f],
  F: [0x1f, 0x10, 0x10, 0x1e, 0x10, 0x10, 0x10],
  G: [0x0e, 0x11, 0x10, 0x17, 0x11, 0x11, 0x0f],
  H: [0x11, 0x11, 0x11, 0x1f, 0x11, 0x11, 0x11],
  I: [0x0e, 0x04, 0x04, 0x04, 0x04, 0x04, 0x0e],
  J: [0x07, 0x02, 0x02, 0x02, 0x02, 0x12, 0x0c],
  K: [0x11, 0x12, 0x14, 0x18, 0x14, 0x12, 0x11],
  L: [0x10, 0x10, 0x10, 0x10, 0x10, 0x10, 0x1f],
  M: [0x11, 0x1b, 0x15, 0x15, 0x11, 0x11, 0x11],
  N: [0x11, 0x11, 0x19, 0x15, 0x13, 0x11, 0x11],
  O: [0x0e, 0x11, 0x11, 0x11, 0x11, 0x11, 0x0e],
  P: [0x1e, 0x11, 0x11, 0x1e, 0x10, 0x10, 0x10],
  Q: [0x0e, 0x11, 0x11, 0x11, 0x15, 0x12, 0x0d],
  R: [0x1e, 0x11, 0x11, 0x1e, 0x14, 0x12, 0x11],
  S: [0x0f, 0x10, 0x10, 0x0e, 0x01, 0x01, 0x1e],
  T: [0x1f, 0x04, 0x04, 0x04, 0x04, 0x04, 0x04],
  U: [0x11, 0x11, 0x11, 0x11, 0x11, 0x11, 0x0e],
  V: [0x11, 0x11, 0x11, 0x11, 0x11, 0x0a, 0x04],
  W: [0x11, 0x11, 0x11, 0x15, 0x15, 0x15, 0x0a],
  X: [0x11, 0x11, 0x0a, 0x04, 0x0a, 0x11, 0x11],
  Y: [0x11, 0x11, 0x11, 0x0a, 0x04, 0x04, 0x04],
  Z: [0x1f, 0x01, 0x02, 0x04, 0x08, 0x10, 0x1f],
};

const TEXT_SHADOW: RGBA = [32, 32, 56, 255];

/** Draws one glyph with its top-left at (x, y), with a drop shadow offset by one scaled pixel. */
function drawGlyph(p: Pixels, ch: string, x: number, y: number, scale: number, color: (row: number) => RGBA, shadow: RGBA): void {
  const rows = GLYPHS[ch];
  if (!rows) throw new Error(`no glyph for ${JSON.stringify(ch)}`);
  for (const [off, paint] of [
    [scale, () => shadow],
    [0, color],
  ] as const) {
    rows.forEach((bits, r) => {
      for (let c = 0; c < 5; c++) if ((bits >> (4 - c)) & 1) p.rect(x + c * scale + off, y + r * scale + off, scale, scale, paint(r));
    });
  }
}

/** Draws `text` in 8x8 character cells (scaled), glyphs inset one scaled pixel from the left of each cell. */
function drawText(p: Pixels, text: string, x: number, y: number, scale: number, color: (row: number) => RGBA): void {
  [...text].forEach((ch, i) => {
    drawGlyph(p, ch, x + (i * 8 + 1) * scale, y, scale, color, TEXT_SHADOW);
  });
}

/** 128x24 atlas of 8x8 cells, 16 per row, one per `FONT_CHARSET` character; white with a dark shadow. */
export function fontAtlas(): ImageData8 {
  const p = new Pixels(128, 24);
  [...FONT_CHARSET].forEach((ch, i) => {
    drawGlyph(p, ch, (i % 16) * 8 + 1, Math.floor(i / 16) * 8, 1, () => WHITE, TEXT_SHADOW);
  });
  return p;
}

/**
 * 96x64 atlas of 96x16 cells: 0 "CLEAR!" (double size, gold, fills the
 * cell), 1 "PRESS ENTER", 2 "GEMS", 3 "COINS" (single size, white, from the
 * cell's top-left corner).
 */
export function bannerAtlas(): ImageData8 {
  const p = new Pixels(96, 64);
  const gold = (row: number): RGBA => (row < 4 ? [255, 232, 120, 255] : [255, 176, 32, 255]);
  [...'CLEAR!'].forEach((ch, i) => {
    drawGlyph(p, ch, i * 16 + 2, 0, 2, gold, [64, 32, 16, 255]);
  });
  drawText(p, 'PRESS ENTER', -1, 16, 1, () => WHITE);
  drawText(p, 'GEMS', -1, 32, 1, () => WHITE);
  drawText(p, 'COINS', -1, 48, 1, () => WHITE);
  return p;
}

/**
 * 128x16 atlas of 16x16 cells for particles, all white so that a tint gives them their colour: 0 soft dot, 1 square, 2 star, 3 smoke, 4 drop,
 * 5 leaf, 6 flake, 7 ring.
 */
export function particlesAtlas(): ImageData8 {
  const p = new Pixels(128, 16);
  const smooth = (v: number): number => {
    const t = Math.min(1, Math.max(0, v));
    return t * t * (3 - 2 * t);
  };
  // How much there is of each picture at a place, -1 to 1 in both directions.
  const shapes: ((x: number, y: number) => number)[] = [
    (x, y) => smooth(1 - Math.hypot(x, y)),
    (x, y) => (Math.max(Math.abs(x), Math.abs(y)) < 0.5 ? 1 : 0),
    (x, y) => smooth(1.4 * (1 - 5 * Math.abs(x * y) - 0.9 * Math.hypot(x, y))),
    (x, y) =>
      0.75 *
      Math.max(
        ...[
          [-0.3, 0.2],
          [0.35, 0.15],
          [0, -0.3],
        ].map(([cx, cy]) => smooth(1.5 * (1 - Math.hypot(x - cx!, y - cy!) / 0.65))),
      ),
    (x, y) => (Math.abs(x) < 0.13 && Math.abs(y) < 0.8 ? 1 - 0.5 * Math.max(0, -y) : 0),
    (x, y) => (Math.hypot(x * 1.9 - y * 0.5, y) < 0.75 ? (Math.abs(x - y * 0.25) < 0.07 ? 0.6 : 1) : 0),
    (x, y) => (Math.hypot(x, y) < 0.8 && [0, 1, 2].some((i) => Math.abs(x * Math.sin((i * Math.PI) / 3) - y * Math.cos((i * Math.PI) / 3)) < 0.1) ? 1 : 0),
    (x, y) => smooth(1 - Math.abs(Math.hypot(x, y) - 0.7) / 0.25),
  ];
  shapes.forEach((shape, i) => {
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) p.set(i * 16 + x, y, [255, 255, 255, Math.round(255 * shape((x - 7.5) / 8, (y - 7.5) / 8))]);
    }
  });
  return p;
}
