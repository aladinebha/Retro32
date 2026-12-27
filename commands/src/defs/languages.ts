/** The game in other languages, the texts that scripts show, and the recordings of what is said. */
import { closest } from '@retro32/protocol/alike';
import type { StoryStep } from '@retro32/protocol/story';
import { MAX_LANGUAGES, MAX_TEXTS, type TextState, type TranslatedText, type Translation } from '@retro32/protocol/texts';
import { namesInText } from '@retro32/protocol/variables';
import { defineCommand } from '../define.ts';
import { S } from '../dsl.ts';
import { CommandError } from '../errors.ts';
import { formatPointer, type Json, type JsonObject, type RObject } from '../json.ts';
import { entriesOf, gameTexts, goneFrom, languageName, lettersWithoutFont, translationIn } from '../languages.ts';
import { everyStoryStep } from '../story-check.ts';
import { ASSET_ID, findAsset, ID_PATTERN, list, needTx, obj, scriptsNaming } from './util.ts';

const LANGUAGE_PATTERN = '^[a-z]{2,3}(-[a-z0-9]{2,8}){0,2}$';
const LANGUAGE = S.str({ pattern: LANGUAGE_PATTERN, description: 'A language tag in small letters: "fr", "de", "pt-br".' });
const KEY = S.str({
  min: 1,
  max: 201,
  description: 'What the text is found by: the id of a line or a choice, or its place, such as "@scene/hill/12" or "@character/mia" (language.lines gives it).',
});
const TEXT_NAME = S.str({ pattern: ID_PATTERN, description: 'The name of a text, as in texts.get("found"): lower-case letters, digits, "-" and "_".' });

const STATES = ['open', 'missing', 'changed', 'long', 'done', 'all'] as const;
type Wanted = (typeof STATES)[number];
const PAGE = 200;

function needed(project: RObject, id: string): { index: number; translation: Translation } {
  const { index, translation } = translationIn(project, id);
  if (translation) return { index, translation };
  if (project.language === id)
    throw new CommandError('INVALID_STATE', `"${id}" is the language that the project is written in: change its texts where they stand`);
  const ids = list(project.translations).map((t) => String(obj(t)?.id));
  throw new CommandError('NOT_FOUND', `the game has no language "${id}"${ids.length > 0 ? `; it has ${ids.join(', ')}` : ''} (language.add makes one)`);
}

const count = (texts: readonly { state: TextState }[], state: TextState): number => texts.filter((t) => t.state === state).length;

export const languageList = defineCommand({
  name: 'language.list',
  title: 'List the languages of the game',
  description:
    'Lists the languages of the game with how much of each is there. `missing` texts are shown in the language of the project, `changed` ones have other words there than those that were translated, and for `long` ones the game has no room, so the original is shown. ' +
    '`gone` counts what belongs to no text any more (language.tidy), and `letters` has the letters that no font of the game can show. language.lines gives the texts themselves.',
  scope: 'read',
  params: S.obj({}),
  result: S.obj(
    {
      texts: S.int(0, undefined, 'How many texts the game has.'),
      languages: S.arr(
        S.obj(
          {
            id: S.str(),
            name: S.str(),
            done: S.int(0),
            missing: S.int(0),
            changed: S.int(0),
            long: S.int(0),
            gone: S.int(0),
            voices: S.int(0, undefined, 'Lines with a recording of their own.'),
          },
          { letters: S.str() },
        ),
      ),
    },
    { original: S.str({ description: 'The language that the project is written in, if somebody has said it.' }) },
  ),
  handler: (ctx) => {
    const { project } = ctx;
    return {
      texts: gameTexts(project).length,
      ...(typeof project.language === 'string' ? { original: project.language } : {}),
      languages: (list(project.translations) as unknown as Translation[]).map((t) => {
        const entries = entriesOf(project, t);
        const lines = Object.values(t.lines);
        const letters = lettersWithoutFont(
          project,
          lines.flatMap((l) => l.text ?? []),
        );
        return {
          id: t.id,
          name: languageName(t.id),
          done: count(entries, 'done'),
          missing: count(entries, 'missing'),
          changed: count(entries, 'changed'),
          long: count(entries, 'long'),
          gone: goneFrom(project, t).length,
          voices: lines.filter((l) => l.voice !== undefined).length,
          ...(letters === '' ? {} : { letters }),
        };
      }),
    };
  },
});

