/**
 * Bodies to start from: a person and a four-legged animal, put together from the simple shapes, with the movements a game needs first. They are plain bones,
 * meshes and keys in the project, made once by `character.create`: everything about them can be changed afterwards.
 *
 * Only the left side is written down; the right one is its mirror image. The steps of walking and running are worked out from the paths of the feet, so that
 * a foot on the ground moves back exactly as fast as the body goes forward and does not slide.
 */
import type { Shape, ShapeKind } from '@retro32/runtime';
import { type Clip, mirroredPoint, mirroredTurn, otherSide, type Pose, withPose } from './characters.ts';

type Triple = [number, number, number];

export interface BodyPart {
  name: string;
  mesh: string;
  /** Which of the colours of the body it has. */
  color: string;
  position?: Triple;
  degrees?: Triple;
  scale?: Triple;
  unlit?: boolean;
}

export interface BodyBone {
  name: string;
  parent?: string;
  position: Triple;
  degrees?: Triple;
  tip: Triple;
  parts: BodyPart[];
}

export interface Body {
  /** How high it is as it is written here, in metres. */
  height: number;
  colors: Record<string, string>;
  meshes: Record<string, { primitive: ShapeKind; shape: Shape }>;
  bones: BodyBone[];
  /** The clip it starts with comes first. */
  clips: Record<string, Clip>;
  /** The speeds, in metres a second, at which the feet of the clips do not slide. */
  speeds: { walk: number; run: number };
  /** The box that walks through the world. */
  collider: { size: Triple; offset: Triple };
}

/** Both sides of a body whose left side is written down. */
function bothSides(bones: readonly BodyBone[]): BodyBone[] {
  const right = (name: string): string => otherSide(name, 'left', 'right') ?? name;
  const mirrored = (p: BodyPart): BodyPart => ({
    ...p,
    name: right(p.name),
    ...(p.position ? { position: mirroredPoint(p.position) } : {}),
    ...(p.degrees ? { degrees: mirroredTurn(p.degrees) } : {}),
  });
  return bones.flatMap((b) => {
    const parts = b.parts.flatMap((p) => (b.name.includes('left') || !p.name.includes('left') ? [p] : [p, mirrored(p)]));
    if (!b.name.includes('left')) return [{ ...b, parts }];
    return [
      { ...b, parts },
      {
        name: right(b.name),
        ...(b.parent !== undefined ? { parent: right(b.parent) } : {}),
        position: mirroredPoint(b.position),
        ...(b.degrees ? { degrees: mirroredTurn(b.degrees) } : {}),
        tip: mirroredPoint(b.tip),
        parts: parts.map(mirrored),
      },
    ];
  });
}

// -- movements --------------------------------------------------------------------------------------------

type Poses = Record<string, Pose>;

/** A clip from poses at some times. */
function clipOf(duration: number, moments: readonly (readonly [time: number, poses: Poses])[], more: Partial<Clip> = {}): Clip {
  let clip: Clip = { duration, interpolation: 'smooth', tracks: [], ...more };
  for (const [time, poses] of moments) for (const [name, pose] of Object.entries(poses)) clip = withPose(clip, time, name, pose);
  return clip;
}

const DEG = 180 / Math.PI;
const mix = (a: number, b: number, k: number): number => a + (b - a) * k;
/** From 0 to 1 slowly at both ends. */
const ease = (k: number): number => k * k * (3 - 2 * k);

/** A leg: the lengths of its two bones, and how high its joint and its ankle are when it stands. */
interface Leg {
  thigh: number;
  shin: number;
  hip: number;
  ankle: number;
  /** 1 for a knee that points forward, -1 for one that points back. */
  knee: 1 | -1;
  /** For a paw, which tilts with the shin: how far it goes in front of the ankle and behind it. */
  paw?: readonly [front: number, back: number];
}

/**
 * How far the bones of a leg turn so that the ankle is `forward` metres in front of the hip and `up` metres above where it stands, while the hip is `rise`
 * metres higher than when it stands and the sole is tilted by `sole` degrees (toes up). Angles in degrees: thigh, shin, foot.
 */
