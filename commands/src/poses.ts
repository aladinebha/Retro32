/**
 * Where the bones and parts of a character are, at rest or in the middle of a clip. The engine's own core works it out: it is given a small project with
 * nothing but copies of the character, one for each moment, and asked where everything is.
 */
import { type AssetEntry, type Bounds, bentCorners, type GameCore, meshBounds, type Quat, turnPoint } from '@retro32/runtime';
import { bonesOfBodies } from './bending.ts';
import { type Clip, type Limb, limbsOf, movesOf, sharedOf, type Vec3 } from './characters.ts';
import { CommandError } from './errors.ts';
import type { Files } from './files.ts';
import type { RObject } from './json.ts';
import { meshIn } from './models.ts';

/** The most entities of all copies together that one question may have. */
const MAX_ENTITIES = 4096;
const PAGE = 500;

export interface Place {
  position: Vec3;
  rotation: Quat;
  scale: Vec3;
}

/** One moment: where the character itself (by its id) and everything below it are, seen from where it stands. */
export interface Moment {
  time: number;
  places: Map<number, Place>;
}

interface Inspected {
  entities: { id: number; components: { Transform3D?: Partial<Place> & { world?: Place } } }[];
  next?: number;
}

const REST: Place = { position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] };

/** A player that has all its movements itself: the small project has no models. */
function onItsOwn(project: RObject, components: RObject): object | undefined {
  const { model: _, ...player } = (components.AnimationPlayer ?? {}) as { model?: string };
  if (components.AnimationPlayer === undefined) return undefined;
  return sharedOf(project, components) ? { ...player, clips: movesOf(project, components) } : player;
}

/** A clip that no other one follows and that plays over none: the poses show it by itself. */
function alone(clip: Clip | undefined): object {
  const { next: _, over: __, ...rest } = clip ?? {};
  return rest;
}

/** Asks the core for a character at some times of one of its clips; without a clip, for the way it was put together. */
export function momentsOf(core: GameCore, project: RObject, scene: RObject, character: RObject, clip: string | undefined, times: readonly number[]): Moment[] {
  const id = character.id as number;
  const all: { id: number; name: string; parent?: number; components: RObject }[] = [
    { id, name: 'character', components: character.components as RObject },
    ...limbsOf(scene, id),
  ];
  if (all.length * times.length > MAX_ENTITIES)
    throw new CommandError('LIMIT_EXCEEDED', `${times.length} moments of ${all.length} entities are too many at once: ask for fewer moments`);
  const place = new Map(all.map((e, i) => [e.id, i]));
  const entities = times.flatMap((time, k) =>
    all.map((e, i) => {
      const own = e.components.Transform3D as object | undefined;
      const player = onItsOwn(project, e.components);
      const itself = i === 0;
      return {
        id: k * all.length + i + 1,
        name: e.name,
        ...(e.parent !== undefined ? { parent: k * all.length + (place.get(e.parent) as number) + 1 } : {}),
        components: {
          ...(own ? { Transform3D: itself ? { ...own, position: [0, 0, 0], rotation: [0, 0, 0, 1] } : own } : {}),
          ...(player && !itself ? { AnimationPlayer: player } : {}),
          ...(player && itself && clip !== undefined
            ? {
                AnimationPlayer: {
                  ...player,
                  clip,
                  clips: { [clip]: alone(movesOf(project, character.components as RObject)[clip]) },
                  startTime: time,
                  playing: false,
                  blend: 0,
                },
              }
            : {}),
        },
      };
    }),
  );
  const { story: _, progress: __, cinematics: ___, ...rest } = project;
  core.load(JSON.stringify({ ...rest, assets: [], prefabs: [], scenes: [{ id: 'pose', name: 'Pose', entities }], entryScene: 'pose' }));
  const moments = times.map((time): Moment => ({ time, places: new Map() }));
  for (let after = 0; ; ) {
    const reply = JSON.parse(core.scriptCall(JSON.stringify({ op: 'inspect', fields: ['Transform3D'], limit: PAGE, after }))) as Inspected;
    for (const e of reply.entities) {
      const at = e.components.Transform3D;
      if (!at) continue;
      const [k, i] = [Math.floor((e.id - 1) / all.length), (e.id - 1) % all.length];
      moments[k]?.places.set((all[i] as { id: number }).id, at.world ?? { ...REST, ...at });
    }
    if (reply.next === undefined) break;
    after = reply.next;
  }
  return moments;
}

/** Where a point of an entity is, when the entity is at a place. */
export const pointAt = ({ position, rotation, scale }: Place, [x, y, z]: Vec3): [number, number, number] => {
  const p = turnPoint(rotation, [x * scale[0], y * scale[1], z * scale[2]]);
  return [p[0] + position[0], p[1] + position[1], p[2] + position[2]];
};

/** The box around everything of a character that can be seen, or undefined if nothing can. */
export function boundsOf(
  meshes: ReadonlyMap<string, AssetEntry>,
  files: Files,
  character: RObject,
  limbs: readonly Limb[],
  { places }: Moment,
): Bounds | undefined {
  let box: Bounds | undefined;
  const itself = { id: character.id as number, name: '', components: character.components as RObject };
  const all = [itself, ...limbs];
  const joints = (e: { components: RObject }): readonly string[] | undefined =>
    meshes.get((e.components.MeshRenderer as { mesh?: string } | undefined)?.mesh ?? '')?.joints;
  const bent = bonesOfBodies(all, joints);
  for (const { id, components } of all) {
    const shown = components.MeshRenderer as { mesh?: string; visible?: boolean } | undefined;
    const mesh = shown && shown.visible !== false ? meshes.get(shown.mesh ?? '') : undefined;
    const at = places.get(id);
    if (!mesh || !at) continue;
    const data = meshIn(files, mesh);
    if (!data.skin) box = meshBounds(data, (p) => pointAt(at, p), box);
    else {
      const bones = bent.get(id)?.flatMap((b) => places.get(b) ?? []);
      if (bones?.length !== mesh.joints?.length || !bones) continue;
      const corners = bentCorners(data, bones);
      let i = 0;
      box = meshBounds(data, () => [corners[i++] as number, corners[i++] as number, corners[i++] as number], box);
    }
  }
  return box;
}
