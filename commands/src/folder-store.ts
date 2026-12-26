/**
 * The project in a folder (ADR 0032, ADR 0033): what `project.open` reads and `project.save` writes, on a disk and in a browser alike.
 *
 * Every scene, dialogue and prefab has a file of its own (`@retro32/project`, layout.ts), and a picture or a sound is stored once under a name made
 * from what it holds: `project.json` says which file of the project it is. A save writes only what is not there yet:
 *
 *   - a part of the project that is the same object as at the last save costs nothing, one that is new is written out and compared by its hash;
 *   - a picture or a sound that is there already is never written again and never written over.
 *
 * New files come first and `project.json` last, so a save that adds things is there as a whole or not at all. A save that replaces or removes
 * several files writes down first what it is going to do (`saving.json`), and whoever opens the project next finishes it if it was cut off.
 * The first save of a project that was converted from an older version keeps all of its files as they were in `before-version-<n>/`.
 */
import { joinProject, LayoutError, PROJECT_FILE, splitProject } from '@retro32/project';
import { findDuplicateKey, SCHEMA_VERSION } from '@retro32/protocol/project-validate';
import { bytesOfBase64 } from '@retro32/runtime';
import { DOCUMENT_LIMITS } from './document.ts';
import { CommandError } from './errors.ts';
import { decodeUtf8, FILE_LIMITS, type FileContent, type Files, fileBytes, fileKind, filesOverLimit, holdsBytes, mediaOf } from './files.ts';
import { type Folder, type FolderEntry, isStoredPath, JOURNAL_FILE, keptFolder } from './folder.ts';
import { formatProject } from './format.ts';
import { deepFreeze, isRObject, type JsonObject, type RObject, scanJson } from './json.ts';
import { artFilesOf } from './models.ts';
import type { Schema } from './schema.ts';
import { measuredSounds, soundFilesOf } from './sounds.ts';
import type { ProjectStore, StoredProject, Written } from './types.ts';

/** What is known about a file in the folder. */
interface Known {
  stamp: string;
  size: number;
  hash: string;
  /** What was read from it or written to it, as the object, the text or the bytes that the project has. */
  value?: RObject | FileContent;
}

/** Everything that was found in a folder at one time. */
interface Found {
  project: RObject;
  files: Map<string, FileContent>;
  /** The files that the project is made of. */
  known: Map<string, Known>;
  /** Everything that a project could have, also what nothing names. */
  all: ReadonlyMap<string, Known>;
  fingerprint: string;
  /** The version of the project format that the files are in. */
  version: number;
}

export interface FolderStoreOptions {
  /** The project schema, for the order of keys in the files. */
  schema?: Schema;
  /** Written into `project.json` as the version that saved the project last. */
  engineVersion?: string;
  /** Called after every save. A save is not finished until what this returns is; an error is warned about and does not undo the save. */
  onSaved?: (info: { project: RObject; bytes: number; kept?: string }) => void | Promise<void>;
}

/** Files that are read at the same time. */
const AT_ONCE = 16;

const encoder = new TextEncoder();

async function hashOf(bytes: Uint8Array): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** The hashes of pictures and sounds, which do not change while they are in a project. */
const mediaHashes = new WeakMap<Uint8Array, string>();

async function mediaHash(bytes: Uint8Array): Promise<string> {
  const hash = mediaHashes.get(bytes) ?? (await hashOf(bytes));
  mediaHashes.set(bytes, hash);
  return hash;
}

/**
 * The name under which a picture or a sound is stored: made from its content, so the same one is there once and another one never takes its place.
 * `name` is what `project.json` says about it, and the ending is the one that the file has in the project.
 */
const storedName = (path: string, name: string): string => `assets/${name}${path.slice(path.lastIndexOf('.'))}`;
const NAME_LENGTH = 32;
const STORED_NAME = /^assets\/[0-9a-f]{32}\.(?:png|wav|mp3|ogg)$/;

const isMedia = (path: string): boolean => holdsBytes(fileKind(path));
/** What a store makes itself, and nobody else edits. */
const isObject = (path: string): boolean => path.endsWith('.json') && fileKind(path) === undefined;

