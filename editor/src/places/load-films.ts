/** The Cinematic Studio is a part of the page that loads when somebody first opens a cinematic. */
import { useEffect, useState } from 'preact/hooks';
import { messageOf, toast } from '../toasts.ts';

type FilmPart = typeof import('../film-studio.ts');
let loaded: FilmPart | undefined;

/** The part, when it is there. */
export const filmPart = (): FilmPart | undefined => loaded;

export function useFilms(wanted: boolean): FilmPart | undefined {
  const [part, setPart] = useState<FilmPart | undefined>(loaded);
  useEffect(() => {
    if (!wanted || part) return;
    let live = true;
    import('../film-studio.ts').then(
      (m) => {
        loaded = m;
        if (live) setPart(m);
      },
      (e) => toast('error', `Could not load the Cinematic Studio: ${messageOf(e)}`),
    );
    return () => {
      live = false;
    };
  }, [wanted, part]);
  return part;
}
