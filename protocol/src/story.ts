/**
 * The story of a project: its types, and the checks that the JSON Schema cannot express. The same rules are in the engine's loader
 * (`core/crates/engine/src/project/story.rs`); the fixtures run both.
 */

export interface StoryCharacter {
  id: string;
  name: string;
  color?: string;
  atlas?: string;
}

export type StoryValue = number | boolean | string;

export const COMPARISONS = ['equals', 'notEquals', 'gt', 'gte', 'lt', 'lte'] as const;
export type Comparison = (typeof COMPARISONS)[number];

/** A variable with exactly one comparison, or exactly one of `all`, `any` and `not`. */
export interface StoryCondition extends Partial<Record<Comparison, StoryValue>> {
  var?: string;
  all?: StoryCondition[];
  any?: StoryCondition[];
  not?: StoryCondition;
}

export interface StoryChoice {
  text: string;
  when?: StoryCondition;
  steps?: StoryStep[];
  go?: string;
}

export type StoryPlace = 'left' | 'middle' | 'right';

export type StoryStep =
  | { type: 'say'; who?: string; face?: string; text: string }
  | { type: 'choose'; choices: StoryChoice[] }
  | { type: 'set'; var: string; value: StoryValue }
  | { type: 'add'; var: string; value: number }
  | { type: 'if'; when: StoryCondition; then: StoryStep[]; else?: StoryStep[] }
  | { type: 'go'; to: string }
  | { type: 'event'; name: string }
  | { type: 'wait'; seconds: number }
  | { type: 'show'; who: string; face?: string; at?: StoryPlace }
  | { type: 'hide'; who?: string }
  | { type: 'background'; atlas?: string; clip?: string }
  | { type: 'scene'; to: string }
  | { type: 'note'; text: string }
  | { type: 'end' };

export interface StoryPassage {
  id: string;
  steps: StoryStep[];
}

export interface StoryDialogue {
  id: string;
  passages: StoryPassage[];
}

export interface Story {
  characters?: StoryCharacter[];
  dialogues?: StoryDialogue[];
}

export const MAX_CHOICES = 6;
export const MAX_CHOICE_TEXT = 200;
export const MAX_LINE_TEXT = 2000;
/** How deep steps may stand in other steps, and conditions in other conditions. */
export const MAX_NESTED = 8;
export const MAX_COMPARISONS = 64;
export const MAX_VARIABLES = 64;

const COMPARES = COMPARISONS.map((c) => `"${c}"`).join(', ');

/** The atlases, as far as the story needs them. */
export interface StorySheet {
  kind: string;
  clips?: Record<string, unknown>;
}

/** Whether something is nested deeper than `levels`. It walks, because something that deep is more than a function that calls itself can take. */
export function isDeeperThan(value: unknown, levels: number): boolean {
  let level: unknown[] = [value];
  for (let depth = 0; level.length > 0; depth++) {
    if (depth > levels) return true;
    level = level.flatMap((v) => (v !== null && typeof v === 'object' ? Object.values(v).filter((x) => x !== null && typeof x === 'object') : []));
  }
  return false;
}

/** The first problem of a condition, as `<pointer> <message>`. */
export function conditionProblem(when: StoryCondition, path: string): string | undefined {
  let comparisons = 0;
  const check = (c: StoryCondition, at: string, nested: number): string | undefined => {
    if (nested > MAX_NESTED) return `${at} conditions are at most ${MAX_NESTED} deep in others`;
    for (const key of ['all', 'any'] as const) {
      const list = c[key];
      if (!list) continue;
      if (Object.keys(c).length > 1) return `${at} has more than "${key}"`;
      for (const [i, x] of list.entries()) {
        const problem = check(x, `${at}/${key}/${i}`, nested + 1);
        if (problem) return problem;
      }
      return undefined;
    }
    if (c.not) return Object.keys(c).length > 1 ? `${at} has more than "not"` : check(c.not, `${at}/not`, nested + 1);
    if (++comparisons > MAX_COMPARISONS) return `${path} a condition has at most ${MAX_COMPARISONS} comparisons`;
    if (COMPARISONS.filter((k) => c[k] !== undefined).length !== 1) return `${at} must be a variable with one of ${COMPARES}, or one of "all", "any", "not"`;
    if (c.var === undefined) return `${at} must have required property 'var'`;
    return undefined;
  };
  return check(when, path, 0);
}

export class StoryChecker {
  readonly #characters = new Map<string, StoryCharacter>();
  readonly #passages = new Map<string, Set<string>>();
  readonly #sets = new Set<string>();
  readonly #assets: ReadonlyMap<string, StorySheet>;
  readonly #scenes: ReadonlySet<string>;
  readonly #errors: string[];

  constructor(assets: ReadonlyMap<string, StorySheet>, scenes: ReadonlySet<string>, errors: string[]) {
    this.#assets = assets;
    this.#scenes = scenes;
    this.#errors = errors;
  }