function reach(leg: Leg, forward: number, up: number, rise: number, sole: number): [number, number, number] {
  const { thigh: a, shin: b } = leg;
  const down = leg.hip + rise - leg.ankle - up;
  const far = Math.min(Math.hypot(forward, down), (a + b) * 0.9995);
  const bend = Math.PI - Math.acos((a * a + b * b - far * far) / (2 * a * b));
  const lead = Math.acos((a * a + far * far - b * b) / (2 * a * far));
  const first = Math.atan2(forward, down) + leg.knee * lead;
  const second = -leg.knee * bend;
  return [first * DEG, second * DEG, sole - (first + second) * DEG];
}

/** How the feet go in a step that repeats. */
interface Gait {
  /** Metres that the body goes in one round of the clip. */
  stride: number;
  /** The part of the round in which a foot is on the ground. */
  ground: number;
  /** How high a foot is lifted on its way forward. */
  lift: number;
  /** Degrees: the toes are up when the foot comes down, and the heel is up when it leaves. */
  heel: number;
  toe: number;
  /** Where the foot is in front of the hip in the middle of its time on the ground. */
  lean?: number;
}

/** Where a foot is at a moment of its round (0: it comes down in front): metres in front of the hip, metres above the ground, and the tilt of the sole. */
function footAt(g: Gait, phase: number): { forward: number; up: number; sole: number } {
  const p = ((phase % 1) + 1) % 1;
  const front = (g.stride * g.ground) / 2 + (g.lean ?? 0);
  const back = front - g.stride * g.ground;
  if (p < g.ground) {
    const k = p / g.ground;
    const down = Math.min(k / 0.25, 1);
    const off = Math.max((k - 0.6) / 0.4, 0);
    return { forward: mix(front, back, k), up: 0, sole: g.heel * (1 - down) - g.toe * off * off };
  }
  const k = (p - g.ground) / (1 - g.ground);
  return { forward: mix(back, front, ease(k)), up: g.lift * Math.sin(Math.PI * k), sole: mix(-g.toe, g.heel, ease(k)) };
}

/** Names of the bones of a leg. */
type LegNames = readonly [thigh: string, shin: string, foot?: string];

/** Where the joint of a leg is just now, seen from the side, compared with where it is at rest: metres forward and up, and how far its parent is turned. */
interface Joint {
  forward?: number;
  rise: number;
  turned?: number;
}

/** The turns of the bones of a leg at a moment of its round. The tilt of a sole lifts the ankle: the foot turns about the toes or the heel, not about it. */
function legPose(leg: Leg, names: LegNames, g: Gait, phase: number, joint: Joint, footLength: number): Poses {
  const { forward, up, sole } = footAt(g, phase);
  const at = (lift: number) => reach(leg, forward - (joint.forward ?? 0), up + lift, joint.rise, sole);
  let lift = Math.sin(Math.abs(sole) / DEG) * footLength * (sole < 0 ? 0.7 : 0.35);
  if (leg.paw) {
    // A paw stands on its toes when the shin leans back, and on its heel when it leans forward.
    const [thigh, shin] = at(0);
    const lean = Math.sin((thigh + shin) / DEG);
    lift = lean < 0 ? -lean * leg.paw[0] : lean * leg.paw[1];
  }
  const [a, b, c] = at(lift);
  return {
    [names[0]]: { degrees: [a - (joint.turned ?? 0), 0, 0] },
    [names[1]]: { degrees: [b, 0, 0] },
    ...(names[2] ? { [names[2]]: { degrees: [c, 0, 0] } } : {}),
  };
}

/** A clip that goes round, from a function that says how the body stands at each part of the round. */
const round = (seconds: number, keys: number, at: (phase: number) => Poses): Clip =>
  clipOf(
    seconds,
    Array.from({ length: keys }, (_, i) => [Number(((seconds * i) / keys).toFixed(4)), at(i / keys)] as const),
  );

const wave = (phase: number, shift = 0): number => Math.sin((phase + shift) * 2 * Math.PI);

// -- the person --------------------------------------------------------------------------------------------

const HUMAN_LEG: Leg = { thigh: 0.34, shin: 0.31, hip: 0.75, ankle: 0.1, knee: 1 };