/** An earlier version of the editor stored a picture in the browser as base64 text. */
export function pictureBytes(raw: Uint8Array): Uint8Array {
  if (raw[0] !== 0x69 || raw[1] !== 0x56) return raw;
  return bytesOfBase64(new TextDecoder().decode(raw)) ?? raw;
}

/** Runs a job for every item, a few at a time. */
async function each<T>(items: Iterable<T>, job: (item: T) => Promise<void>): Promise<void> {
  const rest = [...items][Symbol.iterator]();
  await Promise.all(
    Array.from({ length: AT_ONCE }, async () => {
      for (let next = rest.next(); !next.done; next = rest.next()) await job(next.value);
    }),
  );
}

const byPath = ([a]: readonly [string, unknown], [b]: readonly [string, unknown]): number => (a < b ? -1 : a > b ? 1 : 0);

export class FolderStore implements ProjectStore {
  readonly label: string;
  readonly folder: Folder;
  private readonly options: FolderStoreOptions;
  /** The folder as it was when this store read or wrote it last. */
  private last: Found | undefined;
  /** Where the files of an older version were put, when that has been done and the save after it has not come to its end. */
  private keptIn: string | undefined;

  constructor(folder: Folder, options: FolderStoreOptions = {}) {
    this.folder = folder;
    this.label = folder.label;
    this.options = options;
  }

  async read(): Promise<StoredProject | undefined> {
    this.last = await this.scan();
    this.keptIn = undefined;
    const { last } = this;
    // The project is frozen, so the document takes it as it is, and the first save knows what has not changed.
    return last && { project: last.project as JsonObject, files: new Map(last.files), fingerprint: last.fingerprint };
  }

  /** What is there now, for comparison only: unlike `read`, it does not change what this store thinks it has seen. */
  async previous(): Promise<{ project: RObject; files: Files } | undefined> {
    try {
      return await this.scan();
    } catch {
      return undefined;
    }
  }

  async fingerprint(): Promise<string | undefined> {
    const mark = await this.folder.mark?.();
    if (mark !== undefined) return mark;
    const entries = await this.folder.list();
    return entries.has(PROJECT_FILE) ? this.fingerprintOf(await this.known(entries)) : undefined;
  }

  removals(files: ReadonlySet<string>): string[] {
    return [...(this.last?.files.keys() ?? [])].filter((p) => !files.has(p)).sort();
  }

  async write(project: RObject, files: Files): Promise<Written> {
    const over = filesOverLimit(files);
    if (over[0]) throw new CommandError('LIMIT_EXCEEDED', over[0]);
    for (const path of files.keys()) if (fileKind(path) === undefined) throw new CommandError('INTERNAL', `"${path}" is not a project file`);
    try {
      return await this.store(project, files);
    } catch (e) {
      if (e instanceof CommandError) throw e;
      // The browser's own sentence often ends with a full stop already.
      const why = (e instanceof Error ? e.message : String(e)).replace(/[.\s]+$/, '');
      const begun = await this.folder.list().then(
        (entries) => entries.has(JOURNAL_FILE),
        () => true,
      );
      throw new CommandError(
        'INTERNAL',
        `the project could not be written to ${this.label}: ${why}. ${begun ? 'Save again; if that is not possible, the save is finished when the project is opened next.' : 'What was there is unchanged.'}`,
      );
    }
  }

