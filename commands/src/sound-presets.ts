/**
 * Sounds and pieces of music that come with the engine: recipes that are copied into a project and are the project's own from then on. They are made
 * for this and belong to nobody else, so a game with them can be sold and changed.
 */
import { type Instrument, type SoundAsset, type SoundGroup, TONE_SOURCE, type Tone, type ToneLayer, TUNE_SOURCE, type Tune } from '@retro32/protocol/sound';

export interface SoundPreset {
  id: string;
  title: string;
  /** What it sounds like and what for. */
  description: string;
  group: SoundGroup;
  /** What the asset gets beside its recipe. */
  with?: Pick<SoundAsset, 'vary' | 'volume' | 'loop'>;
  tone?: Tone;
  tune?: Tune;
}

const effect = (id: string, title: string, description: string, layers: ToneLayer[], more: Partial<SoundPreset> & { bits?: number } = {}): SoundPreset => {
  const { bits, ...rest } = more;
  return { id, title, description, group: 'effects', tone: { layers, ...(bits === undefined ? {} : { bits }) }, ...rest };
};

const EFFECTS: readonly SoundPreset[] = [
  effect('coin', 'Coin', 'Two bright notes: something was found.', [
    { wave: 'square', from: 988, hold: 0.06, fall: 0.03, volume: 0.28 },
    { wave: 'square', from: 1319, at: 0.075, hold: 0.06, fall: 0.32, volume: 0.28 },
  ]),
  effect('jump', 'Jump', 'A quick slide upwards.', [{ wave: 'square', from: 210, to: 560, hold: 0.04, fall: 0.14, volume: 0.32, duty: 0.25, low: 5000 }], {
    with: { vary: 0.03 },
  }),
  effect(
    'land',
    'Landing',
    'A soft thud: feet or a box on the ground.',
    [
      { wave: 'sine', from: 130, to: 48, attack: 0.002, fall: 0.14, volume: 0.8 },
      { wave: 'noise', from: 5000, attack: 0.001, fall: 0.07, low: 900, volume: 0.45 },
    ],
    { with: { vary: 0.08 } },
  ),
  effect(
    'step',
    'Footstep',
    'One step on sand or earth.',
    [
      { wave: 'noise', from: 9000, attack: 0.004, fall: 0.075, low: 1900, lowTo: 700, volume: 0.5 },
      { wave: 'sine', from: 95, to: 60, attack: 0.002, fall: 0.05, volume: 0.4 },
    ],
    { with: { vary: 0.18, volume: 0.6 } },
  ),
  effect(
    'hit',
    'Hit',
    'A blow that lands: short and heavy.',
    [
      { wave: 'noise', from: 14000, attack: 0.001, fall: 0.11, low: 6500, lowTo: 500, volume: 0.75 },
      { wave: 'triangle', from: 210, to: 52, attack: 0.001, hold: 0.01, fall: 0.17, volume: 0.9 },
      { wave: 'square', from: 95, to: 40, attack: 0.001, fall: 0.06, low: 900, volume: 0.35 },
    ],
    { with: { vary: 0.1 } },
  ),
  effect(
    'slash',
    'Slash',
    'A blade through the air.',
    [
      { wave: 'noise', from: 16000, attack: 0.045, fall: 0.15, high: 900, low: 1800, lowTo: 9000, volume: 0.8 },
      { wave: 'noise', from: 7000, attack: 0.03, fall: 0.1, high: 300, low: 1400, volume: 0.35 },
    ],
    { with: { vary: 0.12 } },
  ),
  effect(
    'clash',
    'Clash',
    'Metal on metal: a blow that was stopped.',
    [
      { wave: 'noise', from: 16000, attack: 0.001, fall: 0.03, high: 2500, volume: 0.6 },
      { wave: 'sine', from: 1870, attack: 0.001, fall: 0.55, volume: 0.26 },
      { wave: 'sine', from: 2713, attack: 0.001, fall: 0.42, volume: 0.24 },
      { wave: 'sine', from: 3947, attack: 0.001, fall: 0.3, volume: 0.2 },
      { wave: 'sine', from: 5236, attack: 0.001, fall: 0.2, volume: 0.15 },
      { wave: 'square', from: 640, to: 590, attack: 0.001, fall: 0.05, volume: 0.2 },
    ],
    { with: { vary: 0.08 } },
  ),
  effect('hurt', 'Hurt', 'Somebody is hit and loses strength.', [
    { wave: 'saw', from: 380, to: 130, attack: 0.002, hold: 0.03, fall: 0.2, low: 2600, volume: 0.45 },
    { wave: 'noise', from: 6000, attack: 0.001, fall: 0.08, low: 2500, volume: 0.35 },
  ]),
  effect(
    'break',
    'Breaking',
    'A pot or a crate goes to pieces.',
    [
      { wave: 'noise', from: 15000, attack: 0.001, fall: 0.09, high: 700, volume: 0.7 },
      { wave: 'noise', from: 11000, at: 0.05, attack: 0.001, fall: 0.07, high: 1600, volume: 0.45 },
      { wave: 'noise', from: 13000, at: 0.12, attack: 0.001, fall: 0.09, high: 2300, volume: 0.35 },
      { wave: 'triangle', from: 300, to: 90, attack: 0.001, fall: 0.12, volume: 0.6 },
      { wave: 'sine', from: 1240, at: 0.07, attack: 0.001, fall: 0.07, volume: 0.16 },
      { wave: 'sine', from: 1710, at: 0.14, attack: 0.001, fall: 0.06, volume: 0.14 },
    ],
    { with: { vary: 0.12 } },
  ),
  effect('explosion', 'Explosion', 'A big bang that rolls away.', [
    { wave: 'noise', from: 12000, attack: 0.002, hold: 0.08, fall: 1.1, low: 5000, lowTo: 90, volume: 1 },
    { wave: 'sine', from: 110, to: 28, attack: 0.002, hold: 0.05, fall: 0.7, volume: 0.9 },
    { wave: 'noise', from: 1500, attack: 0.01, hold: 0.1, fall: 0.5, low: 400, volume: 0.5 },
  ]),
  effect(
    'shot',
    'Shot',
    'A toy laser, high to low.',
    [{ wave: 'square', from: 1500, to: 170, attack: 0.001, hold: 0.02, fall: 0.17, duty: 0.25, volume: 0.32 }],
    { with: { vary: 0.05 } },
  ),
  effect('magic', 'Magic', 'A spell or a secret: glittering notes that go up.', [
    { wave: 'triangle', from: 1175, attack: 0.004, fall: 0.3, volume: 0.25, vibrato: [7, 0.2] },
    { wave: 'triangle', from: 1480, at: 0.06, attack: 0.004, fall: 0.3, volume: 0.25, vibrato: [7, 0.2] },
    { wave: 'triangle', from: 1760, at: 0.12, attack: 0.004, fall: 0.35, volume: 0.25, vibrato: [7, 0.2] },
    { wave: 'triangle', from: 2349, at: 0.18, attack: 0.004, fall: 0.7, volume: 0.28, vibrato: [7, 0.25] },
    { wave: 'noise', from: 16000, attack: 0.1, fall: 0.5, high: 6000, volume: 0.07 },
  ]),
  effect('power-up', 'Power-up', 'Four notes up: the player got stronger.', [
    { wave: 'square', from: 523, hold: 0.05, fall: 0.03, volume: 0.27, duty: 0.25 },
    { wave: 'square', from: 659, at: 0.075, hold: 0.05, fall: 0.03, volume: 0.27, duty: 0.25 },
    { wave: 'square', from: 784, at: 0.15, hold: 0.05, fall: 0.03, volume: 0.27, duty: 0.25 },
    { wave: 'square', from: 1047, at: 0.225, hold: 0.1, fall: 0.3, volume: 0.3, duty: 0.25, vibrato: [8, 0.2] },
  ]),
  effect('lose', 'Lost', 'Three notes down: that went wrong.', [
    { wave: 'square', from: 392, hold: 0.1, fall: 0.04, volume: 0.3, low: 3000 },
    { wave: 'square', from: 330, at: 0.15, hold: 0.1, fall: 0.04, volume: 0.3, low: 3000 },
    { wave: 'square', from: 247, to: 220, at: 0.3, hold: 0.15, fall: 0.4, volume: 0.32, low: 2600 },
  ]),
  effect('door', 'Heavy door', 'Stone or wood that grinds open.', [
    { wave: 'noise', from: 900, attack: 0.08, hold: 0.45, fall: 0.25, low: 700, volume: 0.9 },
    { wave: 'saw', from: 58, to: 71, attack: 0.05, hold: 0.4, fall: 0.2, low: 420, vibrato: [13, 1.2], volume: 0.4 },
    { wave: 'sine', from: 105, to: 42, at: 0.68, attack: 0.002, fall: 0.22, volume: 0.9 },
    { wave: 'noise', from: 6000, at: 0.68, attack: 0.002, fall: 0.1, low: 1100, volume: 0.4 },
  ]),
  effect('splash', 'Splash', 'Something falls into water.', [
    { wave: 'noise', from: 12000, attack: 0.006, fall: 0.4, low: 5500, lowTo: 700, volume: 0.7 },
    { wave: 'sine', from: 420, to: 950, at: 0.07, attack: 0.004, fall: 0.07, volume: 0.3 },
    { wave: 'sine', from: 520, to: 1200, at: 0.17, attack: 0.004, fall: 0.06, volume: 0.22 },
  ]),
  effect('bell', 'Bell', 'A bell that rings for a while.', [
    { wave: 'sine', from: 587, attack: 0.002, fall: 2.6, volume: 0.42 },
    { wave: 'sine', from: 1178, attack: 0.002, fall: 1.7, volume: 0.24 },
    { wave: 'sine', from: 1409, attack: 0.002, fall: 1.2, volume: 0.17 },
    { wave: 'sine', from: 1760, attack: 0.002, fall: 0.9, volume: 0.13 },
    { wave: 'sine', from: 2936, attack: 0.001, fall: 0.4, volume: 0.1 },
  ]),
  effect('click', 'Click', 'A button or the next line of a menu.', [{ wave: 'square', from: 1100, attack: 0.001, fall: 0.03, volume: 0.25, duty: 0.25 }], {
    group: 'interface',
  }),
  effect(
    'confirm',
    'Confirm',
    'Two notes up: chosen.',
    [
      { wave: 'triangle', from: 660, attack: 0.002, hold: 0.03, fall: 0.05, volume: 0.45 },
      { wave: 'triangle', from: 990, at: 0.06, attack: 0.002, hold: 0.04, fall: 0.14, volume: 0.45 },
    ],
    { group: 'interface' },
  ),
  effect(
    'cancel',
    'Back',
    'Two notes down: back or not possible.',
    [
      { wave: 'triangle', from: 494, attack: 0.002, hold: 0.03, fall: 0.05, volume: 0.45 },
      { wave: 'triangle', from: 330, at: 0.06, attack: 0.002, hold: 0.04, fall: 0.14, volume: 0.45 },
    ],
    { group: 'interface' },
  ),
  effect(
    'talk-high',
    'Voice, high',
    'A blip that is heard while somebody speaks: a light voice.',
    [{ wave: 'square', from: 520, attack: 0.003, hold: 0.015, fall: 0.035, low: 2400, volume: 0.3 }],
    { group: 'voice', with: { vary: 0.09, volume: 0.6 } },
  ),
  effect(
    'talk-low',
    'Voice, low',
    'A blip that is heard while somebody speaks: a deep voice.',
    [{ wave: 'square', from: 185, attack: 0.003, hold: 0.02, fall: 0.045, low: 1500, volume: 0.4 }],
    { group: 'voice', with: { vary: 0.09, volume: 0.6 } },
  ),
];