const PERSON_BONES: BodyBone[] = [
  {
    name: 'hips',
    position: [0, 0.77, 0],
    tip: [0, 0.1, 0],
    parts: [{ name: 'pelvis', mesh: 'drum', color: 'trousers', position: [0, 0.01, 0], scale: [0.31, 0.2, 0.22] }],
  },
  {
    name: 'chest',
    parent: 'hips',
    position: [0, 0.09, 0],
    tip: [0, 0.38, 0],
    parts: [
      { name: 'torso', mesh: 'chest', color: 'top', position: [0, 0.18, 0] },
      { name: 'neck', mesh: 'limb', color: 'skin', position: [0, 0.4, 0], scale: [1, 0.4, 1] },
    ],
  },
  {
    name: 'head',
    parent: 'chest',
    position: [0, 0.42, 0],
    tip: [0, 0.4, 0],
    parts: [
      { name: 'face', mesh: 'head', color: 'skin', position: [0, 0.2, -0.01] },
      { name: 'hair', mesh: 'hair', color: 'hair', position: [0, 0.27, 0.03] },
      { name: 'fringe', mesh: 'drum', color: 'hair', position: [0, 0.335, -0.115], degrees: [-14, 0, 0], scale: [0.3, 0.08, 0.13] },
      { name: 'left eye', mesh: 'eye', color: 'eyes', position: [-0.075, 0.19, -0.164], unlit: true },
      { name: 'left ear', mesh: 'ball', color: 'skin', position: [-0.175, 0.19, 0.01], scale: [0.05, 0.09, 0.06] },
    ],
  },
  {
    name: 'left arm',
    parent: 'chest',
    position: [-0.205, 0.32, 0],
    degrees: [0, 0, -9],
    tip: [0, -0.24, 0],
    parts: [{ name: 'left sleeve', mesh: 'sleeve', color: 'top', position: [0, -0.09, 0] }],
  },
  {
    name: 'left forearm',
    parent: 'left arm',
    position: [0, -0.24, 0],
    tip: [0, -0.24, 0],
    parts: [
      { name: 'left forearm shape', mesh: 'limb', color: 'skin', position: [0, -0.1, 0] },
      { name: 'left hand', mesh: 'ball', color: 'skin', position: [0, -0.25, -0.01], scale: [0.095, 0.12, 0.1] },
    ],
  },
  {
    name: 'left leg',
    parent: 'hips',
    position: [-0.088, -0.02, 0],
    tip: [0, -0.34, 0],
    parts: [{ name: 'left thigh', mesh: 'thigh', color: 'trousers', position: [0, -0.16, 0] }],
  },
  {
    name: 'left shin',
    parent: 'left leg',
    position: [0, -0.34, 0],
    tip: [0, -0.31, 0],
    parts: [{ name: 'left shin shape', mesh: 'shin', color: 'trousers', position: [0, -0.14, 0] }],
  },
  {
    name: 'left foot',
    parent: 'left shin',
    position: [0, -0.31, 0],
    tip: [0, -0.05, -0.16],
    parts: [{ name: 'left shoe', mesh: 'shoe', color: 'shoes', position: [0, -0.04, -0.045] }],
  },
];

/** The legs of a person at a moment of a round: the right one is half a round behind. */
const twoLegs = (g: Gait, phase: number, rise: number): Poses => ({
  ...legPose(HUMAN_LEG, ['left leg', 'left shin', 'left foot'], g, phase, { rise }, 0.24),
  ...legPose(HUMAN_LEG, ['right leg', 'right shin', 'right foot'], g, phase + 0.5, { rise }, 0.24),
});

const WALK: Gait = { stride: 1.15, ground: 0.58, lift: 0.09, heel: 18, toe: 32 };
const RUN: Gait = { stride: 2.3, ground: 0.34, lift: 0.3, heel: 6, toe: 45, lean: -0.05 };

