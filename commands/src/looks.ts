/**
 * What comes with the engine for how scenes look: its looks, and particles that are ready to use. The core has the looks too (`look.rs`), because
 * that is where they are read; what is said about them here is for whoever reads or changes one, and a test holds the two against each other.
 */
import type { JsonObject } from './json.ts';

/** Every part of a look, as it is when nobody says anything about it. The parts of old hardware come from `render3d` then. */
const PLAIN = {
  output: 'pixels',
  textures: 'sharp',
  antialias: false,
  lighting: 'vertex',
  shadows: 'off',
  shadowDistance: 30,
  fog: true,
  vertexSnap: 0,
  affine: 0,
  colorBits: 0,
  dither: 'none',
  ditherStrength: 1,
  palette: 'none',
  glow: 0,
  glowThreshold: 0.7,
  glowSize: 0.05,
  grain: 0,
  vignette: 0,
} as const satisfies JsonObject;

/** The colours of the Game Boy look, from the darkest to the brightest. */
export const GREENS = ['#102028', '#346454', '#88bc6c', '#e2f6ce'] as const;

/** What the presets change of it. */
const PARTS: Readonly<Record<string, JsonObject>> = {
  modern: { output: 'window', textures: 'smooth', antialias: true, lighting: 'pixel', shadows: 'soft' },
  ps1: { vertexSnap: 1, affine: 1, colorBits: 5, dither: 'bayer4' },
  'game-boy': { palette: { colors: [...GREENS], dither: 0.5 } },
};

/** All parts of a look that is laid over another one; `was` is that of the project, for a scene. */
export function partsOf(look: Readonly<Record<string, unknown>> | undefined, was: Readonly<Record<string, unknown>> = PLAIN): Record<string, unknown> {
  const { preset, ...own } = look ?? {};
  const base = typeof preset === 'string' ? { ...PLAIN, ...PARTS[preset] } : was;
  return { ...base, ...own };
}

export const LOOKS = [
  { id: 'modern', title: 'Modern', description: 'As fine as the window, smooth textures, light on every pixel and soft shadows.' },
  { id: 'ps1', title: 'PS1', description: 'Coarse pixels, textures that swim, corners that jump and few colours.' },
  { id: 'game-boy', title: 'Game Boy', description: 'Coarse pixels in four greens.' },
] as const;
export type LookId = (typeof LOOKS)[number]['id'];

/** The look with which empty projects begin. In a 2D game the pixels of pictures stay sharp, however large they are drawn. */
export const neutralLook = (kind: '2d' | '3d' | 'hybrid'): JsonObject => (kind === '2d' ? { preset: 'modern', textures: 'sharp' } : { preset: 'modern' });

export interface ParticlePreset {
  id: string;
  title: string;
  description: string;
  /** Fills the picture or the place around the camera, instead of coming from one point. */
  weather?: boolean;
  flat: JsonObject;
  solid: JsonObject;
}

/** Frames of `builtin:particles`. */
const [DOT, SQUARE, STAR, SMOKE, DROP, LEAF, FLAKE] = [0, 1, 2, 3, 4, 5, 6];

