/**
 * Pictures for a story whose art is not drawn yet: a person for a character and a place for a background. They are painted from the
 * names, so `mia` looks the same everywhere, `ben` looks different, and `beach` has a sea. They stand in until there is something better.
 */
import type { ImageData8 } from '@retro32/runtime';
import { type Colour, chance, colour, mix, Paint } from './paint.ts';

export interface PlainSheet {
  picture: ImageData8;
  grid: { cell: [number, number]; columns: number; frames: number };
  clips: Record<string, { frames: number[]; fps: number }>;
}

const INK = colour('#241f33');
const WHITE = colour('#ffffff');
const WATER = colour('#8fd3ff');
const SKINS = ['#fbd3b2', '#f3bd94', '#dc9f72', '#b57747', '#8a5533'].map(colour);
const HAIR = ['#3a2a30', '#6b3b2e', '#a8623a', '#e0b45c', '#8e3b46', '#4a4e78', '#b9b4c2'].map(colour);
const EYES = ['#3b6fb0', '#3f7f52', '#7a4a2a', '#5a4a8a'].map(colour);

/** What a face is made of. */
interface Look {
  eyes?: 'open' | 'smiling' | 'closed' | 'narrow' | 'wide';
  brows?: 'sad' | 'angry' | 'raised';
  mouth?: 'smile' | 'grin' | 'frown' | 'flat' | 'round';
  extra?: 'blush' | 'tear' | 'sweat';
}
const LOOKS: readonly [RegExp, Look][] = [
  [/laugh|joy|cheer|excite/, { eyes: 'smiling', brows: 'raised', mouth: 'grin', extra: 'blush' }],
  [/unhappy|sad|sorry|cry|hurt|lonely|tear/, { brows: 'sad', mouth: 'frown', extra: 'tear' }],
  [/happy|smil|glad|proud|kind/, { eyes: 'smiling', mouth: 'smile', extra: 'blush' }],
  [/angr|mad|furious|annoy|grump|determin/, { eyes: 'narrow', brows: 'angry', mouth: 'frown' }],
  [/surpris|shock|amaz|wow|scare|afraid|fear/, { eyes: 'wide', brows: 'raised', mouth: 'round' }],
  [/worr|nervous|anxious|embarrass|awkward/, { brows: 'sad', mouth: 'flat', extra: 'sweat' }],
  [/shy|blush|love|flirt/, { brows: 'raised', mouth: 'smile', extra: 'blush' }],
  [/sleep|tired|closed|calm|think|wonder/, { eyes: 'closed', mouth: 'flat' }],
  [/smirk|sly|cool|confident|serious/, { eyes: 'narrow', mouth: 'smile' }],
];
const lookOf = (face: string): Look => LOOKS.find(([words]) => words.test(face))?.[1] ?? {};

/** Frames next to each other and in rows, on a picture that every device can hold. */
function sheetFor(width: number, height: number, frames: number): { picture: ImageData8; grid: PlainSheet['grid']; at(i: number): Paint } {
  const columns = Math.max(1, Math.min(frames, Math.floor(1024 / width)));
  const picture: ImageData8 = { width: columns * width, height: Math.ceil(frames / columns) * height, data: new Uint8Array(0) };
  picture.data = new Uint8Array(picture.width * picture.height * 4);
  return {
    picture,
    grid: { cell: [width, height], columns, frames },
    at: (i) => new Paint(picture, (i % columns) * width, Math.floor(i / columns) * height, width, height),
  };
}

/** A person from the waist up, `height` pixels tall, with the usual face and `faces`, each of them with a mouth that is shut and one that talks. */
export function drawPerson(name: string, o: { height: number; color?: string | undefined; faces?: readonly string[] }): PlainSheet {
  const height = Math.max(32, Math.round(o.height));
  const width = Math.round((height * 0.75) / 2) * 2;
  const names = [...new Set(['normal', ...(o.faces ?? [])])];
  const { picture, grid, at } = sheetFor(width, height, names.length * 2);
  const clips: PlainSheet['clips'] = {};
  for (const [i, face] of names.entries()) {
    paintPerson(at(i * 2), name, o.color, lookOf(face), false);
    paintPerson(at(i * 2 + 1), name, o.color, lookOf(face), true);
    clips[face] = { frames: [i * 2], fps: 8 };
    if (!face.endsWith('-talk') && face.length <= 58) clips[`${face}-talk`] = { frames: [i * 2 + 1, i * 2], fps: 8 };
  }
  return { picture, grid, clips };
}