// -- music -------------------------------------------------------------------------------------------------------------

/** The C in the middle of a piano: every instrument is made for it. */
const C4 = 261.63;

const INSTRUMENTS = {
  lead: { sustain: true, layers: [{ wave: 'square', from: C4, attack: 0.004, fall: 0.09, duty: 0.25, volume: 0.24, vibrato: [5.5, 0.12] }] },
  soft: { sustain: true, layers: [{ wave: 'square', from: C4, attack: 0.004, fall: 0.06, duty: 0.5, low: 1400, volume: 0.22 }] },
  brass: {
    sustain: true,
    layers: [
      { wave: 'saw', from: C4, attack: 0.02, fall: 0.1, low: 3200, volume: 0.24, vibrato: [5, 0.1] },
      { wave: 'square', from: C4, attack: 0.02, fall: 0.1, low: 1800, volume: 0.12 },
    ],
  },
  bass: {
    sustain: true,
    layers: [
      { wave: 'triangle', from: C4, attack: 0.004, fall: 0.06, volume: 0.5 },
      { wave: 'square', from: C4, attack: 0.004, fall: 0.05, low: 700, volume: 0.14 },
    ],
  },
  growl: { sustain: true, layers: [{ wave: 'saw', from: C4, attack: 0.003, fall: 0.05, low: 1100, volume: 0.42 }] },
  flute: {
    sustain: true,
    layers: [
      { wave: 'triangle', from: C4, attack: 0.06, fall: 0.16, volume: 0.3, vibrato: [5, 0.16] },
      { wave: 'noise', from: 9000, attack: 0.03, fall: 0.08, high: 2500, low: 6000, volume: 0.025 },
    ],
  },
  pluck: { layers: [{ wave: 'string', from: C4, fall: 1.6, volume: 0.62 }] },
  oud: {
    layers: [
      { wave: 'string', from: C4, fall: 0.9, low: 2800, volume: 0.85 },
      { wave: 'string', from: C4 * 1.003, at: 0.012, fall: 0.8, low: 2200, volume: 0.45 },
    ],
  },
  bells: {
    layers: [
      { wave: 'sine', from: C4, attack: 0.003, fall: 1.8, volume: 0.32 },
      { wave: 'sine', from: C4 * 4, attack: 0.002, fall: 0.5, volume: 0.09 },
    ],
  },
  pad: {
    sustain: true,
    layers: [
      { wave: 'triangle', from: C4, attack: 0.5, fall: 0.9, volume: 0.17 },
      { wave: 'saw', from: C4 * 1.004, attack: 0.7, fall: 0.8, low: 700, volume: 0.09 },
    ],
  },
  kick: {
    layers: [
      { wave: 'sine', from: 150, to: 44, attack: 0.001, fall: 0.2, volume: 0.72 },
      { wave: 'noise', from: 8000, attack: 0.001, fall: 0.015, low: 3000, volume: 0.25 },
    ],
  },
  snare: {
    layers: [
      { wave: 'noise', from: 15000, attack: 0.001, fall: 0.15, high: 1100, low: 8000, volume: 0.42 },
      { wave: 'triangle', from: 210, to: 150, attack: 0.001, fall: 0.08, volume: 0.38 },
    ],
  },
  hat: { layers: [{ wave: 'noise', from: 16000, attack: 0.001, fall: 0.04, high: 6500, volume: 0.24 }] },
  dum: {
    layers: [
      { wave: 'sine', from: 125, to: 74, attack: 0.002, fall: 0.34, volume: 0.8 },
      { wave: 'noise', from: 3000, attack: 0.001, fall: 0.03, low: 900, volume: 0.35 },
    ],
  },
  tek: {
    layers: [
      { wave: 'noise', from: 14000, attack: 0.001, fall: 0.05, high: 1800, volume: 0.3 },
      { wave: 'sine', from: 410, to: 370, attack: 0.001, fall: 0.07, volume: 0.32 },
    ],
  },
} satisfies Record<string, Instrument>;

