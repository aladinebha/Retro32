/** The map of the story is a part of the page that loads when somebody first opens it. */
import { useEffect, useState } from 'preact/hooks';
import { messageOf, toast } from '../../toasts.ts';

type MapPart = typeof import('./story-map.tsx');
let loaded: MapPart | undefined;

export function useStoryMap(wanted: boolean): MapPart | undefined {
  const [part, setPart] = useState<MapPart | undefined>(loaded);
  useEffect(() => {
    if (!wanted || part) return;
    let live = true;
    import('./story-map.tsx').then(
      (m) => {
        loaded = m;
        if (live) setPart(m);
      },
      (e) => toast('error', `Could not load the map of the story: ${messageOf(e)}`),
    );
    return () => {
      live = false;
    };
  }, [wanted, part]);
  return part;
}
