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

/** Rotations as angles in degrees: applied in the order Y, then X, then Z (yaw, pitch, roll). */
export { eulerToQuat, quatToEuler } from '@retro32/runtime';
