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

export const MAX_CHARACTERS = 64;
export const MAX_CHOICES = 6;
export const MAX_CHOICE_TEXT = 200;
export const MAX_LINE_TEXT = 2000;
/** How deep steps may stand in other steps, and conditions in other conditions. */
export const MAX_NESTED = 8;
export const MAX_COMPARISONS = 64;
export const MAX_VARIABLES = 64;

const COMPARES = COMPARISONS.map((c) => `"${c}"`).join(', ');

/** What other parts of a project want to know about an asset. They ask no more than they need, so that an asset can change without everybody who shows it being looked at again. */
export interface AssetFacts {
  readonly kind: string;
  /** Whether a sheet has a frame of this number. */
  hasFrame(n: number): boolean;
  hasClip(name: string): boolean;
  hasFont(): boolean;
  /** How many frames there are, for messages. */
  readonly frames: number;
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

/** What the parts of a project ask about other parts: everything that a check of one dialogue or one entity depends on besides itself. */
export interface Lookups {
  asset(id: string): AssetFacts | undefined;
  character(id: string): boolean;
  scene(id: string): boolean;
  /** Whether a dialogue has a passage; without the name of a passage, whether there is such a dialogue. */
  passage(dialogue: string, passage?: string): 'there' | 'no dialogue' | 'no passage';
}

/** The names of the passages of a dialogue. */
export const passagesOf = (d: StoryDialogue): Set<string> => new Set(d.passages.map((p) => p.id));

/** The characters and dialogues of a story by their names; `errors` gets the names that are there twice. */
export function indexStory(story: Story, errors: string[]): { characters: Set<string>; dialogues: Map<string, StoryDialogue> } {
  const characters = new Set<string>();
  for (const [i, c] of (story.characters ?? []).entries()) {
    if (characters.has(c.id)) errors.push(`/story/characters/${i}/id character id "${c.id}" is duplicated`);
    characters.add(c.id);
  }
  const dialogues = new Map<string, StoryDialogue>();
  for (const [i, d] of (story.dialogues ?? []).entries()) {
    if (dialogues.has(d.id)) errors.push(`/story/dialogues/${i}/id dialogue id "${d.id}" is duplicated`);
    dialogues.set(d.id, d);
  }
  return { characters, dialogues };
}

/** The sheet that something is drawn with: it has to be there, and an atlas. */
function sheetOf(id: string, path: string, look: Lookups, errors: string[]): AssetFacts | undefined {
  const a = look.asset(id);
  if (!a) errors.push(`${path} asset "${id}" does not exist`);
  else if (a.kind !== 'atlas') errors.push(`${path} asset "${id}" is not an atlas`);
  return a?.kind === 'atlas' ? a : undefined;
}

export function checkCharacter(c: StoryCharacter, path: string, look: Lookups, errors: string[]): void {
  if (c.atlas !== undefined) sheetOf(c.atlas, `${path}/atlas`, look, errors);
}

/** The dialogue and the passage that an entity's player names. */
export function checkPlayer(player: { dialogue?: string; passage?: string }, path: string, look: Lookups, errors: string[]): void {
  if (player.dialogue === undefined) {
    if (player.passage !== undefined) errors.push(`${path}/passage needs a dialogue: give "dialogue"`);
    return;
  }
  const found = look.passage(player.dialogue, player.passage);
  if (found === 'no dialogue') errors.push(`${path}/dialogue dialogue "${player.dialogue}" does not exist`);
  else if (found === 'no passage') errors.push(`${path}/passage passage "${player.passage}" does not exist`);
}

/** Checks one dialogue. What it needs from the rest of the project it asks for. */
export class DialogueChecker {
  /** The variables that the dialogue sets. */
  readonly sets = new Set<string>();
  readonly #look: Lookups;
  readonly #errors: string[];

  constructor(look: Lookups, errors: string[]) {
    this.#look = look;
    this.#errors = errors;
  }

  check(d: StoryDialogue, path: string): void {
    const names = new Set<string>();
    for (const [j, p] of d.passages.entries()) {
      if (names.has(p.id)) this.#errors.push(`${path}/passages/${j}/id passage id "${p.id}" is duplicated`);
      names.add(p.id);
    }
    for (const [j, p] of d.passages.entries()) this.#steps(p.steps, `${path}/passages/${j}/steps`, d.id, 0);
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
        this.sets.add(step.var);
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
        const sheet = step.atlas === undefined ? undefined : sheetOf(step.atlas, `${path}/atlas`, this.#look, this.#errors);
        if (step.clip !== undefined && (step.atlas === undefined || sheet) && !sheet?.hasClip(step.clip))
          this.#errors.push(`${path}/clip clip "${step.clip}" does not exist`);
        break;
      }
      case 'scene':
        if (!this.#look.scene(step.to)) this.#errors.push(`${path}/to scene "${step.to}" does not exist`);
        break;
    }
  }

  #condition(when: StoryCondition, path: string): void {
    const problem = conditionProblem(when, path);
    if (problem) this.#errors.push(problem);
  }

  #target(target: string, path: string, dialogue: string): void {
    const [first = '', second] = target.split('/');
    const found = this.#look.passage(second === undefined ? dialogue : first, second ?? first);
    if (found === 'no dialogue') this.#errors.push(`${path} dialogue "${first}" does not exist`);
    else if (found === 'no passage') this.#errors.push(`${path} passage "${target}" does not exist`);
  }

  /** A face that the character's sheet does not have is no mistake: a story can be written before its pictures are drawn. */
  #face(who: string | undefined, face: string | undefined, path: string): void {
    if (who !== undefined && !this.#look.character(who)) this.#errors.push(`${path}/who character "${who}" does not exist`);
    if (who === undefined && face !== undefined) this.#errors.push(`${path}/face needs a character: give "who"`);
  }
}
