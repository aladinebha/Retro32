/**
 * The project as the viewport draws it: a copy in which every entity stands where it is authored. Animations are left out
 * (the engine would move an animated entity at the first tick, so the picture would not match the outlines and handles,
 * which are worked out from the authored values; a sprite shows the first frame of its clip). A parallax layer does not follow the
 * camera: it stands where it was put, with its copies beside it, so that a sky covers what it covers in the game. A text that is written letter by letter is shown whole, and what
 * shows a dialogue is seen as it is when its first line is said (`story-still.ts`). The scene the person is looking at is the one the
 * core starts, and a drag in progress is applied, so the picture follows the pointer while only the one change at the end goes to the
 * project. The project itself is never touched.
 */
import type { RObject } from '@retro32/commands';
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
}

const obj = (v: unknown): Record<string, unknown> => (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

/** `selected` is the entity that is selected in the shown scene: the choices of a dialogue are only seen when one of them is. */
export function projectForView(project: RObject, preview?: Preview, scene?: string, selected?: number): RObject {
  const sheets = new Map(assetsOf(project, 'atlas').map((a) => [a.id, a]));
  const scenes = ((project.scenes ?? []) as unknown as SceneView[]).map((own) => ({
    ...own,
    entities: stillScene(project, own, own.id === scene ? selected : undefined).entities.map((e): EntityView => {
      const previewed = preview !== undefined && preview.scene === own.id && preview.entity === e.id;
      const { AnimationPlayer: animation, SpriteAnimator: animator, Parallax2D: parallax, ...rest } = e.components;
      const written = obj(rest.Text2D).speed !== undefined;
      if (animation === undefined && animator === undefined && parallax === undefined && !written && !previewed) return e;
      const repeat = obj(parallax).repeat;
      if (repeat !== undefined) rest.Parallax2D = { factor: [1, 1], repeat };
      if (written) rest.Text2D = { ...obj(rest.Text2D), speed: 0 };
      if (animator !== undefined && rest.SpriteRenderer !== undefined) {
        const sprite = obj(rest.SpriteRenderer);
        rest.SpriteRenderer = { ...sprite, frame: shownFrame(sheets.get(String(sprite.atlas)), e.components) };
      }
      const components = previewed && preview ? { ...rest, [preview.component]: { ...obj(rest[preview.component]), ...preview.value } } : rest;
      return { ...e, components };
    }),
  }));
  // The core starts the entry scene; the viewport shows the scene the person is working on.
  return { ...project, ...(scene !== undefined ? { entryScene: scene } : {}), scenes: scenes as unknown as RObject['scenes'] };
}
