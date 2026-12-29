/**
 * The story of a project: its types, and the checks that the JSON Schema cannot express. The same rules are in the engine's loader
 * (`core/crates/engine/src/project/story.rs`); the fixtures run both.
 */

import { canEqual, kindHolds, namesInText, type VariableKind } from './variables.ts';

export interface StoryCharacter {
  id: string;
  name: string;
  color?: string;
  atlas?: string;
  /** A short sound that is heard while their words are written. */
  voice?: string;
}

export type StoryValue = number | boolean | string;

export const COMPARISONS = ['equals', 'notEquals', 'gt', 'gte', 'lt', 'lte'] as const;
export type Comparison = (typeof COMPARISONS)[number];

/** A variable with exactly one comparison, a chapter or quest (`node`) with its state (`is`), or exactly one of `all`, `any` and `not`. */
export interface StoryCondition extends Partial<Record<Comparison, StoryValue>> {
  var?: string;
  node?: string;
  is?: 'locked' | 'open' | 'done' | 'failed';
  all?: StoryCondition[];
  any?: StoryCondition[];
  not?: StoryCondition;
}

export interface StoryChoice {
  id?: string;
  text: string;
  when?: StoryCondition;
  steps?: StoryStep[];
  go?: string;
}

export type StoryPlace = 'left' | 'middle' | 'right';

export type StoryStep =
  | { type: 'say'; id?: string; who?: string; face?: string; text: string; voice?: string }
  | { type: 'choose'; choices: StoryChoice[] }
  | { type: 'set'; var: string; value: StoryValue }
  | { type: 'add'; var: string; value: number }
  | { type: 'if'; when: StoryCondition; then: StoryStep[]; else?: StoryStep[] }
  | { type: 'go'; to: string }
  | { type: 'event'; name: string }
  | { type: 'cinematic'; cinematic: string }
  | { type: 'wait'; seconds: number }
  | { type: 'show'; who: string; face?: string; at?: StoryPlace }
  | { type: 'hide'; who?: string }
  | { type: 'background'; atlas?: string; clip?: string }
  | { type: 'scene'; to: string; at?: string }
  | { type: 'save'; at?: string }
  | { type: 'sound'; sound: string }
  | { type: 'music'; sound?: string; fade?: number }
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
/** Characters in the name of a thing in a scene, at which the player can come in. */
export const MAX_THING_NAME = 128;
export const MAX_COMPARISONS = 64;
export const MAX_VARIABLES = 64;

const UNFIT = 'does not fit the type of the variable';
const COMPARES = COMPARISONS.map((c) => `"${c}"`).join(', ');

/** What other parts of a project want to know about an asset. They ask no more than they need, so that an asset can change without everybody who shows it being looked at again. */
export interface AssetFacts {
  readonly kind: string;
  /** Whether a sheet has a frame of this number. */
  hasFrame(n: number): boolean;
  hasClip(name: string): boolean;
  hasFont(): boolean;
  hasPalette(name: string): boolean;
  /** The names of the bones that a mesh bends with, as JSON; empty for everything else. */
  joints(): string;
  /** Whom a movement of a model is for: the whole body, or a part of it. Undefined if the model has none of this name. */
  move(name: string): 'body' | 'part' | undefined;
  /** The names that the movements of a model move, as JSON; empty for an asset without movements. */
  moved(): string;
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
    if (c.node !== undefined || c.is !== undefined) {
      if (Object.keys(c).length > 2) return `${at} has more than "node" and "is"`;
      return c.node === undefined || c.is === undefined ? `${at} must have required property '${c.node === undefined ? 'node' : 'is'}'` : undefined;
    }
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
  cinematic(id: string): boolean;
  /** Whether there is a chapter, a quest or an ending of this name. */
  node(id: string): boolean;
  /** Whether a dialogue has a passage; without the name of a passage, whether there is such a dialogue. */
  passage(dialogue: string, passage?: string): 'there' | 'no dialogue' | 'no passage';
  /** What a declared variable holds; nothing for a name that is not declared. A project of version 1 declares none, and every name holds anything. */
  variable(name: string): VariableKind | undefined;
  /** For messages: a declared variable with a similar name. */
  similar(name: string): string | undefined;
}

/** The variable that is named in `path` has to be declared. */
function declared(name: string, path: string, look: Lookups, errors: string[]): VariableKind | undefined {
  const kind = look.variable(name);
  if (kind === undefined) {
    const other = look.similar(name);
    errors.push(`${path} variable "${name}" is not declared${other === undefined ? '' : ` (did you mean "${other}"?)`}`);
  }
  return kind;
}

/** The variables that a text shows have to be declared. */
export function checkText(text: string, path: string, look: Lookups, errors: string[]): void {
  for (const name of namesInText(text)) declared(name, path, look, errors);
}

/** A condition, with everything that it names. */
export function checkCondition(when: StoryCondition, path: string, look: Lookups, errors: string[]): void {
  const problem = conditionProblem(when, path);
  if (problem) errors.push(problem);
  else checkNames(when, path, look, errors);
}