export const languageOriginal = defineCommand<{ id: string }>({
  name: 'language.original',
  title: 'Say which language the project is written in',
  description: 'Says in which language the texts of the project itself are written. A published game offers it by its name beside the translations.',
  scope: 'edit',
  transactional: true,
  params: S.obj({ id: LANGUAGE }),
  result: S.obj({}),
  handler: (ctx, p) => {
    if (translationIn(ctx.project, p.id).translation) throw new CommandError('INVALID_STATE', `there is a translation into "${p.id}" already`);
    needTx(ctx).set('/language', p.id);
    ctx.describe(`the project is written in ${languageName(p.id)}`);
    return {};
  },
});

export const languageAdd = defineCommand<{ id: string }>({
  name: 'language.add',
  title: 'Add a language',
  description: 'Adds a language to the game. All its texts are missing then: language.lines lists them, and language.translate fills them in.',
  scope: 'edit',
  transactional: true,
  params: S.obj({ id: LANGUAGE }),
  result: S.obj({ missing: S.int(0) }),
  examples: [{ title: 'French', params: { id: 'fr' } }],
  handler: (ctx, p) => {
    const tx = needTx(ctx);
    const there = list(ctx.project.translations);
    if (p.id === ctx.project.language || translationIn(ctx.project, p.id).translation)
      throw new CommandError('INVALID_STATE', `the game has "${p.id}" already`);
    if (there.length >= MAX_LANGUAGES) throw new CommandError('LIMIT_EXCEEDED', `a game has at most ${MAX_LANGUAGES} languages besides its own`);
    if (there.length === 0) tx.set('/translations', [{ id: p.id, lines: {} }]);
    else tx.insert('/translations/-', { id: p.id, lines: {} });
    ctx.describe(`add the language ${languageName(p.id)}`);
    return { missing: gameTexts(ctx.project).length };
  },
});

export const languageRemove = defineCommand<{ id: string }>({
  name: 'language.remove',
  title: 'Remove a language',
  description: 'Removes a language with everything that was translated into it. The recordings stay in the project.',
  scope: 'edit',
  transactional: true,
  params: S.obj({ id: LANGUAGE }),
  result: S.obj({ lines: S.int(0, undefined, 'How many texts went with it.') }),
  handler: (ctx, p) => {
    const { index, translation } = needed(ctx.project, p.id);
    if (list(ctx.project.translations).length === 1) needTx(ctx).remove('/translations');
    else needTx(ctx).remove(`/translations/${index}`);
    ctx.describe(`remove the language ${languageName(p.id)}`);
    return { lines: Object.keys(translation.lines).length };
  },
});

interface LinesParams {
  id: string;
  state?: Wanted;
  find?: string;
  limit?: number;
  after?: string;
}

export const languageLines = defineCommand<LinesParams>({
  name: 'language.lines',
  title: 'List the texts of a language',
  description:
    'Lists the texts of the game with what a language has for them, in the order of the story: who says it, where it is, the words and their translation. Without `state` only those that are open: missing, changed or too long. ' +
    `At most \`limit\` per call (default ${PAGE}); when \`next\` is given, call again with \`after\` set to it.`,
  scope: 'read',
  params: S.obj(
    { id: LANGUAGE },
    {
      state: S.enums(STATES, '"open" (the default) is missing, changed or long.'),
      find: S.str({ min: 1, max: 100, description: 'Words in the text, in its translation, in the name of the speaker or in the place (case-insensitive).' }),
      limit: S.int(1, 500),
      after: KEY,
    },
  ),
  result: S.obj(
    {
      lines: S.arr(
        S.obj(
          {
            key: S.str(),
            text: S.str(),
            where: S.str(),
            most: S.int(1, undefined, 'Characters that there is room for.'),
            state: S.enums(['missing', 'changed', 'long', 'done']),
          },
          {
            who: S.str(),
            translation: S.str(),
            was: S.str({ description: 'The words that were translated, when the game has others now.' }),
            voice: S.str({ description: 'The recording in this language.' }),
          },
        ),
      ),
      total: S.int(0, undefined, 'How many match.'),
    },
    { next: S.str() },
  ),
  handler: (ctx, p) => {
    const { translation } = needed(ctx.project, p.id);
    const wanted = p.state ?? 'open';
    const words = p.find?.toLowerCase();
    const matches = entriesOf(ctx.project, translation).filter(
      (e) =>
        (wanted === 'all' || (wanted === 'open' ? e.state !== 'done' : e.state === wanted)) &&
        (words === undefined || [e.text, e.other?.text, e.who, e.where].some((t) => t?.toLowerCase().includes(words))),
    );
    const from = p.after === undefined ? 0 : matches.findIndex((e) => e.key === p.after) + 1;
    const page = matches.slice(from, from + (p.limit ?? PAGE));
    const last = page.at(-1);
    return {
      lines: page.map(({ key, text, who, where, most, state, other }) => ({
        key,
        text,
        where,
        most,
        state,
        ...(who === undefined ? {} : { who }),
        ...(other?.text === undefined ? {} : { translation: other.text }),
        ...(state === 'changed' && other ? { was: other.of } : {}),
        ...(other?.voice === undefined ? {} : { voice: other.voice }),
      })),
      total: matches.length,
      ...(last && from + page.length < matches.length ? { next: last.key } : {}),
    };
  },
});

