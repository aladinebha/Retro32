/** What a person did to a value that they edited as text, in the form that commands take. */
import type { Json } from '@retro32/commands';

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** The merge patch that makes `after` of `before`: what `after` no longer has is taken out with `null`, and what is the same is left out. */
export function patchBetween(before: unknown, after: Json): Json {
  if (!isObject(before) || !isObject(after)) return after;
  const patch: Record<string, Json> = {};
  for (const key of Object.keys(before)) if (!Object.hasOwn(after, key)) patch[key] = null;
  for (const [key, next] of Object.entries(after)) {
    if (JSON.stringify(before[key]) !== JSON.stringify(next)) patch[key] = patchBetween(before[key], next as Json);
  }
  return patch;
}

/** What a merge patch makes of a value, as `component.set` works it out: `null` takes a value out. */
export function patched(before: unknown, patch: Json): Json {
  if (!isObject(patch)) return patch;
  const out: Record<string, Json> = isObject(before) ? { ...(before as Record<string, Json>) } : {};
  for (const [key, next] of Object.entries(patch)) {
    if (next === null) delete out[key];
    else out[key] = patched(out[key], next as Json);
  }
  return out;
}
