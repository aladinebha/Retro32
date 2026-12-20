/**
 * What a command line process must close before it ends: every host (and with it Chrome and its throwaway profile folder).
 *
 * `retro32 relay` and `retro32 host` hear Ctrl-C and `kill` through the abort signal and finish by themselves. The commands that
 * do not (`serve`, `call`, `check`, `test`, `mcp <folder>`) would leave Chrome and its profile folder behind when the process
 * is ended in the middle of a game, so the entry point calls `closeAll()` for whatever is still open a moment after the signal.
 */
const open = new Set<() => Promise<void>>();

/** Remembers a close function until it has been called; returns the function that forgets it. */
export function closeOnExit(close: () => Promise<void>): () => void {
  open.add(close);
  return () => {
    open.delete(close);
  };
}

/** Closes everything that is still open, all at once, and waits at most `ms` for it. Errors are not reported: the process ends anyway. */
export async function closeAll(ms = 4000): Promise<void> {
  const all = [...open].map((close) => close().catch(() => undefined));
  await Promise.race([Promise.all(all), new Promise<void>((resolve) => setTimeout(resolve, ms).unref())]);
}

/** How many close functions are waiting (for tests). */
export function openCount(): number {
  return open.size;
}
