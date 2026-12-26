/**
 * The runtime page's side of `putGame`: check what the editor sent, make sure the service worker that serves it is
 * running, and replace the stored game (ADR 0013).
 *
 * The message has been shape-checked by `toRuntime` before it gets here; this adds what a shape cannot say: sizes in
 * bytes and in total, and one file per name. Only one edited game is kept: a new one removes the old one first, so a
 * script of the previous project never survives into the next.
 */
import { LIMITS } from '@retro32/scripting/limits';
import type { ToRuntime } from '@retro32/scripting/shell-messages';
import { artType, EDIT_CACHE, EDIT_SW_URL, editKey, soundType } from './edit-game.ts';

export type PutGame = Extract<ToRuntime, { type: 'putGame' }>;

const utf8 = new TextEncoder();

/** What is wrong with a game the editor handed over, in a sentence, or `undefined` when it can be stored. */
export function problemWithGame(m: PutGame): string | undefined {
  const seen = new Set<string>();
  let total = 0;
  let maps = 0;
  for (const s of m.scripts) {
    if (seen.has(s.id)) return `the script "${s.id}" was sent twice`;
    seen.add(s.id);
    const bytes = utf8.encode(s.code).length;
    if (bytes > LIMITS.scriptBytes) return `the compiled script "${s.id}" is ${bytes} bytes; the limit is ${LIMITS.scriptBytes}`;
    total += bytes;
    maps += s.map?.length ?? 0;
  }
  if (total > LIMITS.totalScriptBytes) return `the compiled scripts total ${total} bytes; the limit is ${LIMITS.totalScriptBytes}`;
  if (maps > LIMITS.editMapsTotalChars) return `the source maps total ${maps} characters; the limit is ${LIMITS.editMapsTotalChars}`;
  let assets = 0;
  for (const p of m.pictures ?? []) {
    if (seen.has(p.source)) return `the file "${p.source}" was sent twice`;
    seen.add(p.source);
    assets += p.data.length;
  }
  for (const s of m.sounds ?? []) {
    if (seen.has(s.source)) return `the sound "${s.source}" was sent twice`;
    seen.add(s.source);
    assets += s.data.length;
  }
  if (assets > LIMITS.editAssetsTotalBytes) return `the pictures, models and sounds total ${assets} bytes; the limit is ${LIMITS.editAssetsTotalBytes}`;
  return undefined;
}

const wait = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));

/**
 * Registers the service worker (once; later calls find it) and waits until it controls this page, so that the page's
 * own requests for the game reach it. Returns what is wrong, or `undefined`.
 */
export async function ensureServiceWorker(timeoutMs = 10_000): Promise<string | undefined> {
  const container = typeof navigator === 'undefined' ? undefined : navigator.serviceWorker;
  if (!container) return 'this browser cannot run a service worker for the game page, which playing a project from the editor needs';
  try {
    await container.register(EDIT_SW_URL, { scope: '/', updateViaCache: 'none' });
  } catch (e) {
    return `the service worker could not be registered: ${e instanceof Error ? e.message : String(e)}`;
  }
  const active = await Promise.race([container.ready.then(() => true), wait(timeoutMs).then(() => false)]);
  if (!active) return 'the service worker did not start in time';
  if (container.controller) return undefined;
  // Activation claims the open pages; the event may still be on its way.
  await new Promise<void>((done) => {
    const timer = setTimeout(done, timeoutMs);
    container.addEventListener(
      'controllerchange',
      () => {
        clearTimeout(timer);
        done();
      },
      { once: true },
    );
  });
  return container.controller ? undefined : 'the service worker started but does not control this page; reload the page and try again';
}

/** Replaces the stored game with `m`. The answer says whether it can be loaded now. */
export async function putEditGame(m: PutGame): Promise<{ ok: boolean; message: string }> {
  const problem = problemWithGame(m);
  if (problem) return { ok: false, message: problem };
  const unavailable = await ensureServiceWorker();
  if (unavailable) return { ok: false, message: unavailable };
  if (typeof caches === 'undefined') return { ok: false, message: 'this browser has no Cache storage for the game page' };
  try {
    const cache = await caches.open(EDIT_CACHE);
    // One edited game at a time, and never a mix of two: everything stored goes first.
    for (const key of await cache.keys()) await cache.delete(key);
    const origin = location.origin;
    const put = (name: string, type: string, body: BodyInit): Promise<void> =>
      cache.put(editKey(origin, m.game, name), new Response(body, { headers: { 'content-type': type } }));
    await put('project.json', 'application/json', m.project);
    for (const s of m.scripts) {
      await put(`scripts/${s.id}.js`, 'text/javascript', s.code);
      if (s.map !== undefined) await put(`scripts/${s.id}.js.map`, 'application/json', s.map);
    }
    for (const p of m.pictures ?? []) await put(p.source, artType(p.source), p.data as Uint8Array<ArrayBuffer>);
    for (const s of m.sounds ?? []) await put(s.source, soundType(s.source), s.data as Uint8Array<ArrayBuffer>);
    return { ok: true, message: '' };
  } catch (e) {
    // A game stored in part would load as a different game; none is better.
    await caches.delete(EDIT_CACHE).catch(() => undefined);
    return { ok: false, message: `the game could not be stored: ${e instanceof Error ? e.message : String(e)}`.slice(0, 1900) };
  }
}
