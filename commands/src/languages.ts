/** The languages of a project as other parts of it see them: what is still to be translated, and which letters its fonts do not have. */
import type { StoryStep } from '@retro32/protocol/story';
import { type GameText, stateOf, type TextState, type TranslatedText, type Translation, textsOf, translationsOf } from '@retro32/protocol/texts';
import { namesInText } from '@retro32/protocol/variables';
import { list, obj, str } from './defs/util.ts';
import type { RObject } from './json.ts';
import { everyStoryStep } from './story-check.ts';

/** A text of the game with what a language has for it. */
export interface Entry extends GameText {
  state: TextState;
  other: TranslatedText | undefined;
}

/** The texts of a project that nobody can change any more are looked for once. */
const known = new WeakMap<RObject, readonly GameText[]>();

export function gameTexts(project: RObject): readonly GameText[] {
  const texts = known.get(project) ?? textsOf(project);
  if (Object.isFrozen(project)) known.set(project, texts);
  return texts;
}

export function translationIn(project: RObject, id: string): { index: number; translation: Translation | undefined } {
  const index = translationsOf(project).findIndex((t) => t.id === id);
  return { index, translation: translationsOf(project)[index] };
}

export const entriesOf = (project: RObject, t: Translation): Entry[] =>
  gameTexts(project).map((text) => {
    const other = Object.hasOwn(t.lines, text.key) ? t.lines[text.key] : undefined;
    return { ...text, state: stateOf(text, other), other };
  });

/** What a text shows besides its words: `{coins}`, each once. */
export const shownIn = (text: string): string[] => [...new Set(namesInText(text))].sort();

/** Everything that is said, with where it stands in the project. */
export function* saidLines(project: RObject): Generator<{ step: StoryStep & { type: 'say' }; pointer: string; dialogue: string }> {
  for (const { step, pointer, dialogue } of everyStoryStep(project)) if (step.type === 'say') yield { step, pointer, dialogue };
}

/** The keys of a language that belong to no text any more. */
export function goneFrom(project: RObject, t: Translation): string[] {
  const keys = new Set(gameTexts(project).map((text) => text.key));
  return Object.keys(t.lines).filter((key) => !keys.has(key));
}

/** The letters in these texts that no font of the game can show, not even as a similar one: a question mark is seen in their place. */
export function lettersWithoutFont(project: RObject, texts: Iterable<string>): string {
  const fonts = list(project.assets).flatMap((a) => str(obj(obj(a)?.font)?.chars) ?? []);
  if (fonts.length === 0) return '';
  const has = new Set(fonts.join(''));
  const plain = (c: string): string => c.normalize('NFD').replace(/\p{M}/gu, '');
  const seen = (c: string): boolean => [c, plain(c), c.toLowerCase(), c.toUpperCase(), plain(c).toLowerCase(), plain(c).toUpperCase()].some((x) => has.has(x));
  const missing = new Set<string>();
  for (const text of texts) for (const c of text.normalize('NFC')) if (!/\s/.test(c) && !missing.has(c) && !seen(c)) missing.add(c);
  return [...missing].sort().join('');
}

/** What people call a language, in English: "French (fr)". */
export function languageName(id: string): string {
  try {
    const name = new Intl.DisplayNames(['en'], { type: 'language', fallback: 'none' }).of(id);
    return name === undefined ? id : `${name} (${id})`;
  } catch {
    return id;
  }
}