/** A piece of music; `volume` makes them all equally loud, a little softer than the effects. */
const music = (id: string, title: string, description: string, volume: number, tune: Omit<Tune, 'instruments'>, loop = true): SoundPreset => ({
  id,
  title,
  description,
  group: 'music',
  tune: {
    ...tune,
    instruments: Object.fromEntries([...new Set(tune.tracks.map((t) => t.instrument))].map((name) => [name, INSTRUMENTS[name as keyof typeof INSTRUMENTS]])),
  },
  with: { volume, ...(loop ? {} : { loop }) },
});

const MUSIC: readonly SoundPreset[] = [
  music('adventure', 'Adventure', 'Cheerful and on the move: running, jumping, a map.', 0.7, {
    tempo: 132,
    steps: 2,
    tracks: [
      {
        instrument: 'lead',
        notes: [
          'E5 - G5 - C5 - D5 E5 | D5 - - B4 G4 - - - | C5 - E5 - A4 - B4 C5 | A4 - - C5 F4 - - .',
          'E5 - G5 - C6 - B5 G5 | D5 - G5 - B5 - - - | A5 - G5 F5 E5 - F5 - | D5 - - - . . G4 B4',
          'C5 - - B4 A4 - E5 - | F5 - E5 F5 A5 - - - | G5 - E5 - C5 - E5 - | D5 - - E5 D5 - B4 -',
          'C5 - D5 - E5 - A5 - | F5 - A5 - C6 - A5 - | B5 - A5 - G5 - F5 - | D5 - G5 - D5 - . .',
        ],
      },
      {
        instrument: 'soft',
        pan: 0.35,
        volume: 0.75,
        notes: [
          'C4 E4 G4 E4 C4 E4 G4 E4 | B3 D4 G4 D4 B3 D4 G4 D4 | A3 C4 E4 C4 A3 C4 E4 C4 | A3 C4 F4 C4 A3 C4 F4 C4',
          'C4 E4 G4 E4 C4 E4 G4 E4 | B3 D4 G4 D4 B3 D4 G4 D4 | A3 C4 F4 C4 A3 C4 F4 C4 | B3 D4 G4 D4 B3 D4 G4 D4',
          'A3 C4 E4 C4 A3 C4 E4 C4 | A3 C4 F4 C4 A3 C4 F4 C4 | C4 E4 G4 E4 C4 E4 G4 E4 | B3 D4 G4 D4 B3 D4 G4 D4',
          'A3 C4 E4 C4 A3 C4 E4 C4 | A3 C4 F4 C4 A3 C4 F4 C4 | B3 D4 G4 D4 B3 D4 G4 D4 | B3 D4 G4 D4 B3 D4 F4 D4',
        ],
      },
      {
        instrument: 'bass',
        notes: [
          'C3 . C3 C3 G2 . C3 . | G2 . G2 G2 D3 . G2 . | A2 . A2 A2 E3 . A2 . | F2 . F2 F2 C3 . F2 .',
          'C3 . C3 C3 G2 . C3 . | G2 . G2 G2 D3 . G2 . | F2 . F2 F2 C3 . F2 . | G2 . G2 G2 D3 . G2 B2',
          'A2 . A2 A2 E3 . A2 . | F2 . F2 F2 C3 . F2 . | C3 . C3 C3 G2 . C3 . | G2 . G2 G2 D3 . G2 .',
          'A2 . A2 A2 E3 . A2 . | F2 . F2 F2 C3 . F2 . | G2 . G2 G2 D3 . G2 . | G2 . G2 G2 D3 . G2 B2',
        ],
      },
      { instrument: 'kick', notes: ['x . . . x . . x?'] },
      { instrument: 'snare', volume: 0.8, notes: ['. . x . . . x . | . . x . . . x . | . . x . . . x . | . . x . . . x x?'] },
      { instrument: 'hat', pan: -0.25, notes: ['x x? x x? x x? x x?'] },
    ],
  }),
  music('battle', 'Battle', 'Fast and dark: a fight, a chase, an enemy who is stronger.', 0.7, {
    tempo: 158,
    steps: 2,
    tracks: [
      {
        instrument: 'brass',
        notes: [
          'E5 - - F#5 G5 - F#5 E5 | B4 - - - E5 - D5 - | C5 - - D5 E5 - G5 - | F#5 - - - D5 - A4 -',
          'G5 - - A5 B5 - A5 G5 | D5 - G5 - B5 - - - | C6 - B5 A5 G5 - E5 - | F#5 - D#5 - B4 - D#5 F#5',
        ],
      },
      {
        instrument: 'growl',
        notes: [
          'E2 E2 E3 E2 G2 E2 D3 E2 | E2 E2 E3 E2 G2 E2 B2 D3 | C2 C2 C3 C2 E2 C2 G2 C2 | D2 D2 D3 D2 F#2 D2 A2 D2',
          'E2 E2 E3 E2 G2 E2 D3 E2 | G2 G2 G3 G2 B2 G2 D3 G2 | C2 C2 C3 C2 E2 C2 G2 C2 | B2 B2 B3 B2 D#3 B2 F#3 B2',
        ],
      },
      {
        instrument: 'soft',
        pan: 0.4,
        volume: 0.7,
        notes: [
          'E4 B4 G4 B4 E4 B4 G4 B4 | E4 B4 G4 B4 E4 B4 G4 B4 | E4 C5 G4 C5 E4 C5 G4 C5 | F#4 D5 A4 D5 F#4 D5 A4 D5',
          'E4 B4 G4 B4 E4 B4 G4 B4 | D4 B4 G4 B4 D4 B4 G4 B4 | E4 C5 G4 C5 E4 C5 G4 C5 | D#4 B4 F#4 B4 D#4 B4 F#4 B4',
        ],
      },
      { instrument: 'kick', notes: ['x . x . x . x . | x . x . x . x x'] },
      { instrument: 'snare', notes: ['. . x . . . x . | . . x . . . x x?'] },
      { instrument: 'hat', pan: -0.3, notes: ['x? x x? x x? x x? x'] },
    ],
  }),
  music('calm', 'Calm', 'Plucked strings and a flute: a village, a garden, a title.', 0.7, {
    tempo: 78,
    steps: 2,
    tracks: [
      {
        instrument: 'pluck',
        pan: -0.2,
        volume: 0.8,
        notes: [
          'F3 C4 F4 A4 C5 A4 F4 C4 | C3 G3 C4 E4 G4 E4 C4 G3 | D3 A3 D4 F4 A4 F4 D4 A3 | Bb2 F3 Bb3 D4 F4 D4 Bb3 F3',
          'F3 C4 F4 A4 C5 A4 F4 C4 | C3 G3 C4 E4 G4 E4 C4 G3 | Bb2 F3 Bb3 D4 F4 D4 Bb3 F3 | C3 G3 C4 F4 G4 E4 C4 G3',
        ],
      },
      {
        instrument: 'flute',
        pan: 0.2,
        notes: [
          'A5 - - - G5 - F5 - | G5 - - - E5 - C5 - | F5 - - - E5 - D5 - | D5 - - - . . F5 G5',
          'A5 - - - C6 - A5 - | G5 - - - - - E5 - | F5 - - D5 F5 - G5 - | G5 - - - - - . .',
        ],
      },
      { instrument: 'pad', notes: ['F3,A3,C4 - - - - - - - | E3,G3,C4 - - - - - - - | D3,F3,A3 - - - - - - - | D3,F3,Bb3 - - - - - - -'] },
    ],
  }),
  music('mystery', 'Mystery', 'Slow and strange: a cave, a ruin at night, a secret.', 0.5, {
    tempo: 66,
    steps: 2,
    tracks: [
      {
        instrument: 'bells',
        pan: 0.25,
        notes: [
          '. . A5 . F5 . . E5 | D5 . . . . A4 . . | . . Bb4 . D5 . G5 . | F5 . . E5 . . C#5 .',
          '. . A5 . F5 . . G5 | A5 . . . . D5 . . | . . D5 . Bb4 . G4 . | A4 . . . . . . .',
        ],
      },
      {
        instrument: 'pad',
        notes: ['D3,A3,F4 - - - - - - - | D3,Bb3,F4 - - - - - - - | D3,Bb3,G4 - - - - - - - | C#3,A3,E4 - - - - - - -'],
      },
      { instrument: 'bass', volume: 0.55, notes: ['D2 - - - - - . . | Bb2 - - - - - . . | G2 - - - - - . . | A2 - - - - - . .'] },
    ],
  }),
  music('desert', 'Desert', 'An oud and a drum in an old scale: a market, a road through sand.', 0.95, {
    tempo: 104,
    steps: 2,
    tracks: [
      {
        instrument: 'oud',
        notes: [
          'D4 - Eb4 F#4 G4 - F#4 Eb4 | D4 - - - . . A3 C4 | D4 - Eb4 F#4 G4 A4 G4 F#4 | A4 - - - . . G4 A4',
          'Bb4 - A4 G4 A4 - G4 F#4 | G4 - F#4 Eb4 F#4 - Eb4 D4 | C4 - D4 Eb4 F#4 Eb4 D4 C4 | D4 - - - D4 . D3 .',
        ],
      },
      { instrument: 'oud', volume: 0.55, pan: -0.3, notes: ['D3 . . D3 D3 . A2 . | D3 . . D3 D3 . A2 .', 'G2 . . G2 D3 . D3 . | C3 . . C3 D3 . A2 .'] },
      { instrument: 'dum', notes: ['x . . . x . . .'] },
      { instrument: 'tek', pan: 0.2, notes: ['. x . x . . x . | . x . x . x? x x?'] },
      { instrument: 'pad', volume: 0.8, notes: ['D3,A3 - - - - - - - - - - - - - - -'] },
    ],
  }),
  music(
    'victory',
    'Victory',
    'A short fanfare that plays once: the level is won.',
    0.7,
    {
      tempo: 150,
      steps: 4,
      tracks: [
        { instrument: 'lead', notes: ['G4 . G4 G4 C5 - - - E5 - - - G5 - - - | A5 - - - F5 - A5 - G5 - - - - - - - | - - - - . . . . . . . . . . . .'] },
        { instrument: 'soft', notes: ['E4 . E4 E4 G4 - - - C5 - - - E5 - - - | F5 - - - C5 - F5 - E5 - - - - - - - | - - - - . . . . . . . . . . . .'] },
        { instrument: 'bass', notes: ['C3 . C3 C3 E3 - - - G3 - - - C3 - - - | F3 - - - A3 - F3 - C3 - - - - - - - | - - - - . . . . . . . . . . . .'] },
        { instrument: 'snare', volume: 0.7, notes: ['x . x? x? x . . . x . . . x . . . | x . . . x . x . x . . . . . . . | . . . . . . . . . . . . . . . .'] },
        { instrument: 'kick', notes: ['x . . . x . . . x . . . x . . . | x . . . x . . . x . . . . . . . | . . . . . . . . . . . . . . . .'] },
      ],
    },
    false,
  ),
  music(
    'defeat',
    'Defeat',
    'A few sad notes that play once: the game is over.',
    0.7,
    {
      tempo: 84,
      steps: 2,
      tracks: [
        { instrument: 'flute', notes: ['A4 - G4 - F4 - E4 - | D4 - - - - - . .'] },
        { instrument: 'pluck', notes: ['D3 A3 D4 . Bb2 F3 A2 E3 | D3 A3 D4 F4 . . . .'] },
        { instrument: 'pad', notes: ['D3,F3,A3 - - - Bb2,D3,F3 - A2,C#3,E3 - | D3,F3,A3 - - - - - . .'] },
      ],
    },
    false,
  ),
];

