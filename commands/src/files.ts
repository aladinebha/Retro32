/**
 * The files of a project besides `project.json`: gameplay scripts, recorded games, test files and notes, which are text, and pictures, models and sounds, which are
 * the bytes of the file as they are (ADR 0033). Which paths a project may hold is decided here, in one place, for the document and for every store.
 */
import { MAX_SOUND_FILE_BYTES } from '@retro32/protocol/limits';
import { MODEL_LIMITS } from '@retro32/runtime/model-file';
import { PICTURE_LIMITS } from '@retro32/runtime/png';
import { MODEL_SOURCE_PATTERN, PICTURE_SOURCE_PATTERN, SOUND_SOURCE_PATTERN } from '@retro32/scripting/shell-messages';
import { CommandError } from './errors.ts';

/** What a file holds: text, or bytes that nobody changes once they are here. A picture or a sound that is changed is a new piece of bytes. */
export type FileContent = string | Uint8Array;

/** The files of a project, by path. */
export type Files = ReadonlyMap<string, FileContent>;

export const FILE_LIMITS = {
  /** Files in a project. */
  files: 4096,
  /** Characters in one text file. */
  fileChars: 1_048_576,
  /** Characters in all text files together. */
  totalFileChars: 8_388_608,
  /** Bytes of one picture. */
  pictureBytes: PICTURE_LIMITS.bytes,
  /** Bytes of one model. */
  modelBytes: MODEL_LIMITS.bytes,
  /** Bytes of one sound. */
  soundBytes: MAX_SOUND_FILE_BYTES,
  /** Bytes of all pictures, models and sounds together. */
  totalAssetBytes: 268_435_456,
} as const;

const SCRIPT_FILE = /^scripts\/[a-z0-9][a-z0-9_-]*(\/[a-z0-9][a-z0-9_-]*){0,5}\.ts$/;
const REPLAY_FILE = /^replays\/[a-z0-9][a-z0-9_-]{0,63}\.json$/;
const TEST_FILE = /^tests\/[a-z0-9][a-z0-9_-]{0,63}\.test\.json$/;

/** What the makers write for themselves (ADR 0048): neither the engine nor a player ever gets it. */
const NOTE_FILE = /^plan\/[a-z0-9][a-z0-9_-]{0,63}\.md$/;

export type FileKind = 'script' | 'replay' | 'test' | 'note' | 'picture' | 'model' | 'sound';

/** Names Windows treats as devices, with or without an extension (`con.ts` is the console): a project that holds one cannot be saved there. */
const WINDOWS_DEVICE = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/;

/** Whether every system can have a file or a folder of this name. */
export const isPlainName = (name: string): boolean => !WINDOWS_DEVICE.test(name.split('.')[0] ?? '');

/** Which kind of project file a path names, or `undefined` if it is not a path a project may hold. */
export function fileKind(path: string): FileKind | undefined {
  const kind = SCRIPT_FILE.test(path)
    ? 'script'
    : REPLAY_FILE.test(path)
      ? 'replay'
      : TEST_FILE.test(path)
        ? 'test'
        : NOTE_FILE.test(path)
          ? 'note'
          : path.length > 128
            ? undefined
            : PICTURE_SOURCE_PATTERN.test(path)
              ? 'picture'
              : MODEL_SOURCE_PATTERN.test(path)
                ? 'model'
                : SOUND_SOURCE_PATTERN.test(path)
                  ? 'sound'
                  : undefined;
  return kind !== undefined && path.split('/').every(isPlainName) ? kind : undefined;
}

/** The folders that these files are in. */
export const PROJECT_FOLDERS = ['scripts', 'assets', 'replays', 'tests', 'plan'] as const;

/** What a project file path may look like, for messages. */
export const FILE_PATH_HELP =
  'scripts/<name>.ts, assets/<name>.png, assets/<name>.glb, assets/<name>.wav (or .mp3, .ogg), replays/<name>.json, tests/<name>.test.json or plan/<name>.md (lower-case letters, digits, "-" and "_"; not con, prn, aux, nul, com0-com9 or lpt0-lpt9, which Windows reserves)';