function paintPerson(p: Paint, name: string, color: string | undefined, look: Look, talks: boolean): void {
  // Everything is measured in 64ths of the height, from the middle.
  const s = p.height / 64;
  const mid = p.width / 2;
  const any = chance(name);
  const pick = <T>(list: readonly T[]): T => list[Math.floor(any() * list.length)] as T;
  const oval = (x: number, y: number, rx: number, ry: number, c: Colour, half?: 'upper' | 'lower') => p.oval(mid + x * s, y * s, rx * s, ry * s, c, half);
  const box = (x: number, y: number, w: number, h: number, c: Colour) => p.box(mid + x * s, y * s, w * s, h * s, c);
  const shape = (points: number[], c: Colour) =>
    p.shape(
      points.map((v, i) => (i % 2 === 0 ? mid : 0) + v * s),
      c,
    );
  const both = (paint: (side: 1 | -1) => void): void => {
    paint(-1);
    paint(1);
  };

  const skin = pick(SKINS);
  const hair = pick(HAIR);
  const eye = pick(EYES);
  const style = pick(['long', 'short', 'bun', 'tails', 'spikes', 'bob'] as const);
  const collar = pick(['round', 'shirt', 'scarf', 'stripes'] as const);
  const cloth = mix(color === undefined ? pick(['#4c6fb0', '#a8505a', '#4d8a63', '#8a63a8'].map(colour)) : colour(color), INK, 0.22);
  const [shade, deep, light] = [mix(skin, colour('#a8404a'), 0.28), mix(hair, INK, 0.45), mix(hair, WHITE, 0.22)];

  // The hair behind the head.
  if (style === 'long' || style === 'bob') {
    const [reach, end] = style === 'long' ? [18, 47] : [17.5, 37];
    oval(0, 25, reach, 19, deep, 'upper');
    box(-reach, 25, 2 * reach, end - 25, deep);
    oval(0, end, reach, 4, deep, 'lower');
  } else if (style !== 'short') oval(0, 23, 15.5, 17, deep);
  if (style === 'bun') oval(0, 5, 7, 5.5, deep);
  if (style === 'tails') both((d) => oval(d * 17, 31, 5, 13, deep));

  // The body, with its sides in the shade.
  const chest = (reach: number, c: Colour) => oval(0, 64, reach, 18, c, 'upper');
  chest(21, mix(cloth, INK, 0.3));
  chest(17, cloth);
  if (collar === 'stripes') for (let y = 52; y < 64; y += 5) shape([-16, y + 1, 16, y + 1, 17, y + 3, -17, y + 3], mix(cloth, WHITE, 0.45));
  box(-4, 38, 8, 9, shade);
  if (collar === 'round' || collar === 'stripes') oval(0, 46, 6, 3, shade, 'lower');
  if (collar === 'shirt') {
    shape([-7, 45, 0, 56, 7, 45], shade);
    both((d) => shape([d * 4, 44, d * 9, 46, d * 5, 53, 0, 53], mix(cloth, WHITE, 0.6)));
  }
  if (collar === 'scarf') {
    oval(0, 47, 10, 4, mix(cloth, WHITE, 0.55));
    box(3, 48, 5, 12, mix(cloth, WHITE, 0.45));
  }

  // The head.
  both((d) => oval(d * 13, 28, 2.5, 3.5, shade));
  oval(0, 27, 13, 15, skin);
  oval(0, 38, 6, 3.6, skin);

  // The face.
  const eyes = look.eyes ?? 'open';
  both((d) => {
    const x = d * 5.5;
    if (eyes === 'open' || eyes === 'wide') {
      const h = eyes === 'wide' ? 4 : 3.2;
      oval(x, 27, 2.6, h, WHITE);
      oval(x, 27.4, 1.9, h - 0.6, eye);
      oval(x, 27.6, 1, h - 1.6, INK);
      box(x - 1.6, 25, 1.1, 1.3, WHITE);
      box(x - 2.6, 26.4 - h, 5.2, 0.9, INK);
    } else if (eyes === 'narrow') {
      box(x - 2.4, 26.5, 4.8, 2, WHITE);
      box(x - 1, 26.5, 2.2, 2, eye);
      box(x - 2.8, 25.6, 5.6, 1, INK);
    } else if (eyes === 'smiling') {
      box(x - 2.6, 27, 1, 1, INK);
      box(x - 1.8, 26, 3.6, 1, INK);
      box(x + 1.6, 27, 1, 1, INK);
    } else {
      box(x - 2.6, 26.6, 1, 1, INK);
      box(x - 1.8, 27.4, 3.6, 1, INK);
      box(x + 1.6, 26.6, 1, 1, INK);
    }
    // The end of the brow that is next to the nose goes up or down.
    const lift = look.brows === 'sad' ? -1.4 : look.brows === 'angry' ? 1.6 : 0;
    const y = look.brows === 'raised' ? 18.8 : 20.6;
    shape([d * 2.6, y + lift, d * 8.4, y, d * 8.4, y + 1.1, d * 2.6, y + 1.1 + lift], deep);
    if (look.extra === 'blush') oval(d * 8.5, 31.6, 2.6, 1.3, mix(skin, colour('#f2607a'), 0.45));
  });
  if (look.extra === 'tear') {
    box(-6.4, 30.6, 1.4, 4.4, WATER);
    oval(-5.7, 35, 1.3, 1.6, WATER);
  }
  if (look.extra === 'sweat') oval(10.4, 21.5, 1.3, 2, WATER);
  box(-0.6, 31, 1.4, 1, shade);
  const lips = colour('#9c3444');
  if (talks) {
    oval(0, 35.6, look.mouth === 'round' ? 2.4 : 3.4, look.mouth === 'grin' ? 3 : 2.4, lips);
    oval(0, 37, 1.8, 0.9, colour('#e8808a'));
  } else if (look.mouth === 'round') oval(0, 35.4, 1.7, 2.1, lips);
  else if (look.mouth === 'grin') {
    oval(0, 34, 4.6, 3.4, lips, 'lower');
    box(-3.6, 34, 7.2, 1, WHITE);
  } else {
    box(-2.6, 35.2, 5.2, 0.9, lips);
    const corner = look.mouth === 'smile' ? -0.9 : look.mouth === 'frown' ? 0.9 : undefined;
    if (corner !== undefined) both((d) => box(d * 3.1 - 0.5, 35.2 + corner, 1, 0.9, lips));
  }

  // The hair in front, with some light on it.
  if (style === 'spikes') {
    oval(0, 17, 14.5, 10, hair, 'upper');
    for (const x of [-12, -6.5, -1, 5, 11]) shape([x - 5, 14, x * 1.45, 3.5 + Math.abs(x) * 0.35, x + 5, 14], hair);
    for (const x of [-11, -5, 1, 7]) shape([x, 15, x + 6, 15, x + 2, 22], hair);
    box(-14.5, 16, 29, 2, hair);
  } else {
    oval(0, 18.5, 14.5, 12, hair, 'upper');
    const parted = any() < 0.5 ? -5 : 5;
    shape([-14.5, 17, parted, 13, 14.5, 17, 14.5, 21, parted + 4, 17.5, parted - 4, 17.5, -14.5, 21], hair);
    both((d) => box(d * 13 - 1.6, 17, 3.2, style === 'short' ? 7 : 13, hair));
    if (style === 'long' || style === 'bob') both((d) => oval(d * 14.5, 34, 3, style === 'long' ? 13 : 6, hair));
    if (style === 'tails')
      both((d) => {
        oval(d * 17, 30, 3.4, 10, hair);
        box(d * 15 - 1.5, 20, 3, 2.6, mix(cloth, WHITE, 0.5));
      });
    if (style === 'bun') oval(0, 5, 5.4, 4.2, hair);
    shape([-9, 12, -4, 8.6, 4, 8.6, -3, 10.6, -8, 14], light);
  }
  p.edge(INK);
}

