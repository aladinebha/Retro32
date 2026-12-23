/**
 * Rotations as people write them and as the project file has them. Angles are degrees about x, y and z; a thing is turned about its z first (it rolls),
 * then about its x (it pitches), then about its y (yaw), as the core turns the bones of a character (`Quat::from_turn`). A quaternion is [x, y, z, w].
 */

export type Turn = readonly [number, number, number];
export type Quat = readonly [number, number, number, number];

const DEG = Math.PI / 180;

/** Angles in degrees as a unit quaternion. */
export function eulerToQuat(degrees: Turn): [number, number, number, number] {
  const [x, y, z] = degrees.map((d) => (d * DEG) / 2) as [number, number, number];
  const [c1, c2, c3] = [Math.cos(x), Math.cos(y), Math.cos(z)];
  const [s1, s2, s3] = [Math.sin(x), Math.sin(y), Math.sin(z)];
  return [s1 * c2 * c3 + c1 * s2 * s3, c1 * s2 * c3 - s1 * c2 * s3, c1 * c2 * s3 - s1 * s2 * c3, c1 * c2 * c3 + s1 * s2 * s3];
}

/** The angles in degrees of a quaternion. The one about x is within ±90. */
export function quatToEuler(q: Quat): [number, number, number] {
  const [x, y, z, w] = q;
  const len = Math.hypot(x, y, z, w) || 1;
  const [qx, qy, qz, qw] = [x / len, y / len, z / len, w / len];
  const m11 = 1 - 2 * (qy * qy + qz * qz);
  const m13 = 2 * (qx * qz + qy * qw);
  const m21 = 2 * (qx * qy + qz * qw);
  const m22 = 1 - 2 * (qx * qx + qz * qz);
  const m23 = 2 * (qy * qz - qx * qw);
  const m31 = 2 * (qx * qz - qy * qw);
  const m33 = 1 - 2 * (qx * qx + qy * qy);
  const ex = Math.asin(-Math.max(-1, Math.min(1, m23)));
  if (Math.abs(m23) < 0.9999999) return [ex / DEG, Math.atan2(m13, m33) / DEG, Math.atan2(m21, m22) / DEG];
  return [ex / DEG, Math.atan2(-m31, m11) / DEG, 0];
}

/** Turned by `b` first and then by `a`: what a child with the rotation `b` has when its parent has `a`. */
export function turned(a: Quat, b: Quat): [number, number, number, number] {
  return [
    a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
    a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
    a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
    a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
  ];
}

/** The rotation that undoes a unit quaternion. */
export const undone = (q: Quat): [number, number, number, number] => [-q[0], -q[1], -q[2], q[3]];

/** A point, turned about the origin. */
export function turnPoint(q: Quat, p: Turn): [number, number, number] {
  const [x, y, z, w] = q;
  const [a, b, c] = [2 * (y * p[2] - z * p[1]), 2 * (z * p[0] - x * p[2]), 2 * (x * p[1] - y * p[0])];
  return [p[0] + w * a + y * c - z * b, p[1] + w * b + z * a - x * c, p[2] + w * c + x * b - y * a];
}
