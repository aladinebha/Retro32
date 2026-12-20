/**
 * The editor's service worker: it keeps the editor's files so the page opens without a network, and nothing else.
 *
 * Every file of the build is stored when the worker installs (`__PRECACHE__`, written by `tools/src/build-editor.ts`),
 * under a cache name that carries the build (`__BUILD_ID__`), so a new build is a new cache and the old one is deleted.
 * A request is answered from the network when the network answers, and from the stored copy when it does not (offline,
 * or no answer within `NETWORK_MS`). It only ever answers for its own scope, `/editor/`, and for GET requests.
 *
 * Projects are not stored here: they live in the origin's private file system or IndexedDB (see `storage/`).
 * The service worker that serves a game being played is a different one, on the runtime origin (ADR 0013).
 */

declare const __BUILD_ID__: string;
declare const __PRECACHE__: string[];

interface WorkerEvent extends Event {
  waitUntil(work: Promise<unknown>): void;
}
interface FetchEvent extends WorkerEvent {
  readonly request: Request;
  respondWith(response: Promise<Response> | Response): void;
}
interface WorkerScope {
  readonly location: Location;
  readonly clients: { claim(): Promise<void> };
  skipWaiting(): Promise<void>;
  addEventListener(type: 'install' | 'activate', listener: (event: WorkerEvent) => void): void;
  addEventListener(type: 'fetch', listener: (event: FetchEvent) => void): void;
}
const sw = self as unknown as WorkerScope;

const PREFIX = 'retro32-editor-';
const CACHE = `${PREFIX}${__BUILD_ID__}`;
/** How long to wait for the network before using the stored copy. */
const NETWORK_MS = 6000;

sw.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE);
      // `reload` skips the browser's own HTTP cache, so what is stored is what the server has now.
      await cache.addAll(__PRECACHE__.map((url) => new Request(url, { cache: 'reload' })));
      await sw.skipWaiting();
    })(),
  );
});

sw.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      for (const name of await caches.keys()) if (name.startsWith(PREFIX) && name !== CACHE) await caches.delete(name);
      await sw.clients.claim();
    })(),
  );
});

async function fromNetwork(request: Request): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), NETWORK_MS);
  try {
    return await fetch(request, { signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function answer(request: Request): Promise<Response> {
  const cache = await caches.open(CACHE);
  try {
    const response = await fromNetwork(request);
    // Keep the newest copy of what the page asked for, but only a plain answer: not an error, not a redirect, not a partial body.
    if (response.status === 200 && response.type === 'basic') void cache.put(request, response.clone()).catch(() => undefined);
    return response;
  } catch {
    const stored = (await cache.match(request, { ignoreSearch: true })) ?? (request.mode === 'navigate' ? await cache.match('./') : undefined);
    return (
      stored ??
      new Response('The editor is offline and this file is not stored yet.', { status: 503, headers: { 'content-type': 'text/plain; charset=utf-8' } })
    );
  }
}

sw.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== sw.location.origin) return;
  event.respondWith(answer(request));
});
