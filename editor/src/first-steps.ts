/**
 * The first steps in a project that was made from a game: a few small things to change, each with the place where it is done. Which game it
 * was is kept in the browser, by project, until the person closes the steps.
 */
import { browserKeep, type Keep } from './drafts.ts';

/** Where something is changed. */
export type Place =
  /** An entity of a scene (the entry scene if none is named) and a field of the inspector: `Component.name`, or `Script.props.name` for a setting. */
  | { entity: string; field: string; scene?: string }
  /** This entity in the middle of the scene view, to be moved or copied there. */
  | { show: string; scene?: string }
  /** This movement of a character in 3D, ready to be changed in the scene. */
  | { pose: string; clip: string; scene?: string }
  /** The sprite editor, with this sheet. */
  | { sheet: string }
  /** The text of a dialogue. */
  | { dialogue: string }
  /** This chapter, quest or ending in the map of the story. */
  | { part: string }
  /** The name, the colour and the pictures of this character. */
  | { character: string }
  /** The tile map of this entity, ready to be painted. */
  | { paint: string };

const keyOf = (project: string): string => `retro32-from/${project}`;

export function rememberOrigin(project: string, example: string, keep: Keep | undefined = browserKeep()): void {
  try {
    keep?.setItem(keyOf(project), example);
  } catch {
    // Without room in the browser there are no first steps, and nothing else is lost.
  }
}

/** The game that a project was made from, for as long as its first steps are wanted. */
export function originOf(project: string, keep: Keep | undefined = browserKeep()): string | undefined {
  try {
    return keep?.getItem(keyOf(project)) ?? undefined;
  } catch {
    return undefined;
  }
}

export function forgetOrigin(project: string, keep: Keep | undefined = browserKeep()): void {
  try {
    keep?.removeItem(keyOf(project));
  } catch {
    // It was not kept, then.
  }
}
