/**
 * What a host may ask of a running game without changing it: the entities of
 * the world (filtered, paged), the game variables and status, what is heard, and the
 * trigger, animation, dialogue and sound events of the last steps. The question travels from the page
 * to the Worker as an `inspect` message (`messages.ts` checks it), the Worker
 * answers it between frames, and the core does the reading (`inspect` request
 * in `core/crates/engine/src/inspect.rs`).
 *
 * Scripts cannot ask: the `retro32` API has no door to it.
 */

/** Components an inspection can filter by or select, in the order the core writes them. */
export const COMPONENT_NAMES = [
  'Transform2D',
  'Transform3D',
  'SpriteRenderer',
  'SpriteAnimator',
  'Camera2D',
  'Collider2D',
  'CharacterController2D',
  'MeshRenderer',
  'Camera3D',
  'Light',
  'Collider3D',
  'CharacterController3D',
  'AnimationPlayer',
  'Script',
  'Tilemap2D',
  'Parallax2D',
  'Text2D',
  'DialoguePlayer',
  'Bone',
  'SoundSource',
] as const;

export type ComponentName = (typeof COMPONENT_NAMES)[number];

export interface InspectQuery {
  /** Include entities (default true). `false` asks for the other parts only. */
  entities?: boolean;
  /** Only these entities, by ID (at most 64). */
  ids?: number[];
  /** Only entities with exactly this name. */
  name?: string;
  /** Only entities with this tag. */
  tag?: string;
  /** Only entities that have this component. */
  has?: ComponentName;
  /** Write only these components (default all); `[]` writes none. */
  fields?: ComponentName[];
  /** Continue after this entity ID (the `next` of the previous page). */
  after?: number;
  /** Entities per page (1 to 500, default 100). */
  limit?: number;
  /** Include the game variables. */
  vars?: boolean;
  /** Include the game status (what the game reports: score, state). */
  status?: boolean;
  /** Include what is heard: every sound that plays, the music, the ambience, the loudness of the groups and the echo. */
  sounds?: boolean;
  /** Include the events that happened at or after tick `since`, at most `limit` (1 to 200, default 100). */
  events?: { since: number; limit?: number };
}

/** One event the core reported to the script host. `tick` is the step that produced it (the value of `time.tick` during that step). */
export interface EventRecord {
  tick: number;
  /** `enter` and `exit`: trigger overlaps (`a` and `b` are the two entities); `marker`: an authored animation event (`b` is its name); `sprite` and `animation`: a clip finished; `dialogue`: a story came to an event (`b` is its name, `a` the player); `dialogueEnd`: a dialogue ended (`b` is its id); `cinematic`: a cinematic came to an event (`b` is its name, `a` which one of the project it is, from 0); `cinematicEnd`: one is over (`b` is its id); `sound`: a sound began (`b` is its id, `a` the entity it belongs to or 0). */
  kind: 'enter' | 'exit' | 'marker' | 'sprite' | 'animation' | 'dialogue' | 'dialogueEnd' | 'cinematic' | 'cinematicEnd' | 'sound';
  a: number;
  b?: number | string;
}

/** The answer is a JSON object of at most this many characters (a message holds 64 KiB); optional parts that do not fit are left out and named in `omitted`. */
export const INSPECT_REPLY_CHARS = 60_000;