function personClips(): Record<string, Clip> {
  return {
    idle: clipOf(2.6, [
      [0, { hips: { move: [0, 0, 0] }, chest: { degrees: [0, 0, 0] }, 'left forearm': { degrees: [14, 0, 0] }, 'right forearm': { degrees: [14, 0, 0] } }],
      [
        1.3,
        {
          chest: { degrees: [-2.5, 0, 0], scale: [1.02, 1.01, 1.04] },
          head: { degrees: [2, 0, 0] },
          'left arm': { degrees: [2, 0, -3] },
          'right arm': { degrees: [2, 0, 3] },
          'left forearm': { degrees: [18, 0, 0] },
          'right forearm': { degrees: [18, 0, 0] },
        },
      ],
    ]),
    walk: round(0.82, 8, (p) => {
      const rise = -0.028 - 0.018 * Math.cos(p * 4 * Math.PI);
      const swing = Math.cos(p * 2 * Math.PI);
      return {
        ...twoLegs(WALK, p, rise),
        hips: { move: [0, rise, 0], degrees: [0, 0, 2 * wave(p, 0.02)] },
        chest: { degrees: [-4, 9 * swing, -2 * wave(p)] },
        head: { degrees: [3, -7 * swing, 0] },
        'left arm': { degrees: [-32 * swing, 0, 0] },
        'right arm': { degrees: [32 * swing, 0, 0] },
        'left forearm': { degrees: [22 - 14 * swing, 0, 0] },
        'right forearm': { degrees: [22 + 14 * swing, 0, 0] },
      };
    }),
    run: round(0.56, 8, (p) => {
      const rise = -0.035 + 0.05 * Math.cos((p - 0.42) * 4 * Math.PI);
      const swing = Math.cos((p - 0.03) * 2 * Math.PI);
      return {
        ...twoLegs(RUN, p, rise),
        hips: { move: [0, rise, 0], degrees: [0, 0, 0] },
        chest: { degrees: [-16, 14 * swing, 0] },
        head: { degrees: [12, -12 * swing, 0] },
        'left arm': { degrees: [6 - 52 * swing, 0, 0] },
        'right arm': { degrees: [6 + 52 * swing, 0, 0] },
        'left forearm': { degrees: [84 - 12 * swing, 0, 0] },
        'right forearm': { degrees: [84 + 12 * swing, 0, 0] },
      };
    }),
    jump: clipOf(
      0.3,
      [
        [0, {}],
        [
          0.2,
          {
            chest: { degrees: [-4, 0, 0] },
            head: { degrees: [10, 0, 0] },
            'left arm': { degrees: [152, 0, -34] },
            'right arm': { degrees: [-40, 0, 14] },
            'left forearm': { degrees: [20, 0, 0] },
            'right forearm': { degrees: [40, 0, 0] },
            'left leg': { degrees: [-12, 0, 0] },
            'left shin': { degrees: [-25, 0, 0] },
            'left foot': { degrees: [-30, 0, 0] },
            'right leg': { degrees: [72, 0, 0] },
            'right shin': { degrees: [-92, 0, 0] },
            'right foot': { degrees: [-10, 0, 0] },
          },
        ],
      ],
      { loop: false },
    ),
    fall: clipOf(
      0.4,
      [
        [0, {}],
        [
          0.25,
          {
            chest: { degrees: [-10, 0, 0] },
            head: { degrees: [-8, 0, 0] },
            'left arm': { degrees: [0, 0, -120] },
            'right arm': { degrees: [0, 0, 120] },
            'left forearm': { degrees: [25, 0, 0] },
            'right forearm': { degrees: [25, 0, 0] },
            'left leg': { degrees: [35, 0, 0] },
            'left shin': { degrees: [-50, 0, 0] },
            'right leg': { degrees: [-5, 0, 0] },
            'right shin': { degrees: [-25, 0, 0] },
          },
        ],
      ],
      { loop: false },
    ),
    wave: clipOf(
      1.7,
      [
        [0, {}],
        [0.3, { 'right arm': { degrees: [0, 0, 128] }, 'right forearm': { degrees: [0, 0, 20] }, head: { degrees: [0, 0, 6] }, chest: { degrees: [0, 0, 3] } }],
        [0.55, { 'right forearm': { degrees: [0, 0, 62] } }],
        [0.8, { 'right forearm': { degrees: [0, 0, 5] } }],
        [1.05, { 'right forearm': { degrees: [0, 0, 62] } }],
        [1.3, { 'right arm': { degrees: [0, 0, 128] }, 'right forearm': { degrees: [0, 0, 20] }, head: { degrees: [0, 0, 6] }, chest: { degrees: [0, 0, 3] } }],
        [1.7, { 'right arm': { degrees: [0, 0, 0] }, 'right forearm': { degrees: [0, 0, 0] }, head: { degrees: [0, 0, 0] }, chest: { degrees: [0, 0, 0] } }],
      ],
      { loop: false, next: 'idle' },
    ),
  };
}

const SHADE = ['#ffffff', '#c4c4c4'];