/** A picture as wide as the screen, or a box of 16 m around a point 8 m up; what falls begins above it. */
export const PARTICLE_PRESETS: readonly ParticlePreset[] = [
  {
    id: 'fire',
    title: 'Fire',
    description: 'Flames that rise and shine over what is behind them.',
    flat: { rate: 40, life: [0.4, 0.8], speed: [20, 45], area: [10, 2], size: [0.9, 0.2], color: '#ffb040d0', colorEnd: '#ff200000', blend: 'additive' },
    solid: {
      rate: 40,
      life: [0.5, 0.9],
      speed: [0.8, 1.4],
      area: [0.3, 0, 0.3],
      size: [0.5, 0.1],
      color: '#ffa030c0',
      colorEnd: '#ff200000',
      blend: 'additive',
    },
  },
  {
    id: 'smoke',
    title: 'Smoke',
    description: 'Grey clouds that rise, grow and vanish.',
    flat: { frame: SMOKE, rate: 6, life: [1.5, 2.5], speed: [10, 20], size: [0.5, 2], color: '#a0a0b0a0', colorEnd: '#a0a0b000', spin: [-40, 40] },
    solid: { frame: SMOKE, rate: 8, life: [2, 3], speed: [0.4, 0.7], size: [0.4, 1.4], color: '#a0a0b0a0', colorEnd: '#a0a0b000', spin: [-40, 40] },
  },
  {
    id: 'sparks',
    title: 'Sparks',
    description: 'A shower of bright points that fly off and fall. Good for a hit: rate 0, and entity.burst(20) in a script.',
    flat: {
      frame: SQUARE,
      rate: 30,
      life: [0.3, 0.7],
      speed: [40, 110],
      spread: 180,
      pull: [0, 200],
      size: [0.3, 0.1],
      color: '#ffe080ff',
      colorEnd: '#ff602000',
      blend: 'additive',
    },
    solid: {
      rate: 30,
      life: [0.3, 0.7],
      speed: [1.5, 4],
      spread: 180,
      pull: [0, -9.8, 0],
      size: [0.12, 0.03],
      color: '#ffe080ff',
      colorEnd: '#ff602000',
      blend: 'additive',
    },
  },
  {
    id: 'magic',
    title: 'Magic',
    description: 'Little stars that turn and float.',
    flat: {
      frame: STAR,
      rate: 12,
      life: [0.8, 1.6],
      speed: [4, 16],
      spread: 180,
      area: [24, 24],
      size: [0.7, 0],
      color: '#c0a0ffff',
      blend: 'additive',
      spin: [-90, 90],
    },
    solid: {
      frame: STAR,
      rate: 12,
      life: [0.8, 1.6],
      speed: [0.1, 0.5],
      spread: 180,
      area: [0.8, 0.8, 0.8],
      size: [0.3, 0],
      color: '#c0a0ffff',
      blend: 'additive',
      spin: [-90, 90],
    },
  },
  {
    id: 'dust',
    title: 'Dust',
    description: 'Fine specks that hang in the light.',
    weather: true,
    flat: {
      frame: DOT,
      rate: 6,
      life: [4, 7],
      speed: [1, 5],
      spread: 180,
      area: [320, 224],
      size: [0.2, 0.2],
      color: '#fff0c070',
      space: 'screen',
      warm: true,
    },
    solid: { frame: DOT, rate: 20, life: [4, 7], speed: [0.02, 0.1], spread: 180, area: [16, 6, 16], size: [0.05, 0.05], color: '#fff0c070', warm: true },
  },
  {
    id: 'snow',
    title: 'Snow',
    description: 'Flakes that fall slowly over the whole picture.',
    weather: true,
    flat: {
      frame: FLAKE,
      rate: 14,
      life: [7, 9],
      speed: [25, 45],
      direction: [0.2, 1],
      spread: 15,
      area: [400, 0],
      size: [0.5, 0.5],
      spin: [-60, 60],
      space: 'screen',
      warm: true,
    },
    solid: {
      rate: 100,
      life: [6, 8],
      speed: [0.9, 1.4],
      direction: [0.1, -1, 0],
      spread: 12,
      area: [16, 0, 16],
      size: [0.09, 0.09],
      color: '#ffffffd0',
      warm: true,
    },
  },
  {
    id: 'rain',
    title: 'Rain',
    description: 'Drops that fall fast over the whole picture.',
    weather: true,
    flat: {
      frame: DROP,
      rate: 90,
      life: [0.7, 0.9],
      speed: [330, 380],
      direction: [0, 1],
      spread: 0,
      area: [400, 0],
      size: [0.9, 0.9],
      color: '#a0c0ff90',
      space: 'screen',
      warm: true,
    },
    solid: {
      frame: DROP,
      rate: 350,
      life: [0.7, 0.9],
      speed: [10, 12],
      direction: [0, -1, 0],
      spread: 0,
      area: [16, 0, 16],
      size: [0.35, 0.35],
      color: '#a0c0ff90',
      warm: true,
    },
  },
  {
    id: 'leaves',
    title: 'Leaves',
    description: 'Leaves that sail down and turn.',
    weather: true,
    flat: {
      frame: LEAF,
      rate: 4,
      life: [7, 10],
      speed: [20, 40],
      direction: [-0.4, 1],
      spread: 25,
      area: [420, 0],
      color: '#d08030ff',
      spin: [-120, 120],
      space: 'screen',
      warm: true,
    },
    solid: {
      frame: LEAF,
      rate: 12,
      life: [6, 9],
      speed: [0.7, 1.2],
      direction: [-0.3, -1, 0],
      spread: 25,
      area: [16, 0, 16],
      size: [0.25, 0.25],
      color: '#d08030ff',
      spin: [-120, 120],
      warm: true,
    },
  },
];

export const particlePreset = (id: string): ParticlePreset | undefined => PARTICLE_PRESETS.find((p) => p.id === id);

/** The emitter of a preset, for a picture of `width` x `height` pixels in 2D. */
export function particlesOf(preset: ParticlePreset, atlas: string, flat: boolean, [width, height]: readonly [number, number] = [320, 224]): JsonObject {
  const made: JsonObject = { atlas, ...structuredClone(flat ? preset.flat : preset.solid) };
  if (flat && preset.weather) {
    const [w, h] = made.area as [number, number];
    const wider = width / 320;
    made.area = [Math.round(w * wider), Math.round((h * height) / 224)];
    made.rate = Math.min(1000, Math.round((made.rate as number) * wider));
    // What falls has to reach the ground of a higher picture.
    if (h === 0) made.life = (made.life as number[]).map((s) => Math.min(60, Math.round(((s * height) / 224) * 100) / 100));
  }
  return made;
}

/** Where a preset is put when nobody says where: weather over the picture, everything else in its middle. */
export function placeOf(preset: ParticlePreset, flat: boolean, [width, height]: readonly [number, number] = [320, 224]): number[] {
  if (!flat) return preset.weather ? [0, preset.id === 'dust' ? 3 : 8, 0] : [0, 0, 0];
  if (preset.weather && preset.id !== 'dust') return [Math.round(width / 2), -16];
  return [Math.round(width / 2), Math.round(height / 2)];
}