type Place = 'land' | 'forest' | 'mountains' | 'water' | 'town' | 'room';
const PLACES: readonly [RegExp, Place][] = [
  [/room|kitchen|cafe|shop|school|office|library|house|home|tavern|museum|cabin|castle|attic|cellar|inside|\b(hall|bar|inn|lab|bed|hut)\b/, 'room'],
  [/street|town|city|village|market|square|station|roof|alley|\broad\b/, 'town'],
  [/beach|lake|river|harbo|island|ocean|coast|ship|boat|\b(sea|seaside|port|bay|pier)\b/, 'water'],
  [/forest|woods|jungle|swamp|\bwood\b/, 'forest'],
  [/mountain|cliff|peak|valley|volcano|canyon/, 'mountains'],
];

interface Light {
  sky: readonly [Colour, Colour];
  /** What lies over everything, and how much of it. */
  over: Colour;
  part: number;
  round?: 'sun' | 'moon';
  falls?: 'rain' | 'snow';
  lamps?: boolean;
}
const DAY: Light = { sky: [colour('#6db9ec'), colour('#d5f0f7')], over: WHITE, part: 0, round: 'sun' };
const LIGHTS: readonly [RegExp, Light][] = [
  [/night|midnight|dark/, { sky: [colour('#12142f'), colour('#3b3f78')], over: colour('#15183f'), part: 0.58, round: 'moon', lamps: true }],
  [/evening|dusk|sunset|dawn|morning/, { sky: [colour('#5c4a8c'), colour('#ffb07a')], over: colour('#c4568a'), part: 0.22, round: 'sun', lamps: true }],
  [/rain|storm/, { sky: [colour('#5b6b80'), colour('#a3b1bd')], over: colour('#46556e'), part: 0.32, falls: 'rain', lamps: true }],
  [/snow|winter/, { sky: [colour('#93a7c4'), colour('#e3ecf4')], over: colour('#eef4fb'), part: 0.5, falls: 'snow' }],
  [/fog|mist|cloud/, { sky: [colour('#a9b7c2'), colour('#dfe6ea')], over: colour('#c3ced6'), part: 0.4 }],
];
const lightOf = (word: string): Light | undefined => LIGHTS.find(([words]) => words.test(word))?.[1];

