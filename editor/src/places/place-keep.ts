/** Where a person was in a project: the place, what was selected and open there, and how the scene was looked at. Kept in the browser and not in the project. */
import { browserKeep, type Keep } from '../drafts.ts';
import { isPlace, type PlaceId } from './places.ts';

export interface Whereabouts {
  place: PlaceId;
  scene?: string;
  entity?: number;
  dialogue?: string;
  script?: string;
  /** Story showed the map. */
  map?: boolean;
  /** Story showed the languages. */
  languages?: boolean;
  sheet?: string;
  film?: string;
  /** How each scene was looked at: the numbers of its camera, by `2d/<scene>` or `3d/<scene>`. */
  looks?: Record<string, readonly number[]>;
  /** Where that was, in words, for the start page. */
  note?: string;
}

const keyOf = (project: string): string => `retro32-place/${project}`;

const text = (x: unknown): string | undefined => (typeof x === 'string' && x.length <= 200 ? x : undefined);

/** Reads what was kept; what does not look like it is left out. */
export function whereWas(project: string, keep: Keep | undefined = browserKeep()): Whereabouts | undefined {
  try {
    const raw = JSON.parse(keep?.getItem(keyOf(project)) ?? 'null') as Record<string, unknown> | null;
    if (raw === null || typeof raw !== 'object' || !isPlace(raw.place)) return undefined;
    const looks: Record<string, readonly number[]> = {};
    if (raw.looks !== null && typeof raw.looks === 'object')
      for (const [scene, look] of Object.entries(raw.looks))
        if (Array.isArray(look) && look.length <= 8 && look.every((n) => typeof n === 'number' && Number.isFinite(n))) looks[scene] = look;
    const [scene, dialogue, script, sheet, film, note] = [raw.scene, raw.dialogue, raw.script, raw.sheet, raw.film, raw.note].map(text);
    return {
      place: raw.place,
      looks,
      ...(scene !== undefined ? { scene } : {}),
      ...(typeof raw.entity === 'number' ? { entity: raw.entity } : {}),
      ...(dialogue !== undefined ? { dialogue } : {}),
      ...(script !== undefined ? { script } : {}),
      ...(sheet !== undefined ? { sheet } : {}),
      ...(film !== undefined ? { film } : {}),
      ...(raw.map === true ? { map: true } : {}),
      ...(raw.languages === true ? { languages: true } : {}),
      ...(note !== undefined ? { note } : {}),
    };
  } catch {
    return undefined;
  }
}

export function keepWhere(project: string, where: Whereabouts, keep: Keep | undefined = browserKeep()): void {
  try {
    keep?.setItem(keyOf(project), JSON.stringify(where));
  } catch {
    // Without room in the browser the project opens in its scene.
  }
}

export function forgetWhere(project: string, keep: Keep | undefined = browserKeep()): void {
  try {
    keep?.removeItem(keyOf(project));
  } catch {
    // It was not kept, then.
  }
}
