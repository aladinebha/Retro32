/**
 * What a player reads, and the same in other languages. Every text has a key under which its translations are found: a line or a choice its id, which
 * stays while the words around it change (`project/src/lines.ts`), and everything else the place where it stands. A project is written in one language; the
 * others are lists of texts by these keys. The engine knows nothing of all this: who starts a game hands it the project with the texts of one language
 * in their places (`inLanguage`).
 */
import type { Cinematic } from './cinematic.ts';
import type { Story, StoryStep } from './story.ts';

/** One text of the game. */
export interface GameText {
  /** `hello.a3f2k` is a line, `@scene/hill/12` what stands on the thing 12 of the scene "hill". */
  key: string;
  text: string;
  /** The character who says it. */
  who?: string;
  /** What a list puts under one heading: `dialogue "hello"`. */
  where: string;
  /** Characters that the game has room for. */
  most: number;
  /** The recording of the line, a sound of the project. */
  voice?: string;
}

/** What stands in the place of a text. */
export interface OtherText {
  text?: string | undefined;
  voice?: string | undefined;
}

/** A text in another language, with the words that it was translated from: when those are others now, somebody should look at it again. */
export interface TranslatedText extends OtherText {
  of: string;
}

/** One language besides the one that the project is written in. */
export interface Translation {
  /** A language tag such as "fr" or "pt-br". */
  id: string;
  lines: Readonly<Record<string, TranslatedText>>;
}

export const MAX_LANGUAGES = 32;
export const MAX_TRANSLATED = 20_000;
/** Texts that scripts show. */
export const MAX_TEXTS = 2000;

/** What this needs to know of a project. */
interface Texts {
  readonly name?: unknown;
  readonly language?: unknown;
  readonly texts?: unknown;
  readonly story?: unknown;
  readonly scenes?: unknown;
  readonly prefabs?: unknown;
  readonly cinematics?: unknown;
  readonly publish?: unknown;
  readonly translations?: unknown;
  readonly [key: string]: unknown;
}
interface Thing {
  id: string | number;
  name?: string;
  components: { Text2D?: { text?: string }; Script?: { script: string; props?: Record<string, unknown> } };
}
interface Scene {
  id: string;
  name: string;
  entities: Thing[];
}

/** Whether there is anything to translate: numbers, signs and the values of variables are the same everywhere. */
export const isWords = (text: string): boolean => /\p{L}/u.test(text.replace(/\{[^{}]*\}/g, ''));

/** A setting of a script is often the name of something. It is taken for a text that somebody reads when it has more than one word. */
const isSentence = (value: unknown): value is string => typeof value === 'string' && /\p{L}\S*\s+\S*\p{L}/u.test(value);

/** A short name for words that have no id of their own. */
function mark(text: string): string {
  let hash = 0x811c9dc5;
  for (const c of text) hash = Math.imul(hash ^ (c.codePointAt(0) as number), 0x01000193) >>> 0;
  return hash.toString(36);
}

type Say = (t: GameText) => OtherText | undefined;

/** The list with some items changed; the list itself when none is. */
function mapped<T>(list: readonly T[], change: (item: T, i: number) => T): readonly T[] {
  let out: T[] | undefined;
  list.forEach((item, i) => {
    const next = change(item, i);
    if (next === item) return;
    out ??= [...list];
    out[i] = next;
  });
  return out ?? list;
}

/** The object with some members changed; the object itself when none is. */
function set<T extends object>(o: T, change: Partial<T>): T {
  return (Object.keys(change) as (keyof T)[]).every((k) => change[k] === o[k]) ? o : { ...o, ...change };
}