/** A place, as large as the picture of the game: first as its name says, then once for each of `clips` (`night`, `rain` …). */
export function drawPlace(name: string, o: { width: number; height: number; clips?: readonly string[] }): PlainSheet {
  const names = [...new Set(o.clips ?? [])];
  const { picture, grid, at } = sheetFor(o.width, o.height, names.length + 1);
  const kind = PLACES.find(([words]) => words.test(name))?.[1] ?? 'land';
  const usual = lightOf(name) ?? DAY;
  const clips: PlainSheet['clips'] = {};
  paintPlace(at(0), name, kind, usual);
  for (const [i, clip] of names.entries()) {
    paintPlace(at(i + 1), name, kind, lightOf(clip) ?? usual);
    clips[clip] = { frames: [i + 1], fps: 8 };
  }
  return { picture, grid, clips };
}

function paintPlace(p: Paint, name: string, kind: Place, light: Light): void {
  const { width: w, height: h } = p;
  const any = chance(name);
  const lit = (c: string | Colour, far = 0): Colour => mix(mix(typeof c === 'string' ? colour(c) : c, light.sky[1], far), light.over, light.part);
  const horizon = Math.round(h * (kind === 'water' ? 0.5 : 0.6));

  const sky = (on: Paint): void => {
    // What is in the sky differs with the light, and must not move the houses under it.
    const up = chance(`the sky of ${name}`);
    const { width, height } = on;
    on.bands(0, 0, width, height, light.sky[0], light.sky[1], 7);
    const [cx, cy, r] = [width * (0.62 + 0.25 * up()), height * 0.3, Math.max(3, Math.min(width, height) * 0.1)];
    if (light.round === 'moon') {
      for (let i = 0; i < (width * height) / 900; i++) on.dot(Math.floor(up() * width), Math.floor(up() * height * 0.7), WHITE);
      on.oval(cx, cy, r * 1.35, r * 1.35, mix(light.sky[0], light.sky[1], 0.5)).oval(cx, cy, r, r, colour('#f3f1dc'));
      on.oval(cx - r * 0.3, cy - r * 0.2, r * 0.22, r * 0.2, colour('#d9d5b8')).oval(cx + r * 0.35, cy + r * 0.3, r * 0.3, r * 0.26, colour('#d9d5b8'));
      return;
    }
    if (light.round === 'sun') on.oval(cx, cy, r * 1.35, r * 1.35, mix(light.sky[0], colour('#fff2b8'), 0.45)).oval(cx, cy, r, r, colour('#fff2b8'));
    const cloud = mix(light.sky[1], WHITE, light.falls ? 0.1 : 0.7);
    for (let i = 0; i < 3; i++) {
      const [x, y, size] = [width * up(), height * (0.15 + 0.4 * up()), Math.max(4, width * (0.05 + 0.04 * up()))];
      for (const [dx, part] of [
        [-0.9, 0.6],
        [0, 1],
        [0.9, 0.7],
      ] as const)
        on.oval(x + dx * size, y, size * part, size * part * 0.55, cloud, 'upper');
    }
  };
  /** Hills from one side to the other; their tops go up and down around `y`. */
  const hills = (y: number, tall: number, c: Colour, waves: number): void => {
    const [a, b] = [any() * 6.3, any() * 6.3];
    for (let x = 0; x < w; x++) {
      const top = y - tall * (0.6 * Math.sin(a + (x / w) * waves * 6.3) + 0.4 * Math.sin(b + (x / w) * waves * 14));
      p.box(x, top, 1, h - top, c);
    }
  };
  const tree = (x: number, foot: number, size: number, far: number): void => {
    const [leaf, trunk] = [lit(any() < 0.5 ? '#3f8a4c' : '#4f9a4a', far), lit('#6b4632', far)];
    p.box(x - size * 0.07, foot - size * 0.45, size * 0.14, size * 0.45, trunk);
    if (kind === 'mountains' || any() < 0.35) {
      for (const k of [0, 1, 2])
        p.shape(
          [
            x - size * (0.3 - k * 0.06),
            foot - size * (0.25 + k * 0.22),
            x,
            foot - size * (0.62 + k * 0.2),
            x + size * (0.3 - k * 0.06),
            foot - size * (0.25 + k * 0.22),
          ],
          leaf,
        );
    } else {
      p.oval(x, foot - size * 0.62, size * 0.32, size * 0.36, mix(leaf, INK, 0.22));
      p.oval(x - size * 0.05, foot - size * 0.67, size * 0.27, size * 0.29, leaf);
      p.oval(x - size * 0.1, foot - size * 0.76, size * 0.12, size * 0.1, mix(leaf, WHITE, 0.18));
    }
  };
  const house = (x: number, foot: number, width: number, height: number, far: number): void => {
    const wall = lit((['#d9b48a', '#c98f78', '#b8b0a0', '#a8b8a0', '#d8cba8'] as const)[Math.floor(any() * 5)] as string, far);
    const roof = lit((['#8a3f3a', '#5a4a6a', '#6a5040'] as const)[Math.floor(any() * 3)] as string, far);
    p.box(x, foot - height, width, height, wall);
    p.box(x + width * 0.8, foot - height, width * 0.2, height, mix(wall, INK, 0.12));
    p.shape(
      [x - width * 0.08, foot - height, x + width * 0.2, foot - height * 1.28, x + width * 0.8, foot - height * 1.28, x + width * 1.08, foot - height],
      roof,
    );
    const pane = Math.max(2, Math.round(width * 0.16));
    for (let row = 0; row < Math.max(1, Math.floor(height / (pane * 3))); row++)
      for (const part of [0.14, 0.42, 0.7]) {
        const on = any() < 0.6 && light.lamps;
        p.box(x + width * part, foot - height + pane * (0.8 + row * 2.6), pane, pane * 1.3, on ? colour('#ffd978') : lit('#5f7f98', far));
      }
    p.box(x + width * 0.4, foot - pane * 2, pane * 1.3, pane * 2, lit('#5a3a2c', far));
  };

  if (kind === 'room') {
    const wall = lit((['#c9b08c', '#a9b8a4', '#b7a3bd', '#c79f92', '#a6b6c9'] as const)[Math.floor(any() * 5)] as string);
    const floor = Math.round(h * 0.7);
    p.box(0, 0, w, floor, wall);
    for (let x = 0; x < w; x += Math.max(8, Math.round(w / 20))) p.box(x, 0, Math.max(1, w / 160), floor, mix(wall, WHITE, 0.12));
    p.box(0, floor - h * 0.05, w, h * 0.05, mix(wall, INK, 0.35)).box(0, floor - h * 0.05, w, 1, mix(wall, WHITE, 0.3));
    const wood = lit('#8f6242');
    p.bands(0, floor, w, h - floor, mix(wood, INK, 0.28), wood, 4);
    for (let i = -8; i <= 8; i++)
      p.shape([w / 2 + i * w * 0.07, floor, w / 2 + i * w * 0.07 + 1, floor, w / 2 + i * w * 0.2 + 2, h, w / 2 + i * w * 0.2, h], mix(wood, INK, 0.4));
    // A window with the sky in it, curtains, and on the other side a shelf or a picture.
    const left = any() < 0.5;
    const [ww, wh] = [Math.round(w * 0.26), Math.round(h * 0.34)];
    const [wx, wy] = [Math.round(w * (left ? 0.1 : 0.64)), Math.round(h * 0.13)];
    const frame = lit('#f1e6d2');
    p.box(wx - 4, wy - 4, ww + 8, wh + 8, mix(frame, INK, 0.3)).box(wx - 3, wy - 3, ww + 6, wh + 6, frame);
    sky(p.part(wx, wy, ww, wh));
    p.box(wx + ww / 2 - 1, wy, 3, wh, frame).box(wx, wy + wh / 2 - 1, ww, 3, frame);
    const cloth = lit((['#a8505a', '#4c6fb0', '#4d8a63', '#8a63a8'] as const)[Math.floor(any() * 4)] as string);
    for (const x of [wx - ww * 0.16, wx + ww * 0.96]) p.box(x, wy - 8, ww * 0.2, wh + 20, cloth).box(x + ww * 0.05, wy - 8, 2, wh + 20, mix(cloth, INK, 0.25));
    p.box(wx - ww * 0.2, wy - 10, ww * 1.4, 4, lit('#5a3a2c'));
    const sx = w * (left ? 0.56 : 0.1);
    if (any() < 0.6) {
      const plank = lit('#7a5238');
      for (let row = 0; row < 3; row++) {
        const y = h * (0.24 + row * 0.15);
        for (let x = sx + 2; x < sx + w * 0.3 - 6; ) {
          const [bw, bh] = [3 + Math.floor(any() * 4) * (w / 320), h * (0.07 + 0.04 * any())];
          if (any() < 0.85) p.box(x, y - bh, bw, bh, lit((['#a8505a', '#4c6fb0', '#c9a24c', '#4d8a63', '#d8cba8'] as const)[Math.floor(any() * 5)] as string));
          x += bw + 1;
        }
        p.box(sx, y, w * 0.3, Math.max(3, h * 0.018), plank).box(sx, y, w * 0.3, 1, mix(plank, WHITE, 0.25));
      }
    } else {
      p.box(sx, h * 0.18, w * 0.24, h * 0.26, lit('#6a4a34')).box(sx + 4, h * 0.18 + 4, w * 0.24 - 8, h * 0.26 - 8, lit('#e8dcc0'));
      p.oval(sx + w * 0.12, h * 0.31, w * 0.06, h * 0.07, cloth);
    }
    return;
  }

  sky(p.part(0, 0, w, Math.round(horizon + h * 0.1)));
  if (kind === 'mountains' || (kind === 'land' && any() < 0.5))
    for (let i = 0; i < 5; i++) {
      const [x, size] = [w * (i / 4 + 0.12 * (any() - 0.5)), h * (0.24 + 0.22 * any()) * (kind === 'mountains' ? 1.25 : 0.8)];
      const rock = lit('#7d86a0', 0.35);
      p.shape([x - size * 1.05, horizon + 4, x, horizon - size, x + size * 1.05, horizon + 4], rock);
      p.shape([x, horizon - size, x + size * 1.05, horizon + 4, x + size * 0.15, horizon + 4], mix(rock, INK, 0.16));
      p.shape(
        [
          x - size * 0.24,
          horizon - size * 0.76,
          x,
          horizon - size,
          x + size * 0.24,
          horizon - size * 0.76,
          x + size * 0.08,
          horizon - size * 0.82,
          x - size * 0.06,
          horizon - size * 0.72,
        ],
        lit('#f2f6fa'),
      );
    }
  if (kind === 'water') {
    const sea = lit('#2f7fb0');
    hills(horizon - h * 0.02, h * 0.03, lit('#5f8f86', 0.5), 1);
    p.bands(0, horizon, w, h - horizon, mix(sea, light.sky[1], 0.45), sea, 6);
    for (let i = 0; i < 40; i++) {
      const y = horizon + 3 + any() ** 1.5 * (h - horizon - 6);
      p.box(any() * w, y, (w / 40) * (0.5 + (2 * (y - horizon)) / (h - horizon)), 1, mix(sea, WHITE, 0.4));
    }
    const sand = lit('#ecd3a0');
    for (let x = 0; x < w; x++) {
      const top = h * 0.84 + h * 0.03 * Math.sin((x / w) * 9 + any() * 0.05);
      p.box(x, top - 3, 1, 3, lit('#f4fbff')).box(x, top, 1, h - top, sand);
    }
  } else {
    hills(horizon - h * 0.05, h * 0.05, lit('#7fb58a', 0.45), 1);
    if (kind === 'forest') for (let i = 0; i < 14; i++) tree((w * (i + any())) / 14, horizon + h * 0.04, h * (0.3 + 0.12 * any()), 0.35);
    if (kind === 'town') for (let i = 0; i < 6; i++) house((w * (i + 0.3 * any())) / 6, horizon + h * 0.06, w * 0.15, h * (0.24 + 0.2 * any()), 0.4);
    hills(horizon + h * 0.05, h * 0.02, lit('#5fa866', 0.1), 0.7);
    if (kind === 'town') {
      for (const x of [0.02, 0.3, 0.72]) house(w * (x + 0.04 * any()), horizon + h * 0.18, w * 0.21, h * (0.3 + 0.12 * any()), 0);
      p.bands(0, horizon + h * 0.18, w, h, lit('#a89a88'), lit('#8a7c70'), 3);
      for (let i = 0; i < 60; i++) p.box(any() * w, horizon + h * (0.2 + 0.22 * any()), w / 40, 1, lit('#b9ac9a'));
    } else {
      const trees = kind === 'forest' ? 7 : 3;
      for (let i = 0; i < trees; i++)
        tree((w * (i + 0.15 + 0.7 * any())) / trees, horizon + h * (0.1 + 0.05 * any()), h * (kind === 'forest' ? 0.58 : 0.4) * (0.8 + 0.4 * any()), 0);
      const grass = lit('#4d9a55');
      hills(horizon + h * 0.16, h * 0.012, grass, 0.6);
      for (let i = 0; i < 90; i++) {
        const [x, y] = [Math.round(any() * w), Math.round(horizon + h * (0.2 + 0.22 * any()))];
        p.box(x, y, 1, 2, mix(grass, WHITE, 0.22)).box(x + 2, y + 1, 1, 2, mix(grass, INK, 0.2));
        const flower = (['#ffd95e', '#ffffff', '#f29aa0'] as const)[Math.floor(any() * 3)] as string;
        if (i % 9 === 0 && !light.falls) p.box(x + 5, y, 2, 2, lit(flower));
      }
    }
  }
  if (light.falls === 'rain') for (let i = 0; i < 120; i++) p.shape(slant(any() * w * 1.1, any() * h, h * 0.045), mix(light.sky[1], WHITE, 0.4));
  if (light.falls === 'snow') for (let i = 0; i < 130; i++) p.box(any() * w, any() * h, w / 200, w / 200, WHITE);
}

const slant = (x: number, y: number, length: number): number[] => [x, y, x + 1.2, y, x + 1.2 - length * 0.3, y + length, x - length * 0.3, y + length];
