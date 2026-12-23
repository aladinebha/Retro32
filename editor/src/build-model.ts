/**
 * What somebody means who builds a body: where a new bone begins and ends, and how a new shape lies on it. A bone has its place by its name, so that an
 * arm hangs at the side and a leg is below as soon as it is there. Plain functions, tested without a browser.
 */
import type { Limb } from '@retro32/commands';
import type { Body } from './character-model.ts';
import { boxCorners, localOf3, T3_IDENTITY, toLocal3, worldTransforms3 } from './geometry3d.ts';
import { quatToEuler, type Vec3 } from './math.ts';
import { add, length, mul, qRotate } from './math3d.ts';
import type { SceneView } from './project-view.ts';

type Triple = [number, number, number];
const each = (v: Vec3, f: (n: number, i: number) => number): Triple => [f(v[0], 0), f(v[1], 1), f(v[2], 2)];
const places = (n: number, digits: number): number => Number(n.toFixed(digits)) + 0;
const HALF = 0.5;
const UP: Vec3 = [0, 1, 0];
/** Shorter than this (in metres) is no direction. */
const POINT = 0.01;

const tipOf = (bone: Limb | undefined): Vec3 | undefined => {
  const tip = (bone?.components.Bone as { tip?: Vec3 } | undefined)?.tip;
  return tip && length(tip) > POINT ? tip : undefined;
};

// -- shapes ------------------------------------------------------------------------------------------------

/** Which of the usual shapes a bone gets, by the name that a person knows it by. */
export const SHAPES = [
  { kind: 'capsule', label: 'Limb', blurb: 'With round ends: arms, legs, necks, tails.' },
  { kind: 'cube', label: 'Box', blurb: 'Bodies, feet, robots.' },
  { kind: 'sphere', label: 'Ball', blurb: 'Heads, hands, noses.' },
  { kind: 'cylinder', label: 'Tube', blurb: 'Hats, wheels, necks.' },
  { kind: 'cone', label: 'Cone', blurb: 'Horns, noses, hats, skirts.' },
] as const;
export type ShapeName = (typeof SHAPES)[number]['kind'];

interface Lying {
  size: Triple;
  position: Triple;
  degrees: Triple;
}

/**
 * How large a new shape is on a bone, and how it lies. The first one is the limb itself: along the bone, about as long as it is. When there is one already,
 * the next sits on the end of the bone, where it can be seen: a hand, a nose, a hat. `tip` is where the bone ends, seen from its joint.
 */
export function shapeOn(kind: ShapeName, tip: Vec3 | undefined, another = false): Lying {
  const long = tip ? length(tip) : 0;
  if (!tip || long < POINT) return { size: [0.2, 0.2, 0.2], position: [0, 0, 0], degrees: [0, 0, 0] };
  // A shape stands upright. All but the cone look the same upside down, so they need no more than a quarter of a turn to lie along the bone.
  const down = tip[1] < 0 && kind !== 'cone' ? -1 : 1;
  const degrees = each(quatToEuler(turnTo(UP, mul(tip, down / long))), (n) => places(n, 2));
  if (another) {
    const wide = places(Math.max(0.04, long * 0.45), 3);
    // What is pointed begins where the bone ends; the others have their middle there.
    return { size: [wide, wide, wide], position: each(tip, (n) => places(n * (1 + (kind === 'cone' ? wide * HALF : 0) / long), 4)), degrees };
  }
  const wide = Math.max(0.03, long * (kind === 'sphere' ? 0.9 : kind === 'cube' ? 0.6 : 0.42));
  return {
    size: each([wide, kind === 'capsule' ? long + wide * HALF : long, wide], (n) => places(n, 3)),
    position: each(tip, (n) => places(n * HALF, 4)),
    degrees,
  };
}

/** The shortest turn from one direction to another (unit vectors). */
function turnTo(a: Vec3, b: Vec3): [number, number, number, number] {
  const w = 1 + a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  // Right about: any line across will do.
  if (w < 1e-6) return [1, 0, 0, 0];
  const [x, y, z] = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const l = Math.hypot(x, y, z, w);
  return [x / l, y / l, z / l, w / l];
}

// -- bones -------------------------------------------------------------------------------------------------

/** Names that bodies usually have: the mirror and the ready-made movements know left and right by them. */
export const USUAL_BONES = ['hips', 'chest', 'neck', 'head', 'left arm', 'left forearm', 'left hand', 'left leg', 'left shin', 'left foot', 'left ear', 'tail'];

/**
 * Where the limbs of a body usually are. The numbers are parts of the box around the shapes that they hang from: `out` from the middle to its side, `up`
 * from below, `back` from the front, and `long` of its height. `way` is where a limb on the right goes; one on the left goes the other way.
 */
