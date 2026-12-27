/** What a person does to the languages and the recordings of a game, as commands. */
import { type JsonObject, languageName, saidLines, soundUses } from '@retro32/commands';
import { translationsOf } from '@retro32/protocol/texts';
import { base64OfBytes } from '@retro32/runtime';
import type { Edits } from '../../edit.ts';
import type { EditorHost } from '../../host.ts';
import { assetsOf, nameList } from '../../project-view.ts';
import { readSound } from '../../sound-bring.tsx';
import { messageOf, toast } from '../../toasts.ts';
import type { Text } from './language-model.ts';
import { fromTable, lineOfFile, recordingId, rowsOf, wordsOf } from './language-table.ts';

export interface Tools {
  host: EditorHost;
  edits: Edits;
}

/** As many texts as one command takes. */
const TEXTS_AT_ONCE = 500;
/** One step back takes at most so many recordings away again, and the page never holds more of them twice. */
const FILES_AT_ONCE = 20;
const BYTES_AT_ONCE = 32 * 1024 * 1024;

const count = (n: number, one: string): string => `${n} ${one}${n === 1 ? '' : 's'}`;

/** What a language has for a text; nothing takes it away. */
export const translate = ({ edits }: Tools, id: string, key: string, words: string): Promise<boolean> =>
  edits.does('language.translate', { id, lines: { [key]: words.trim() === '' ? null : words } });

/** Fills a language from a table that was saved here and filled in by somebody. */
export async function bringTable({ host, edits }: Tools, id: string, file: File, texts: readonly Text[]): Promise<void> {
  try {
    const { text, old } = wordsOf(new Uint8Array(await file.arrayBuffer()));
    const has = translationsOf(host.project).find((t) => t.id === id)?.lines ?? {};
    const { lines, changed, unknown, long } = fromTable(rowsOf(text), new Map(texts.map((t) => [t.key, t])), has);
    const all = Object.entries(lines);
    const steps: { method: string; params: JsonObject }[] = [];
    for (let i = 0; i < all.length; i += TEXTS_AT_ONCE)
      steps.push({ method: 'language.translate', params: { id, lines: Object.fromEntries(all.slice(i, i + TEXTS_AT_ONCE)) } });
    if (steps.length > 0 && !(await edits.run(steps))) return;
    const said = [all.length === 0 ? `${file.name} has nothing new.` : `${count(all.length, 'text')} of ${file.name} came into ${languageName(id)}.`];
    if (changed > 0)
      said.push(`${changed} of them ${changed === 1 ? 'was' : 'were'} made from other words than the game has now: look at what is marked as changed.`);
    if (long.length > 0) said.push(`Too long, and left out: ${nameList(long.slice(0, 5))}.`);
    if (unknown.length > 0) said.push(`${count(unknown.length, 'row')} belong${unknown.length === 1 ? 's' : ''} to no text of the game.`);
    if (old) said.push('The file is not saved as UTF-8: look whether all letters are right.');
    toast(long.length + unknown.length > 0 || old ? 'error' : 'info', said.join(' '), {
      ms: 12_000,
      ...(all.length > 0 ? { action: { label: 'Undo', run: () => void edits.undo() } } : {}),
    });
  } catch (e) {
    toast('error', messageOf(e));
  }
}

const spoken = (language: string | undefined): JsonObject => (language === undefined ? {} : { language });

/** The recording that a line has in a language, as long as no other line and nothing else plays it: then it goes when the line gets another one. */
function ownRecording({ host }: Tools, sound: string | undefined): string | undefined {
  return sound !== undefined && [...soundUses(host.project, sound)].length === 1 ? sound : undefined;
}

/** Brings in recordings, each for the line that its name says, or all for one `line`. */
export async function bringRecordings(t: Tools, files: readonly File[], language: string | undefined, line?: string): Promise<void> {
  const { host, edits } = t;
  const lines = new Set([...saidLines(host.project)].flatMap(({ step }) => step.id ?? []));
  const strangers: string[] = [];
  let done = 0;
  let steps: { method: string; params: JsonObject }[] = [];
  let bytes = 0;
  let waiting = 0;
  const send = async (): Promise<boolean> => {
    const ok = steps.length === 0 || (await edits.run(steps));
    if (ok) done += waiting;
    [steps, bytes, waiting] = [[], 0, 0];
    return ok;
  };
  const taken = new Set(assetsOf(host.project).map((a) => a.id));
  for (const file of files) {
    const id = line ?? lineOfFile(file.name, lines);
    if (id === undefined) {
      strangers.push(file.name);
      continue;
    }
    try {
      const sound = await readSound(file);
      const has = ownRecording(t, recordingOf(host, id, language));
      const asset = has ?? recordingId(id, language, taken);
      taken.add(asset);
      steps.push({
        method: 'sound.import',
        params: { id: asset, data: base64OfBytes(sound), group: 'voice', ...(has === undefined ? {} : { replace: true }) },
      });
      if (has === undefined) steps.push({ method: 'voice.set', params: { line: id, sound: asset, ...spoken(language) } });
      bytes += sound.length;
      waiting++;
    } catch (e) {
      toast('error', messageOf(e));
      continue;
    }
    if ((waiting >= FILES_AT_ONCE || bytes >= BYTES_AT_ONCE) && !(await send())) return;
  }
  if (!(await send())) return;
  if (done > 0 && line === undefined) toast('info', `${count(done, 'line')} ${done === 1 ? 'has its' : 'have their'} recording now.`);
  if (strangers.length > 0)
    toast(
      'error',
      `No line is called like ${nameList(strangers.slice(0, 3))}${strangers.length > 3 ? ` and ${strangers.length - 3} more` : ''}. A recording is called like its line, as in "hello.a3f2k.wav": the list of lines to read has the names.`,
      {
        ms: 12_000,
      },
    );
}

/** What is heard with a line in a language, when it has a recording of its own there. */
export function recordingOf(host: EditorHost, line: string, language: string | undefined): string | undefined {
  if (language === undefined) for (const { step } of saidLines(host.project)) if (step.id === line) return step.voice;
  const other = translationsOf(host.project).find((x) => x.id === language)?.lines;
  return other && Object.hasOwn(other, line) ? other[line]?.voice : undefined;
}

/** Takes the recording from a line, and out of the project when nothing else plays it. */
export async function dropRecording(t: Tools, line: string, language: string | undefined): Promise<void> {
  const own = ownRecording(t, recordingOf(t.host, line, language));
  await t.edits.run([
    { method: 'voice.set', params: { line, sound: null, ...spoken(language) } },
    ...(own === undefined ? [] : [{ method: 'asset.remove', params: { id: own } }]),
  ]);
}