/** The project with what `say` gives in the place of its texts. What does not change stays the same object. */
function through<P extends Texts>(project: P, say: Say): P {
  const put = (t: GameText, other: OtherText | undefined): string => (other?.text && other.text.length <= t.most ? other.text : t.text);
  const swap = (t: GameText): string => (isWords(t.text) ? put(t, say(t)) : t.text);

  const steps = (list: readonly StoryStep[], where: string): StoryStep[] =>
    mapped(list, (step) => {
      if (step.type === 'say') {
        const { id, text, who, voice } = step;
        if (id === undefined) return step;
        const line: GameText = { key: id, text, where, most: 2000, ...(who === undefined ? {} : { who }), ...(voice === undefined ? {} : { voice }) };
        const other = say(line);
        return set(step, { text: put(line, other), ...(other?.voice === undefined ? {} : { voice: other.voice }) });
      }
      if (step.type === 'choose')
        return set(step, {
          choices: mapped(step.choices, (c) =>
            set(c, {
              ...(c.id === undefined ? {} : { text: swap({ key: c.id, text: c.text, where, most: 200 }) }),
              ...(c.steps ? { steps: steps(c.steps, where) } : {}),
            }),
          ) as typeof step.choices,
        });
      // biome-ignore lint/suspicious/noThenProperty: a step of the kind "if" has what follows under this name, and nobody awaits one.
      if (step.type === 'if') return set(step, { then: steps(step.then, where), ...(step.else ? { else: steps(step.else, where) } : {}) });
      return step;
    }) as StoryStep[];

  const thing = <T extends Thing>(t: T, key: string, where: string): T => {
    const { Text2D: words, Script: script } = t.components;
    const change: Thing['components'] = {};
    if (words?.text !== undefined) change.Text2D = set(words, { text: swap({ key, text: words.text, where, most: 2000 }) });
    if (script?.props) {
      const one = (value: unknown, name: string): unknown => (isSentence(value) ? swap({ key: `${key}/${name}`, text: value, where, most: 128 }) : value);
      const props = Object.fromEntries(
        Object.entries(script.props).map(([name, value]) => [name, Array.isArray(value) ? mapped(value, (v, i) => one(v, `${name}/${i}`)) : one(value, name)]),
      );
      change.Script = set(script, { props: set(script.props, props) });
    }
    return set(t, { components: set(t.components, change) } as Partial<T>);
  };

  const out: Record<string, unknown> = {};
  if (typeof project.name === 'string') out.name = swap({ key: '@game', text: project.name, where: 'the game', most: 128 });
  const about = (project.publish as { about?: string } | undefined)?.about;
  if (about !== undefined)
    out.publish = set(project.publish as { about: string }, { about: swap({ key: '@game/about', text: about, where: 'the game', most: 300 }) });
  if (project.story) {
    const story = project.story as Story;
    const change: Story = {};
    if (story.characters)
      change.characters = mapped(story.characters, (c) =>
        set(c, { name: swap({ key: `@character/${c.id}`, text: c.name, where: 'the characters', most: 64 }) }),
      ) as typeof story.characters;
    if (story.dialogues)
      change.dialogues = mapped(story.dialogues, (d) =>
        set(d, { passages: mapped(d.passages, (p) => set(p, { steps: steps(p.steps, `dialogue "${d.id}"`) })) as typeof d.passages }),
      ) as typeof story.dialogues;
    out.story = set(story, change);
  }
  if (project.texts) {
    const texts = project.texts as Record<string, string>;
    out.texts = set(
      texts,
      Object.fromEntries(Object.entries(texts).map(([id, text]) => [id, swap({ key: `@text/${id}`, text, where: 'the texts of the scripts', most: 2000 })])),
    );
  }
  if (project.scenes)
    out.scenes = mapped(project.scenes as Scene[], (s) => {
      const where = `the scene "${s.name}"`;
      return set(s, {
        name: swap({ key: `@scene/${s.id}`, text: s.name, where, most: 128 }),
        entities: mapped(s.entities, (e) => thing(e, `@scene/${s.id}/${e.id}`, where)) as Thing[],
      });
    });
  if (project.prefabs) out.prefabs = mapped(project.prefabs as Thing[], (p) => thing(p, `@prefab/${p.id}`, `the prefab "${p.id}"`));
  if (project.cinematics)
    out.cinematics = mapped(project.cinematics as Cinematic[], (c) =>
      set(c, {
        tracks: mapped(c.tracks, (t) =>
          t.type === 'text'
            ? set(t, {
                items: mapped(t.items, (x) =>
                  set(x, {
                    text: swap({
                      key: x.id ?? `@cinematic/${c.id}/${mark(x.text)}`,
                      text: x.text,
                      where: `the cinematic "${c.name ?? c.id}"`,
                      most: 2000,
                      ...(x.who === undefined ? {} : { who: x.who }),
                    }),
                  }),
                ) as typeof t.items,
              })
            : t,
        ) as typeof c.tracks,
      }),
    );
  return set(project, out as Partial<P>);
}

/** Every text of the game, in the order in which the project has them, each key once. */
export function textsOf(project: Texts): GameText[] {
  const found = new Map<string, GameText>();
  through(project, (t) => {
    if (!found.has(t.key) && isWords(t.text)) found.set(t.key, t);
    return undefined;
  });
  return [...found.values()];
}

/** The project with other texts in their places. A text that is not in `lines`, or for which there is no room, stays. */
export const withTexts = <P extends Texts>(project: P, lines: Readonly<Record<string, OtherText>>): P =>
  through(project, (t) => (Object.hasOwn(lines, t.key) ? lines[t.key] : undefined));

export const translationsOf = (project: Texts): readonly Translation[] => (project.translations ?? []) as Translation[];

/** The project as the engine gets it: with the texts of a language, or with its own when it does not have that one, and without all others. */
export function inLanguage<P extends Texts>(project: P, language?: string): P {
  const lines = language === undefined ? undefined : translationsOf(project).find((t) => t.id === language)?.lines;
  if (project.translations === undefined) return project;
  const { translations: _, ...rest } = lines ? withTexts(project, lines) : project;
  return rest as unknown as P;
}

/** What is to be done about a text in a language: it has no words yet, or it has some for words that are others now, or for which there is no room. */
export type TextState = 'missing' | 'changed' | 'long' | 'done';

export function stateOf(text: GameText, other: TranslatedText | undefined): TextState {
  if (!other?.text) return 'missing';
  if (other.text.length > text.most) return 'long';
  return other.of === text.text ? 'done' : 'changed';
}
