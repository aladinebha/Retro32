/** What somebody who publishes a game in several languages should know: what players would see in another language than theirs, or not at all. */
import { entriesOf, languageName, lettersWithoutFont, type RObject } from '@retro32/commands';
import { translationsOf } from '@retro32/protocol/texts';
import type { Finding } from './try-out.ts';

export function checkLanguages(project: RObject): Finding[] {
  const others = translationsOf(project);
  if (others.length === 0) return [];
  const own = typeof project.language === 'string' ? project.language : undefined;
  const out: Finding[] = [];
  if (own === undefined)
    out.push({
      code: 'LANGUAGE',
      level: 'look',
      text: 'The game has other languages, and does not say which one it is written in: the page calls it English. Say it under Languages.',
    });
  for (const t of others) {
    const entries = entriesOf(project, t);
    const open = entries.filter((e) => e.state === 'missing' || e.state === 'long').length;
    const changed = entries.filter((e) => e.state === 'changed').length;
    const said = [
      ...(open > 0 ? [`${open} of ${entries.length} texts ${open === 1 ? 'is' : 'are'} still shown as the game is written`] : []),
      ...(changed > 0 ? [`${changed} ${changed === 1 ? 'was' : 'were'} translated from other words than the game has now`] : []),
    ];
    const letters = lettersWithoutFont(
      project,
      entries.flatMap((e) => e.other?.text ?? []),
    );
    if (letters !== '') said.push(`no font of the game has the letters ${[...letters].slice(0, 20).join(' ')}`);
    if (said.length > 0) out.push({ code: 'TRANSLATION', level: 'look', text: `${languageName(t.id)}: ${said.join(', and ')}.`, where: t.id });
  }
  return out;
}
