/** The cinematics of a project as other parts of it see them: what they name, and what plays them. */
import { type Cinematic, clipsOf, itemsOf } from '@retro32/protocol/cinematic';
import type { AssetFacts } from '@retro32/protocol/story';
import { list, obj } from './defs/util.ts';
import type { RObject } from './json.ts';

export const cinematicsOf = (project: RObject): readonly Cinematic[] => list(project.cinematics) as unknown as Cinematic[];

/** What people call a cinematic. */
export const cinematicName = (c: Cinematic): string => `the cinematic "${c.name ?? c.id}"`;

/** Something that a cinematic names and that stands somewhere else in the project. */
export interface CinematicUse {
  who: string;
  pointer: string;
  /** The scene that it plays in. */
  scene: string;
  what: 'entity' | 'clip' | 'sound' | 'character' | 'scene';
  name: string | number;
  /** For a clip: who plays it. */
  entity?: number;
}

/** Everything that the cinematics name. */
export function* usesInCinematics(project: RObject): Generator<CinematicUse> {
  for (const [i, c] of cinematicsOf(project).entries()) {
    const use = (what: CinematicUse['what'], name: string | number | undefined, at: string, entity?: number): CinematicUse[] =>
      name === undefined
        ? []
        : [{ who: cinematicName(c), pointer: `/cinematics/${i}${at}`, scene: c.scene, what, name, ...(entity === undefined ? {} : { entity }) }];
    yield* use('scene', c.scene, '/scene');
    yield* use('scene', c.next?.scene, '/next/scene');
    yield* use('entity', c.skipHint, '/skipHint');
    for (const [k, t] of c.tracks.entries()) {
      const at = `/tracks/${k}`;
      if ('entity' in t) yield* use('entity', t.entity, `${at}/entity`);
      if (t.type === 'text') yield* use('entity', t.speaker, `${at}/speaker`);
      if (t.type === 'camera') for (const [n, s] of t.shots.entries()) yield* use('entity', s.follow, `${at}/shots/${n}/follow`);
      if (t.type === 'clip') for (const [n, x] of t.items.entries()) yield* use('clip', x.clip, `${at}/items/${n}/clip`, t.entity);
      if (t.type === 'text') for (const [n, x] of t.items.entries()) yield* use('character', x.who, `${at}/items/${n}/who`);
      if (t.type !== 'sound') continue;
      for (const [n, x] of t.items.entries()) {
        yield* use('sound', x.sound, `${at}/items/${n}/sound`);
        yield* use('entity', x.entity, `${at}/items/${n}/entity`);
      }
    }
  }
}

/** Where cinematics play a clip of a sheet. A clip that somebody has of the same name hides that of the sheet. */
export function* sheetClipsInCinematics(project: RObject, sheet: string, clip: string): Generator<CinematicUse> {
  const nothing = { asset: (): AssetFacts | undefined => undefined };
  for (const use of usesInCinematics(project)) {
    if (use.what !== 'clip' || use.name !== clip) continue;
    const scene = list(project.scenes).find((s) => obj(s)?.id === use.scene);
    const components = obj(obj(list(obj(scene)?.entities).find((e) => obj(e)?.id === use.entity))?.components);
    if (!components) continue;
    const { own, sheet: shown } = clipsOf(components, nothing);
    if (shown === sheet && !own.includes(clip)) yield use;
  }
}

/** The variables that cinematics put something into. */
export function* setInCinematics(project: RObject): Generator<string> {
  for (const c of cinematicsOf(project)) {
    if (c.once !== undefined) yield c.once;
    for (const t of c.tracks) if (t.type === 'event') for (const x of t.items) if (x.type !== 'event') yield x.var;
  }
}

/** How many moments a cinematic has on its tracks. */
export const countItems = (c: Cinematic): number => c.tracks.reduce((n, t) => n + itemsOf(t).length, 0);
