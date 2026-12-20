/**
 * The service worker of the runtime origin. It exists for one purpose: to serve the game the editor is playing.
 *
 * A request for `/game/edit-...` is answered from the cache the runtime page filled (`edit-game.ts`), never from the
 * network: a file that is not stored is a 404, a path that is not the name of a file is a 400. Every other request
 * (the page, the script Worker, the core, the games that ship with the build) gets no answer from here and goes to
 * the network as if this worker did not exist.
 *
 * The answers carry the headers a server sends for a file under `/game/`, the Worker's strict policy among them,
 * and the worker's own file is served with that policy as well (no network, nothing to import). It holds no state
 * and keeps no copy of anything; the browser may stop and restart it whenever it likes.
 */
import { answerEdit, EDIT_CACHE, EDIT_PATH_PREFIX } from './edit-game.ts';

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

// A new version replaces the old one at once, and takes over the pages that are open (the one that registered it among them).
sw.addEventListener('install', (event) => {
  event.waitUntil(sw.skipWaiting());
});
sw.addEventListener('activate', (event) => {
  event.waitUntil(sw.clients.claim());
});

sw.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (url.origin !== sw.location.origin || !url.pathname.startsWith(EDIT_PATH_PREFIX)) return;
  event.respondWith(caches.open(EDIT_CACHE).then((cache) => answerEdit(event.request.method, url.pathname, sw.location.origin, cache)));
});
