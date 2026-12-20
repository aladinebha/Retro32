/** Numbers for the inspector: how they are shown and typed, and rotations as angles. */

export type Vec3 = readonly [number, number, number];
export type Quat = readonly [number, number, number, number];

export const DEG = Math.PI / 180;

/** A number as short as it can be while keeping what a person would type: at most 6 decimals, no trailing zeros. */
export function fmt(n: number): string {
  if (!Number.isFinite(n)) return String(n);
  const s = Number(n.toFixed(6));
  return Object.is(s, -0) ? '0' : String(s);
}

/** A number typed by a person: a comma may be the decimal mark; nothing else is guessed. `undefined` when it is not a finite number. */
export function parseNumber(text: string): number | undefined {
  const t = text.trim().replace(',', '.');
  if (t === '' || !/^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(t)) return undefined;
  const n = Number(t);
  return Number.isFinite(n) ? n : undefined;
}

/** Radians to degrees, rounded to what a float32 file can hold sensibly. */
export const toDegrees = (rad: number): number => Number((rad / DEG).toFixed(6));
export const toRadians = (deg: number): number => Number((deg * DEG).toPrecision(9));

/** A rotation given as angles in degrees (applied in the order Y, then X, then Z: yaw, pitch, roll) as a unit quaternion [x, y, z, w]. */
export function eulerToQuat(degrees: Vec3): [number, number, number, number] {
  const [x, y, z] = degrees.map((d) => d * DEG) as [number, number, number];
  const c1 = Math.cos(x / 2);
  const c2 = Math.cos(y / 2);
  const c3 = Math.cos(z / 2);
  const s1 = Math.sin(x / 2);
  const s2 = Math.sin(y / 2);
  const s3 = Math.sin(z / 2);
  return [s1 * c2 * c3 + c1 * s2 * s3, c1 * s2 * c3 - s1 * c2 * s3, c1 * c2 * s3 - s1 * s2 * c3, c1 * c2 * c3 + s1 * s2 * s3];
}

/** The angles in degrees (same order) of a unit quaternion [x, y, z, w]. Pitch is within ±90°. */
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
