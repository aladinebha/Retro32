/**
 * Which things a camera, the sun or a wet ground can see at all: what is certainly out of their picture is not drawn.
 * A thing counts as the ball around its mesh, so a few are drawn that are only nearly in the picture, and never one too few.
 */

/** A ball around a mesh: its middle and its radius. */
export type Ball = readonly [number, number, number, number];

/** Words of a vertex; the first three are its place. */
const WORDS = 9;
/** Bytes of what a corner of a mesh that bends hangs from: four bones, and how much. */
const BENDS = 8;

export function ballOf(vertices: Float32Array): Ball {
  if (vertices.length === 0) return [0, 0, 0, 0];
  const low = [Infinity, Infinity, Infinity];
  const high = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < vertices.length; i += WORDS)
    for (let k = 0; k < 3; k++) {
      const v = vertices[i + k]!;
      if (v < low[k]!) low[k] = v;
      if (v > high[k]!) high[k] = v;
    }
  const [x, y, z] = low.map((v, k) => (v + high[k]!) / 2) as [number, number, number];
  let far = 0;
  for (let i = 0; i < vertices.length; i += WORDS) far = Math.max(far, (vertices[i]! - x) ** 2 + (vertices[i + 1]! - y) ** 2 + (vertices[i + 2]! - z) ** 2);
  return [x, y, z, Math.sqrt(far)];
}

/** The sides of a picture, four numbers for each, pointing inwards and of length one. */
export type Sides = Float32Array;

/** How much wider than the picture is looked: corners that are put on a coarse grid move a little. */
const WIDER = 1.05;

/** The sides of what `projection * view` shows; both are column by column. The depth may go from -1 or from 0. */
export function sidesOf(projection: ArrayLike<number>, view: ArrayLike<number>, out: Sides = new Float32Array(24)): Sides {
  const row = (r: number): number[] => [0, 1, 2, 3].map((c) => [0, 1, 2, 3].reduce((sum, k) => sum + projection[k * 4 + r]! * view[c * 4 + k]!, 0));
  const w = row(3);
  for (let axis = 0; axis < 3; axis++) {
    const along = row(axis);
    for (const [i, sign] of [1, -1].entries()) {
      const side = w.map((v, k) => v * (axis < 2 ? WIDER : 1) + sign * along[k]!);
      const long = Math.hypot(side[0]!, side[1]!, side[2]!) || 1;
      out.set(
        side.map((v) => v / long),
        (axis * 2 + i) * 4,
      );
    }
  }
  return out;
}

/** How long the longest line of length one can become: exact for a thing that is turned and stretched, and a little more for one that leans. */
function longest(model: ArrayLike<number>): number {
  let square = 0;
  for (let i = 0; i < 12; i += 4) {
    let sum = 0;
    for (let k = 0; k < 12; k += 4) sum += Math.abs(model[i]! * model[k]! + model[i + 1]! * model[k + 1]! + model[i + 2]! * model[k + 2]!);
    square = Math.max(square, sum);
  }
  return Math.sqrt(square);
}

/** The ball where `model` puts it (column by column). */
export function placed(ball: Ball, model: ArrayLike<number>): Ball {
  const [x, y, z, radius] = ball;
  return [
    model[0]! * x + model[4]! * y + model[8]! * z + model[12]!,
    model[1]! * x + model[5]! * y + model[9]! * z + model[13]!,
    model[2]! * x + model[6]! * y + model[10]! * z + model[14]!,
    radius * longest(model),
  ];
}

/** How far from each bone the corners are that hang from it, for a mesh that bends. `rest` takes a corner to a bone, column by column, one matrix for each. */
export function reachOfBones(vertices: Float32Array, bends: Uint8Array, rest: Float32Array): Float32Array {
  const out = new Float32Array(rest.length / 16);
  for (let i = 0; i < vertices.length / WORDS; i++) {
    const [x, y, z] = [vertices[i * WORDS]!, vertices[i * WORDS + 1]!, vertices[i * WORDS + 2]!];
    for (let k = 0; k < 4; k++) {
      if (bends[i * BENDS + 4 + k] === 0) continue;
      const bone = bends[i * BENDS + k]!;
      const m = bone * 16;
      let square = 0;
      for (let r = 0; r < 3; r++) square += (rest[m + r]! * x + rest[m + 4 + r]! * y + rest[m + 8 + r]! * z + rest[m + 12 + r]!) ** 2;
      if (square > out[bone]!) out[bone] = square;
    }
  }
  return out.map(Math.sqrt);
}

/** One bone, column by column. */
const TURNED = new Float32Array(16);

/** A ball around a mesh that bends: every corner lies between the places where its bones want it. `bones` are rows, twelve numbers for each. */
export function aroundBones(bones: ArrayLike<number>, first: number, reach: Float32Array): Ball {
  const low = [Infinity, Infinity, Infinity];
  const high = [-Infinity, -Infinity, -Infinity];
  for (let b = 0; b < reach.length; b++) {
    if (reach[b] === 0) continue;
    for (let k = 0; k < 12; k++) TURNED[(k % 4) * 4 + (k >> 2)] = bones[(first + b) * 12 + k]!;
    const far = reach[b]! * longest(TURNED);
    for (let r = 0; r < 3; r++) {
      low[r] = Math.min(low[r]!, TURNED[12 + r]! - far);
      high[r] = Math.max(high[r]!, TURNED[12 + r]! + far);
    }
  }
  const [x, y, z] = low.map((v, r) => (v + high[r]!) / 2) as [number, number, number];
  return [x, y, z, Math.hypot(high[0]! - x, high[1]! - y, high[2]! - z)];
}

/** A thing that is asked how far away it is: `near` is where it begins before the eye, `holes` that parts of it are cut out. */
export interface Asked {
  which: number;
  near: number;
  holes: boolean;
}

/**
 * The order in which that costs least: what is near hides what is far, so that nothing has to be worked out for it, and what is solid is quicker than
 * what has holes, for which each pixel asks a picture. The same is nearest in the end, whatever the order was.
 */
export function nearFirst(all: Asked[]): number[] {
  return all.sort((a, b) => Number(a.holes) - Number(b.holes) || a.near - b.near || a.which - b.which).map((it) => it.which);
}

/** Whether something of the ball may be in the picture. */
export function mayBeSeen(sides: Sides, [x, y, z, radius]: Ball): boolean {
  for (let i = 0; i < 24; i += 4) if (sides[i]! * x + sides[i + 1]! * y + sides[i + 2]! * z + sides[i + 3]! < -radius) return false;
  return true;
}
