/**
 * Which things a camera, the sun or a wet ground can see at all: what is certainly out of their picture is not drawn.
 * A thing counts as the ball around its mesh, so a few are drawn that are only nearly in the picture, and never one too few.
 */

/** A ball around a mesh: its middle and its radius. */
export type Ball = readonly [number, number, number, number];

/** Words of a vertex; the first three are its place. */
const WORDS = 9;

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

/** Whether something of the ball, put where `model` says (column by column), may be in the picture. */
export function mayBeSeen(sides: Sides, ball: Ball, model: ArrayLike<number>): boolean {
  const [bx, by, bz, radius] = ball;
  const x = model[0]! * bx + model[4]! * by + model[8]! * bz + model[12]!;
  const y = model[1]! * bx + model[5]! * by + model[9]! * bz + model[13]!;
  const z = model[2]! * bx + model[6]! * by + model[10]! * bz + model[14]!;
  // How long the longest line of the ball can become: exact for a thing that is turned and stretched, and a little more for one that leans.
  let square = 0;
  for (let i = 0; i < 12; i += 4) {
    let sum = 0;
    for (let k = 0; k < 12; k += 4) sum += Math.abs(model[i]! * model[k]! + model[i + 1]! * model[k + 1]! + model[i + 2]! * model[k + 2]!);
    square = Math.max(square, sum);
  }
  const reach = radius * Math.sqrt(square);
  for (let i = 0; i < 24; i += 4) if (sides[i]! * x + sides[i + 1]! * y + sides[i + 2]! * z + sides[i + 3]! < -reach) return false;
  return true;
}
