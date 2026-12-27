/** The map of the story and its languages are parts of the page that load when somebody first opens them. */
import { lazyPart } from '../lazy-part.ts';

export const [useStoryMap] = lazyPart('the map of the story', () => import('./story-map.tsx'));
export const [useLanguages] = lazyPart('the languages', () => import('./languages.tsx'));
