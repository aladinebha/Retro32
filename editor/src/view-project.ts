/**
 * The project as the viewport draws it: a copy in which every entity stands where it is authored. Animations are left out
 * (the engine would move an animated entity at the first tick, so the picture would not match the outlines and handles,
 * which are worked out from the authored values; a sprite shows the first frame of its clip). A parallax layer does not follow the
 * camera: it stands where it was put, with its copies beside it, so that a sky covers what it covers in the game. A text that is written letter by letter is shown whole, and what
 * shows a dialogue is seen as it is when its first line is said (`story-still.ts`). Particles are shown as they are when they have flown for a while. The scene the person is looking at is the one the
 * core starts, and a drag in progress is applied, so the picture follows the pointer while only the one change at the end goes to the
 * project. The one animation that is shown is that of the character that is being animated: it stands as it is at a moment of a movement, or plays it.
 * The project itself is never touched.
 *
 * The copy holds the one scene that is shown. The engine reads it again for every step of a drag, and the other scenes, the story (whose
 * players `story-still.ts` has already turned into what they show) and the prefabs are no part of the picture: a drag costs the same in a
 * project of sixty scenes as in one of a single scene.
 */
import { type Clip, movesOf, type RObject } from '@retro32/commands';
import { assetsOf, type EntityView, type SceneView, shownFrame } from './project-view.ts';
import { stillScene } from './story-still.ts';

/** A change that is being dragged but is not committed yet. */
export interface Preview {
  scene: string;
  entity: number;
  /** The component the drag changes: Transform2D or Transform3D (moving, turning, scaling), Camera3D (where a following camera is) or Light (which way it shines). */
  component: string;
  /** The values of that component that the drag has changed. */
  value: { [key: string]: unknown };
  /** The other selected things, which go along: the same component of each. */
  others?: readonly { entity: number; value: { [key: string]: unknown } }[];
}

/** What a preview changes of an entity, if it changes anything. */
export const previewOf = (p: Pick<Preview, 'entity' | 'value' | 'others'> | undefined, entity: number): { [key: string]: unknown } | undefined =>
  p === undefined ? undefined : p.entity === entity ? p.value : p.others?.find((o) => o.entity === entity)?.value;

/** The movement of one entity that the picture shows. */
export interface ShownPose {
  entity: number;
  clip: string;
  /** The moment, in seconds: where it stands, or where it starts to play. */
  time: number;
  playing: boolean;
  /** The movement as it would be with a drag that is not in the project yet. */
  moved?: Clip | undefined;
}

/** The player of the entity that is animated, with nothing but the movement that is shown: it does not go on with another one, and tells nobody of its events. */
function shownPlayer(project: RObject, components: RObject, pose: ShownPose): RObject {
  const { next: _, events: __, over: ___, ...clip } = pose.moved ?? (movesOf(project, components)[pose.clip] as Clip);
  return { clip: pose.clip, startTime: pose.time, playing: pose.playing, clips: { [pose.clip]: clip } } as unknown as RObject;
}

const obj = (v: unknown): Record<string, unknown> => (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

/**
 * `scene` is the scene that is shown; without it, the one that the game starts with. `selected` is the entity that is selected in it: the
 * choices of a dialogue are only seen when one of them is. `pose` is the movement that is shown; while it plays, nobody else moves: characters
 * do not fall, because the engine runs without the rest of the game.
 */
export function projectForView(project: RObject, preview?: Preview, scene?: string, selected?: number, pose?: ShownPose): RObject {
  const sheets = new Map(assetsOf(project, 'atlas').map((a) => [a.id, a]));
  const shown = scene ?? project.entryScene;
  const own = ((project.scenes ?? []) as unknown as SceneView[]).find((s) => s.id === shown);

  const asDrawn = (e: EntityView): EntityView => {
    const previewed = preview?.scene === shown ? previewOf(preview, e.id) : undefined;
    const { AnimationPlayer: animation, SpriteAnimator: animator, Parallax2D: parallax, ...rest } = e.components;
    const written = obj(rest.Text2D).speed !== undefined;
    const posed = pose !== undefined && pose.entity === e.id && Object.hasOwn(movesOf(project, e.components as RObject), pose.clip);
    const range = obj(rest.MeshRenderer).range as [number, number] | undefined;
    const walks = pose?.playing === true && (rest.CharacterController3D !== undefined || rest.CharacterController2D !== undefined);
    const flying = rest.ParticleEmitter !== undefined && obj(rest.ParticleEmitter).playing !== false;
    const still = animation === undefined && animator === undefined && parallax === undefined && range === undefined;
    if (still && !flying && !written && previewed === undefined && !walks) return e;
    if (posed) rest.AnimationPlayer = shownPlayer(project, e.components as RObject, pose);
    if (range) {
      // However far away the person is who builds it: what is seen from near stays, and what stands for it far away does not lie over it.
      const { range: _, ...mesh } = obj(rest.MeshRenderer);
      rest.MeshRenderer = range[0] > 0 && selected !== e.id ? { ...mesh, visible: false } : mesh;
    }
    if (walks) {
      delete rest.CharacterController3D;
      delete rest.CharacterController2D;
    }
    const repeat = obj(parallax).repeat;
    if (repeat !== undefined) rest.Parallax2D = { factor: [1, 1], repeat };
    if (flying) rest.ParticleEmitter = { ...obj(rest.ParticleEmitter), warm: true };
    if (written) rest.Text2D = { ...obj(rest.Text2D), speed: 0 };
    if (animator !== undefined && rest.SpriteRenderer !== undefined) {
      const sprite = obj(rest.SpriteRenderer);
      rest.SpriteRenderer = { ...sprite, frame: shownFrame(sheets.get(String(sprite.atlas)), e.components) };
    }
    const components = previewed && preview ? { ...rest, [preview.component]: { ...obj(rest[preview.component]), ...previewed } } : rest;
    return { ...e, components };
  };

  const scenes = own ? [{ ...own, entities: stillScene(project, own, selected).entities.map(asDrawn) }] : [];
  // Chapters and cinematics may name one of the scenes that are left out here, and nothing is played.
  const { story: _, prefabs: __, progress: ___, cinematics: ____, ...rest } = project;
  // Nor are the movements of the models, which may be most of the project.
  const assets = ((project.assets ?? []) as unknown as { moves?: unknown }[]).map((a) => {
    if (a.moves === undefined) return a;
    const { moves: _, ...asset } = a;
    return asset;
  });
  return { ...rest, ...(project.assets ? { assets } : {}), entryScene: shown, scenes } as unknown as RObject;
}
