/** The part of the effects that a host may leave out on a device that is too slow for them; what a game does stays the same. */
export interface Quality {
  /** Lines of a picture that is drawn at the size of the window, at most. A larger window shows it enlarged. */
  maxLines: number;
  /** The same for what lies over a 3D scene: letters are little work, and nothing looks as coarse as letters that are enlarged. */
  letterLines: number;
  shadows: boolean;
  glow: boolean;
  /** Smooth edges: several samples in each pixel, or, for less work and a little softer, smoothed `after` the scene was drawn. */
  antialias: boolean | 'after';
  /** Lines of the picture that a wet ground shows, at most. 0: it shows none and is only darker, and the scene is not drawn a second time for it. */
  mirrorLines: number;
  /** How often the sun is looked for between here and there, for its rays between shadows where a scene has light in its air; 0 leaves them out. */
  rays: number;
  /** Darker corners, and shade where things touch, on surfaces that have depth. */
  contact: boolean;
  /** Steps of the ray that looks whether something stands between a place and a lamp; 0 lets lamps shine through everything. Needs `contact`. */
  lampRays: number;
  /** How many times finer the picture is that the sun takes. */
  finer: number;
  /** Lamps that shine at once, at most. */
  lamps: number;
  /** The fine pictures that are laid over textures, for whoever comes close. */
  detail: boolean;
  /** Fine things are drawn only from so many times as far as the game says, 0.1 to 1. The core does this, not the renderer: the host has to tell it. */
  near: number;
}

/** `low` is for a computer whose graphics are a part of its processor, `light` for phones, `full` for most computers, and `top` for one with a graphics card of its own. */
export const QUALITY = {
  low: {
    maxLines: 600,
    letterLines: 1080,
    shadows: true,
    glow: true,
    antialias: 'after',
    mirrorLines: 0,
    rays: 0,
    contact: false,
    lampRays: 0,
    finer: 1,
    lamps: 6,
    detail: false,
    near: 0.4,
  },
  light: {
    maxLines: 1080,
    letterLines: 1440,
    shadows: true,
    glow: true,
    antialias: true,
    mirrorLines: 360,
    rays: 0,
    contact: false,
    lampRays: 0,
    finer: 1,
    lamps: 8,
    detail: true,
    near: 1,
  },
  full: {
    maxLines: 1440,
    letterLines: 2160,
    shadows: true,
    glow: true,
    antialias: true,
    mirrorLines: 540,
    rays: 8,
    contact: true,
    lampRays: 10,
    finer: 1,
    lamps: 16,
    detail: true,
    near: 1,
  },
  top: {
    maxLines: 2160,
    letterLines: 2160,
    shadows: true,
    glow: true,
    antialias: true,
    mirrorLines: 1080,
    rays: 16,
    contact: true,
    lampRays: 18,
    finer: 2,
    lamps: 16,
    detail: true,
    near: 1,
  },
} as const satisfies Record<string, Quality>;