export const PERSON: Body = {
  height: 1.7,
  colors: { skin: '#e8b48c', hair: '#6b3a22', top: '#3f7fd0', trousers: '#4a4f66', shoes: '#8a4a2c', eyes: '#1c1a26' },
  meshes: {
    ball: { primitive: 'sphere', shape: { segments: 6, smooth: true } },
    head: { primitive: 'sphere', shape: { size: [0.35, 0.39, 0.35], segments: 10, smooth: true, colors: ['#ffffff', '#dcdcdc'] } },
    hair: { primitive: 'sphere', shape: { size: [0.395, 0.29, 0.37], segments: 8, colors: SHADE } },
    eye: { primitive: 'sphere', shape: { size: [0.045, 0.085, 0.03], segments: 6, smooth: true } },
    drum: { primitive: 'cylinder', shape: { segments: 8, colors: SHADE } },
    chest: { primitive: 'cylinder', shape: { size: [0.27, 0.42, 0.19], segments: 8, taper: [1.32, 1.12], colors: SHADE } },
    sleeve: { primitive: 'capsule', shape: { size: [0.125, 0.25, 0.125], segments: 6, colors: SHADE } },
    limb: { primitive: 'capsule', shape: { size: [0.09, 0.28, 0.09], segments: 6, smooth: true } },
    thigh: { primitive: 'capsule', shape: { size: [0.15, 0.42, 0.16], segments: 6, colors: SHADE } },
    shin: { primitive: 'cylinder', shape: { size: [0.1, 0.33, 0.11], segments: 6, taper: [1.3, 1.25], colors: SHADE } },
    shoe: { primitive: 'cube', shape: { size: [0.125, 0.12, 0.26], taper: [0.8, 0.62], colors: SHADE } },
  },
  bones: bothSides(PERSON_BONES),
  clips: personClips(),
  speeds: { walk: WALK.stride / 0.82, run: RUN.stride / 0.56 },
  collider: { size: [0.5, 1.7, 0.5], offset: [0, 0.85, 0] },
};

// -- the animal --------------------------------------------------------------------------------------------

/** Lies along the back, from tail to nose: its top is in front. */
const LYING: Triple = [-90, 0, 0];

const ANIMAL_BONES: BodyBone[] = [
  {
    name: 'hips',
    position: [0, 0.36, 0.17],
    tip: [0, 0, -0.2],
    parts: [
      { name: 'rump', mesh: 'ball', color: 'fur', position: [0, 0, 0.02], scale: [0.25, 0.26, 0.28] },
      { name: 'back', mesh: 'barrel', color: 'fur', position: [0, 0.005, -0.13], degrees: LYING },
    ],
  },
  {
    name: 'chest',
    parent: 'hips',
    position: [0, 0, -0.24],
    tip: [0, 0.05, -0.14],
    parts: [
      { name: 'ribs', mesh: 'ball', color: 'fur', position: [0, 0.005, -0.03], scale: [0.26, 0.28, 0.28] },
      { name: 'bib', mesh: 'ball', color: 'belly', position: [0, -0.012, -0.12], scale: [0.2, 0.25, 0.17] },
    ],
  },
  {
    name: 'neck',
    parent: 'chest',
    position: [0, 0.06, -0.1],
    tip: [0, 0.15, -0.06],
    parts: [{ name: 'neck shape', mesh: 'ball', color: 'fur', position: [0, 0.07, -0.02], degrees: [-20, 0, 0], scale: [0.15, 0.26, 0.16] }],
  },
  {
    name: 'head',
    parent: 'neck',
    position: [0, 0.16, -0.06],
    tip: [0, 0.06, -0.2],
    parts: [
      { name: 'face', mesh: 'skull', color: 'fur', position: [0, 0.05, -0.02] },
      { name: 'snout', mesh: 'snout', color: 'belly', position: [0, 0.005, -0.17], degrees: LYING },
      { name: 'nose', mesh: 'ball', color: 'dark', position: [0, 0.028, -0.25], scale: [0.045, 0.04, 0.04], unlit: true },
      { name: 'left ear', mesh: 'ear', color: 'fur', position: [-0.085, 0.2, 0.01], degrees: [8, 10, 14] },
      { name: 'left eye', mesh: 'ball', color: 'dark', position: [-0.072, 0.075, -0.132], scale: [0.036, 0.055, 0.024], unlit: true },
    ],
  },
  {
    name: 'left front leg',
    parent: 'chest',
    position: [-0.085, -0.04, -0.03],
    tip: [0, -0.15, 0],
    parts: [{ name: 'left front leg shape', mesh: 'thigh', color: 'fur', position: [0, -0.06, 0], scale: [0.85, 1, 0.8] }],
  },
  {
    name: 'left front shin',
    parent: 'left front leg',
    position: [0, -0.15, 0],
    tip: [0, -0.17, 0],
    parts: [
      { name: 'left front shin shape', mesh: 'shin', color: 'dark', position: [0, -0.07, 0] },
      { name: 'left front paw', mesh: 'paw', color: 'dark', position: [0, -0.146, -0.016] },
    ],
  },
  {
    name: 'left back leg',
    parent: 'hips',
    position: [-0.085, -0.04, 0.04],
    tip: [0, -0.15, 0],
    parts: [{ name: 'left back leg shape', mesh: 'thigh', color: 'fur', position: [0, -0.06, 0], scale: [1, 1.05, 1.15] }],
  },
  {
    name: 'left back shin',
    parent: 'left back leg',
    position: [0, -0.15, 0],
    tip: [0, -0.17, 0],
    parts: [
      { name: 'left back shin shape', mesh: 'shin', color: 'dark', position: [0, -0.07, 0] },
      { name: 'left back paw', mesh: 'paw', color: 'dark', position: [0, -0.146, -0.016] },
    ],
  },
  {
    name: 'tail',
    parent: 'hips',
    position: [0, 0.06, 0.13],
    tip: [0, 0.08, 0.18],
    parts: [{ name: 'tail shape', mesh: 'ball', color: 'fur', position: [0, 0.045, 0.1], degrees: [66, 0, 0], scale: [0.1, 0.28, 0.1] }],
  },
  {
    name: 'tail end',
    parent: 'tail',
    position: [0, 0.08, 0.18],
    tip: [0, 0.12, 0.16],
    parts: [
      { name: 'brush', mesh: 'ball', color: 'fur', position: [0, 0.05, 0.06], degrees: [52, 0, 0], scale: [0.15, 0.27, 0.15] },
      { name: 'tail tip', mesh: 'ball', color: 'belly', position: [0, 0.115, 0.15], degrees: [52, 0, 0], scale: [0.115, 0.16, 0.115] },
    ],
  },
];

