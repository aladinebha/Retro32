/**
 * The acts, chapters, quests and endings of a game: their types, and the checks that the JSON Schema cannot express. The same rules are in the
 * engine (`core/crates/engine/src/project/progress.rs`); the fixtures run both. What the states mean is in `docs/progress.md`.
 */
import { checkCondition, checkPut, type Lookups, type StoryCondition, type StoryValue } from './story.ts';

export const PROGRESS_KINDS = ['act', 'chapter', 'quest', 'ending'] as const;
export type ProgressKind = (typeof PROGRESS_KINDS)[number];

export const PROGRESS_STATES = ['locked', 'open', 'done', 'failed'] as const;
export type ProgressState = (typeof PROGRESS_STATES)[number];

export type ProgressReward = { type: 'set'; var: string; value: StoryValue } | { type: 'add'; var: string; value: number };

export interface ProgressNode {
  id: string;
  /** What it is a part of. That one stands before it in the list. */
  in?: string;
  /** For people and for the map. The engine gives it no meaning. */
  kind: ProgressKind;
  label?: string;
  about?: string;
  /** What it is a part of can be done without it. */
  optional?: boolean;
  /** It is locked until this holds. */
  needs?: StoryCondition;
  /** Without it, it is done when its parts are. */
  done?: StoryCondition;
  failed?: StoryCondition;
  /** Where it begins, for people and for trying the game from there. */
  start?: { scene: string; at?: string };
  /** What happens to variables when it is done. */
  gives?: ProgressReward[];
}

export const MAX_PROGRESS = 512;
export const MAX_REWARDS = 16;

/** Checks the whole list. `thing` says whether a scene has something of a name. */
export function checkProgress(nodes: readonly ProgressNode[], look: Lookups, thing: (scene: string, name: string) => boolean, errors: string[]): void {
  const before = new Set<string>();
  for (const [i, n] of nodes.entries()) {
    const path = `/progress/${i}`;
    if (before.has(n.id)) errors.push(`${path}/id progress id "${n.id}" is duplicated`);
    if (n.in !== undefined && !before.has(n.in))
      errors.push(`${path}/in ${look.node(n.in) ? `"${n.in}" must stand before what is a part of it` : `progress node "${n.in}" does not exist`}`);
    before.add(n.id);
    for (const key of ['needs', 'done', 'failed'] as const) {
      const when = n[key];
      if (when) checkCondition(when, `${path}/${key}`, look, errors);
    }
    if (n.start) {
      const { scene, at } = n.start;
      if (!look.scene(scene)) errors.push(`${path}/start/scene scene "${scene}" does not exist`);
      else if (at !== undefined && !thing(scene, at)) errors.push(`${path}/start/at scene "${scene}" has nothing called "${at}"`);
    }
    for (const [k, r] of (n.gives ?? []).entries()) checkPut(r, `${path}/gives/${k}`, look, errors);
  }
}
