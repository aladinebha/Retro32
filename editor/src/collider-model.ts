/**
 * The collision shape of something that is scaled. The engine leaves the scale out of collisions (a shape is as large as its numbers say), so a box that
 * a person makes wider would still be bumped into where it was. The editor therefore changes both in one step. Plain functions, tested without a browser.
 */
import type { Json, JsonObject } from '@retro32/commands';

type Components = { [name: string]: unknown };
const obj = (v: unknown): { [name: string]: unknown } => (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as { [name: string]: unknown }) : {});
const numbers = (v: unknown, length: number): number[] | undefined =>
  Array.isArray(v) && v.length === length && v.every((n) => typeof n === 'number' && Number.isFinite(n)) ? (v as number[]) : undefined;
const tidy = (n: number): number => Number(n.toFixed(4)) + 0;
/** The least size that a collision shape may have. */
const LEAST = 0.01;

/**
 * What the collision shape of an entity becomes when `patch` is merged into its transform, or undefined when it stays as it is (the scale does not change,
 * there is no shape, or a scale of nothing says no size).
 */
export function grownCollider(components: Components, transform: string, patch: Json): { name: string; value: JsonObject } | undefined {
  const flat = transform === 'Transform2D';
  const name = flat ? 'Collider2D' : 'Collider3D';
  const shape = obj(components[name]);
  const change = obj(patch);
  if (!Object.hasOwn(change, 'scale') || shape.shape === undefined) return undefined;
  const n = flat ? 2 : 3;
  const one = Array.from({ length: n }, () => 1);
  const was = numbers(obj(components[transform]).scale, n) ?? one;
  const now = change.scale === null ? one : numbers(change.scale, n);
  if (!now || was.some((s) => s === 0) || now.some((s) => s === 0)) return undefined;
  const by = now.map((s, i) => s / (was[i] as number));
  if (by.every((r) => Math.abs(r - 1) < 1e-6)) return undefined;
  const size = numbers(shape.size, n)?.map((s, i) => Math.max(LEAST, tidy(s * Math.abs(by[i] as number))));
  // A ball stays round: it grows with the side that grows the most.
  const radius = typeof shape.radius === 'number' ? Math.max(LEAST, tidy(shape.radius * Math.max(...by.map(Math.abs)))) : undefined;
  const offset = numbers(shape.offset, n)?.map((o, i) => tidy(o * (by[i] as number)));
  return { name, value: { ...(size ? { size } : {}), ...(radius === undefined ? {} : { radius }), ...(offset ? { offset } : {}) } };
}
