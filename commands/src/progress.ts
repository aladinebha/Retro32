/**
 * The chapters, quests and endings of a project as a whole: who changes the variables that they wait for, what is missing so that somebody can
 * come to an end, and how the game would stand if it began at one of them.
 *
 * What a script does is not worked out: a variable that a script names is taken as one that it may set to anything.
 */
import { usesInProject, usesInScript } from '@retro32/project';
import type { ProgressNode, ProgressState } from '@retro32/protocol/progress';
import { COMPARISONS, everyStep, nodesIn, type StoryCondition, type StoryValue } from '@retro32/protocol/story';
import type { Variable, VariableKind, VariableValue } from '@retro32/protocol/variables';
import { cinematicName, cinematicsOf } from './cinematics.ts';
import { everyComponents, isInQuotes, list, obj, str } from './defs/util.ts';
import { CommandError } from './errors.ts';
import { type Files, textFiles } from './files.ts';
import type { JsonObject, RObject } from './json.ts';
import { everyStoryStep, placeOf, playersOf, storyOf, targetsOf } from './story-check.ts';
import { printCondition } from './story-text.ts';

export const progressOf = (project: RObject): readonly ProgressNode[] => list(project.progress) as unknown as ProgressNode[];

/** What people call a node: `the chapter "The gate"`. */
export const nameOf = (n: ProgressNode): string => `the ${n.kind} "${n.label ?? n.id}"`;

/** The node with everything that is a part of it, which stands behind it: the first index, and the one behind the last. */
export function family(nodes: readonly ProgressNode[], index: number): ProgressNode[] {
  const ids = new Set([nodes[index]?.id]);
  return nodes.filter((n, i) => {
    if (i < index || !(i === index || (n.in !== undefined && ids.has(n.in)))) return false;
    ids.add(n.id);
    return true;
  });
}

const variablesOf = (project: RObject): Variable[] => list(project.variables) as unknown as Variable[];

// -- who sets what ------------------------------------------------------------------------------------------------