/** The names in a condition, and whether the comparisons can ever be true. */
function checkNames(when: StoryCondition, path: string, look: Lookups, errors: string[]): void {
  for (const key of ['all', 'any'] as const) for (const [i, c] of (when[key] ?? []).entries()) checkNames(c, `${path}/${key}/${i}`, look, errors);
  if (when.not) checkNames(when.not, `${path}/not`, look, errors);
  if (when.node !== undefined && !look.node(when.node)) errors.push(`${path}/node progress node "${when.node}" does not exist`);
  if (when.var === undefined) return;
  const kind = declared(when.var, `${path}/var`, look, errors);
  const key = COMPARISONS.find((k) => when[k] !== undefined);
  const value = key && when[key];
  if (kind !== undefined && !canEqual(kind, value)) errors.push(`${path}/${key} ${UNFIT}`);
}

/** Something that is put into a variable or added to it. */
export function checkPut(step: { var: string; value: StoryValue }, path: string, look: Lookups, errors: string[]): void {
  const kind = declared(step.var, `${path}/var`, look, errors);
  if (kind !== undefined && !kindHolds(kind, step.value)) errors.push(`${path}/value ${UNFIT}`);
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

/** Something that is to be heard: it has to be there, and a sound. */
export function checkSoundRef(id: unknown, path: string, look: Lookups, errors: string[]): void {
  if (typeof id !== 'string') return;
  const a = look.asset(id);
  if (!a) errors.push(`${path} asset "${id}" does not exist`);
  else if (a.kind !== 'sound') errors.push(`${path} asset "${id}" is not a sound`);
}

export function checkCharacter(c: StoryCharacter, path: string, look: Lookups, errors: string[]): void {
  checkText(c.name, `${path}/name`, look, errors);
  if (c.atlas !== undefined) sheetOf(c.atlas, `${path}/atlas`, look, errors);
  checkSoundRef(c.voice, `${path}/voice`, look, errors);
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
  /** The ids of its lines and choices, and where they are. */
  readonly lines = new Map<string, string>();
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
        this.#line(step.id, path);
        checkText(step.text, `${path}/text`, this.#look, this.#errors);
        this.#face(step.who, step.face, path);
        checkSoundRef(step.voice, `${path}/voice`, this.#look, this.#errors);
        break;
      case 'show':
        this.#face(step.who, step.face, path);
        break;
      case 'hide':
        this.#face(step.who, undefined, path);
        break;
      case 'choose':
        for (const [i, c] of step.choices.entries()) {
          const at = `${path}/choices/${i}`;
          this.#line(c.id, at);
          checkText(c.text, `${at}/text`, this.#look, this.#errors);
          if (c.when) checkCondition(c.when, `${at}/when`, this.#look, this.#errors);
          if (c.steps) this.#steps(c.steps, `${at}/steps`, dialogue, nested + 1);
          if (c.go !== undefined) this.#target(c.go, `${at}/go`, dialogue);
        }
        break;
      case 'set':
      case 'add':
        this.sets.add(step.var);
        checkPut(step, path, this.#look, this.#errors);
        break;
      case 'if':
        checkCondition(step.when, `${path}/when`, this.#look, this.#errors);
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
      case 'sound':
      case 'music':
        checkSoundRef(step.sound, `${path}/sound`, this.#look, this.#errors);
        break;
      case 'cinematic':
        if (!this.#look.cinematic(step.cinematic)) this.#errors.push(`${path}/cinematic cinematic "${step.cinematic}" does not exist`);
        break;
      case 'scene':
        if (!this.#look.scene(step.to)) this.#errors.push(`${path}/to scene "${step.to}" does not exist`);
        break;
    }
  }

  #line(id: string | undefined, path: string): void {
    if (id === undefined) return;
    if (this.lines.has(id)) this.#errors.push(`${path}/id line id "${id}" is duplicated`);
    this.lines.set(id, `${path}/id`);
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

/** Every step of a list with the steps in its choices and conditions, and where it is. */
export function* everyStep(steps: readonly StoryStep[], pointer = ''): Generator<{ step: StoryStep; pointer: string }> {
  for (const [i, step] of steps.entries()) {
    const at = `${pointer}/${i}`;
    yield { step, pointer: at };
    if (step.type === 'choose') for (const [k, c] of step.choices.entries()) yield* everyStep(c.steps ?? [], `${at}/choices/${k}/steps`);
    if (step.type !== 'if') continue;
    yield* everyStep(step.then, `${at}/then`);
    yield* everyStep(step.else ?? [], `${at}/else`);
  }
}

/** The comparisons in a condition: which game variable, and with what. */
export function* comparisonsIn(c: StoryCondition): Generator<{ name: string; value: StoryValue | undefined }> {
  const key = COMPARISONS.find((k) => c[k] !== undefined);
  if (c.var !== undefined) yield { name: c.var, value: key && c[key] };
  for (const x of [...(c.all ?? []), ...(c.any ?? []), ...(c.not ? [c.not] : [])]) yield* comparisonsIn(x);
}

/** The chapters, quests and endings that a condition asks for. */
export function* nodesIn(c: StoryCondition): Generator<string> {
  if (c.node !== undefined) yield c.node;
  for (const x of [...(c.all ?? []), ...(c.any ?? []), ...(c.not ? [c.not] : [])]) yield* nodesIn(x);
}