const FRONT_LEG: Leg = { thigh: 0.15, shin: 0.17, hip: 0.32, ankle: 0, knee: -1, paw: [0.06, 0.03] };
const BACK_LEG: Leg = { ...FRONT_LEG, knee: 1 };

/** A point on the body, seen from the side as [up, forward], when what it belongs to is turned by some degrees (the front up). */
const pitched = ([up, forward]: readonly [number, number], degrees: number): [number, number] => {
  const [sin, cos] = [Math.sin(degrees / DEG), Math.cos(degrees / DEG)];
  return [up * cos + forward * sin, forward * cos - up * sin];
};
/** How an animal holds its body: how far its hips are lifted and moved forward, and how far hips and chest are turned (the front up). */
interface Back {
  rise: number;
  forward?: number;
  hips: number;
  chest: number;
}
/** From the joint of the hips to that of the chest, and from each to the legs that hang from it, as [up, forward]. The bones below stand at the same places. */
const TO_CHEST = 0.24;
const TO_BACK_LEG = [-0.04, -0.04] as const;
const TO_FRONT_LEG = [-0.04, 0.03] as const;

/** Where that puts the joints of the back legs and of the front legs. */
function joints({ rise, forward = 0, hips, chest }: Back): { behind: Joint; before: Joint } {
  const back = pitched(TO_BACK_LEG, hips);
  const shoulder = pitched(TO_FRONT_LEG, chest);
  const front = pitched([shoulder[0], TO_CHEST + shoulder[1]], hips);
  return {
    behind: { rise: rise + back[0] - TO_BACK_LEG[0], forward: forward + back[1] - TO_BACK_LEG[1], turned: hips },
    before: { rise: rise + front[0] - TO_FRONT_LEG[0], forward: forward + front[1] - TO_CHEST - TO_FRONT_LEG[1], turned: hips + chest },
  };
}

const legOf = (name: string): LegNames => [name, name.replace('leg', 'shin')];