export const languageTranslate = defineCommand<{ id: string; lines: Record<string, string | null> }>({
  name: 'language.translate',
  title: 'Translate texts',
  description:
    'Writes translations, by the keys that language.lines gives; null takes one away. `{name}` in a text is a game variable or a value and has to stay as it is; `lost` lists the texts whose translation shows fewer or others than the original. ' +
    'Giving the same words again says that a changed text is right as it is.',
  scope: 'edit',
  transactional: true,
  params: S.obj({
    id: LANGUAGE,
    lines: S.obj({}, {}, { additional: S.oneOf(S.str({ min: 1, max: 2000 }), { type: 'null' }), description: 'Key to translation, at most 500 in one call.' }),
  }),
  result: S.obj({ open: S.int(0, undefined, 'How many texts are still missing, changed or too long.') }, { lost: S.arr(S.str()) }),
  examples: [{ title: 'Two lines', params: { id: 'fr', lines: { 'hello.a3f2k': 'Bonjour !', '@character/king': 'Le roi' } } }],
  handler: (ctx, p) => {
    const tx = needTx(ctx);
    const { index, translation } = needed(ctx.project, p.id);
    const given = Object.entries(p.lines);
    if (given.length > 500) throw new CommandError('LIMIT_EXCEEDED', 'at most 500 texts in one call');
    const texts = new Map(gameTexts(ctx.project).map((t) => [t.key, t]));
    const lost: string[] = [];
    for (const [key, words] of given) {
      const text = texts.get(key);
      const at = formatPointer(['translations', String(index), 'lines', key]);
      const old = Object.hasOwn(translation.lines, key) ? translation.lines[key] : undefined;
      if (words === null) {
        if (old?.voice !== undefined) tx.set(at, { of: old.of, voice: old.voice });
        else if (old) tx.remove(at);
        continue;
      }
      if (!text) {
        const meant = closest(key, texts.keys());
        throw new CommandError(
          'NOT_FOUND',
          `the game has no text "${key}"${meant === undefined ? '; language.lines lists them' : `: did you mean "${meant}"?`}`,
        );
      }
      if (words.trim() === '') throw new CommandError('INVALID_PARAMS', `"${key}" is empty: null takes a translation away`);
      if (words.length > text.most)
        throw new CommandError('INVALID_PARAMS', `"${key}" has ${words.length} characters, and there is room for ${text.most}: say it with fewer words`);
      if (shows(words) !== shows(text.text)) lost.push(key);
      tx.set(at, { of: text.text, text: words, ...(old?.voice === undefined ? {} : { voice: old.voice }) });
    }
    const open = entriesOf(ctx.project, needed(ctx.project, p.id).translation).filter((e) => e.state !== 'done').length;
    ctx.describe(`translate ${given.length === 1 ? 'a text' : `${given.length} texts`} into ${languageName(p.id)}`);
    return { open, ...(lost.length > 0 ? { lost } : {}) };
  },
});

/** What a text shows besides its words, in any order. */
const shows = (text: string): string => [...new Set(namesInText(text))].sort().join();

export const languageTidy = defineCommand<{ id: string }>({
  name: 'language.tidy',
  title: 'Remove what is no longer needed from a language',
  description:
    'Removes the translations whose texts are not in the game any more. Do it when the story is settled: a text that comes back would find its translation.',
  scope: 'edit',
  transactional: true,
  params: S.obj({ id: LANGUAGE }),
  result: S.obj({ removed: S.int(0) }),
  handler: (ctx, p) => {
    const { index, translation } = needed(ctx.project, p.id);
    const gone = new Set(goneFrom(ctx.project, translation));
    if (gone.size > 0)
      needTx(ctx).set(
        `/translations/${index}/lines`,
        Object.fromEntries(Object.entries(translation.lines).filter(([key]) => !gone.has(key))) as unknown as Json,
      );
    ctx.describe(`tidy up the language ${languageName(p.id)}`);
    return { removed: gone.size };
  },
});