  private async store(project: RObject, files: Files): Promise<Written> {
    const old = await this.current();
    // What is to be there afterwards.
    const { main, parts } = splitProject(project);
    const names: Record<string, string> = {};
    const wanted = new Map<string, { value: RObject | FileContent; schema?: string }>();
    for (const [path, content] of [...files].sort(byPath)) {
      if (typeof content === 'string') wanted.set(path, { value: content });
      else {
        const name = (await mediaHash(content)).slice(0, NAME_LENGTH);
        names[path] = name;
        wanted.set(storedName(path, name), { value: content });
      }
    }
    for (const p of parts) wanted.set(p.path, p as { path: string; schema: string; value: RObject });
    const { engineVersion } = this.options;
    const top = {
      ...main,
      ...(engineVersion !== undefined && main.engineVersion !== undefined ? { engineVersion } : {}),
      ...(Object.keys(names).length > 0 ? { files: names } : {}),
    } as RObject;

    // What of it is not there yet.
    const known = new Map<string, Known>();
    const media = new Map<string, Uint8Array>();
    const added = new Map<string, Uint8Array>();
    const replaced = new Map<string, Uint8Array>();
    const put = async (path: string, value: RObject | FileContent, make: () => Uint8Array): Promise<void> => {
      const there = old.all.get(path);
      if (there && there.value === value) {
        known.set(path, there);
        return;
      }
      const bytes = make();
      const hash = value instanceof Uint8Array ? await mediaHash(value) : await hashOf(bytes);
      known.set(path, { stamp: '', size: bytes.length, ...(there?.hash === hash ? there : {}), hash, value });
      if (there?.hash !== hash) (value instanceof Uint8Array ? media : there ? replaced : added).set(path, bytes);
    };
    for (const [path, { value, schema }] of [...wanted].sort(byPath))
      await put(path, value, () =>
        value instanceof Uint8Array || typeof value === 'string' ? fileBytes(value) : encoder.encode(formatProject(value, this.options.schema, schema)),
      );
    await put(PROJECT_FILE, top, () => encoder.encode(formatProject(top, this.options.schema)));
    // Only what this store has read or written is its to remove.
    const remove = [...(this.last?.known.keys() ?? [])].filter((path) => !known.has(path) && old.all.has(path)).sort();

    const changed = media.size + added.size + replaced.size;
    const kept = old.version < SCHEMA_VERSION && changed > 0 ? (this.keptIn ?? (await this.keepOld(old))) : undefined;
    this.keptIn = kept;
    if (changed + remove.length > 0) await this.commit(media, added, replaced, remove, old);
    // What an earlier save has left that did not come to its end is of no use any more.
    if (old.journal) await this.forgetJournal();

    this.keptIn = undefined;
    const mark = await this.folder.mark?.();
    if (mark === undefined) {
      const entries = await this.folder.list();
      for (const [path, k] of known) {
        const e = entries.get(path);
        if (e) known.set(path, { ...k, stamp: e.stamp, size: e.size });
      }
    }
    const all = new Map([...old.all, ...known]);
    for (const path of remove) all.delete(path);
    this.last = { project, files: new Map(files), known, all, fingerprint: mark ?? (await this.fingerprintOf(all)), version: SCHEMA_VERSION };
    let bytes = 0;
    for (const k of known.values()) bytes += k.size;
    try {
      await this.options.onSaved?.({ project, bytes, ...(kept === undefined ? {} : { kept }) });
    } catch (e) {
      console.warn('the project is saved, but what lists the projects could not be told:', e);
    }
    return { fingerprint: this.last.fingerprint, files: known.size, bytes, written: changed, removed: remove.length, ...(kept === undefined ? {} : { kept }) };
  }

  /** What is in the folder now. A file that somebody has changed since this store read it is known by its hash and not by what it holds. */
  private async current(): Promise<{ all: ReadonlyMap<string, Known>; version: number; journal: boolean }> {
    const { last } = this;
    const mark = await this.folder.mark?.();
    if (last && mark !== undefined && mark === last.fingerprint) return { all: last.all, version: last.version, journal: false };
    const entries = await this.folder.list();
    const all = await this.known(entries);
    const top = all.get(PROJECT_FILE);
    const same = last !== undefined && top?.hash === last.all.get(PROJECT_FILE)?.hash;
    return { all, version: !top ? SCHEMA_VERSION : same ? last.version : await this.storedVersion(), journal: entries.has(JOURNAL_FILE) };
  }

  private async storedVersion(): Promise<number> {
    try {
      const top = JSON.parse(new TextDecoder().decode(await this.folder.read(PROJECT_FILE))) as { schemaVersion?: unknown };
      return typeof top.schemaVersion === 'number' ? top.schemaVersion : SCHEMA_VERSION;
    } catch {
      // It cannot be read, so it is no project of an older version.
      return SCHEMA_VERSION;
    }
  }

