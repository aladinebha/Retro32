/** Connects a `Store` to a component: the component renders again whenever the value changes. */
import { useEffect, useState } from 'preact/hooks';
import type { Store } from './store.ts';

export function useStore<T>(store: Store<T>): T {
  const [value, setValue] = useState(() => store.get());
  useEffect(() => {
    // The value may have changed between the render and this effect.
    setValue(store.get());
    return store.subscribe(() => setValue(store.get()));
  }, [store]);
  // When the component is given another store, show its value straight away instead of the old one for a frame.
  return store.get() === value ? value : store.get();
}

/** Renders again only when the picked part of the value changes (compared with `Object.is`). */
export function useSelected<T, S>(store: Store<T>, pick: (value: T) => S): S {
  const [, tick] = useState(0);
  useEffect(() => {
    let last = pick(store.get());
    return store.subscribe(() => {
      const next = pick(store.get());
      if (!Object.is(next, last)) {
        last = next;
        tick((n) => n + 1);
      }
    });
  }, [store, pick]);
  return pick(store.get());
}

/** Whether a media query matches now, and again whenever that changes. */
export function useMedia(query: string): boolean {
  const [matches, setMatches] = useState(() => globalThis.matchMedia(query).matches);
  useEffect(() => {
    const list = globalThis.matchMedia(query);
    const on = () => setMatches(list.matches);
    on();
    list.addEventListener('change', on);
    return () => list.removeEventListener('change', on);
  }, [query]);
  return matches;
}