// -- what is always there ---------------------------------------------------------------------------------------------

const place = (id: string, title: string, description: string, volume: number, tune: Tune): SoundPreset => ({
  id,
  title,
  description,
  group: 'ambience',
  tune,
  with: { volume },
});

/** Noise that comes and goes, so that one breath lies over the next one and the loop has no seam. */
const breath = (from: number, low: number, lowTo: number, attack: number, fall: number, volume: number): Instrument => ({
  layers: [{ wave: 'noise', from, low, lowTo, attack, fall, volume }],
});

const PLACES: readonly SoundPreset[] = [
  place('wind', 'Wind', 'Wind that swells and sinks: hills, a desert, a high place.', 0.55, {
    tempo: 30,
    steps: 1,
    instruments: { low: breath(9000, 260, 520, 2.4, 3.6, 0.9), gust: breath(12000, 420, 1100, 1.8, 3, 0.5) },
    tracks: [
      { instrument: 'low', pan: -0.3, notes: ['x x? x x? x x x? x'] },
      { instrument: 'gust', pan: 0.4, notes: ['x? . x . x! . . x?'] },
    ],
  }),
  place('rain', 'Rain', 'Steady rain with drops close by.', 0.5, {
    tempo: 120,
    steps: 4,
    instruments: {
      rain: { layers: [{ wave: 'noise', from: 16000, high: 1400, low: 7500, attack: 1, hold: 0.5, fall: 1.5, volume: 0.3 }] },
      drop: { layers: [{ wave: 'sine', from: 2300, to: 1500, attack: 0.001, fall: 0.03, volume: 0.13 }] },
      tick: { layers: [{ wave: 'noise', from: 16000, high: 3000, attack: 0.001, fall: 0.012, volume: 0.22 }] },
    },
    tracks: [
      { instrument: 'rain', notes: ['x . . . . . . .'] },
      { instrument: 'drop', pan: -0.5, notes: ['x? . . x . . . . . x? . . . . . x . . . . . . x? . . . . x . . . . . x? . . . . . . x . . . . x? . .'] },
      { instrument: 'tick', pan: 0.5, notes: ['. x? . . . x . . . . x? . . x? . . . . . x . x? . . . . x? . . . x . . . x? . .'] },
    ],
  }),
  place('sea', 'Sea', 'Waves on a beach.', 0.55, {
    tempo: 60,
    steps: 1,
    instruments: {
      wave: { layers: [{ wave: 'noise', from: 13000, low: 380, lowTo: 3200, attack: 2.2, fall: 3.2, volume: 0.7 }] },
      foam: { layers: [{ wave: 'noise', from: 16000, high: 1800, at: 1.8, attack: 0.5, fall: 2.4, volume: 0.13 }] },
      deep: { layers: [{ wave: 'noise', from: 2500, low: 160, attack: 2.5, hold: 0.5, fall: 3, volume: 0.6 }] },
    },
    tracks: [
      { instrument: 'wave', pan: -0.3, notes: ['x . . . x? . . . . x . . . . x? . . .'] },
      { instrument: 'foam', pan: 0.3, notes: ['x . . . x? . . . . x . . . . x? . . .'] },
      { instrument: 'deep', notes: ['x . . x . . x . .'] },
    ],
  }),
  place('fire', 'Fire', 'A fire that burns and crackles.', 0.5, {
    tempo: 150,
    steps: 4,
    instruments: {
      roar: { layers: [{ wave: 'noise', from: 5000, low: 340, attack: 0.7, hold: 0.2, fall: 1.1, volume: 0.75 }] },
      crackle: { layers: [{ wave: 'noise', from: 16000, high: 1500, attack: 0.001, fall: 0.018, volume: 0.55 }] },
      snap: { layers: [{ wave: 'noise', from: 9000, high: 500, low: 5000, attack: 0.001, fall: 0.045, volume: 0.5 }] },
    },
    tracks: [
      { instrument: 'roar', notes: ['x . . . . . . . x? . . . . . . .'] },
      { instrument: 'crackle', pan: -0.2, notes: ['x? . . x . x? . . . . x . . . . x? x . . . . . x? . . x . . . . . . x? . x? . . . x . . . .'] },
      { instrument: 'snap', pan: 0.25, notes: ['. . . . . . . x? . . . . . . . . . . x . . . . . . . . . x? . . . . . . . . . . . . . . . . x . .'] },
    ],
  }),
  place('night', 'Night', 'Crickets on a warm night.', 0.8, {
    tempo: 100,
    steps: 8,
    instruments: {
      cricket: { layers: [{ wave: 'sine', from: 4300, attack: 0.008, hold: 0.012, fall: 0.03, volume: 0.13 }] },
      far: { layers: [{ wave: 'sine', from: 3650, attack: 0.01, hold: 0.01, fall: 0.035, volume: 0.06 }] },
      air: breath(6000, 300, 420, 1.6, 2, 0.28),
    },
    tracks: [
      { instrument: 'cricket', pan: -0.5, notes: ['x x x . . . . . . . . . x x x x . . . . . . . . . . . . . .'] },
      { instrument: 'far', pan: 0.6, notes: ['. . . . . x x x x . . . . . . . . . . . . x x x . . . . . . . . . . . . . . . x x x x . . . . .'] },
      { instrument: 'air', notes: ['x . . . . . . . . . . . . . . .'] },
    ],
  }),
];

