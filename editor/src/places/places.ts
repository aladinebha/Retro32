/** The five places of a project (ADR 0040). One is open at a time, and all of them work on the same project. */
export type PlaceId = 'story' | 'scene' | 'animate' | 'code' | 'play';

export interface PlaceInfo {
  id: PlaceId;
  title: string;
  /** What is done there, in a few words: the hint under the button. */
  hint: string;
  /** What the panel on the left lists. */
  list: string | undefined;
  /** What the panel on the right is called, when the place has one. */
  side: string | undefined;
}

export const PLACES: readonly PlaceInfo[] = [
  { id: 'story', title: 'Story', hint: 'What is said, who says it, and what the game remembers', list: 'Dialogues', side: undefined },
  { id: 'scene', title: 'Scene', hint: 'Where everything stands, and what it can do', list: 'Things', side: 'Inspector' },
  { id: 'animate', title: 'Animate', hint: 'How characters and pictures move', list: 'Moves', side: 'Inspector' },
  { id: 'code', title: 'Code', hint: 'The scripts, and who runs them', list: 'Scripts', side: 'Used by' },
  { id: 'play', title: 'Play', hint: 'The game as a player sees it', list: undefined, side: undefined },
];

export const placeOf = (id: PlaceId): PlaceInfo => PLACES.find((p) => p.id === id) as PlaceInfo;
export const isPlace = (x: unknown): x is PlaceId => PLACES.some((p) => p.id === x);
