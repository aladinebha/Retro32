/**
 * What a page that shows a game does with its saved games. The core writes the text and checks it when it comes back (`save.rs`); a page only keeps it and
 * says what is in it.
 */

/** Where a saved game goes on. */
export interface SavedPlace {
  /** The id of the scene. */
  scene: string;
  /** The name of the thing at which the player comes in; empty when they stand where the scene puts them. */
  point: string;
  /** How long the game had been played, in steps. */
  steps: number;
}

const membersOf = (v: unknown): Record<string, unknown> => (typeof v === 'object' && v !== null ? (v as Record<string, unknown>) : {});

/** Reads where a game goes on, to show it to somebody. Nothing when there is no saved game in the text, or when it is not one that the core wrote. */
export function savedPlace(record: string): SavedPlace | undefined {
  let root: unknown;
  try {
    root = JSON.parse(record);
  } catch {
    return undefined;
  }
  const { scene, point, steps } = membersOf(membersOf(root).saved);
  if (typeof scene !== 'string' || scene === '') return undefined;
  return { scene, point: typeof point === 'string' ? point : '', steps: typeof steps === 'number' ? steps : 0 };
}
