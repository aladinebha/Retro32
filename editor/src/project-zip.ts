/**
 * A project as a ZIP file, and a ZIP file as a project (ADR 0018). Going out, the ZIP file holds exactly the project's files, as the
 * editor keeps them: `project.json` first, then the rest by path, so that the unpacked folder is a project the command line opens.
 * Coming in, the ZIP file is read by `zip.ts` (which refuses what is hostile) and then held to what a project is: only the files a
 * project may have, valid UTF-8 text, a `project.json` that says what kind of game it is. Whether that `project.json` is a valid project
 * is decided where every project is, when it is opened (the schema and the rules of the command layer), and an import that fails there
 * leaves nothing in the library.
 */
import { DOCUMENT_LIMITS, fileBytes, fileKind, PROJECT_PIXELS, pictureOf, pixelCount, tooManyPixels } from '@retro32/commands';
import { base64OfBytes } from '@retro32/runtime';
import type { Kind } from './examples.ts';
import { formatBytes } from './format.ts';
import { slugFor } from './script-model.ts';
import { decodeUtf8, PROJECT_FILE } from './storage/backend.ts';
import { readZip, writeZip, ZIP_LIMITS, type ZipLimits } from './zip.ts';

/** The ZIP file of a project's files: `project.json` first, then the others in order of path. The bytes depend on the files and the date only. */
export function zipProject(files: ReadonlyMap<string, string>, modified?: Date): Promise<Uint8Array> {
  const paths = [...files.keys()].sort((a, b) => (a === PROJECT_FILE ? -1 : b === PROJECT_FILE ? 1 : a < b ? -1 : a > b ? 1 : 0));
  return writeZip(
    paths.map((path) => ({ path, bytes: fileBytes(path, files.get(path) ?? '') })),
    modified ? { modified } : {},
  );
}

/** The name a downloaded project gets: the project's name as a file name. */
export const zipFileName = (projectName: string): string => `${slugFor(projectName, 'project')}.zip`;

export interface ProjectBundle {
  name: string;
  kind: Kind;
  files: Map<string, string>;
  /** Things the person should hear about what was done to the ZIP file to read it, one sentence each. */
  notes: string[];
}

/** Files that an operating system or a file manager adds to a folder it zips, and that are no part of what was zipped. */
const isJunk = (path: string): boolean => path.startsWith('__MACOSX/') || /(^|\/)(\.DS_Store|Thumbs\.db|desktop\.ini)$/i.test(path);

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
  if (!usable.some((e) => e.path === PROJECT_FILE))
    throw new Error(
      'This ZIP file has no project.json at its top, so it is not a retro32 project. A project\u2019s ZIP file holds project.json, and the folders scripts, assets, replays and tests.',
    );
  const foreign = usable.filter((e) => e.path !== PROJECT_FILE && fileKind(e.path) === undefined).map((e) => e.path);
  if (foreign.length > 0)
    throw new Error(
      `A project cannot hold ${some(foreign)}. A project holds project.json, scripts/<name>.ts, assets/<name>.png, replays/<name>.json and tests/<name>.test.json. Take the other files out of the ZIP file and try again.`,
    );

  const files = new Map<string, string>();
  for (const e of usable) files.set(e.path, fileKind(e.path) === 'picture' ? base64OfBytes(e.bytes) : decodeUtf8(e.bytes, e.path));
  tooMuchForAProject(files, usable);
  let parsed: unknown;
  try {
    parsed = JSON.parse(files.get(PROJECT_FILE) as string);
  } catch {
    throw new Error('The project.json in this ZIP file is not valid JSON, so the project cannot be read.');
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed))
    throw new Error('The project.json in this ZIP file is not a project (it is not a JSON object).');
  const { name, kind } = parsed as { name?: unknown; kind?: unknown };
  if (kind !== '2d' && kind !== '3d' && kind !== 'hybrid')
    throw new Error('The project.json in this ZIP file does not say whether the game is 2D, 3D or both ("kind"), so the project cannot be read.');
  const pictures = [...files.keys()].filter((path) => fileKind(path) === 'picture');
  const pixels = pixelCount(files, pictures);
  if (pixels > PROJECT_PIXELS) throw new Error(`This project is too large: ${tooManyPixels(pixels)}.`);
  // A picture that cannot be read does not keep the rest of the project out: another one can be put in its place.
  for (const path of pictures) {
    try {
      pictureOf(files, path);
    } catch (e) {
      notes.push(`${path} cannot be shown: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  return { name: typeof name === 'string' && name.trim() !== '' ? name.trim().slice(0, 128) : fallbackName, kind, files, notes };
}

/**
 * What a project may hold, held against what the ZIP file holds before anything is written: a ZIP file is allowed more files and more bytes than a
 * project is (the limits of the project are those of the command layer), and a project that is too big is better refused with the number that is
 * too big than found out when it is stored and read back.
 */
function tooMuchForAProject(files: ReadonlyMap<string, string>, entries: readonly { path: string; bytes: Uint8Array }[]): void {
  // The limits of the command layer count the files besides project.json, which has its own limit (what the engine loads).
  const others = [...files].filter(([path]) => path !== PROJECT_FILE);
  if (others.length > DOCUMENT_LIMITS.files)
    throw new Error(
      `This ZIP file holds ${others.length} files besides project.json, and a project holds at most ${DOCUMENT_LIMITS.files}. Take some out of the ZIP file and try again.`,
    );
  let total = 0;
  for (const [path, text] of others) {
    total += text.length;
    if (text.length > DOCUMENT_LIMITS.fileChars)
      throw new Error(
        `${path} in this ZIP file is ${text.length} characters long, and a project's files may be at most ${DOCUMENT_LIMITS.fileChars} characters each.`,
      );
  }
  if (total > DOCUMENT_LIMITS.totalFileChars)
    throw new Error(
      `The files in this ZIP file hold ${total} characters in all, and a project's files may hold at most ${DOCUMENT_LIMITS.totalFileChars} together.`,
    );
  const project = entries.find((e) => e.path === PROJECT_FILE);
  if (project && project.bytes.length > DOCUMENT_LIMITS.projectBytes)
    throw new Error(
      `The project.json in this ZIP file is ${formatBytes(project.bytes.length)}, and the engine loads a project file of at most ${formatBytes(DOCUMENT_LIMITS.projectBytes)}.`,
    );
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
