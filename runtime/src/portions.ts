/** Long work on the page's own thread, in portions that are too short to be seen. */

/** Milliseconds of work before the page gets its turn. */
const PORTION_MS = 5;

/** The other side of the page's event loop: no `setTimeout`, which waits longer and longer when it is called again and again. */
export function turn(): Promise<void> {
  return new Promise((done) => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => {
      port1.close();
      done();
    };
    port2.postMessage(0);
  });
}

/** Does all of the work at once. */
export function finish<T>(work: Iterator<unknown, T>): T {
  for (;;) {
    const r = work.next();
    if (r.done) return r.value;
  }
}

/** Does the work while the page goes on. `goOn` is asked after each portion, and the work ends with an error when it says no. */
export async function inPortions<T>(work: Iterator<unknown, T>, goOn: () => boolean): Promise<T> {
  let since = performance.now();
  for (;;) {
    const r = work.next();
    if (r.done) return r.value;
    if (performance.now() - since <= PORTION_MS) continue;
    await turn();
    if (!goOn()) throw new Error('the game was closed');
    since = performance.now();
  }
}