export const SOUND_PRESETS: readonly SoundPreset[] = [...EFFECTS, ...MUSIC, ...PLACES];

export const presetFor = (id: string): SoundPreset | undefined => SOUND_PRESETS.find((s) => s.id === id);

/** The asset that a sound of the engine becomes in a project. */
export const presetAsset = (preset: SoundPreset, id: string = preset.id): SoundAsset => ({
  id,
  kind: 'sound',
  ...(preset.tone ? { source: TONE_SOURCE, tone: preset.tone } : { source: TUNE_SOURCE, tune: preset.tune as Tune }),
  ...(preset.group === 'effects' ? {} : { group: preset.group }),
  ...preset.with,
});

const near = (x: number, digits: number): number => Number(x.toFixed(digits));

/** A tone that is higher or lower and longer or shorter: a deep, slow explosion out of the usual one. */
export function shapedTone(tone: Tone, { pitch = 1, length = 1 }: { pitch?: number; length?: number }): Tone {
  const hertz = (x: number): number => near(Math.min(16_000, Math.max(10, x * pitch)), 1);
  const seconds = (x: number): number => near(Math.min(10, x * length), 4);
  return {
    ...tone,
    layers: tone.layers.map((l) => ({
      ...l,
      from: hertz(l.from ?? 440),
      ...(l.to === undefined ? {} : { to: hertz(l.to) }),
      ...(l.low === undefined ? {} : { low: hertz(l.low) }),
      ...(l.lowTo === undefined ? {} : { lowTo: hertz(l.lowTo) }),
      ...(l.high === undefined ? {} : { high: hertz(l.high) }),
      ...(l.at === undefined ? {} : { at: seconds(l.at) }),
      attack: seconds(l.attack ?? 0.005),
      ...(l.hold === undefined ? {} : { hold: seconds(l.hold) }),
      fall: seconds(l.fall ?? 0.2),
    })),
  };
}
