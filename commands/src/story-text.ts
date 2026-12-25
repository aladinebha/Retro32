/**
 * A dialogue as plain text, the way a play is written down, and back:
 *
 *     == start
 *     [background garden]
 *     [show mia left]
 *     Mia (happy): You came, {name}! Tea?
 *     - Yes, please! -> tea
 *     - Only water.
 *       Mia (sad): Oh. All right.
 *     A bird sings.
 *
 *     == tea
 *     [set had_tea]
 *
 * One line is one step. The project holds the steps (`story` in the project file), and the text is made from them when somebody reads
 * it, so there is one truth. A text that was read and is written back unchanged gives the same steps.
 */

import { closest } from '@retro32/protocol/alike';
import { PROGRESS_STATES } from '@retro32/protocol/progress';
import {
  COMPARISONS,
  type Comparison,
  conditionProblem,
  MAX_CHARACTERS,
  MAX_CHOICE_TEXT,
  MAX_CHOICES,
  MAX_LINE_TEXT,
  MAX_NESTED,
  MAX_THING_NAME,
  type StoryCharacter,
  type StoryChoice,
  type StoryCondition,
  type StoryPassage,
  type StoryPlace,
  type StoryStep,
  type StoryValue,
} from '@retro32/protocol/story';
import { isVariableName, type VariableKind } from '@retro32/protocol/variables';
import { CommandError } from './errors.ts';

export interface TextProblem {
  /** Counted from 1. */
  line: number;
  message: string;
  /** A picture that is missing: a plain one can be drawn (`fillIn` of dialogue.write). A sound that is missing: the engine has one of that name. */
  about?: 'picture' | 'sound';
  /** A game variable that is not declared, with the type that its use asks for (`fillIn` of dialogue.write declares those that the text sets). */
  variable?: { id: string; type: VariableKind };
}

export interface ParsedDialogue {
  passages: StoryPassage[];
  /** Who speaks and was not known before, in the order in which they first do. */
  newCharacters: StoryCharacter[];
  /** Empty when the text can be used. */
  errors: TextProblem[];
  /** The line of every step, choice and passage. */
  lineOf: Map<object, number>;
}

const ID = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const VARIABLE = /^[A-Za-z_][A-Za-z0-9_]{0,31}$/;
const PLACES: Readonly<Record<string, StoryPlace>> = { left: 'left', middle: 'middle', center: 'middle', right: 'right' };
const INDENT = '  ';
const TAB = 4;
/** After this many mistakes the rest is not told: somebody has pasted something else. */
const MOST_PROBLEMS = 50;
/** No line needs more characters, even with a backslash in front of each. */
const LONGEST_LINE = 5000;

/** Colours for the names of new characters, one after the other. */
const NAME_COLORS = ['#ffb3c7', '#9fd8ff', '#ffe08a', '#b9f2b0', '#d9b8ff', '#ffc48c', '#a6f0e6', '#ff9d9d'];

const length = (text: string): number => (text.length > MAX_CHOICE_TEXT ? [...text].length : text.length);
const words = (text: string): string[] => text.split(/\s+/).filter((w) => w !== '');

/** What a name or a heading looks like as an id: lower-case letters, digits and "-". */
export function idOf(name: string, otherwise = 'part'): string {
  const plain = name
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, '-')
    .replace(/^[-_]+|-+$/g, '')
    .slice(0, 64);
  return plain === '' ? otherwise : plain;
}

const maybe = (word: string, options: Iterable<string>): string => {
  const meant = closest(word, options);
  return meant === undefined ? '' : `: did you mean "${meant}"?`;
};

// -- characters in texts that mean something -------------------------------------------------------------

/** A backslash takes the meaning away from the character after it; `\n` is a new line and `\u00e9` any character by its number. */
function decode(raw: string): string {
  return raw.replace(/\\(?:u([0-9a-fA-F]{4})|([\s\S])|$)/g, (_, hex: string | undefined, char: string | undefined) => {
    if (hex !== undefined) return String.fromCharCode(Number.parseInt(hex, 16));
    // A backslash at the end of a line is a space: the space itself was cut off.
    return char === undefined ? ' ' : char === 'n' ? '\n' : char;
  });
}