/** The legs of an animal at a moment of a round, each with its own place in the round. */
function fourLegs(g: Gait, phase: number, back: Back, when: { leftBack: number; leftFront: number; rightBack: number; rightFront: number }): Poses {
  const { behind, before } = joints(back);
  return {
    ...legPose(BACK_LEG, legOf('left back leg'), g, phase + when.leftBack, behind, 0),
    ...legPose(FRONT_LEG, legOf('left front leg'), g, phase + when.leftFront, before, 0),
    ...legPose(BACK_LEG, legOf('right back leg'), g, phase + when.rightBack, behind, 0),
    ...legPose(FRONT_LEG, legOf('right front leg'), g, phase + when.rightFront, before, 0),
  };
}

/** An animal on its way to sitting: `k` goes from 0 to 1. The front paws stay where they are, and the back ones come nearer to them. */
function sitting(k: number): Poses {
  const back: Back = { rise: -0.215 * k, forward: 0.07 * k, hips: 48 * k, chest: 6 * k };
  const { behind, before } = joints(back);
  const still = (forward: number): Gait => ({ stride: 0, ground: 1, lift: 0, heel: 0, toe: 0, lean: forward });
  const splayed = (name: string, y: number): Poses => {
    const legs = legPose(BACK_LEG, legOf(name), still(0.2 * k), 0, behind, 0);
    return { ...legs, [name]: { degrees: [((legs[name] as Pose).degrees as readonly number[])[0] as number, y * k, 0] } };
  };
  return {
    hips: { move: [0, back.rise, -(back.forward ?? 0)], degrees: [back.hips, 0, 0] },
    chest: { degrees: [back.chest, 0, 0] },
    neck: { degrees: [-20 * k, 0, 0] },
    head: { degrees: [-34 * k, 0, 0] },
    ...legPose(FRONT_LEG, legOf('left front leg'), still(0), 0, before, 0),
    ...legPose(FRONT_LEG, legOf('right front leg'), still(0), 0, before, 0),
    ...splayed('left back leg', 9),
    ...splayed('right back leg', -9),
    tail: { degrees: [-22 * k, 34 * k, 0] },
    'tail end': { degrees: [16 * k, 42 * k, 0] },
  };
}

const PAD: Gait = { stride: 0.5, ground: 0.6, lift: 0.07, heel: 0, toe: 0 };
const GALLOP: Gait = { stride: 1.5, ground: 0.22, lift: 0.12, heel: 0, toe: 0 };

function animalClips(): Record<string, Clip> {
  return {
    idle: clipOf(2.4, [
      [0, { tail: { degrees: [0, 16, 0] }, 'tail end': { degrees: [0, 12, 0] } }],
      [0.6, { chest: { scale: [1.02, 1.02, 1] }, head: { degrees: [3, 0, 0] } }],
      [1.2, { tail: { degrees: [0, -16, 0] }, 'tail end': { degrees: [0, -12, 0] }, chest: { scale: [1, 1, 1] }, head: { degrees: [0, 0, 0] } }],
      [1.8, { chest: { scale: [1.02, 1.02, 1] }, head: { degrees: [3, 0, 5] } }],
    ]),
    walk: round(0.5, 8, (p) => {
      const rise = -0.03 + 0.006 * Math.cos(p * 4 * Math.PI);
      return {
        ...fourLegs(PAD, p, { rise, hips: 0, chest: 0 }, { leftBack: 0, leftFront: 0.75, rightBack: 0.5, rightFront: 0.25 }),
        hips: { move: [0, rise, 0], degrees: [0, 0, 3 * wave(p, 0.1)] },
        chest: { degrees: [0, 4 * wave(p, 0.1), -3 * wave(p, 0.1)] },
        neck: { degrees: [-5 + 3 * Math.cos(p * 4 * Math.PI), 0, 0] },
        head: { degrees: [5 - 3 * Math.cos(p * 4 * Math.PI), -4 * wave(p, 0.1), 0] },
        tail: { degrees: [0, 12 * wave(p, 0.3), 0] },
        'tail end': { degrees: [0, 10 * wave(p, 0.15), 0] },
      };
    }),
    run: round(0.42, 8, (p) => {
      const back: Back = { rise: 0.012 + 0.045 * wave(p, 0.55), hips: 9 * wave(p, 0.12), chest: 14 * wave(p, 0.1) };
      const front = back.hips + back.chest;
      return {
        ...fourLegs(GALLOP, p, back, { leftBack: 0, leftFront: 0.5, rightBack: 0.875, rightFront: 0.375 }),
        hips: { move: [0, back.rise, 0], degrees: [back.hips, 0, 0] },
        chest: { degrees: [back.chest, 0, 0] },
        neck: { degrees: [-28 - 0.6 * front, 0, 0] },
        head: { degrees: [24 - 0.4 * front, 0, 0] },
        tail: { degrees: [34 + 14 * wave(p, 0.4), 0, 0] },
        'tail end': { degrees: [18 + 14 * wave(p, 0.25), 0, 0] },
      };
    }),
    jump: clipOf(
      0.3,
      [
        [0, {}],
        [
          0.2,
          {
            hips: { degrees: [16, 0, 0] },
            neck: { degrees: [-22, 0, 0] },
            head: { degrees: [10, 0, 0] },
            'left front leg': { degrees: [62, 0, 0] },
            'right front leg': { degrees: [48, 0, 0] },
            'left front shin': { degrees: [-18, 0, 0] },
            'right front shin': { degrees: [-24, 0, 0] },
            'left back leg': { degrees: [-62, 0, 0] },
            'right back leg': { degrees: [-52, 0, 0] },
            'left back shin': { degrees: [-14, 0, 0] },
            'right back shin': { degrees: [-20, 0, 0] },
            tail: { degrees: [22, 0, 0] },
          },
        ],
      ],
      { loop: false },
    ),
    sit: clipOf(
      0.5,
      [0, 0.25, 0.5, 0.75, 1].map((k) => [0.4 * k, sitting(ease(k))] as const),
      { loop: false },
    ),
  };
}

