/** The languages of a published game: which one a player gets, and what the page reads for it. */
import type { OtherText } from '@retro32/protocol/texts';
import type { PageWords } from './words.ts';

/** What the page knows of a language before anything is loaded. */
export interface GameLanguage {
  id: string;
  /** The name of the game, and what the title page says about it. */
  title: string;
  about?: string;
  /** Where its texts are. Left out when there is nothing to put in the place of anything. */
  file?: string;
}

/** The file of a language. */
export interface LanguageFile {
  /** What stands in the place of the texts of the game, by their keys (`protocol/src/texts.ts`). */
  lines: Record<string, OtherText>;
  /** What the page itself says. */
  page?: PageWords;
}

const plain = (tag: string): string => tag.toLowerCase().split('-')[0] as string;

/**
 * The language that a player gets: the one they chose before, or else the first of their browser's that the game has. "pt-BR" is served by "pt" and the
 * other way round: a neighbour is easier to read than a stranger. Without any, the first of the game, which is the one that it was written in.
 */
export function chooseLanguage<T extends { id: string }>(has: readonly [T, ...T[]], chosen: string | undefined, wanted: readonly string[]): T {
  const mine = has.find((l) => l.id === chosen);
  if (mine) return mine;
  for (const tag of wanted) {
    const found = has.find((l) => l.id === tag.toLowerCase()) ?? has.find((l) => plain(l.id) === plain(tag));
    if (found) return found;
  }
  return has[0];
}

/** What a language is called by those who speak it: whoever looks for theirs may not read the others. */
export function ownName(id: string): string {
  try {
    const name = new Intl.DisplayNames([id], { type: 'language', languageDisplay: 'standard', fallback: 'none' }).of(id);
    if (name === undefined) return id;
    return name.charAt(0).toLocaleUpperCase(id) + name.slice(1);
  } catch {
    return id;
  }
}