const PLACES: readonly { words: RegExp; out: number; up: number; back: number; way: Vec3; long: number }[] = [
  { words: /\b(arm|wing|fin|flipper)\b/, out: 0.95, up: 0.72, back: 0.5, way: [0.5, -0.87, 0], long: 0.55 },
  { words: /\b(leg|thigh)\b/, out: 0.5, up: 0.12, back: 0.5, way: [0, -1, 0], long: 0.4 },
  { words: /\b(ear|horn|antenna)\b/, out: 0.55, up: 0.92, back: 0.5, way: [0.3, 0.95, 0], long: 0.35 },
  { words: /\b(head|neck)\b/, out: 0, up: 0.97, back: 0.5, way: [0, 1, 0], long: 0.4 },
  { words: /\b(tail)\b/, out: 0, up: 0.25, back: 0.95, way: [0, 0.35, 0.94], long: 0.5 },
];
/** What a body stands on: it is raised when one of these would go into the ground. */
const STANDS = /\b(leg|thigh|shin|calf|foot|paw|hoof)\b/;
const POINTS_FORWARD = /\b(foot|paw|hoof)\b/;

const sideOf = (name: string): -1 | 0 | 1 => (/\bleft\b/i.test(name) ? -1 : /\bright\b/i.test(name) ? 1 : 0);

export interface NewBone {
  /** Where its joint is, seen from the bone that it hangs from; without it, where that one ends. */
  position?: Triple;
  tip: Triple;
  /** The first bone of the body and where it goes, so that a new leg stands on the ground. */
  raise?: { id: number; position: Triple };
}

/**
 * Where a new bone begins and where it ends. One whose name says what it is goes where bodies have it; any other goes on where the bone that it hangs from
 * ends, and is a little shorter. The first bone of a body stands up.
 */
export function newBone(scene: SceneView, body: Body, stem: Limb | undefined, name: string, sizeOf: (mesh: string) => Vec3): NewBone {
  if (!stem) return { tip: [0, 0.3, 0] };
  const made = placed(name.toLowerCase(), stem, boxOf(body, stem, sizeOf));
  if (!STANDS.test(name.toLowerCase())) return made;
  const world = worldTransforms3(scene);
  const at = toLocal3(world.get(body.id), world.get(stem.id) ?? T3_IDENTITY);
  const joint = made.position ?? tipOf(stem) ?? [0, 0, 0];
  const ends = add(at.position, qRotate(at.rotation, add(joint, made.tip)));
  const first = firstBone(body, stem);
  const raise = places(-ends[1], 3);
  if (raise < POINT) return made;
  const from = localOf3(first.components)?.position ?? [0, 0, 0];
  return { ...made, raise: { id: first.id, position: [from[0], places(from[1] + raise, 4), from[2]] } };
}

function placed(name: string, stem: Limb, box: Box | undefined): NewBone {
  const end = tipOf(stem);
  const side = sideOf(name);
  const onItsSide = side !== 0 && sideOf(stem.name) === side;
  const at = PLACES.find((p) => p.words.test(name));
  if (box && at && !onItsSide) {
    const [w, h, d] = [box.high[0] - box.low[0], box.high[1] - box.low[1], box.high[2] - box.low[2]];
    const back = /\b(front|fore)\b/.test(name) ? 0.2 : /\b(back|hind|rear)\b/.test(name) ? 0.8 : at.back;
    const long = Math.max(0.08, h * at.long);
    return {
      position: each([box.low[0] + w * HALF * (1 + side * at.out), box.low[1] + h * at.up, box.low[2] + d * back], (n) => places(n, 3)),
      tip: each([at.way[0] * side, at.way[1], at.way[2]], (n) => places(n * long, 3)),
    };
  }
  if (!end) return { tip: [0, 0.3, 0] };
  if (POINTS_FORWARD.test(name)) return { tip: [0, 0, places(-Math.max(0.05, length(end) * 0.5), 3)] };
  return { tip: each(end, (n) => places(n * 0.85, 3)) };
}

const firstBone = (body: Body, bone: Limb): Limb => {
  const above = body.bones.find((b) => b.id === bone.parent);
  return above ? firstBone(body, above) : bone;
};

interface Box {
  low: Vec3;
  high: Vec3;
}

/** The box around the shapes that hang from a bone, seen from its joint. */
function boxOf(body: Body, bone: Limb, sizeOf: (mesh: string) => Vec3): Box | undefined {
  const corners = body.parts
    .filter((p) => p.parent === bone.id)
    .flatMap((p) => {
      const half = mul(sizeOf((p.components.MeshRenderer as { mesh?: string }).mesh ?? ''), HALF);
      return boxCorners(localOf3(p.components) ?? T3_IDENTITY, mul(half, -1), half);
    });
  if (corners.length === 0) return undefined;
  const of = (f: (...n: number[]) => number) => each([0, 1, 2], (i) => f(...corners.map((c) => c[i] as number)));
  return { low: of(Math.min), high: of(Math.max) };
}