const byNumber = (c: string): string => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`;

function encode(text: string): string {
  return (
    text
      .replaceAll('\\', '\\\\')
      .replaceAll('\n', '\\n')
      // biome-ignore lint/suspicious/noControlCharactersInRegex: these are the ones to look for
      .replace(/[\u0000-\u001f\u007f\u0085\u2028\u2029]/g, byNumber)
      .replace(/^\s|\s$/g, (c) => (c === ' ' ? '\\ ' : byNumber(c)))
  );
}

// -- who speaks --------------------------------------------------------------------------------------------

/** `Name: words` or `Name (face): words`. A name has no colon, bracket or backslash in it. */
const SPEECH = /^([^\\:：()[\]]{1,80})(?:\(([^()\\]{0,80})\)\s*)?[:：]\s*(.*)$/su;
/** What the start of a line means, if it means something. */
const MARKED = /^(?:[-#[→]|==|\*(?:\s|$))/;

/** Finds a character by id, by name, or by a name that differs in capital letters only. */
export class Cast {
  readonly #ids = new Map<string, StoryCharacter>();
  readonly #names = new Map<string, StoryCharacter | null>();
  readonly #folded = new Map<string, StoryCharacter | null>();

  constructor(characters: Iterable<StoryCharacter>) {
    for (const c of characters) this.add(c);
  }

  add(c: StoryCharacter): void {
    if (!this.#ids.has(c.id)) this.#ids.set(c.id, c);
    // Two of the same name can only be told apart by their ids.
    this.#names.set(c.name, this.#names.has(c.name) ? null : c);
    const folded = c.name.toLowerCase();
    this.#folded.set(folded, this.#folded.has(folded) ? null : c);
  }

  find(name: string): StoryCharacter | undefined {
    return this.#ids.get(name) ?? this.#names.get(name) ?? this.#folded.get(name.toLowerCase()) ?? undefined;
  }

  has(id: string): boolean {
    return this.#ids.has(id);
  }

  ids(): Iterable<string> {
    return this.#ids.keys();
  }

  /** What to write in front of their words. */
  label(id: string): string {
    const name = this.#ids.get(id)?.name ?? id;
    const plain = name === name.trim() && !MARKED.test(name) && !/[\r\n]/.test(name) && SPEECH.exec(`${name}:`)?.[1] === name;
    return plain && this.find(name)?.id === id ? name : id;
  }
}

/** One to three words with a capital letter each, or in a script without capital letters: that is a name, and not the start of a sentence. */
function looksLikeName(name: string): boolean {
  const parts = words(name);
  return name.length <= 24 && parts.length >= 1 && parts.length <= 3 && parts.every((w, i) => (i > 0 && /^\p{N}/u.test(w)) || /^[\p{Lu}\p{Lo}]/u.test(w));
}

interface Speech {
  name: string;
  who: StoryCharacter | undefined;
  face: string | undefined;
  raw: string;
}

/** The speaker of a line, or undefined for a line that nobody says. */
function speechOf(body: string, cast: Cast): Speech | undefined {
  const m = SPEECH.exec(body);
  if (!m) return undefined;
  const [, before = '', bracket, raw = ''] = m;
  const name = before.trim();
  const face = bracket?.trim();
  const who = cast.find(name);
  if (who) return { name, who, face, raw };
  if (raw === '' || !/^\p{L}/u.test(name) || name.length > 64) return undefined;
  // 10:30 and https://... are no speech, and neither is "It was late: too late."
  const isNew =
    face === undefined ? looksLikeName(name) && /^(?::\s|：)/.test(body.slice(before.length)) : ID.test(face.toLowerCase()) && words(name).length <= 3;
  return isNew ? { name, who, face, raw } : undefined;
}

/** Who speaks in a line, as the reader understands it: for somebody who shows the text. */
export function speakerOf(line: string, cast: Cast): { name: string; character: StoryCharacter | undefined; face: string | undefined } | undefined {
  const body = line.trim();
  const speech = MARKED.test(body) ? undefined : speechOf(body, cast);
  return speech && { name: speech.name, character: speech.who, face: speech.face };
}

// -- conditions ----------------------------------------------------------------------------------------------

const KEYWORDS = ['and', 'or', 'not', 'is', 'true', 'false'];
const SIGNS: Readonly<Record<Comparison, string>> = { equals: '=', notEquals: '!=', gt: '>', gte: '>=', lt: '<', lte: '<=' };
const TOKEN = /\s*(?:("(?:[^"\\]|\\.)*")|(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)(?![\w.])|(\$?[\p{L}\p{N}_][\p{L}\p{N}_-]*)|(<=|>=|!=|==|[=<>()])|(\S))/suy;

type Token = { kind: 'text' | 'number' | 'word' | 'sign' | 'other'; text: string };

/** What is wrong with a line, for the person who wrote it. */
class LineError extends Error {}

function tokens(source: string): Token[] {
  const out: Token[] = [];
  TOKEN.lastIndex = 0;
  for (;;) {
    const m = TOKEN.exec(source);
    if (!m) return out;
    const kinds = ['text', 'number', 'word', 'sign', 'other'] as const;
    const i = m.slice(1).findIndex((x) => x !== undefined);
    out.push({ kind: kinds[i] as Token['kind'], text: m[i + 1] as string });
  }
}

function variable(name: string): string {
  const bare = name.replace(/^\$/, '');
  if (!VARIABLE.test(bare)) {
    const better = bare.replace(/[^A-Za-z0-9_]+/g, '_').slice(0, 32);
    throw new LineError(`"${bare}" cannot be a variable: it has letters, digits and "_"${VARIABLE.test(better) ? `, for example ${better}` : ''}`);
  }
  if (!isVariableName(bare)) throw new LineError(`"${bare}" is a name that the game uses itself: choose another one`);
  return bare;
}

const quoted = (text: string): string => `"${encode(text).replaceAll('"', '\\"')}"`;

function readValue(t: Token): StoryValue {
  if (t.kind === 'number') return Number(t.text);
  if (t.text === 'true' || t.text === 'false') return t.text === 'true';
  if (t.kind === 'text') {
    const text = decode(t.text.slice(1, -1));
    if (length(text) > 128) throw new LineError(`a text in a variable has at most 128 characters, and this one has ${length(text)}`);
    return text;
  }
  throw new LineError(`"${t.text}" is neither a number nor true or false; a text stands in quotes: "${t.text.replaceAll('"', '')}"`);
}

class ConditionReader {
  readonly #tokens: Token[];
  #at = 0;

  constructor(source: string) {
    this.#tokens = tokens(source);
  }

  read(): StoryCondition {
    if (this.#tokens.length === 0) throw new LineError('there is no condition: write for example [if has_key] or [if coins >= 5]');
    const c = this.#any(0);
    const left = this.#tokens[this.#at];
    if (left) throw new LineError(`"${left.text}" is too much: put "and" or "or" between two conditions`);
    if (conditionProblem(c, '')) throw new LineError('this condition has too much in it: put a part of it into an [if ...] of its own');
    return c;
  }

  #take(...texts: string[]): boolean {
    const t = this.#tokens[this.#at];
    if (!t || t.kind === 'text' || !texts.includes(t.text.toLowerCase())) return false;
    this.#at++;
    return true;
  }

  #list(word: 'and' | 'or', part: () => StoryCondition): StoryCondition[] {
    const parts = [part()];
    while (this.#take(word)) parts.push(part());
    return parts;
  }