export const ANIMAL: Body = {
  height: 0.85,
  colors: { fur: '#e07f35', belly: '#fbeedb', dark: '#3b2a30' },
  meshes: {
    ball: { primitive: 'sphere', shape: { segments: 8, smooth: true } },
    skull: { primitive: 'sphere', shape: { size: [0.25, 0.23, 0.24], segments: 8, smooth: true } },
    barrel: { primitive: 'cylinder', shape: { size: [0.235, 0.26, 0.24], segments: 8, smooth: true } },
    snout: { primitive: 'cylinder', shape: { size: [0.13, 0.17, 0.11], segments: 6, taper: [0.45, 0.45] } },
    ear: { primitive: 'cone', shape: { size: [0.1, 0.16, 0.06], segments: 4, taper: [0.05, 0.2] } },
    thigh: { primitive: 'capsule', shape: { size: [0.09, 0.21, 0.11], segments: 6, colors: SHADE } },
    shin: { primitive: 'cylinder', shape: { size: [0.055, 0.17, 0.06], segments: 5, taper: [1.25, 1.25] } },
    paw: { primitive: 'cube', shape: { size: [0.075, 0.048, 0.1], taper: [0.8, 0.75] } },
  },
  bones: bothSides(ANIMAL_BONES),
  clips: animalClips(),
  speeds: { walk: PAD.stride / 0.5, run: GALLOP.stride / 0.42 },
  collider: { size: [0.5, 0.75, 0.5], offset: [0, 0.375, 0] },
};

// -- something to build on ---------------------------------------------------------------------------------------

/** The least that is a character: one bone that breathes, a shape and two eyes. It is there to get arms, ears, wheels or a tail. */
export const CREATURE: Body = {
  height: 0.9,
  colors: { body: '#5a8fd0', eyes: '#1c1a26' },
  meshes: {
    body: { primitive: 'capsule', shape: { size: [0.62, 0.86, 0.56], segments: 10, smooth: true, colors: SHADE } },
    eye: { primitive: 'sphere', shape: { size: [0.08, 0.15, 0.05], segments: 6, smooth: true } },
  },
  bones: bothSides([
    {
      name: 'body',
      position: [0, 0.02, 0],
      tip: [0, 0.6, 0],
      parts: [
        { name: 'belly', mesh: 'body', color: 'body', position: [0, 0.43, 0] },
        { name: 'left eye', mesh: 'eye', color: 'eyes', position: [-0.13, 0.55, -0.262], unlit: true },
      ],
    },
  ]),
  clips: {
    idle: clipOf(1.8, [
      [0, { body: { scale: [1, 1, 1] } }],
      [0.9, { body: { scale: [1.04, 0.94, 1.04] } }],
    ]),
  },
  speeds: { walk: 1.2, run: 3 },
  collider: { size: [0.6, 0.9, 0.6], offset: [0, 0.45, 0] },
};
