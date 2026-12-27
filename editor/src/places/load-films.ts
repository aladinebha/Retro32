/** The Cinematic Studio is a part of the page that loads when somebody first opens a cinematic. */
import { lazyPart } from './lazy-part.ts';

export const [useFilms, filmPart] = lazyPart('the Cinematic Studio', () => import('../film-studio.ts'));
