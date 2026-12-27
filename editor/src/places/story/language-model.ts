/** What the view of the languages shows, apart from the screen. */
import { entriesOf, gameTexts, languageName, type RObject, saidLines } from '@retro32/commands';
import type { Story } from '@retro32/protocol/story';
import type { GameText, TextState, TranslatedText, Translation } from '@retro32/protocol/texts';

/** A text of the game in the language that is open. */
export interface Text extends GameText {
  /** What is to be done about it; not in the language that the game is written in. */
  state?: TextState | undefined;
  other?: TranslatedText | undefined;
  /** Somebody says it, so it can have a recording. */
  said: boolean;
}

export type Show = 'open' | 'silent' | 'all';

/** The texts for a language, or what is said in the game's own: its other texts are changed where they stand. Who says a line has their name there. */
export function textsFor(project: RObject, t: Translation | undefined): Text[] {
  const said = new Set([...saidLines(project)].flatMap(({ step }) => step.id ?? []));
  const names = new Map(((project.story as Story | undefined)?.characters ?? []).map((c) => [c.id, c.name]));
  const by = (who: string | undefined) => (who === undefined ? {} : { who: names.get(who) ?? who });
  if (!t) return gameTexts(project).flatMap((text) => (said.has(text.key) ? [{ ...text, ...by(text.who), said: true }] : []));
  return entriesOf(project, t).map(({ voice: _, ...text }) => {
    const voice = text.other?.voice;
    return { ...text, ...by(text.who), said: said.has(text.key), ...(voice === undefined ? {} : { voice }) };
  });
}

const isShown: Readonly<Record<Show, (t: Text) => boolean>> = {
  open: (t) => t.state !== undefined && t.state !== 'done',
  silent: (t) => t.said && t.voice === undefined,
  all: () => true,
};

export const countOf = (texts: readonly Text[], show: Show): number => texts.reduce((n, t) => n + (isShown[show](t) ? 1 : 0), 0);

/** The keys of the texts to list. Words are looked for in all that a row shows. */
export function chosenKeys(texts: readonly Text[], show: Show, find: string): string[] {
  const words = find.trim().toLowerCase();
  return texts
    .filter((t) => isShown[show](t) && (words === '' || [t.text, t.other?.text, t.who, t.where, t.key].some((x) => x?.toLowerCase().includes(words))))
    .map((t) => t.key);
}

/** The next text that is still to be done after this one, from the top again when there is none below; else the one after it. */
export function nextKey(keys: readonly string[], texts: ReadonlyMap<string, Text>, key: string, show: Show): string | undefined {
  const at = keys.indexOf(key);
  const round = [...keys.slice(at + 1), ...keys.slice(0, Math.max(0, at))];
  const wanted = show === 'silent' ? 'silent' : 'open';
  return (
    round.find((k) => {
      const t = texts.get(k);
      return t !== undefined && isShown[wanted](t);
    }) ?? keys[at + 1]
  );
}

/** "French", without the tag, unless nobody knows its name. */
export const shortName = (id: string): string => languageName(id).replace(/ \([^()]*\)$/, '');

/**
 * Languages to pick from: those that are written from the left to the right with letters that stand for themselves, which is what the game can show. More
 * come with a command (`language.add`).
 */
const OFFERED =
  'bg ca cs da de el en es es-mx et eu fi fr ga gl hr hu id is it lt lv ms mt nb nl nn pl pt pt-br ro ru sk sl sq sr sv sw tr uk vi ja ko zh-hans zh-hant'.split(
    ' ',
  );

export const offered = (taken: ReadonlySet<string>): { id: string; name: string }[] =>
  OFFERED.filter((id) => !taken.has(id))
    .map((id) => ({ id, name: shortName(id) }))
    .sort((a, b) => a.name.localeCompare(b.name, 'en'));