  #any(nested: number): StoryCondition {
    if (nested > MAX_NESTED) throw new LineError(`there are more than ${MAX_NESTED} brackets in each other`);
    const parts = this.#list('or', () => {
      const all = this.#list('and', () => this.#not(nested));
      return all.length === 1 ? (all[0] as StoryCondition) : { all };
    });
    return parts.length === 1 ? (parts[0] as StoryCondition) : { any: parts };
  }

  #not(nested: number): StoryCondition {
    if (nested > MAX_NESTED) throw new LineError('there are too many "not" after each other');
    if (this.#take('not')) return { not: this.#not(nested + 1) };
    if (this.#take('(')) {
      const inner = this.#any(nested + 1);
      if (!this.#take(')')) throw new LineError('a ")" is missing');
      return inner;
    }
    return this.#comparison();
  }

  #comparison(): StoryCondition {
    const t = this.#tokens[this.#at++];
    if (!t) throw new LineError('the condition stops in the middle');
    if (t.kind !== 'word' || KEYWORDS.includes(t.text.toLowerCase())) throw new LineError(`"${t.text}" stands where a variable should be`);
    const node = this.#node(t.text.replace(/^\$/, ''));
    if (node) return node;
    const name = variable(t.text);
    const how = this.#how();
    if (how === undefined) return { var: name, equals: true };
    const v = this.#tokens[this.#at++];
    if (!v) throw new LineError(`what should "${name}" be compared with?`);
    const value = readValue(v);
    if (how !== 'equals' && how !== 'notEquals' && typeof value !== 'number') throw new LineError(`only numbers can be compared with "${SIGNS[how]}"`);
    return { var: name, [how]: value };
  }

  /** `the-gate is done`: how far the player has come with a chapter, a quest or an ending. */
  #node(id: string): StoryCondition | undefined {
    const [is, second, third] = this.#tokens.slice(this.#at);
    if (is?.kind !== 'word' || is.text.toLowerCase() !== 'is') return undefined;
    const not = second?.kind === 'word' && second.text.toLowerCase() === 'not';
    const word = not ? third : second;
    const state = word?.kind === 'word' ? PROGRESS_STATES.find((s) => s === word.text.toLowerCase()) : undefined;
    if (!state) return undefined;
    if (!NODE.test(id)) throw new LineError(`"${id}" cannot be a chapter or a quest: its name has small letters, digits, "-" and "_"`);
    this.#at += not ? 3 : 2;
    return not ? { not: { node: id, is: state } } : { node: id, is: state };
  }

  #how(): Comparison | undefined {
    if (this.#take('is')) return this.#take('not') ? 'notEquals' : 'equals';
    if (this.#take('==')) return 'equals';
    return COMPARISONS.find((c) => this.#take(SIGNS[c]));
  }
}

/** Reads a condition such as `has_key and coins >= 5`. Throws a `LineError`. */
const readCondition = (source: string): StoryCondition => new ConditionReader(source).read();

/** The same for a condition that a command was given. `what` names it in the message. */
export function conditionFrom(source: string, what: string): StoryCondition {
  try {
    return readCondition(source);
  } catch (e) {
    if (e instanceof LineError) throw new CommandError('INVALID_PARAMS', `${what}: ${e.message}`);
    throw e;
  }
}

const NODE = /^[a-z0-9][a-z0-9_-]{0,63}$/;
/** The name of a chapter or a quest; with a "$" where it could be read as something else. */
const nodeText = (id: string): string => (KEYWORDS.includes(id) || /^\d/.test(id) ? `$${id}` : id);
const variableText = (name: string): string => (KEYWORDS.includes(name.toLowerCase()) ? `$${name}` : name);
const valueText = (v: StoryValue): string => (typeof v === 'string' ? quoted(v) : String(v));

/** A condition as it is written in a text. */
export function printCondition(c: StoryCondition): string {
  const joined = (list: readonly StoryCondition[], word: string): string =>
    list.length === 1
      ? printCondition(list[0] as StoryCondition)
      : list.map((x) => (isJoined(x) ? `(${printCondition(x)})` : printCondition(x))).join(` ${word} `);
  if (c.all) return joined(c.all, 'and');
  if (c.any) return joined(c.any, 'or');
  if (c.node !== undefined) return `${nodeText(c.node)} is ${c.is}`;
  if (c.not?.node !== undefined) return `${nodeText(c.not.node)} is not ${c.not.is}`;
  if (c.not) {
    const inner = printCondition(c.not);
    return /^(?:\$?\w+|not .*)$/s.test(inner) && !isJoined(c.not) ? `not ${inner}` : `not (${inner})`;
  }
  const how = COMPARISONS.find((k) => c[k] !== undefined);
  const name = variableText(c.var ?? '');
  if (how === undefined || c[how] === true) return how === 'notEquals' ? `${name} != true` : name;
  return `${name} ${SIGNS[how]} ${valueText(c[how] as StoryValue)}`;
}

/** Whether a condition is written with "and" or "or" at its top. */
function isJoined(c: StoryCondition): boolean {
  const list = c.all ?? c.any;
  return list !== undefined && (list.length > 1 || isJoined(list[0] as StoryCondition));
}

// -- reading a text --------------------------------------------------------------------------------------------

interface Line {
  no: number;
  indent: number;
  /** Without the spaces around it; empty for an empty line. */
  body: string;
}

function linesOf(text: string): Line[] {
  return text
    .replace(/^\ufeff/, '')
    .split(/\r\n|\r|\n/)
    .map((raw, i) => {
      let indent = 0;
      let at = 0;
      for (; at < raw.length && /\s/.test(raw[at] as string); at++) indent = raw[at] === '\t' ? indent - (indent % TAB) + TAB : indent + 1;
      return { no: i + 1, indent, body: raw.slice(at).trim() };
    });
}

/** The name in a heading such as `== tea` or `=== tea ===`; undefined for any other line. */
function headingOf(body: string): string | undefined {
  if (!body.startsWith('==')) return undefined;
  let [from, to] = [0, body.length];
  while (body[from] === '=') from++;
  while (to > from && body[to - 1] === '=') to--;
  return body.slice(from, to).trim();
}
const isHeading = (line: Line): boolean => line.body.startsWith('==');
const isChoice = (body: string): boolean => (body.startsWith('-') && !body.startsWith('->')) || /^\*(?:\s|$)/.test(body);
const noteText = (body: string): string => body.slice(1).replace(/^\s/, '');
const goBody = (body: string): string | undefined => /^(?:->|→)\s*(.*)$/s.exec(body)?.[1];
/** The first word in the brackets of a line, empty if there is none. */
const directiveWord = (body: string): string | undefined => /^\[\s*(\p{L}*)/u.exec(body)?.[1]?.toLowerCase();

const DIRECTIVES = {
  background: '[background garden]',
  show: '[show mia happy left]',
  hide: '[hide mia]',
  set: '[set has_key] or [set coins 5]',
  add: '[add coins 1]',
  if: '[if has_key]',
  else: '[else]',
  sound: '[sound bell]',
  music: '[music calm]',
  event: '[event open-door]',
  wait: '[wait 1]',
  cinematic: '[cinematic the-bridge]',
  scene: '[scene level-2] or [scene cave at Door]',
  save: '[save] or [save at Lantern]',
  end: '[end]',
  choices: '[choices]',
} as const;
type Directive = keyof typeof DIRECTIVES;
/** What somebody who knows another tool may write. */
const OTHER_WORDS: Readonly<Record<string, string>> = {
  goto: 'to go on in another passage, write -> and its name',
  go: 'to go on in another passage, write -> and its name',
  jump: 'to go on in another passage, write -> and its name',
  menu: 'write every choice in a line of its own, with "- " in front',
  choice: 'write every choice in a line of its own, with "- " in front',
  elif: 'write [else if has_key]',
  elseif: 'write [else if has_key]',
  endif: 'the lines that belong to [if ...] are indented, so it needs no end',
  pause: 'write [wait 1]',
  bg: 'write [background garden]',
  play: 'write [sound bell] or [music calm]',
  sfx: 'write [sound bell]',
  song: 'write [music calm]',
  stop: 'to end the music, write [music none]',
  silence: 'to end the music, write [music none]',
  cutscene: 'write [cinematic the-bridge]',
  film: 'write [cinematic the-bridge]',
  checkpoint: 'write [save]',
  level: 'write [scene level-2]',
};

/** Reads one dialogue. It goes on after a mistake, so that all of them can be shown at once. */
export function parseDialogue(text: string, characters: readonly StoryCharacter[]): ParsedDialogue {
  return new Reader(text, characters).read();
}

class Reader {
  readonly #lines: Line[];
  readonly #cast: Cast;
  readonly #newCharacters: StoryCharacter[] = [];
  readonly #errors: TextProblem[] = [];
  readonly #lineOf = new Map<object, number>();
  readonly #choices: StoryChoice[] = [];
  #at = 0;

  constructor(text: string, characters: readonly StoryCharacter[]) {
    this.#lines = linesOf(text);
    this.#cast = new Cast(characters);
    this.#meet(characters.length);
  }

  /** Finds the speakers that are new first, so that `[show zoe]` may stand above her first words. */
  #meet(known: number): void {
    for (const { no, body } of this.#lines) {
      if (body === '' || MARKED.test(body)) continue;
      const speech = speechOf(body, this.#cast);
      if (!speech || speech.who) continue;
      if (known + this.#newCharacters.length >= MAX_CHARACTERS) {
        this.#error(no, `${speech.name} is one too many: a game has at most ${MAX_CHARACTERS} characters`);
        return;
      }
      const base = idOf(speech.name, 'character');
      let id = base;
      for (let n = 2; this.#cast.has(id); n++) id = `${base.slice(0, 60)}-${n}`;
      const c: StoryCharacter = { id, name: speech.name, color: NAME_COLORS[(known + this.#newCharacters.length) % NAME_COLORS.length] as string };
      this.#cast.add(c);
      this.#newCharacters.push(c);
      this.#lineOf.set(c, no);
    }
  }

  read(): ParsedDialogue {
    const passages: StoryPassage[] = [];
    const seen = new Map<string, number>();
    for (let line = this.#next(); line; line = this.#next()) {
      const heading = headingOf(line.body);
      const id = heading ?? 'start';
      if (heading !== undefined) {
        this.#at++;
        this.#try(line.no, () => checkId(id, 'a passage'));
      }
      const first = seen.get(id);
      if (first !== undefined) this.#error(line.no, `there is a passage "${id}" in line ${first} already`);
      seen.set(id, line.no);
      const passage: StoryPassage = { id, steps: [] };
      for (let below = this.#next(); below && !isHeading(below); below = this.#next()) {
        if (passage.steps.length > 0) this.#error(below.no, 'this line starts further to the left than the lines above it');
        for (const s of this.#block(below.indent, 0)) passage.steps.push(s);
      }
      this.#lineOf.set(passage, line.no);
      passages.push(passage);
    }
    if (passages.length === 0) passages.push({ id: 'start', steps: [] });
    for (const c of this.#choices) if (c.steps?.length === 0) delete c.steps;
    return { passages, newCharacters: this.#newCharacters, errors: this.#errors.sort((a, b) => a.line - b.line), lineOf: this.#lineOf };
  }

  #error(line: number, message: string): void {
    if (this.#errors.length < MOST_PROBLEMS) this.#errors.push({ line, message });
  }

  /** Runs what may refuse a line, and notes why. */
  #try<T>(line: number, read: () => T): T | undefined {
    try {
      return read();
    } catch (e) {
      if (!(e instanceof LineError)) throw e;
      this.#error(line, e.message);
      return undefined;
    }
  }

  /** Goes to the next line that is not empty, without reading it. */
  #next(): Line | undefined {
    while (this.#lines[this.#at]?.body === '') this.#at++;
    return this.#lines[this.#at];
  }

  /** The steps of the lines with this indent, up to a heading or a line that is indented less. */
  #block(indent: number, nested: number): StoryStep[] {
    const steps: StoryStep[] = [];
    /** The next choice starts a new question, even right below another one. */
    let fresh = false;
    /** The empty lines in front of the next step, if there are any. */
    let gap: number | undefined;
    const add = (step: StoryStep, line: number): void => {
      if (gap !== undefined && steps.length > 0) steps.push({ type: 'note', text: '' });
      gap = undefined;
      fresh = false;
      steps.push(step);
      this.#lineOf.set(step, line);
    };
    if (nested > MAX_NESTED) {
      this.#error((this.#next() as Line).no, `this is indented more than ${MAX_NESTED} times: put a part of it into a passage of its own`);
      for (let l = this.#next(); l && l.indent >= indent && !isHeading(l); l = this.#next()) this.#at++;
      return steps;
    }
    for (;;) {
      const line = this.#lines[this.#at];
      if (line?.body === '') {
        gap ??= this.#at;
        this.#at++;
        continue;
      }
      if (!line || line.indent < indent || isHeading(line)) {
        // Empty lines at the end belong to what comes after the block.
        this.#at = gap ?? this.#at;
        return steps;
      }
      const last = steps.at(-1);
      if (line.indent > indent) {
        const why =
          last?.type === 'choose' || last?.type === 'if'
            ? 'the lines above it start at another place'
            : 'only a choice, [if ...] and [else] have indented lines below them';
        this.#error(line.no, `this line is indented, but ${why}`);
        for (const s of this.#block(line.indent, nested + 1)) steps.push(s);
        continue;
      }
      this.#at++;
      if (line.body.length > LONGEST_LINE) {
        this.#error(line.no, `a line has at most ${MAX_LINE_TEXT} characters: make two of it`);
        continue;
      }
      if (line.body.startsWith('#')) {
        const { notes, after } = this.#notes(this.#at - 1, indent);
        // Between two choices, and in front of [else], a note stays with what is above it.
        const above =
          last?.type === 'choose' && !fresh && after && isChoice(after.body)
            ? last.choices.at(-1)?.steps
            : last?.type === 'if' && after && directiveWord(after.body)?.startsWith('else')
              ? (lastIf(last)?.step ?? last).then
              : undefined;
        for (const n of notes) {
          if (above) above.push({ type: 'note', text: noteText(n.body) });
          else {
            // The empty line in front of this note, if it had one.
            if (this.#lines[n.no - 2]?.body === '') gap ??= n.no - 2;
            add({ type: 'note', text: noteText(n.body) }, n.no);
          }
        }
        if (above) gap = undefined;
        continue;
      }
      if (isChoice(line.body)) {
        const choice = this.#choice(line, nested);
        if (last?.type === 'choose' && !fresh) {
          last.choices.push(choice);
          if (last.choices.length === MAX_CHOICES + 1) this.#error(line.no, `there are at most ${MAX_CHOICES} choices at a time`);
          gap = undefined;
        } else add({ type: 'choose', choices: [choice] }, line.no);
        continue;
      }
      const word = directiveWord(line.body);
      if (word === 'choices') {
        fresh = true;
        continue;
      }
      if (word === 'if') {
        add(this.#if(line, nested, /^\[\s*if/i), line.no);
        continue;
      }
      if (word === 'else') {
        this.#else(line, last, nested);
        gap = undefined;
        continue;
      }
      const step = this.#try(line.no, () => this.#simple(line.body, word));
      if (step) add(step, line.no);
    }
  }

  /** Reads the notes from this line on that stand below each other, with or without empty lines between them. `after` is what follows, if it has the same indent. */
  #notes(from: number, indent: number): { notes: Line[]; after: Line | undefined } {
    const notes: Line[] = [];
    for (let i = from; ; i++) {
      const line = this.#lines[i];
      if (line?.body === '') continue;
      if (!line?.body.startsWith('#') || line.indent !== indent) return { notes, after: line?.indent === indent ? line : undefined };
      notes.push(line);
      this.#at = i + 1;
    }
  }

  /** The indented lines below the line that was just read. */
  #below(line: Line, nested: number): StoryStep[] | undefined {
    const start = this.#at;
    const next = this.#next();
    if (next && next.indent > line.indent && !isHeading(next)) return this.#block(next.indent, nested + 1);
    this.#at = start;
    return undefined;
  }

  #choice(line: Line, nested: number): StoryChoice {
    const read = this.#try(line.no, () => {
      let rest = line.body.slice(1).trim();
      if (/^--+$/.test(line.body)) throw new LineError('a line of dashes means nothing: a new passage starts with == and its name');
      let when: StoryCondition | undefined;
      if (directiveWord(rest) === 'if') {
        const end = closingBracket(rest);
        when = readCondition(rest.slice(1, end).trim().slice(2));
        rest = rest.slice(end + 1).trim();
      }
      const arrow = lastArrow(rest, false);
      const go = arrow ? target(rest.slice(arrow.at + arrow.length)) : undefined;
      const raw = (arrow ? rest.slice(0, arrow.at) : rest).trim();
      if (raw === '') throw new LineError('a choice needs words, for example: - Yes, please! -> tea');
      const bracket = raw.endsWith(']') && !raw.endsWith('\\]') ? raw.lastIndexOf('[') : -1;
      if (bracket > 0 && directiveWord(raw.slice(bracket)) === 'if')
        throw new LineError(`the condition of a choice stands in front: - ${raw.slice(bracket)} ${raw.slice(0, bracket).trim()}`);
      const text = decode(raw);
      if (length(text) > MAX_CHOICE_TEXT) throw new LineError(`a choice has at most ${MAX_CHOICE_TEXT} characters, and this one has ${length(text)}`);
      return { text, when, go };
    });
    const { text = '', when, go } = read ?? {};
    const choice: StoryChoice = { text, ...(when ? { when } : {}), steps: this.#below(line, nested) ?? [], ...(go === undefined ? {} : { go }) };
    this.#lineOf.set(choice, line.no);
    this.#choices.push(choice);
    return choice;
  }

  /** `[if ...]`, with the lines below it or `-> passage` behind it. */
  #if(line: Line, nested: number, start: RegExp): StoryStep & { type: 'if' } {
    const read = this.#try(line.no, () => {
      const end = closingBracket(line.body);
      const inside = line.body.slice(0, end).replace(start, '');
      const behind = line.body.slice(end + 1).trim();
      const go = goBody(behind);
      if (go === undefined && behind !== '')
        throw new LineError('put what comes after [if ...] into the next line, indented; only -> and a passage can stand behind it');
      // [if has_key -> gate] is understood as well.
      const arrow = go === undefined ? lastArrow(inside, true) : undefined;
      if (arrow) return { when: readCondition(inside.slice(0, arrow.at)), go: target(inside.slice(arrow.at + arrow.length)) };
      return { when: readCondition(inside), go: go === undefined ? undefined : target(go) };
    });
    const then = this.#below(line, nested) ?? [];
    if (read?.go !== undefined) then.push(this.#go(read.go, line.no));
    if (read && then.length === 0) {
      const at = this.#at;
      const next = this.#next();
      this.#at = at;
      if (next?.indent !== line.indent || !directiveWord(next.body)?.startsWith('else'))
        this.#error(line.no, 'there is nothing below [if ...]: indent the lines that belong to it');
    }
    return { type: 'if', when: read?.when ?? { var: '_', equals: true }, then };
  }

  #go(to: string, line: number): StoryStep {
    const step: StoryStep = { type: 'go', to };
    this.#lineOf.set(step, line);
    return step;
  }

  #else(line: Line, last: StoryStep | undefined, nested: number): void {
    const open = last?.type === 'if' ? lastIf(last) : undefined;
    if (!open) this.#error(line.no, '[else] stands after the lines of an [if ...], and starts at the same place');
    // Every [else if] stands inside the one before it, even though it is not indented.
    const deep = nested + (open?.deep ?? 0);
    let steps: StoryStep[];
    if (/^\[\s*else\s+if\b/i.test(line.body)) {
      if (deep + 1 > MAX_NESTED)
        this.#error(line.no, `there are more than ${MAX_NESTED} [else if ...] after each other: use an [if ...] of its own for the rest`);
      const step = this.#if(line, deep + 1, /^\[\s*else\s+if/i);
      this.#lineOf.set(step, line.no);
      steps = [step];
    } else {
      const go = this.#try(line.no, () => {
        const rest = line.body.slice(closingBracket(line.body) + 1).trim();
        const to = goBody(rest);
        if (to === undefined && rest !== '') throw new LineError('put what comes after [else] into the next line, indented');
        return to === undefined ? undefined : target(to);
      });
      steps = this.#below(line, deep) ?? [];
      if (go !== undefined) steps.push(this.#go(go, line.no));
    }
    if (open && steps.length > 0) open.step.else = steps;
  }

  /** A line that is a step of its own. */
  #simple(body: string, word: string | undefined): StoryStep {
    const go = goBody(body);
    if (go !== undefined) return { type: 'go', to: target(go) };
    if (word !== undefined) return this.#directive(body, word);
    const speech = speechOf(body, this.#cast);
    if (!speech) return { type: 'say', text: said(body) };
    const { who, raw } = speech;
    if (!who) throw new LineError(`who is "${speech.name}"?`);
    const face = speech.face?.toLowerCase();
    if (face !== undefined && !ID.test(face))
      throw new LineError(
        `"(${speech.face})" is not a face: a face is one word, for example ${speech.name} (happy): ... What nobody says stands in a line of its own`,
      );
    if (raw === '') throw new LineError(`${who.name} says nothing: write the words behind the colon`);
    return { type: 'say', who: who.id, ...(face === undefined ? {} : { face }), text: said(raw) };
  }

  #directive(body: string, word: string): StoryStep {
    if (!Object.hasOwn(DIRECTIVES, word)) {
      const hint = Object.hasOwn(OTHER_WORDS, word) ? OTHER_WORDS[word] : undefined;
      const near = closest(word, Object.keys(DIRECTIVES)) as Directive | undefined;
      const help = near
        ? `did you mean ${DIRECTIVES[near]}?`
        : `there are ${Object.keys(DIRECTIVES).join(', ')}; words that start with "[" get a backslash in front: \\[`;
      throw new LineError(`there is no [${word}]: ${hint ?? help}`);
    }
    const end = closingBracket(body);
    if (end !== body.length - 1) throw new LineError(`put "${body.slice(end + 1).trim()}" into a line of its own`);
    const rest = body.slice(1, end).trim().slice(word.length).trim();
    const args = words(rest);
    const example = DIRECTIVES[word as Directive];
    const only = (most: number): void => {
      if (args.length > most) throw new LineError(`"${args.slice(most).join(' ')}" is too much here: write it like ${example}`);
    };
    const first = (): string => {
      if (args.length === 0) throw new LineError(`something is missing: write it like ${example}`);
      return args[0] as string;
    };
    switch (word as Directive) {
      case 'background': {
        only(2);
        if (args.length === 0 || (args.length === 1 && /^none$/i.test(args[0] as string))) return { type: 'background' };
        const atlas = checkId(first().replace(/^"(.*)"$/, '$1'), 'a picture');
        return { type: 'background', atlas, ...(args[1] === undefined ? {} : { clip: checkId(args[1], 'a clip') }) };
      }
      case 'show':
        first();
        return this.#show(rest);
      case 'hide': {
        const who = args.length === 0 ? undefined : this.#cast.find(rest);
        if (!who && args.length > 0 && !/^(?:all|everybody|everyone)$/i.test(rest)) throw new LineError(this.#nobody(rest));
        return { type: 'hide', ...(who ? { who: who.id } : {}) };
      }
      case 'set': {
        const [name, ...value] = tokens(rest.replace(/^(\S+?)\s*=/, '$1 '));
        if (!name) throw new LineError(`something is missing: write it like ${example}`);
        const v = value[0];
        if (value.length > 1) throw new LineError(`"${rest}" has too much in it; a text stands in quotes: [set ${name.text} "..."]`);
        return { type: 'set', var: variable(name.text), value: v ? readValue(v) : true };
      }
      case 'add': {
        only(2);
        const name = variable(first());
        const by = args[1] === undefined ? 1 : Number(args[1]);
        if (!Number.isFinite(by)) throw new LineError(`"${args[1]}" is not a number: write it like ${example}`);
        return { type: 'add', var: name, value: by };
      }
      case 'sound':
        only(1);
        return { type: 'sound', sound: checkId(first(), 'a sound') };
      case 'music': {
        only(2);
        const quoted = /^"(.*)"$/.exec(first());
        const fade = args[1] === undefined ? undefined : Number(/^([\d.]{1,20})s?$/i.exec(args[1])?.[1] ?? Number.NaN);
        if (fade !== undefined && !(fade >= 0 && fade <= 60)) throw new LineError('the music comes and goes in 0 to 60 seconds: write it like [music calm 3]');
        const sound = !quoted && /^none$/i.test(first()) ? undefined : checkId(quoted?.[1] ?? first(), 'a sound');
        return { type: 'music', ...(sound === undefined ? {} : { sound }), ...(fade === undefined ? {} : { fade }) };
      }
      case 'event':
        only(1);
        return { type: 'event', name: checkId(first(), 'an event') };
      case 'cinematic':
        only(1);
        return { type: 'cinematic', cinematic: checkId(first(), 'a cinematic') };
      case 'wait': {
        const seconds = Number(/^([\d.]{1,20})\s?(?:s|seconds?)?$/i.exec(rest)?.[1] ?? Number.NaN);
        if (!(seconds >= 0 && seconds <= 60)) throw new LineError(`a pause is 0 to 60 seconds: write it like ${example}`);
        return { type: 'wait', seconds };
      }
      case 'scene':
        return { type: 'scene', to: checkId(first(), 'a scene'), ...entrance(rest.slice(first().length).trim(), example) };
      case 'save':
        return { type: 'save', ...entrance(rest, example) };
      default:
        only(0);
        return { type: 'end' };
    }
  }

  /** `mia`, `mia happy`, `mia left`, `mia (happy) at left`: who, how they look, and where. */
  #show(rest: string): StoryStep {
    let text = rest;
    let face: string | undefined;
    const bracket = /\(([^()]*)\)/.exec(rest);
    if (bracket) {
      face = checkId((bracket[1] as string).trim().toLowerCase(), 'a face');
      text = `${rest.slice(0, bracket.index)} ${rest.slice(bracket.index + bracket[0].length)}`;
    }
    const args = words(text);
    const last = args.at(-1)?.toLowerCase() ?? '';
    const at = args.length > 1 && Object.hasOwn(PLACES, last) ? PLACES[last] : undefined;
    if (at !== undefined) args.pop();
    if (at !== undefined && args.length > 1 && args.at(-1)?.toLowerCase() === 'at') args.pop();
    for (let n = args.length; n > 0; n--) {
      const who = this.#cast.find(args.slice(0, n).join(' '));
      if (!who) continue;
      const left = args.slice(n);
      if (left.length > (face === undefined ? 1 : 0))
        throw new LineError(`"${left.join(' ')}" is too much here: after the character comes one face, and left, middle or right`);
      if (left[0] !== undefined) face = checkId(left[0].toLowerCase(), 'a face');
      return { type: 'show', who: who.id, ...(face === undefined ? {} : { face }), ...(at === undefined ? {} : { at }) };
    }
    throw new LineError(this.#nobody(args[0] ?? rest));
  }

  #nobody(name: string): string {
    return `there is no character "${name}"${maybe(name, this.#cast.ids()) || ': a line that they say makes them one, for example "Mia: Hello!"'}`;
  }
}

/** The last branch of `[if]`, `[else if]`, `[else if]`, and how many there are above it; undefined when an `[else]` closes them. */
function lastIf(first: StoryStep & { type: 'if' }): { step: StoryStep & { type: 'if' }; deep: number } | undefined {
  let step = first;
  let deep = 0;
  for (; step.else; deep++) {
    const [only, more] = step.else;
    if (only?.type !== 'if' || more) return undefined;
    step = only;
  }
  return { step, deep };
}

function said(raw: string): string {
  const text = decode(raw);
  if (length(text) > MAX_LINE_TEXT) throw new LineError(`a line has at most ${MAX_LINE_TEXT} characters, and this one has ${length(text)}: make two of it`);
  return text;
}

function checkId(id: string, what: string): string {
  if (ID.test(id)) return id;
  if (id === '') throw new LineError(`${what} needs a name`);
  throw new LineError(`the name of ${what} has small letters, digits, "-" and "_": write "${idOf(id)}" instead of "${id}"`);
}

/** `at Old lantern`: the name of a thing in a scene. It goes to the end of the brackets, and stands in quotes when there are signs in it that mean something. */
function entrance(rest: string, example: string): { at?: string } {
  if (rest === '') return {};
  const raw = /^at(?:\s+(.*))?$/is.exec(rest);
  if (!raw) throw new LineError(`"${rest}" is too much here: write it like ${example}`);
  const name = raw[1] ?? '';
  const at = decode(/^"(.*)"$/s.exec(name)?.[1] ?? name);
  if (at === '') throw new LineError(`something is missing: write it like ${example}`);
  if (at.length > MAX_THING_NAME && [...at].length > MAX_THING_NAME) throw new LineError(`the name of a thing has at most ${MAX_THING_NAME} characters`);
  return { at };
}

function target(raw: string): string {
  const to = raw.trim();
  if (to === '') throw new LineError('there is nothing behind the arrow: write the name of a passage, for example -> tea');
  const parts = to.split('/');
  if (parts.length > 2) throw new LineError(`"${to}" is not a passage: write -> passage or -> dialogue/passage`);
  for (const p of parts) checkId(p, parts.length === 2 && p === parts[0] ? 'a dialogue' : 'a passage');
  return to;
}

/** Where the bracket that a line starts with is closed. A text in quotes may have brackets in it. */
function closingBracket(body: string): number {
  let quote = false;
  for (let i = 0; i < body.length; i++) {
    if (body[i] === '\\') i++;
    else if (body[i] === '"') quote = !quote;
    else if (body[i] === ']' && !quote) return i;
  }
  throw new LineError(quote ? 'a text in quotes has no end' : 'a "]" is missing');
}

/** The arrow of a line with a target. One that belongs to the words has a backslash in front, or stands in quotes if there are any. */
function lastArrow(raw: string, quotes: boolean): { at: number; length: number } | undefined {
  let found: { at: number; length: number } | undefined;
  let quote = false;
  for (let i = 0; i < raw.length; i++) {
    if (raw[i] === '\\') i++;
    else if (raw[i] === '"' && quotes) quote = !quote;
    else if (!quote && raw[i] === '→') found = { at: i, length: 1 };
    else if (!quote && raw[i] === '-' && raw[i + 1] === '>') found = { at: i, length: 2 };
  }
  return found;
}

// -- writing a text ----------------------------------------------------------------------------------------------

/** The text of a dialogue. Reading it gives the same steps. */
export function printDialogue(passages: readonly StoryPassage[], characters: readonly StoryCharacter[]): string {
  const cast = new Cast(characters);
  const out: string[] = [];
  for (const p of passages) {
    if (out.length > 0) out.push('');
    out.push(`== ${p.id}`);
    printSteps(p.steps, '', cast, out);
  }
  return `${out.join('\n')}\n`;
}

function printSteps(steps: readonly StoryStep[], indent: string, cast: Cast, out: string[]): void {
  let asked = false;
  for (const step of steps) {
    // Two questions after each other would read as one.
    if (step.type === 'choose' && asked) out.push(`${indent}[choices]`);
    if (step.type !== 'note') asked = step.type === 'choose';
    printStep(step, indent, cast, out);
  }
}

/** The name of a thing as it is written behind `at`: in quotes when there are signs in it that mean something. */
export const thingText = (name: string): string => (encode(name) === name && !/["[\]]/.test(name) ? name : quoted(name));

const atText = (at: string | undefined): string => (at === undefined ? '' : ` at ${thingText(at)}`);

function printStep(step: StoryStep, indent: string, cast: Cast, out: string[]): void {
  const put = (text: string): void => {
    out.push(`${indent}${text}`);
  };
  switch (step.type) {
    case 'say':
      put(
        step.who === undefined
          ? printNarration(step.text, cast)
          : `${cast.label(step.who)}${step.face === undefined ? '' : ` (${step.face})`}: ${encode(step.text)}`,
      );
      break;
    case 'choose':
      for (const c of step.choices) {
        const text = encode(c.text).replace(/->|→/g, '\\$&').replace(/^\[/, '\\[').replace(/\]$/, '\\]');
        put(`- ${c.when ? `[if ${printCondition(c.when)}] ` : ''}${text}${c.go === undefined ? '' : ` -> ${c.go}`}`);
        printSteps(c.steps ?? [], indent + INDENT, cast, out);
      }
      break;
    case 'set':
      put(`[set ${step.var}${step.value === true ? '' : ` ${valueText(step.value)}`}]`);
      break;
    case 'add':
      put(`[add ${step.var} ${step.value}]`);
      break;
    case 'if':
      printIf(step, indent, cast, out);
      break;
    case 'go':
      put(`-> ${step.to}`);
      break;
    case 'sound':
      put(`[sound ${step.sound}]`);
      break;
    case 'music':
      // Music that is called "none" stands in quotes.
      put(`[music ${step.sound === 'none' ? '"none"' : (step.sound ?? 'none')}${step.fade === undefined ? '' : ` ${step.fade}`}]`);
      break;
    case 'event':
      put(`[event ${step.name}]`);
      break;
    case 'cinematic':
      put(`[cinematic ${step.cinematic}]`);
      break;
    case 'wait':
      put(`[wait ${step.seconds}]`);
      break;
    case 'show': {
      // A face that is called like a place, or a character whose name goes on with it, needs the brackets.
      const unclear = step.face !== undefined && (Object.hasOwn(PLACES, step.face) || step.face === 'at' || cast.find(`${step.who} ${step.face}`));
      const face = step.face === undefined ? '' : unclear ? ` (${step.face})` : ` ${step.face}`;
      put(`[show ${step.who}${face}${step.at === undefined ? '' : ` ${step.at}`}]`);
      break;
    }
    case 'hide':
      put(`[hide ${step.who ?? (cast.find('all') ? '' : 'all')}]`.replace(' ]', ']'));
      break;
    case 'background':
      // A picture that is called "none" stands in quotes.
      put(
        `[background ${step.atlas === undefined ? 'none' : `${step.atlas === 'none' ? '"none"' : step.atlas}${step.clip === undefined ? '' : ` ${step.clip}`}`}]`,
      );
      break;
    case 'scene':
      put(`[scene ${step.to}${atText(step.at)}]`);
      break;
    case 'save':
      put(`[save${atText(step.at)}]`);
      break;
    case 'note':
      for (const line of step.text.split(/\r\n|\r|\n/))
        if (line === '') out.push('');
        else put(`# ${line}`);
      break;
    case 'end':
      put('[end]');
      break;
  }
}

/** Whether there is nothing to write down but empty lines. */
const isEmpty = (steps: readonly StoryStep[]): boolean => steps.every((s) => s.type === 'note' && s.text === '');

function printIf(step: StoryStep & { type: 'if' }, indent: string, cast: Cast, out: string[]): void {
  let word = 'if';
  for (let at = step; ; ) {
    const other = at.else && !isEmpty(at.else) ? at.else : undefined;
    printBranch(`${indent}[${word} ${printCondition(at.when)}]`, at.then, indent, cast, out);
    // An [if ...] with nothing below it looks like a mistake.
    if (!other && isEmpty(at.then)) out.push(`${indent}${INDENT}# nothing`);
    if (!other) return;
    const [only] = other;
    if (other.length === 1 && only?.type === 'if') {
      word = 'else if';
      at = only;
      continue;
    }
    printBranch(`${indent}[else]`, other, indent, cast, out);
    return;
  }
}

function printBranch(head: string, steps: readonly StoryStep[], indent: string, cast: Cast, out: string[]): void {
  const [only] = steps;
  if (steps.length === 1 && only?.type === 'go') {
    out.push(`${head} -> ${only.to}`);
    return;
  }
  out.push(head);
  if (!isEmpty(steps)) printSteps(steps, indent + INDENT, cast, out);
}

/** Words that nobody says. What would mean something at the start of a line gets a backslash. */
function printNarration(text: string, cast: Cast): string {
  let line = encode(text);
  if (MARKED.test(line)) line = `\\${line}`;
  return speechOf(line, cast) ? line.replace(/[:：]/, '\\$&') : line;
}
