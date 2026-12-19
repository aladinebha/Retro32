/**
 * Procedurally generated placeholder art for the Phase 1 demo. Everything is
 * drawn in code so the repository ships no third-party assets.
 */
import type { ImageData8 } from '@retro32/renderer';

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