// -- The texts of the scripts --------------------------------------------------------------------------------------------

const textsIn = (project: RObject): Record<string, string> => (obj(project.texts) ?? {}) as Record<string, string>;

export const textList = defineCommand({
  name: 'text.list',
  title: 'List the texts that scripts show',
  description: 'Lists the texts that scripts get with texts.get("name"), with the scripts that have the name in quotes.',
  scope: 'read',
  params: S.obj({}),
  result: S.obj({ texts: S.arr(S.obj({ name: S.str(), text: S.str(), scripts: S.arr(S.str()) })) }),
  handler: (ctx) => ({ texts: Object.entries(textsIn(ctx.project)).map(([name, text]) => ({ name, text, scripts: scriptsNaming(ctx, name) })) }),
});

export const textSet = defineCommand<{ name: string; text: string }>({
  name: 'text.set',
  title: 'Write a text that a script shows',
  description:
    'Writes a text for scripts: texts.get("found", { n: 3 }) gives the one called "found" with 3 in the place of {n}. Words that stand here instead of in a script can be translated (language.lines), and changed without reading code.',
  scope: 'edit',
  transactional: true,
  params: S.obj({ name: TEXT_NAME, text: S.str({ min: 1, max: 2000 }) }),
  result: S.obj({ created: S.bool() }),
  examples: [{ title: 'What a chest says', params: { name: 'found', text: 'You found {n} coins!' } }],
  handler: (ctx, p) => {
    const tx = needTx(ctx);
    const texts = textsIn(ctx.project);
    const created = !Object.hasOwn(texts, p.name);
    if (created && Object.keys(texts).length >= MAX_TEXTS) throw new CommandError('LIMIT_EXCEEDED', `a project has at most ${MAX_TEXTS} texts for scripts`);
    if (ctx.project.texts === undefined) tx.set('/texts', { [p.name]: p.text });
    else tx.set(formatPointer(['texts', p.name]), p.text);
    ctx.describe(`${created ? 'add' : 'change'} the text "${p.name}"`);
    return { created };
  },
});

export const textDelete = defineCommand<{ name: string }>({
  name: 'text.delete',
  title: 'Delete a text that scripts show',
  description: 'Deletes a text for scripts. Refused while a script has its name in quotes: the message names the script.',
  scope: 'edit',
  transactional: true,
  params: S.obj({ name: TEXT_NAME }),
  result: S.obj({}),
  handler: (ctx, p) => {
    const texts = textsIn(ctx.project);
    if (!Object.hasOwn(texts, p.name)) {
      const meant = closest(p.name, Object.keys(texts));
      throw new CommandError('NOT_FOUND', `there is no text "${p.name}"${meant === undefined ? ' (text.list shows them)' : `: did you mean "${meant}"?`}`);
    }
    const users = scriptsNaming(ctx, p.name);
    if (users.length > 0) throw new CommandError('INVALID_STATE', `the text "${p.name}" is shown by ${users.slice(0, 3).join(', ')}: change that first`);
    if (Object.keys(texts).length === 1) needTx(ctx).remove('/texts');
    else needTx(ctx).remove(formatPointer(['texts', p.name]));
    ctx.describe(`delete the text "${p.name}"`);
    return {};
  },
});

// -- Voices ---------------------------------------------------------------------------------------------------------------

/** Everything that is said, with where it stands in the project. */
export function* saidLines(project: RObject): Generator<{ step: StoryStep & { type: 'say' }; pointer: string; dialogue: string }> {
  for (const { step, pointer, dialogue } of everyStoryStep(project)) if (step.type === 'say') yield { step, pointer, dialogue };
}

