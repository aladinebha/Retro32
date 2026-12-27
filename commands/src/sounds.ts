/**
 * The sounds of a project: assets of the kind `sound`, which are recipes in the project file or name a WAV, MP3 or OGG file under `assets/`, held in the
 * document as the bytes they are. The engine never sees a file, so the project says how long it is, and this is where that is measured.
 */

import type { SoundAsset } from '@retro32/protocol/sound';
import type { StoryCharacter } from '@retro32/protocol/story';
import { translationsOf } from '@retro32/protocol/texts';
import { SoundFileError, type SoundFileInfo, soundFileInfo } from '@retro32/runtime';
import { usesInCinematics } from './cinematics.ts';
import { everyComponents, isInQuotes, list, obj } from './defs/util.ts';
import { type Files, fileKind, textFiles } from './files.ts';
import { formatPointer, isRObject, type RJson, type RObject } from './json.ts';
import { everyStoryStep, storyOf } from './story-check.ts';

/** Whether an asset's `source` is a sound file of the project (and not a recipe). */
export const isSoundFile = (source: string): boolean => fileKind(source) === 'sound';

/** Seconds by which a file may be longer or shorter than the project says. Nobody hears less. */
const SAME_LENGTH = 0.005;

/** What was found out about the files, so that nobody measures one twice. */
const known = new WeakMap<Uint8Array, SoundFileInfo | SoundFileError>();

/** What a sound file is. Throws a `SoundFileError` with a sentence when the file is missing or is no sound. */
export function soundInfoOf(files: Files, source: string): SoundFileInfo {
  const bytes = files.get(source);
  if (bytes === undefined) throw new SoundFileError(`There is no file ${source} in the project.`);
  if (typeof bytes === 'string') throw new SoundFileError('This is not a WAV, MP3 or OGG file.');
  let info = known.get(bytes);
  if (!info) {
    try {
      info = soundFileInfo(bytes);
    } catch (e) {
      if (!(e instanceof SoundFileError)) throw e;
      info = e;
    }
    known.set(bytes, info);
  }
  if (info instanceof SoundFileError) throw info;
  return info;
}

/** The same, or nothing when the file is missing or is no sound. */
export function soundInfoIn(files: Files, source: string): SoundFileInfo | undefined {
  try {
    return soundInfoOf(files, source);
  } catch (e) {
    if (e instanceof SoundFileError) return undefined;
    throw e;
  }
}

/** How long a file is, as the project says it. */
export const secondsOf = (info: SoundFileInfo): number => Math.round(info.seconds * 1000) / 1000;

const isSound = (a: RJson | undefined): a is RObject & { source: string } => isRObject(a) && a.kind === 'sound' && typeof a.source === 'string';

/** The sounds of a project. */
export const soundsOf = (project: RObject): SoundAsset[] => list(project.assets).filter(isSound) as unknown as SoundAsset[];

/** The sound files that the sounds of a project name, each once. */
export const soundFilesOf = (project: RObject): string[] => [...new Set(soundsOf(project).flatMap((a) => (isSoundFile(a.source) ? [a.source] : [])))];

/** What is wrong with the sound files of a project, one sentence for each asset. */
export function soundProblems(project: RObject, files: Files): string[] {
  const out: string[] = [];
  for (const a of soundsOf(project)) {
    if (!isSoundFile(a.source)) continue;
    const where = `asset "${a.id}" (${a.source})`;
    try {
      const seconds = secondsOf(soundInfoOf(files, a.source));
      if (Math.abs(seconds - (a.seconds ?? 0)) > SAME_LENGTH)
        out.push(`${where}: the file is ${seconds} seconds long, and the project says ${a.seconds}: asset.update with the same source measures it again`);
    } catch (e) {
      if (!(e instanceof SoundFileError)) throw e;
      out.push(`${where}: ${e.message}`);
    }
  }
  return out;
}

/**
 * The project with the lengths that its sound files have now: somebody may have put another one into the folder. The same object when nothing is
 * different. A sound that began again after its new end begins at its start.
 */
export function measuredSounds(project: RObject, files: Files): RObject {
  let changed = false;
  const assets = list(project.assets).map((a) => {
    if (!isSound(a) || !isSoundFile(a.source)) return a;
    const info = soundInfoIn(files, a.source);
    if (!info || Math.abs(secondsOf(info) - Number(a.seconds)) <= SAME_LENGTH) return a;
    changed = true;
    const seconds = secondsOf(info);
    const { loopFrom, ...rest } = a;
    return { ...rest, seconds, ...(typeof loopFrom === 'number' && loopFrom < seconds ? { loopFrom } : {}) } as RObject;
  });
  return changed ? ({ ...project, assets } as RObject) : project;
}

/** Where a sound is used. Scripts name sounds, too: `soundScripts` finds those. */
export function* soundUses(project: RObject, sound: string): Generator<{ who: string; pointer: string }> {
  for (const [i, s] of list(project.scenes).entries())
    for (const [key, id] of Object.entries(obj(obj(s)?.sound) ?? {}))
      if (id === sound) yield { who: `the ${key} of scene "${String(obj(s)?.id)}"`, pointer: `/scenes/${i}/sound/${key}` };
  for (const { components, who, pointer } of everyComponents(project, 'SoundSource')) {
    const source = obj(components.SoundSource);
    if (source?.sound === sound) yield { who, pointer: `${pointer}/SoundSource/sound` };
    for (const [event, id] of Object.entries(obj(source?.on) ?? {})) if (id === sound) yield { who, pointer: `${pointer}/SoundSource/on/${event}` };
  }
  for (const [i, c] of ((storyOf(project).characters ?? []) as StoryCharacter[]).entries())
    if (c.voice === sound) yield { who: `the voice of ${c.name}`, pointer: `/story/characters/${i}/voice` };
  for (const { step, pointer, dialogue, passage } of everyStoryStep(project))
    if ((step.type === 'sound' || step.type === 'music') && step.sound === sound)
      yield { who: `"${passage}" of dialogue "${dialogue}"`, pointer: `${pointer}/sound` };
    else if (step.type === 'say' && step.voice === sound) yield { who: `a line in "${passage}" of dialogue "${dialogue}"`, pointer: `${pointer}/voice` };
  for (const [i, t] of translationsOf(project).entries())
    for (const [key, line] of Object.entries(t.lines))
      if (line.voice === sound)
        yield { who: `the line ${key} in the language "${t.id}"`, pointer: formatPointer(['translations', String(i), 'lines', key, 'voice']) };
  for (const use of usesInCinematics(project)) if (use.what === 'sound' && use.name === sound) yield { who: use.who, pointer: use.pointer };
}

/** The script files that have the name of a sound in quotes, and so may play it. */
export const soundScripts = (files: Files, sound: string): string[] =>
  [...textFiles(files)].flatMap(([path, text]) => (path.startsWith('scripts/') && isInQuotes(text, sound) ? [path] : [])).sort();