/** Whether files of this kind are bytes, and not text. */
export const holdsBytes = (kind: FileKind | undefined): boolean => kind === 'picture' || kind === 'model' || kind === 'sound';

/** What files of these kinds are called, and what they hold. */
const MEDIA = {
  picture: { called: 'a picture', holds: 'a PNG file', bytes: FILE_LIMITS.pictureBytes },
  model: { called: 'a model', holds: 'a GLB file', bytes: FILE_LIMITS.modelBytes },
  sound: { called: 'a sound', holds: 'a WAV, MP3 or OGG file', bytes: FILE_LIMITS.soundBytes },
} as const;

/** The most bytes that a file of this path may have, and what to call it. Only for files that hold bytes. */
export const mediaOf = (path: string): (typeof MEDIA)[keyof typeof MEDIA] => {
  const kind = fileKind(path);
  return MEDIA[kind === 'sound' || kind === 'model' ? kind : 'picture'];
};

/** The text of a file, or `undefined` when it is not there or is not text. */
export function textOf(files: Files, path: string): string | undefined {
  const content = files.get(path);
  return typeof content === 'string' ? content : undefined;
}

/** The text files among them. */
export function* textFiles(files: Files): Generator<[path: string, text: string]> {
  for (const [path, content] of files) if (typeof content === 'string') yield [path, content];
}

export function sameContent(a: FileContent | null | undefined, b: FileContent | null | undefined): boolean {
  if (a === b) return true;
  if (!(a instanceof Uint8Array) || !(b instanceof Uint8Array) || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/** What is wrong with the content of a file, or `undefined`. */
export function contentProblem(path: string, content: FileContent): string | undefined {
  const bytes = holdsBytes(fileKind(path));
  if (bytes && typeof content === 'string') return `"${path}" is ${mediaOf(path).called}, so it holds the bytes of ${mediaOf(path).holds} and not text`;
  if (!bytes && typeof content !== 'string') return `"${path}" holds text, not bytes`;
  return undefined;
}

/** The limits that these files are over, one sentence each. */
export function filesOverLimit(files: Files): string[] {
  const out: string[] = [];
  if (files.size > FILE_LIMITS.files) out.push(`the project has ${files.size} files; the limit is ${FILE_LIMITS.files}`);
  let chars = 0;
  let bytes = 0;
  for (const [path, content] of files) {
    if (typeof content === 'string') {
      chars += content.length;
      if (content.length > FILE_LIMITS.fileChars) out.push(`${path}: ${content.length} characters; the limit is ${FILE_LIMITS.fileChars}`);
    } else {
      bytes += content.length;
      if (content.length > mediaOf(path).bytes) out.push(`${path}: ${content.length} bytes; the limit is ${mediaOf(path).bytes}`);
    }
  }
  if (chars > FILE_LIMITS.totalFileChars) out.push(`the text files hold ${chars} characters; the limit is ${FILE_LIMITS.totalFileChars}`);
  if (bytes > FILE_LIMITS.totalAssetBytes) out.push(`the pictures, models and sounds hold ${bytes} bytes; the limit is ${FILE_LIMITS.totalAssetBytes}`);
  return out;
}

const encoder = new TextEncoder();

/** What a file is outside of the document, on a disk or in a ZIP file. */
export const fileBytes = (content: FileContent): Uint8Array => (typeof content === 'string' ? encoder.encode(content) : content);

/** Reads bytes as UTF-8 and refuses anything else: text that would come back changed when saved is not loaded. A byte order mark is kept. */
export function decodeUtf8(bytes: Uint8Array, name: string): string {
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    throw new CommandError('VALIDATION_FAILED', `${name} is not valid UTF-8 text, so it cannot be read without changing it; fix or remove it`);
  }
}
