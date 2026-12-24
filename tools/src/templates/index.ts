import { foxDash } from './fox-dash.ts';
import type { Template } from './kit.ts';
import { lanternNight } from './lantern-night.ts';
import { moonUnderTheHill } from './moon-under-the-hill.ts';
import { tinGarden } from './tin-garden.ts';
import { treasureTrail } from './treasure-trail.ts';
import { whereTheWindSleeps } from './where-the-wind-sleeps.ts';

/** The games that "New project" offers as a start, apart from the hand-made examples. */
export const TEMPLATES: readonly Template[] = [foxDash, tinGarden, moonUnderTheHill, whereTheWindSleeps, treasureTrail, lanternNight];
