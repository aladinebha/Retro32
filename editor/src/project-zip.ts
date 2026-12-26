/**
 * A project as a ZIP file, and a ZIP file as a project (ADR 0018). Going out, the ZIP file holds exactly the project's files, as the
 * editor keeps them: `project.json` first, then the rest by path, so that the unpacked folder is a project the command line opens.
 * Coming in, the ZIP file is read by `zip.ts` (which refuses what is hostile) and then held to what a project is: only the files a
 * project may have, within its limits, and a `project.json` that says what kind of game it is. Whether it is a valid project
 * is decided where every project is, when it is opened (the schema and the rules of the command layer), and an import that fails there
 * leaves nothing in the library.
 */
import {
  CommandError,
  FolderStore,
  fileKind,
  isKeptFolder,
  isStoredPath,
  JOURNAL_FILE,
  MemoryFolder,
  modelOf,
  PROJECT_PIXELS,
  palettePixels,
  pictureOf,
  pixelCount,
  type StoredProject,
  soundInfoOf,
  tooManyPixels,
} from '@retro32/commands';
import { PROJECT_FILE } from '@retro32/project';
import type { Kind } from './examples.ts';
import { formatBytes } from './format.ts';
import { slugFor } from './script-model.ts';
import { readZip, writeZip, ZIP_LIMITS, type ZipLimits } from './zip.ts';

/** The ZIP file of a project's files: `project.json` first, then the others in order of path. The bytes depend on the files and the date only. */
export function zipProject(files: ReadonlyMap<string, Uint8Array>, modified?: Date): Promise<Uint8Array> {
  const paths = [...files.keys()].sort((a, b) => (a === PROJECT_FILE ? -1 : b === PROJECT_FILE ? 1 : a < b ? -1 : a > b ? 1 : 0));
  return writeZip(
    paths.map((path) => ({ path, bytes: files.get(path) as Uint8Array })),
    modified ? { modified } : {},
  );
}

/** The name a downloaded project gets: the project's name as a file name. */
export const zipFileName = (projectName: string): string => `${slugFor(projectName, 'project')}.zip`;

export interface ProjectBundle {
  name: string;
  kind: Kind;
  /** The files as they are in the ZIP file, for the folder of the project. */
  files: Map<string, Uint8Array>;
  /** Things the person should hear about what was done to the ZIP file to read it, one sentence each. */
  notes: string[];
}

/** Files that an operating system or a file manager adds to a folder it zips, and that are no part of what was zipped. */
const isJunk = (path: string): boolean => path.startsWith('__MACOSX/') || /(^|\/)(\.DS_Store|Thumbs\.db|desktop\.ini)$/i.test(path);

/** A copy of the project as it was before it was converted: whoever zips the folder of a project has it with it. */
const isKept = (path: string): boolean => path.includes('/') && isKeptFolder(path.slice(0, path.indexOf('/')));

const some = (names: readonly string[], limit = 4): string =>
  names.length <= limit ? names.join(', ') : `${names.slice(0, limit).join(', ')} and ${names.length - limit} more`;

/**
 * The project in a ZIP file's bytes. `fallbackName` is the name of the project when its `project.json` has none (the ZIP file's name).
 * Throws an `Error` whose message is a sentence for the person: a `ZipError` for what is wrong with the archive, another for what is
 * wrong with it as a project.
 */
