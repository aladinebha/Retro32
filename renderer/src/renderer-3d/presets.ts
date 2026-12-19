/**
 * 3D style presets. Each resolves to explicit, serialisable parameters; the
 * project schema (`protocol/project-schema`) accepts either a preset name or
 * these fields.
 */
export interface Style3DParams {
  internalWidth: number;
  internalHeight: number;
  /** Vertex snap grid in internal pixels; 0 = off. */
  vertexSnap: number;
  /** 0 = perspective-correct, 1 = fully affine. */
  affine: number;
  /** Bits per channel after quantisation; 0 = off. */
  colorBits: number;
  dither: 'none' | 'bayer4';
  ditherStrength: number;
  textureFilter: 'nearest';
  lighting: 'vertex' | 'unlit';
  fog: boolean;
  antialias: false;
}

export type Style3DPresetName = 'authentic-3d-retro' | 'clean-3d-retro' | 'enhanced-3d-retro';

export const STYLE_3D_PRESETS: Readonly<Record<Style3DPresetName, Readonly<Style3DParams>>> = {
  'authentic-3d-retro': {
    internalWidth: 320,
    internalHeight: 240,
    vertexSnap: 1,
    affine: 1,
    colorBits: 5,
    dither: 'bayer4',
    ditherStrength: 1,
    textureFilter: 'nearest',
    lighting: 'vertex',
    fog: true,
    antialias: false,
  },
  'clean-3d-retro': {
    internalWidth: 320,
    internalHeight: 240,
    vertexSnap: 0,
    affine: 0,
    colorBits: 5,
    dither: 'bayer4',
    ditherStrength: 0.5,
    textureFilter: 'nearest',
    lighting: 'vertex',
    fog: true,
    antialias: false,
  },
  'enhanced-3d-retro': {
    internalWidth: 640,
    internalHeight: 480,
    vertexSnap: 0,
    affine: 0,
    colorBits: 0,
    dither: 'none',
    ditherStrength: 0,
    textureFilter: 'nearest',
    lighting: 'vertex',
    fog: true,
    antialias: false,
  },
};
