/** Places, turns and sizes in space, as far as the importer needs them. A turn is [x, y, z, w]; a matrix has 16 numbers, column by column. */

export type Numbers = ArrayLike<number>;

/** A turn after another one: what `b` turns, `a` turns on. */
export function turnBy(a: Numbers, b: Numbers): number[] {
  const [ax, ay, az, aw] = a as unknown as [number, number, number, number];
  const [bx, by, bz, bw] = b as unknown as [number, number, number, number];
  return [
    aw * bx + ax * bw + ay * bz - az * by,
    aw * by - ax * bz + ay * bw + az * bx,
    aw * bz + ax * by - ay * bx + az * bw,
    aw * bw - ax * bx - ay * by - az * bz,
  ];
}

export const back = (q: Numbers): number[] => [-(q[0] as number), -(q[1] as number), -(q[2] as number), q[3] as number];

export function turned(q: Numbers, p: Numbers): number[] {
  const [x, y, z, w] = q as unknown as [number, number, number, number];
  const [px, py, pz] = p as unknown as [number, number, number];
  const [a, b, c] = [2 * (y * pz - z * py), 2 * (z * px - x * pz), 2 * (x * py - y * px)];
  return [px + w * a + y * c - z * b, py + w * b + z * a - x * c, pz + w * c + x * b - y * a];
}

/** How far two turns are apart, in radians. */
export const apart = (a: Numbers, b: Numbers): number => {
  const d = Math.abs([0, 1, 2, 3].reduce((sum, i) => sum + (a[i] as number) * (b[i] as number), 0));
  return 2 * Math.acos(Math.min(d, 1));
};

/** From one turn to another, the short way. */
export function between(a: Numbers, b: Numbers, k: number): number[] {
  const dot = [0, 1, 2, 3].reduce((sum, i) => sum + (a[i] as number) * (b[i] as number), 0);
  const sign = dot < 0 ? -1 : 1;
  const angle = Math.acos(Math.min(Math.abs(dot), 1));
  const [p, q] = angle < 1e-4 ? [1 - k, k] : [Math.sin((1 - k) * angle) / Math.sin(angle), Math.sin(k * angle) / Math.sin(angle)];
  const out = [0, 1, 2, 3].map((i) => p * (a[i] as number) + sign * q * (b[i] as number));
  const l = Math.hypot(...out);
  return out.map((v) => v / l);
}

/** The angles about x, y and z of a turn; a thing is turned about z first, then about x, then about y, as the engine does it. */
export function anglesOf(q: Numbers): [number, number, number] {
  const [x, y, z, w] = q as unknown as [number, number, number, number];
  const m12 = 2 * (y * z - x * w);
  const pitch = Math.asin(-Math.max(-1, Math.min(1, m12)));
  if (Math.abs(m12) < 0.9999999)
    return [pitch, Math.atan2(2 * (x * z + y * w), 1 - 2 * (x * x + y * y)), Math.atan2(2 * (x * y + z * w), 1 - 2 * (x * x + z * z))];
  return [pitch, Math.atan2(-2 * (x * z - y * w), 1 - 2 * (y * y + z * z)), 0];
}

export function turnOf([x, y, z]: readonly [number, number, number]): number[] {
  const about = (axis: number, angle: number): number[] => [0, 1, 2].map((i) => (i === axis ? Math.sin(angle / 2) : 0)).concat(Math.cos(angle / 2));
  return turnBy(turnBy(about(1, y), about(0, x)), about(2, z));
}

export interface Place {
  position: number[];
  rotation: number[];
  scale: number[];
}
export const NOWHERE: Place = { position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] };

/** A place that is seen from another one, as the engine puts them together: sizes go along the thing's own axes. */
export function inside(outer: Place, inner: Place): Place {
  const moved = turned(
    outer.rotation,
    inner.position.map((v, i) => v * (outer.scale[i] as number)),
  );
  return {
    position: moved.map((v, i) => v + (outer.position[i] as number)),
    rotation: turnBy(outer.rotation, inner.rotation),
    scale: inner.scale.map((v, i) => v * (outer.scale[i] as number)),
  };
}

export function matrixOf({ position, rotation, scale }: Place): number[] {
  const columns = [0, 1, 2].map((i) =>
    turned(
      rotation,
      [0, 1, 2].map((k) => (k === i ? (scale[i] as number) : 0)),
    ),
  );
  return [...columns.flatMap((c) => [...c, 0]), ...position, 1];
}

export function times(a: Numbers, b: Numbers): number[] {
  const out: number[] = [];
  for (let c = 0; c < 4; c++)
    for (let r = 0; r < 4; r++) out.push([0, 1, 2, 3].reduce((sum, k) => sum + (a[k * 4 + r] as number) * (b[c * 4 + k] as number), 0));
  return out;
}

export function moved(m: Numbers, [x, y, z]: Numbers & Iterable<number>, w = 1): number[] {
  return [0, 1, 2].map(
    (r) => (m[r] as number) * (x as number) + (m[4 + r] as number) * (y as number) + (m[8 + r] as number) * (z as number) + (m[12 + r] as number) * w,
  );
}

/** What the upper part of a matrix does to a direction that stands on a surface; its length means nothing. */
export function stands(m: Numbers, n: Numbers & Iterable<number>): number[] {
  const c = [0, 1, 2].map((i) => [m[i * 4] as number, m[i * 4 + 1] as number, m[i * 4 + 2] as number]) as [number[], number[], number[]];
  const cross = (a: number[], b: number[]): number[] =>
    [0, 1, 2].map((i) => (a[(i + 1) % 3] as number) * (b[(i + 2) % 3] as number) - (a[(i + 2) % 3] as number) * (b[(i + 1) % 3] as number));
  const [x, y, z] = n;
  const k = [cross(c[1], c[2]), cross(c[2], c[0]), cross(c[0], c[1])] as [number[], number[], number[]];
  return [0, 1, 2].map((r) => (k[0][r] as number) * (x as number) + (k[1][r] as number) * (y as number) + (k[2][r] as number) * (z as number));
}

export const mirrors = (m: Numbers): boolean => {
  const [a, b, c, , d, e, f, , g, h, i] = m as unknown as number[] as [number, number, number, number, number, number, number, number, number, number, number];
  return a * (e * i - f * h) - d * (b * i - c * h) + g * (b * f - c * e) < 0;
};

/** What takes a matrix back that turns, moves and makes larger. */
export function inverseOf(m: readonly number[]): number[] {
  const at = (r: number, c: number): number => m[c * 4 + r] as number;
  const cofactor = (r: number, c: number): number =>
    at((r + 1) % 3, (c + 1) % 3) * at((r + 2) % 3, (c + 2) % 3) - at((r + 1) % 3, (c + 2) % 3) * at((r + 2) % 3, (c + 1) % 3);
  const det = [0, 1, 2].reduce((sum, c) => sum + at(0, c) * cofactor(0, c), 0);
  const out = new Array<number>(16).fill(0);
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) out[c * 4 + r] = cofactor(c, r) / det;
  for (let r = 0; r < 3; r++) out[12 + r] = -[0, 1, 2].reduce((sum, c) => sum + (out[c * 4 + r] as number) * at(c, 3), 0);
  out[15] = 1;
  return out;
}