export const voiceList = defineCommand<{ language?: string; missing?: boolean; who?: string; limit?: number; after?: string }>({
  name: 'voice.list',
  title: 'List the lines and their recordings',
  description:
    'Lists what is said in the dialogues, line by line, with the sound that is its recording: what somebody reads aloud in front of a microphone. With `language` the lines as they are in it, and its own recordings; where it has none, the recording of the original is heard. ' +
    `At most \`limit\` per call (default ${PAGE}); when \`next\` is given, call again with \`after\` set to it.`,
  scope: 'read',
  params: S.obj(
    {},
    {
      language: LANGUAGE,
      missing: S.bool('Only the lines without a recording.'),
      who: S.str({ max: 64, description: 'Only what this character says; an empty text for what nobody says.' }),
      limit: S.int(1, 500),
      after: KEY,
    },
  ),
  result: S.obj(
    { lines: S.arr(S.obj({ line: S.str(), dialogue: S.str(), text: S.str() }, { who: S.str(), sound: S.str() })), total: S.int(0) },
    { next: S.str() },
  ),
  handler: (ctx, p) => {
    const other = p.language === undefined || p.language === ctx.project.language ? undefined : needed(ctx.project, p.language).translation;
    const all = [...saidLines(ctx.project)].flatMap(({ step, dialogue }) => {
      if (step.id === undefined) return [];
      const own: TranslatedText | undefined = other && Object.hasOwn(other.lines, step.id) ? other.lines[step.id] : undefined;
      const sound = other ? own?.voice : step.voice;
      return [
        {
          line: step.id,
          dialogue,
          text: own?.text ?? step.text,
          ...(step.who === undefined ? {} : { who: step.who }),
          ...(sound === undefined ? {} : { sound }),
        },
      ];
    });
    const matches = all.filter((l) => (p.missing !== true || l.sound === undefined) && (p.who === undefined || (l.who ?? '') === p.who));
    const from = p.after === undefined ? 0 : matches.findIndex((l) => l.line === p.after) + 1;
    const page = matches.slice(from, from + (p.limit ?? PAGE));
    const last = page.at(-1);
    return { lines: page, total: matches.length, ...(last && from + page.length < matches.length ? { next: last.line } : {}) };
  },
});

export const voiceSet = defineCommand<{ line: string; sound: string | null; language?: string }>({
  name: 'voice.set',
  title: 'Give a line its recording',
  description:
    'Says which sound is heard while the words of a line are there; null takes it away. `line` is the id of the line (voice.list). With `language` it is the recording in that language. The sound is an asset like any other: sound.import brings the file in, best with the group "voice".',
  scope: 'edit',
  transactional: true,
  params: S.obj({ line: KEY, sound: S.oneOf(ASSET_ID, { type: 'null' }) }, { language: LANGUAGE }),
  result: S.obj({}),
  examples: [{ title: 'What Mia says first', params: { line: 'hello.a3f2k', sound: 'mia-hello' } }],
  handler: (ctx, p) => {
    const tx = needTx(ctx);
    if (p.sound !== null && findAsset(ctx.project, p.sound).asset.kind !== 'sound')
      throw new CommandError('INVALID_PARAMS', `asset "${p.sound}" is not a sound`);
    const lines = [...saidLines(ctx.project)];
    const found = lines.find(({ step }) => step.id === p.line);
    if (!found) {
      const meant = closest(
        p.line,
        lines.flatMap(({ step }) => step.id ?? []),
      );
      throw new CommandError('NOT_FOUND', `nobody says a line "${p.line}"${meant === undefined ? ' (voice.list shows them)' : `: did you mean "${meant}"?`}`);
    }
    if (p.language === undefined || p.language === ctx.project.language) {
      if (p.sound !== null) tx.set(`${found.pointer}/voice`, p.sound);
      else if (found.step.voice !== undefined) tx.remove(`${found.pointer}/voice`);
    } else {
      const { index, translation } = needed(ctx.project, p.language);
      const at = formatPointer(['translations', String(index), 'lines', p.line]);
      const old = Object.hasOwn(translation.lines, p.line) ? translation.lines[p.line] : undefined;
      if (p.sound !== null) tx.set(at, { of: found.step.text, ...old, voice: p.sound } as JsonObject);
      else if (old?.text !== undefined) tx.set(at, { of: old.of, text: old.text });
      else if (old) tx.remove(at);
    }
    ctx.describe(`${p.sound === null ? 'take the recording from' : 'give a recording to'} the line ${p.line}`);
    return {};
  },
});

export const languageCommands = [
  languageList,
  languageOriginal,
  languageAdd,
  languageRemove,
  languageLines,
  languageTranslate,
  languageTidy,
  textList,
  textSet,
  textDelete,
  voiceList,
  voiceSet,
];