  /** Writes a save in an order in which nothing is lost when it is cut off anywhere. */
  private async commit(
    media: ReadonlyMap<string, Uint8Array>,
    added: ReadonlyMap<string, Uint8Array>,
    replaced: ReadonlyMap<string, Uint8Array>,
    remove: readonly string[],
    old: { all: ReadonlyMap<string, Known>; journal: boolean },
  ): Promise<void> {
    const { folder } = this;
    if (folder.atomic) {
      await folder.write(new Map([...media, ...added, ...replaced]), remove);
      return;
    }
    // Nothing names a new picture, model, sound or part before `project.json` does, and without `project.json` there is no project: these come first.
    // A new script, recorded game or test is part of the project as soon as it is there, so it counts with what is changed.
    const top = added.get(PROJECT_FILE);
    const quiet = new Map([...media, ...[...added].filter(([path]) => path !== PROJECT_FILE && (top || fileKind(path) === undefined))]);
    if (top) quiet.set(PROJECT_FILE, top);
    const seen = new Map([...[...added].filter(([path]) => !quiet.has(path)), ...replaced]);
    if (quiet.size > 0) await folder.write(quiet, []);
    // The note of a save that did not come to its end is replaced by the one of this save, so that never two of them count.
    if (seen.size + remove.length > (old.journal ? 0 : 1)) {
      const text = (bytes: Uint8Array): string => new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes);
      const journal: Journal = {
        format: 1,
        files: Object.fromEntries([...seen].map(([path, bytes]) => [path, { was: old.all.get(path)?.hash ?? null, text: text(bytes) }])),
        remove: remove.map((path) => ({ path, was: old.all.get(path)?.hash ?? null })),
      };
      await folder.write(new Map([[JOURNAL_FILE, encoder.encode(JSON.stringify(journal))]]), []);
      try {
        await folder.write(seen, [...remove, JOURNAL_FILE]);
      } catch (e) {
        // Often nothing has been done yet, because a disk is full or a folder cannot be made. Then the save is over and there is nothing to finish.
        if ((await this.progressOf(journal).catch(() => 'begun')) === 'old') await this.forgetJournal();
        throw e;
      }
    } else if (seen.size + remove.length > 0) await folder.write(seen, remove);
  }

  /** Copies the files of the project as they are into a folder of their own, before the first save in the new form. */
  private async keepOld(old: { all: ReadonlyMap<string, Known>; version: number }): Promise<string> {
    for (let n = 1; n < 100; n++) {
      const name = keptFolder(old.version + 1, n);
      if ((await this.folder.list(name)).size > 0) continue;
      const files = new Map<string, Uint8Array>();
      await each(old.all.keys(), async (path) => {
        const raw = await this.folder.read(path);
        files.set(`${name}/${path}`, isMedia(path) ? pictureBytes(raw) : raw);
      });
      await this.folder.write(files, []);
      return name;
    }
    throw new CommandError('LIMIT_EXCEEDED', `${this.label} holds too many copies of older versions of the project; move some of them somewhere else`);
  }

  /**
   * How far the save that a journal tells of has come: nothing of it is done ('old'), some or all of it is ('begun'), or a file is neither what
   * it was nor what it was going to be, because somebody has worked on it since ('other').
   */
  private async progressOf(journal: Journal): Promise<'old' | 'begun' | 'other'> {
    const entries = await this.folder.list();
    const look = async (path: string, was: string | null, now?: string): Promise<'old' | 'begun' | 'other'> => {
      const raw = entries.has(path) ? await this.folder.read(path) : undefined;
      const there = raw ? await hashOf(isMedia(path) ? pictureBytes(raw) : raw) : null;
      if (there === was) return 'old';
      return there === (now === undefined ? null : await hashOf(encoder.encode(now))) ? 'begun' : 'other';
    };
    const seen = new Set<string>();
    for (const [path, { was, text }] of Object.entries(journal.files)) seen.add(await look(path, was, text));
    for (const { path, was } of journal.remove) seen.add(await look(path, was));
    return seen.has('other') ? 'other' : seen.has('begun') ? 'begun' : 'old';
  }

  /** Finishes a save that was cut off. One that somebody has worked on since is left as it is. */
  private async recover(entries: ReadonlyMap<string, FolderEntry>): Promise<ReadonlyMap<string, FolderEntry>> {
    if (!entries.has(JOURNAL_FILE)) return entries;
    const journal = readJournal(await this.folder.read(JOURNAL_FILE));
    if (journal && (await this.progressOf(journal)) !== 'other') {
      try {
        const files = Object.entries(journal.files).map(([path, { text }]) => [path, encoder.encode(text)] as const);
        await this.folder.write(
          new Map(files),
          journal.remove.map((r) => r.path),
        );
      } catch (e) {
        // What stopped the save then stops it still. As long as nothing of it has been done, the project is there as it was before.
        if ((await this.progressOf(journal)) !== 'old')
          throw new CommandError('INTERNAL', `a save that was cut off cannot be finished in ${this.label}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    await this.forgetJournal();
    return this.folder.list();
  }

  /** Takes the journal away. When that is not possible it is left: whoever reads it later finds that there is nothing to do. */
  private async forgetJournal(): Promise<void> {
    await this.folder.write(new Map(), [JOURNAL_FILE]).catch(() => undefined);
  }

  private async scan(): Promise<Found | undefined> {
    const entries = await this.recover(await this.folder.list());
    if (!entries.has(PROJECT_FILE)) return undefined;
    checkSizes(entries);
    const all = await this.known(entries, true);
    const known = new Map(all);
    const top = known.get(PROJECT_FILE)?.value as RObject;
    const names = namesOf(top);
    const files = new Map<string, FileContent>();
    for (const [path, name] of Object.entries(names)) {
      const content = known.get(storedName(path, name))?.value;
      // A file that is missing does not keep the rest of the project out: the check of the pictures, models and sounds names it.
      if (content instanceof Uint8Array) files.set(path, content);
    }
    const used = new Set([...artFilesOf(top), ...soundFilesOf(top)]);
    const stored = new Set(Object.entries(names).map(([path, name]) => storedName(path, name)));
    for (const [path, k] of known) {
      if (fileKind(path) === undefined || stored.has(path)) continue;
      // A stored file that the project does not know is what a save that was cut off has left. Any other one was put into the folder by
      // somebody: it is part of the project under its own name, and takes the place of the one that the project had there.
      if (STORED_NAME.test(path) && !used.has(path)) {
        known.delete(path);
        continue;
      }
      files.set(path, k.value as FileContent);
    }
    const over = filesOverLimit(files);
    if (over[0]) throw new CommandError('LIMIT_EXCEEDED', over[0]);
    const { files: _, ...main } = top;
    let project: RObject;
    try {
      const joined = joinProject(main as RObject, (path) => known.get(path)?.value as RObject | undefined);
      project = deepFreeze(measuredSounds(joined as RObject, files) as JsonObject);
    } catch (e) {
      if (e instanceof LayoutError) throw new CommandError('VALIDATION_FAILED', e.message);
      throw e;
    }
    const named = new Set(splitProject(project).parts.map((p) => p.path));
    // Parts that nothing names are not part of the project, so a save must not remove them.
    for (const path of [...known.keys()]) if (isObject(path) && path !== PROJECT_FILE && !named.has(path)) known.delete(path);
    const mark = await this.folder.mark?.();
    return {
      project,
      files,
      known,
      all,
      fingerprint: mark ?? (await this.fingerprintOf(all)),
      version: typeof project.schemaVersion === 'number' ? project.schemaVersion : SCHEMA_VERSION,
    };
  }

  /** The hash of every file in the folder, and with `values` also what it holds. What was seen before and has not changed is not read again. */
  private async known(entries: ReadonlyMap<string, FolderEntry>, values = false): Promise<Map<string, Known>> {
    const known = new Map<string, Known>();
    for (const path of [...entries.keys()].sort()) known.set(path, { stamp: '', size: 0, hash: '' });
    known.delete(JOURNAL_FILE);
    await each([...known.keys()], async (path) => {
      const { stamp, size } = entries.get(path) as FolderEntry;
      const before = this.last?.all.get(path);
      if (before && before.stamp === stamp && before.size === size && (!values || before.value !== undefined)) {
        known.set(path, before);
        return;
      }
      const raw = await this.folder.read(path);
      const bytes = isMedia(path) ? pictureBytes(raw) : raw;
      const hash = isMedia(path) ? await mediaHash(bytes) : await hashOf(bytes);
      known.set(path, {
        stamp,
        size,
        hash,
        ...(values ? { value: contentOf(path, bytes) } : before?.hash === hash && before.value !== undefined ? { value: before.value } : {}),
      } as Known);
    });
    return known;
  }

  private async fingerprintOf(known: ReadonlyMap<string, Known>): Promise<string> {
    const text = [...known].sort(byPath).map(([path, k]) => `${path}\0${k.hash}\n`);
    return (await hashOf(encoder.encode(text.join('')))).slice(0, 32);
  }
}

interface Journal {
  format: 1;
  /** The new text of the files that change, with the hash of what was there (`null`: nothing). */
  files: Record<string, { was: string | null; text: string }>;
  remove: { path: string; was: string | null }[];
}

/** A journal that can be used: whole, and naming nothing but files of a project. */
function readJournal(bytes: Uint8Array): Journal | undefined {
  try {
    const j = JSON.parse(new TextDecoder().decode(bytes)) as Journal;
    const paths = [...Object.keys(j.files), ...j.remove.map((r) => r.path)];
    const was = [...Object.values(j.files), ...j.remove].every((f) => f.was === null || typeof f.was === 'string');
    const whole = j.format === 1 && was && paths.every(isStoredPath) && Object.values(j.files).every((f) => typeof f.text === 'string');
    return whole ? j : undefined;
  } catch {
    return undefined;
  }
}

/** The pictures and sounds of a project by their names: which stored file each one is. */
function namesOf(top: RObject): Record<string, string> {
  const { files } = top;
  if (files === undefined) return {};
  const bad = (what: string): CommandError => new CommandError('VALIDATION_FAILED', `"files" in ${PROJECT_FILE} ${what}`);
  if (!isRObject(files)) throw bad('has to say which stored file each picture and sound of the project is');
  const out: Record<string, string> = {};
  for (const [path, name] of Object.entries(files)) {
    if (!isMedia(path)) throw bad(`names ${JSON.stringify(path.slice(0, 140))}, which is not a picture or a sound that a project may have`);
    if (typeof name !== 'string' || !/^[0-9a-f]{32}$/.test(name)) throw bad(`does not say which stored file ${path} is`);
    out[path] = name;
  }
  return out;
}

/** Refuses what is too large before it is read into memory. */
function checkSizes(entries: ReadonlyMap<string, FolderEntry>): void {
  let media = 0;
  let parts = 0;
  let texts = 0;
  const tooLarge = (what: string, size: number, limit: number): CommandError =>
    new CommandError('LIMIT_EXCEEDED', `${what} ${size} bytes; the limit is ${limit}`);
  for (const [path, { size }] of entries) {
    const kind = fileKind(path);
    if (holdsBytes(kind)) {
      media += size;
      // An older browser storage has pictures as base64 text, which is a third longer.
      if (size > mediaOf(path).bytes * 1.4) throw tooLarge(`${path} is`, size, mediaOf(path).bytes);
    } else if (kind !== undefined) {
      texts += size;
      if (size > FILE_LIMITS.fileChars * 4) throw tooLarge(`${path} is`, size, FILE_LIMITS.fileChars);
    } else parts += size;
  }
  if (media > FILE_LIMITS.totalAssetBytes * 1.4) throw tooLarge('the pictures and sounds of the project are', media, FILE_LIMITS.totalAssetBytes);
  if (texts > FILE_LIMITS.totalFileChars * 4) throw tooLarge('the scripts, replays and tests of the project are', texts, FILE_LIMITS.totalFileChars);
  if (parts > DOCUMENT_LIMITS.projectBytes * 8) throw tooLarge('the scenes, dialogues and settings of the project are', parts, DOCUMENT_LIMITS.projectBytes);
}

/** What the bytes of a file are for a project: an object, a text, or the bytes themselves. */
function contentOf(path: string, bytes: Uint8Array): RObject | FileContent {
  if (isMedia(path)) return bytes;
  const text = decodeUtf8(bytes, path);
  if (!isObject(path)) return text;
  const dup = findDuplicateKey(text);
  if (dup) throw new CommandError('VALIDATION_FAILED', `${path} has the key "${dup.key}" twice (at character ${dup.offset}); remove one of them`);
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (e) {
    throw new CommandError('VALIDATION_FAILED', `${path} is not valid JSON: ${(e as Error).message}`);
  }
  const problem = scanJson(value, { depth: 40, nodes: 2_000_000, stringChars: 1_048_576 });
  if (problem) throw new CommandError('VALIDATION_FAILED', `${path} cannot be used: ${problem}`);
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new CommandError('VALIDATION_FAILED', `${path} must hold a JSON object`);
  return deepFreeze(value as JsonObject);
}