  check(story: Story): void {
    for (const [i, c] of (story.characters ?? []).entries()) {
      const at = `/story/characters/${i}`;
      if (this.#characters.has(c.id)) this.#errors.push(`${at}/id character id "${c.id}" is duplicated`);
      this.#characters.set(c.id, c);
      if (c.atlas !== undefined) this.#sheet(c.atlas, `${at}/atlas`);
    }
    const dialogues = story.dialogues ?? [];
    for (const [i, d] of dialogues.entries()) {
      const at = `/story/dialogues/${i}`;
      if (this.#passages.has(d.id)) this.#errors.push(`${at}/id dialogue id "${d.id}" is duplicated`);
      const names = new Set<string>();
      for (const [j, p] of d.passages.entries()) {
        if (names.has(p.id)) this.#errors.push(`${at}/passages/${j}/id passage id "${p.id}" is duplicated`);
        names.add(p.id);
      }
      this.#passages.set(d.id, names);
    }
    for (const [i, d] of dialogues.entries())
      for (const [j, p] of d.passages.entries()) this.#steps(p.steps, `/story/dialogues/${i}/passages/${j}/steps`, d.id, 0);
    if (this.#sets.size > MAX_VARIABLES) this.#errors.push(`/story sets ${this.#sets.size} variables, but a game has at most ${MAX_VARIABLES}`);
  }

  /** The dialogue and the passage that an entity's player names. */
  checkPlayer(player: { dialogue?: string; passage?: string }, path: string): void {
    if (player.dialogue === undefined) {
      if (player.passage !== undefined) this.#errors.push(`${path}/passage needs a dialogue: give "dialogue"`);
      return;
    }
    const passages = this.#passages.get(player.dialogue);
    if (!passages) this.#errors.push(`${path}/dialogue dialogue "${player.dialogue}" does not exist`);
    else if (player.passage !== undefined && !passages.has(player.passage)) this.#errors.push(`${path}/passage passage "${player.passage}" does not exist`);
  }

  #sheet(id: string, path: string): StorySheet | undefined {
    const a = this.#assets.get(id);
    if (!a) this.#errors.push(`${path} asset "${id}" does not exist`);
    else if (a.kind !== 'atlas') this.#errors.push(`${path} asset "${id}" is not an atlas`);
    return a?.kind === 'atlas' ? a : undefined;
  }

  #steps(steps: StoryStep[], path: string, dialogue: string, nested: number): void {
    if (nested > MAX_NESTED) {
      this.#errors.push(`${path} steps are at most ${MAX_NESTED} deep in others`);
      return;
    }
    for (const [i, step] of steps.entries()) this.#step(step, `${path}/${i}`, dialogue, nested);
  }

  #step(step: StoryStep, path: string, dialogue: string, nested: number): void {
    switch (step.type) {
      case 'say':
      case 'show':
        this.#face(step.who, step.face, path);
        break;
      case 'hide':
        this.#face(step.who, undefined, path);
        break;
      case 'choose':
        for (const [i, c] of step.choices.entries()) {
          const at = `${path}/choices/${i}`;
          if (c.when) this.#condition(c.when, `${at}/when`);
          if (c.steps) this.#steps(c.steps, `${at}/steps`, dialogue, nested + 1);
          if (c.go !== undefined) this.#target(c.go, `${at}/go`, dialogue);
        }
        break;
      case 'set':
      case 'add':
        this.#sets.add(step.var);
        break;
      case 'if':
        this.#condition(step.when, `${path}/when`);
        this.#steps(step.then, `${path}/then`, dialogue, nested + 1);
        if (step.else) this.#steps(step.else, `${path}/else`, dialogue, nested + 1);
        break;
      case 'go':
        this.#target(step.to, `${path}/to`, dialogue);
        break;
      case 'background': {
        const sheet = step.atlas === undefined ? undefined : this.#sheet(step.atlas, `${path}/atlas`);
        if (step.clip !== undefined && (step.atlas === undefined || sheet) && !Object.hasOwn(sheet?.clips ?? {}, step.clip))
          this.#errors.push(`${path}/clip clip "${step.clip}" does not exist`);
        break;
      }
      case 'scene':
        if (!this.#scenes.has(step.to)) this.#errors.push(`${path}/to scene "${step.to}" does not exist`);
        break;
    }
  }

  #condition(when: StoryCondition, path: string): void {
    const problem = conditionProblem(when, path);
    if (problem) this.#errors.push(problem);
  }

  #target(target: string, path: string, dialogue: string): void {
    const [first = '', second] = target.split('/');
    const passages = this.#passages.get(second === undefined ? dialogue : first);
    if (!passages) this.#errors.push(`${path} dialogue "${first}" does not exist`);
    else if (!passages.has(second ?? first)) this.#errors.push(`${path} passage "${target}" does not exist`);
  }

  #face(who: string | undefined, face: string | undefined, path: string): void {
    const c = who === undefined ? undefined : this.#characters.get(who);
    if (who !== undefined && !c) this.#errors.push(`${path}/who character "${who}" does not exist`);
    if (face === undefined) return;
    if (who === undefined) this.#errors.push(`${path}/face needs a character: give "who"`);
    else if (c && c.atlas === undefined) this.#errors.push(`${path}/face character "${who}" has no sheet`);
    else if (c) {
      // A sheet that is not there is reported at the character.
      const sheet = this.#assets.get(c.atlas ?? '');
      if (sheet && !Object.hasOwn(sheet.clips ?? {}, face)) this.#errors.push(`${path}/face the sheet of "${who}" has no clip "${face}"`);
    }
  }
}