export async function unzipProject(archive: Uint8Array, fallbackName: string, limits: Partial<ZipLimits> = {}): Promise<ProjectBundle> {
  const entries = await readZip(archive, limits);
  const notes: string[] = [];
  let usable = entries.filter((e) => !isJunk(e.path));
  const junk = entries.filter((e) => isJunk(e.path)).map((e) => e.path);
  if (junk.length > 0)
    notes.push(`Left out ${junk.length} file${junk.length === 1 ? '' : 's'} that the operating system adds to a zipped folder (${some(junk, 2)}).`);

  // "Compress the folder" puts everything in a folder named after it: take the project out of it.
  if (!usable.some((e) => e.path === PROJECT_FILE)) {
    const tops = new Set(usable.map((e) => e.path.split('/')[0]));
    const folder = tops.size === 1 ? [...tops][0] : undefined;
    if (folder !== undefined && usable.every((e) => e.path.startsWith(`${folder}/`)) && usable.some((e) => e.path === `${folder}/${PROJECT_FILE}`)) {
      usable = usable.map((e) => ({ path: e.path.slice(folder.length + 1), bytes: e.bytes }));
      notes.push(`The project was in a folder called "${folder}" inside the ZIP file; it was taken out of it.`);
    }
  }
  const older = usable.filter((e) => isKept(e.path));
  if (older.length > 0) {
    usable = usable.filter((e) => !isKept(e.path));
    notes.push('Left out the copy of the project from before it was converted.');
  }
  if (!usable.some((e) => e.path === PROJECT_FILE))
    throw new Error(
      'This ZIP file has no project.json at its top, so it is not a retro32 project. A project\u2019s ZIP file holds project.json, and folders such as scenes, dialogues, scripts and assets.',
    );
  const foreign = usable.filter((e) => !isStoredPath(e.path) || e.path === JOURNAL_FILE).map((e) => e.path);
  if (foreign.length > 0)
    throw new Error(
      `A project cannot hold ${some(foreign)}. A project holds project.json, scenes/<id>.json, dialogues/<id>.json, prefabs/<id>.json, scripts/<name>.ts, assets/<name>.png, .glb, .wav, .mp3 or .ogg, replays/<name>.json, tests/<name>.test.json and plan/<name>.md. Take the other files out of the ZIP file and try again.`,
    );

  const files = new Map(usable.map((e) => [e.path, e.bytes]));
  let stored: StoredProject | undefined;
  try {
    stored = await new FolderStore(new MemoryFolder(files, { label: 'this ZIP file' })).read();
  } catch (e) {
    if (e instanceof CommandError) throw new Error(`The project in this ZIP file cannot be read: ${e.message}.`);
    throw e;
  }
  const { name, kind } = stored?.project ?? {};
  if (kind !== '2d' && kind !== '3d' && kind !== 'hybrid')
    throw new Error('The project.json in this ZIP file does not say whether the game is 2D, 3D or both ("kind"), so the project cannot be read.');
  const own = stored?.files ?? new Map();
  const pictures = [...own.keys()].filter((path) => fileKind(path) === 'picture');
  const pixels = pixelCount(own, pictures) + (stored ? palettePixels(stored.project, own) : 0);
  if (pixels > PROJECT_PIXELS) throw new Error(`This project is too large: ${tooManyPixels(pixels)}.`);
  // A picture that cannot be read does not keep the rest of the project out: another one can be put in its place.
  for (const path of pictures) {
    try {
      pictureOf(own, path);
    } catch (e) {
      notes.push(`${path} cannot be shown: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  for (const path of [...own.keys()].filter((path) => fileKind(path) === 'model')) {
    try {
      modelOf(own, path);
    } catch (e) {
      notes.push(`${path} cannot be shown: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  // Neither does a sound that cannot be played.
  for (const path of [...own.keys()].filter((path) => fileKind(path) === 'sound')) {
    try {
      soundInfoOf(own, path);
    } catch (e) {
      notes.push(`${path} cannot be played: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  return { name: typeof name === 'string' && name.trim() !== '' ? name.trim().slice(0, 128) : fallbackName, kind, files, notes };
}

/** What a ZIP file may be before it is even read: a sentence when it is too big, `undefined` when it is not. */
export const tooBigToRead = (name: string, size: number, limit = ZIP_LIMITS.archiveBytes): string | undefined =>
  size > limit ? `${name} is ${formatBytes(size)}, and the editor opens ZIP files up to ${formatBytes(limit)}.` : undefined;

/** A ZIP file's name without `.zip`, for the project that has no name of its own. */
export const baseName = (fileName: string): string =>
  fileName
    .replace(/\.zip$/i, '')
    .trim()
    .slice(0, 128) || 'Imported game';