/** `vars.set(this.props.gives, true)`: a script that does not know the name itself. */
const SET_BY_NAME = /\bvars\s*(?:\?\.|\.)\s*set\s*\(\s*([^\s'"`,][^,\n]{0,120}),/g;

/**
 * The words of the code that works out which variable a script sets; undefined when it names all of them itself. A setting of the script that is
 * called like one of the words is where the name comes from.
 */
function wordsForNames(text: string): Set<string> | undefined {
  const words = [...text.matchAll(SET_BY_NAME)].flatMap((m) => m[1]?.match(/[A-Za-z_]\w*/g) ?? []);
  return words.length === 0 ? undefined : new Set(words);
}

/** The things whose script is told in its settings which variable to set. */
function* settersByName(project: RObject, files: Files): Generator<[name: string, who: string]> {
  const names = new Set(variablesOf(project).flatMap((v) => v.id ?? []));
  const sources = new Map(list(project.assets).map((a) => [str(obj(a)?.id), str(obj(a)?.source)]));
  const texts = new Map(textFiles(files));
  const read = new Map<string, Set<string> | undefined>();
  for (const { components, who } of everyComponents(project, 'Script')) {
    const script = obj(components.Script);
    const id = str(script?.script) ?? '';
    if (!read.has(id)) read.set(id, wordsForNames(texts.get(sources.get(id) ?? '') ?? ''));
    const words = read.get(id);
    if (!words) continue;
    const settings = Object.entries(obj(script?.props) ?? {}).filter((s): s is [string, string] => typeof s[1] === 'string');
    const meant = settings.filter(([setting]) => words.has(setting));
    for (const [, name] of meant.length > 0 ? meant : settings) if (names.has(name)) yield [name, who];
  }
}

/** Every place that puts something into a variable, by the name of the variable. */
export function settersIn(project: RObject, files: Files): Map<string, string[]> {
  const out = new Map<string, Set<string>>();
  const put = (name: string, where: string): void => {
    out.set(name, (out.get(name) ?? new Set()).add(where));
  };
  for (const u of usesInProject(project)) if (u.puts !== undefined) put(u.name, u.where);
  for (const [name, who] of settersByName(project, files)) put(name, who);
  const names = variablesOf(project).flatMap((v) => v.id ?? []);
  /** Scripts that only have the name in quotes. That can be anything, a tag for example, so it counts when nothing better is known. */
  const maybe: [name: string, path: string][] = [];
  for (const [path, text] of textFiles(files)) {
    if (!path.startsWith('scripts/')) continue;
    const { uses, madeUp } = usesInScript(text, path);
    for (const u of uses) if (u.puts !== undefined) put(u.name, path);
    // A name that is handed around, or put together from a beginning.
    const read = new Set(uses.map((u) => u.name));
    for (const name of names) if (!read.has(name) && isInQuotes(text, name)) maybe.push([name, path]);
    for (const begins of madeUp) if (begins !== '') for (const name of names) if (name.startsWith(begins)) put(name, path);
  }
  const known = new Set(out.keys());
  for (const [name, path] of maybe) if (!known.has(name)) put(name, path);
  return new Map([...out].map(([name, places]) => [name, [...places]]));
}

// -- conditions ---------------------------------------------------------------------------------------------------

const number = (v: VariableValue | undefined): number | undefined =>
  v === undefined ? 0 : typeof v === 'number' ? v : typeof v === 'boolean' ? Number(v) : undefined;

/** Whether a comparison holds for a value, as the engine sees it (`Cond::holds`). */
function compares(c: StoryCondition, v: VariableValue | undefined): boolean {
  const how = COMPARISONS.find((k) => c[k] !== undefined);
  const wanted = how && (c[how] as StoryValue);
  if (how === undefined || wanted === undefined) return false;
  if (how !== 'equals' && how !== 'notEquals') {
    const n = number(v);
    if (n === undefined) return false;
    const to = Number(wanted);
    return how === 'gt' ? n > to : how === 'gte' ? n >= to : how === 'lt' ? n < to : n <= to;
  }
  const yes = Array.isArray(v) ? v.length > 0 : v !== undefined && v !== '' && v !== 0 && v !== false;
  const equal = typeof wanted === 'boolean' ? yes === wanted : typeof wanted === 'string' ? (v ?? '') === wanted : number(v) === wanted;
  return equal === (how === 'equals');
}

// -- what is missing ----------------------------------------------------------------------------------------------

/** Something that the game still lacks. `node`, `dialogue`, `scene` and `cinematic` say where to go to put it right. */
export interface Gap {
  message: string;
  node?: string;
  dialogue?: string;
  passage?: string;
  scene?: string;
  cinematic?: string;
}

/** Which states a node can ever have. */
interface Reach {
  open: boolean;
  done: boolean;
  failed: boolean;
}

/** What each node can come to, if the player does whatever the story and the scripts allow. A circle of nodes that wait for each other comes to nothing. */
function reachIn(nodes: readonly ProgressNode[], canHold: (c: StoryCondition) => boolean): Map<string, Reach> {
  const reach = new Map<string, Reach>(nodes.map((n) => [n.id, { open: false, done: false, failed: false }]));
  const possible = (c: StoryCondition): boolean => {
    if (c.all) return c.all.every(possible);
    if (c.any) return c.any.some(possible);
    if (c.node !== undefined) return c.is === 'locked' || reach.get(c.node)?.[c.is as 'open' | 'done' | 'failed'] === true;
    if (c.not) return c.not.node !== undefined || c.not.var === undefined || canHold(c);
    return canHold(c);
  };
  for (let changed = true; changed; ) {
    changed = false;
    for (const n of nodes) {
      const r = reach.get(n.id) as Reach;
      const parts = nodes.filter((x) => x.in === n.id && !x.optional).map((x) => reach.get(x.id) as Reach);
      const open = (n.in === undefined || reach.get(n.in)?.open === true) && (!n.needs || possible(n.needs));
      const done = open && (n.done ? possible(n.done) : parts.length > 0 && parts.every((p) => p.done));
      const failed = open && ((n.failed !== undefined && possible(n.failed)) || (!n.done && parts.some((p) => p.failed)));
      if (open === r.open && done === r.done && failed === r.failed) continue;
      Object.assign(r, { open: r.open || open, done: r.done || done, failed: r.failed || failed });
      changed = true;
    }
  }
  return reach;
}

/** What keeps the game from being whole, the most important first: ends that nobody can reach, then loose threads of the story. */
export function gapsIn(project: RObject, files: Files, setters = settersIn(project, files)): Gap[] {
  return [...progressGaps(project, setters), ...storyGaps(project, files)];
}

function progressGaps(project: RObject, setters: ReadonlyMap<string, readonly string[]>): Gap[] {
  const nodes = progressOf(project);
  if (nodes.length === 0) return [];
  const starts = new Map(variablesOf(project).flatMap((v) => (v.id === undefined ? [] : [[v.id, v.start] as const])));
  const canHold = (c: StoryCondition): boolean => {
    const turned = c.not !== undefined;
    const is = c.not ?? c;
    return is.var === undefined || setters.has(is.var) || compares(is, starts.get(is.var)) !== turned;
  };
  const reach = reachIn(nodes, canHold);
  const gaps: Gap[] = [];
  const say = (node: ProgressNode, message: string): void => {
    gaps.push({ message, node: node.id });
  };
  /** What in a condition can never come true, in words. */
  const never = (c: StoryCondition): string[] => {
    if (c.all) return c.all.flatMap(never);
    if (c.any) {
      const each = c.any.map(never);
      return each.every((x) => x.length > 0) ? each.flat() : [];
    }
    if (c.node !== undefined && c.is !== 'locked') {
      const other = nodes.find((x) => x.id === c.node);
      return other && !reach.get(c.node)?.[c.is as 'open' | 'done' | 'failed'] ? [`${nameOf(other)} can never be ${c.is}`] : [];
    }
    return canHold(c) ? [] : [`nothing sets "${(c.not ?? c).var}"`];
  };
  const because = (reasons: readonly string[]): string => (reasons.length > 0 ? `: ${[...new Set(reasons)].slice(0, 3).join(', and ')}` : '');
  for (const n of nodes) {
    const r = reach.get(n.id) as Reach;
    const parent = nodes.find((x) => x.id === n.in);
    if (!r.open) {
      // What it is a part of says it already.
      if (parent && !reach.get(parent.id)?.open) continue;
      say(n, `${nameOf(n)} can never ${n.kind === 'ending' ? 'be reached' : 'begin'}${because(n.needs ? never(n.needs) : [])}`);
    } else if (!r.done) {
      const parts = nodes.filter((x) => x.in === n.id && !x.optional);
      if (n.done) say(n, `${nameOf(n)} can never be ${n.kind === 'ending' ? 'reached' : 'done'}${because(never(n.done))}`);
      else if (parts.length === 0) {
        const more = n.kind === 'act' ? ', or give it a chapter' : n.kind === 'chapter' ? ', or give it a quest that is not optional' : '';
        say(n, `${nameOf(n)} is never ${n.kind === 'ending' ? 'reached' : 'done'}: say when it is${more}`);
      }
    }
    if (n.kind === 'chapter' && !placeToBegin(nodes, n)) say(n, `${nameOf(n)} does not say where it begins, so it cannot be tried from there`);
  }
  if (nodes.some((n) => n.kind === 'chapter') && !nodes.some((n) => n.kind === 'ending'))
    gaps.push({ message: 'the game has chapters and no ending: add one, so that somebody can come to the end' });
  return gaps;
}

function storyGaps(project: RObject, files: Files): Gap[] {
  const gaps: Gap[] = [];
  const scripts = [...textFiles(files)].flatMap(([path, text]) => (path.startsWith('scripts/') ? [text] : []));
  const inScripts = (name: string): boolean => scripts.some((s) => isInQuotes(s, name));
  const dialogues = storyOf(project).dialogues ?? [];
  const played = new Set([...playersOf(project)].map(({ pointer }) => pointer).length > 0 ? dialoguesOfPlayers(project) : []);
  const doors = new Set<string>([str(project.entryScene) ?? '']);
  const shown = new Set<string>();
  for (const { step, dialogue } of everyStoryStep(project)) {
    if (step.type === 'cinematic') shown.add(step.cinematic);
    if (step.type === 'scene') doors.add(step.to);
    for (const { to } of targetsOf(step)) {
      const place = placeOf(to, dialogue);
      if (place.dialogue !== dialogue) played.add(place.dialogue);
    }
  }
  for (const d of dialogues) {
    if (!played.has(d.id) && !inScripts(d.id)) gaps.push({ message: `nothing plays the dialogue "${d.id}"`, dialogue: d.id });
    for (const p of d.passages) {
      const says = [...everyStep(p.steps)].some(({ step }) => step.type !== 'note');
      if (!says) gaps.push({ message: `the passage "${p.id}" of the dialogue "${d.id}" is still empty`, dialogue: d.id, passage: p.id });
    }
  }
  for (const c of cinematicsOf(project)) {
    if (c.next) doors.add(c.next.scene);
    if (!c.opens && !shown.has(c.id) && !inScripts(c.id))
      gaps.push({ message: `nothing plays ${cinematicName(c)}: let it open its scene, or play it from a dialogue`, cinematic: c.id });
  }
  // In the settings of a script, such as a door that leads to a scene.
  const settings = [...everyComponents(project, 'Script')].map(({ components }) => JSON.stringify(obj(components.Script)?.props ?? {}));
  for (const s of list(project.scenes)) {
    const id = str(obj(s)?.id) ?? '';
    if (!doors.has(id) && !inScripts(id) && !settings.some((text) => text.includes(`"${id}"`)))
      gaps.push({ message: `nothing leads to the scene "${str(obj(s)?.name) ?? id}"`, scene: id });
  }
  return gaps;
}

function dialoguesOfPlayers(project: RObject): string[] {
  return [...everyComponents(project, 'DialoguePlayer')].flatMap(({ components }) => str(obj(components.DialoguePlayer)?.dialogue) ?? []);
}

// -- to begin there -----------------------------------------------------------------------------------------------

/** Where a node begins: where it says itself, or its first part that says it, or what it is a part of, or what comes before it. */
export function placeToBegin(nodes: readonly ProgressNode[], node: ProgressNode, seen = new Set<string>()): { scene: string; at?: string } | undefined {
  if (seen.has(node.id)) return undefined;
  seen.add(node.id);
  const inside = family(nodes, nodes.indexOf(node)).find((n) => n.start)?.start;
  if (inside) return inside;
  for (let up = nodes.find((n) => n.id === node.in); up; up = nodes.find((n) => n.id === up?.in)) if (up.start) return up.start;
  for (const id of node.needs ? nodesIn(node.needs) : []) {
    const before = nodes.find((n) => n.id === id);
    const place = before && placeToBegin(nodes, before, seen);
    if (place) return place;
  }
  return undefined;
}

/** How the game stands when it begins at a node, and what was assumed for that. */
export interface Beginning {
  /** A record, as a game keeps it (`runtime.saved`). */
  record: JsonObject;
  /** In words: the variables that were given another value than at the start. */
  assumed: string[];
}

/**
 * A saved game that stands where a node opens: what it needs is done, and the variables have the values that this asks for. There can be many
 * ways to a chapter; this is the plainest one, with every comparison just met and the first way of an "or".
 */
export function beginningAt(project: RObject, id: string): Beginning {
  const nodes = progressOf(project);
  const node = nodes.find((n) => n.id === id);
  if (!node) throw new CommandError('NOT_FOUND', `the project has no chapter, quest or ending "${id}"`);
  const place = placeToBegin(nodes, node);
  if (!place) throw new CommandError('INVALID_STATE', `${nameOf(node)} does not say where it begins: give it a "start" with a scene (progress.set)`);
  const way = new Way(project, nodes);
  way.bring(node, 'open');
  const declared = new Map(variablesOf(project).flatMap((v) => (v.id === undefined ? [] : [[v.id, v] as const])));
  const [variables, kept]: [JsonObject, JsonObject] = [{}, {}];
  const assumed: string[] = [];
  for (const [name, value] of way.values) {
    const v = declared.get(name);
    if (v?.keep === 'never') continue;
    (v?.keep === 'always' ? kept : variables)[name] = value as never;
    if (value !== v?.start) assumed.push(`${name} = ${JSON.stringify(value)}`);
  }
  const progress = Object.fromEntries([...way.states].filter(([, s]) => s !== 'locked'));
  return {
    record: {
      format: 1,
      game: String(project.id),
      ...(Object.keys(kept).length > 0 ? { kept } : {}),
      saved: { scene: place.scene, ...(place.at === undefined ? {} : { point: place.at }), variables, progress, steps: 0 },
    },
    assumed,
  };
}

/** Plays the project's conditions through in the mind, to come to a node. */
class Way {
  readonly values = new Map<string, VariableValue>();
  readonly states: Map<string, ProgressState>;
  readonly #nodes: readonly ProgressNode[];
  readonly #kinds: ReadonlyMap<string, Variable>;
  /** Those that are being brought somewhere: one that waits for itself cannot come any further. */
  readonly #onTheWay = new Set<string>();

  constructor(project: RObject, nodes: readonly ProgressNode[]) {
    this.#nodes = nodes;
    this.states = new Map(nodes.map((n) => [n.id, 'locked']));
    this.#kinds = new Map(variablesOf(project).flatMap((v) => (v.id === undefined ? [] : [[v.id, v]])));
    for (const [name, v] of this.#kinds) if (v.start !== undefined) this.values.set(name, v.start);
  }

  bring(node: ProgressNode, to: ProgressState): void {
    const now = this.states.get(node.id) ?? 'locked';
    if (to === 'locked' || now === 'done' || now === 'failed' || now === to) return;
    if (this.#onTheWay.has(node.id)) throw new CommandError('INVALID_STATE', `${nameOf(node)} waits for itself, so nobody can come to it`);
    this.#onTheWay.add(node.id);
    try {
      const parent = this.#nodes.find((n) => n.id === node.in);
      if (parent && this.states.get(parent.id) === 'locked') this.bring(parent, 'open');
      if (now === 'locked' && node.needs) this.#satisfy(node.needs, true);
      this.states.set(node.id, 'open');
    } finally {
      this.#onTheWay.delete(node.id);
    }
    if (to === 'open') return;
    this.#end(node, to);
  }

  #end(node: ProgressNode, to: 'done' | 'failed'): void {
    const parts = this.#nodes.filter((n) => n.in === node.id && !n.optional);
    if (to === 'done' && node.done) this.#satisfy(node.done, true);
    else if (to === 'done') for (const p of parts) this.bring(p, 'done');
    else if (node.failed) this.#satisfy(node.failed, true);
    else if (parts[0]) this.bring(parts[0], 'failed');
    this.states.set(node.id, to);
    if (to !== 'done') return;
    for (const r of node.gives ?? []) this.#put(r.var, r.type === 'set' ? r.value : (number(this.values.get(r.var)) ?? 0) + r.value);
  }

  #put(name: string, value: VariableValue): void {
    const v = this.#kinds.get(name);
    this.values.set(name, typeof value === 'number' ? Math.min(Math.max(value, v?.min ?? -Infinity), v?.max ?? Infinity) : value);
  }

  #holds(c: StoryCondition): boolean {
    if (c.all) return c.all.every((x) => this.#holds(x));
    if (c.any) return c.any.some((x) => this.#holds(x));
    if (c.not) return !this.#holds(c.not);
    if (c.node !== undefined) return this.states.get(c.node) === c.is;
    return compares(c, this.values.get(c.var ?? ''));
  }

  /** Changes as little as it can so that a condition holds, or does not. */
  #satisfy(c: StoryCondition, wanted: boolean): void {
    if (this.#holds(c) === wanted) return;
    const every = wanted ? c.all : c.any;
    const first = (c.all ?? c.any)?.[0];
    if (c.not) this.#satisfy(c.not, !wanted);
    else if (every) for (const x of every) this.#satisfy(x, wanted);
    else if (first) this.#satisfy(first, wanted);
    else if (c.node !== undefined) {
      const node = this.#nodes.find((n) => n.id === c.node);
      // States only go forward: what must not be open any more is done.
      if (node) this.bring(node, wanted ? (c.is as ProgressState) : c.is === 'done' ? 'open' : 'done');
    } else if (c.var !== undefined) this.#put(c.var, meeting(c, wanted, this.#kinds.get(c.var)?.type ?? 'any'));
  }
}

/** A value for which a comparison holds, or does not. */
function meeting(c: StoryCondition, wanted: boolean, kind: VariableKind): VariableValue {
  const how = COMPARISONS.find((k) => c[k] !== undefined) ?? 'equals';
  const to = c[how] as StoryValue;
  if (how === 'equals' || how === 'notEquals') {
    if ((how === 'equals') === wanted)
      return typeof to === 'boolean' && (kind === 'int' || kind === 'number')
        ? Number(to)
        : typeof to === 'boolean' && kind === 'text'
          ? to
            ? 'yes'
            : ''
          : to;
    return typeof to === 'number' ? to + 1 : typeof to === 'boolean' ? meeting({ equals: !to }, true, kind) : to === '' ? 'x' : '';
  }
  const n = Number(to);
  const [up, meets] = [how === 'gt' || how === 'gte', how === 'gte' || how === 'lte'];
  if (meets === wanted) return kind === 'int' ? (up === wanted ? Math.ceil(n) : Math.floor(n)) : n;
  // Next to it, on the side that is wanted.
  const side = up === wanted ? 1 : -1;
  return kind === 'int' ? (side > 0 ? Math.floor(n) + 1 : Math.ceil(n) - 1) : n + side;
}

/** A condition in the words of the story, or nothing. */
export const conditionText = (c: StoryCondition | undefined): string | undefined => c && printCondition(c);

/** Everything that asks for a node: other nodes, dialogues and scripts. */
export function usersOf(project: RObject, files: Files, id: string): string[] {
  const out = new Set<string>();
  for (const n of progressOf(project)) for (const c of [n.needs, n.done, n.failed]) if (c && n.id !== id && [...nodesIn(c)].includes(id)) out.add(nameOf(n));
  for (const { step, dialogue, passage } of everyStoryStep(project)) {
    const asked = step.type === 'if' ? [step.when] : step.type === 'choose' ? step.choices.flatMap((c) => c.when ?? []) : [];
    if (asked.some((c) => [...nodesIn(c)].includes(id))) out.add(`"${passage}" of dialogue "${dialogue}"`);
  }
  for (const [path, text] of textFiles(files)) if (path.startsWith('scripts/') && PROGRESS_CALL(id).test(text)) out.add(path);
  return [...out];
}

/** `progress.state('gate')` and `progress.isDone("gate")` in a script. */
const PROGRESS_CALL = (id: string): RegExp => new RegExp(`\\bprogress\\s*(?:\\?\\.|\\.)\\s*(?:state|isDone)\\s*\\(\\s*(['"\`])${id}\\1`);
