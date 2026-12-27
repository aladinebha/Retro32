/** A part of the page that loads when somebody first wants it, so that everybody else does not wait for it. */
import { useEffect, useState } from 'preact/hooks';
import { messageOf, toast } from '../toasts.ts';

/** Gives a hook with the part, once it is wanted and there, and a function that gives it when it is there already. `name` is for the person: "the map". */
export function lazyPart<P extends object>(
  name: string,
  load: () => Promise<P>,
): readonly [use: (wanted: boolean) => P | undefined, loaded: () => P | undefined] {
  let loaded: P | undefined;
  const use = (wanted: boolean): P | undefined => {
    const [part, setPart] = useState<P | undefined>(loaded);
    useEffect(() => {
      if (!wanted || part) return;
      let live = true;
      load().then(
        (m) => {
          loaded = m;
          if (live) setPart(m);
        },
        (e) => toast('error', `Could not load ${name}: ${messageOf(e)}`),
      );
      return () => {
        live = false;
      };
    }, [wanted, part]);
    return part;
  };
  return [use, () => loaded];
}
