/**
 * The project library: the list of projects in this browser, and what creating, opening, saving, renaming and
 * deleting one means for storage. It is not part of the command layer: commands work on the one project that
 * is open, and "which project" is the host's decision, as it is for the command line (a folder).
 */
import { type Folder, FolderStore, fileKind, JOURNAL_FILE, pictureBytes, type Schema } from '@retro32/commands';
import { type LibraryEntry, MemoryStorage, type ProjectStorage } from './backend.ts';
import { openIdb } from './idb.ts';
import { openOpfs } from './opfs.ts';

export interface OpenedStorage {
  storage: ProjectStorage;
  /** Why the first choice was not used, when it was not. */
  note: string | undefined;
}

/** Picks storage: OPFS, then IndexedDB, then memory (which is lost with the page). */
export async function openStorage(): Promise<OpenedStorage> {
  const reasons: string[] = [];
  try {
    return { storage: await openOpfs(), note: undefined };
  } catch (e) {
    reasons.push(`OPFS: ${e instanceof Error ? e.message : String(e)}`);
  }
  try {
    return { storage: await openIdb(), note: `${reasons.join('; ')}; using IndexedDB` };
  } catch (e) {
    reasons.push(`IndexedDB: ${e instanceof Error ? e.message : String(e)}`);
  }
  return { storage: new MemoryStorage(), note: `${reasons.join('; ')}; projects are kept in memory and are lost when this page closes` };
}

function newId(): string {
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(5));
  return `p-${[...bytes].map((b) => b.toString(16).padStart(2, '0')).join('')}`;
}

async function filesIn(folder: Folder, below = ''): Promise<ReadonlyMap<string, Uint8Array>> {
  const out = new Map<string, Uint8Array>();
  for (const path of (await folder.list(below)).keys())
    if (path !== JOURNAL_FILE) {
      const bytes = await folder.read(below === '' ? path : `${below}/${path}`);
      out.set(path, fileKind(path) === 'picture' ? pictureBytes(bytes) : bytes);
    }
  return out;
}

export class Library {
  readonly storage: ProjectStorage;
  private readonly schema: Schema | undefined;

  constructor(storage: ProjectStorage, schema?: Schema) {
    this.storage = storage;
    this.schema = schema;
  }

  /** Newest first. */
  async list(): Promise<LibraryEntry[]> {
    return (await this.storage.list()).sort((a, b) => b.updatedAt - a.updatedAt || a.name.localeCompare(b.name));
  }

  /** Reserves an id and a library entry for a project that does not have files yet. */
  async allocate(name: string, kind: LibraryEntry['kind'], now: number): Promise<LibraryEntry> {
    const taken = new Set((await this.storage.list()).map((e) => e.id));
    let id = newId();
    while (taken.has(id)) id = newId();
    const entry: LibraryEntry = { id, name, kind, updatedAt: now, bytes: 0 };
    await this.storage.put(entry);
    return entry;
  }

  /**
   * Puts the files of a project as they are into the folder of an entry (an imported ZIP file), and records their size and date, so that the
   * library lists a stored project as stored and not as "not saved yet".
   */
  async install(entry: LibraryEntry, files: ReadonlyMap<string, Uint8Array>, now: number): Promise<void> {
    await this.storage.folder(entry.id).write(files, []);
    entry.bytes = [...files.values()].reduce((n, b) => n + b.length, 0);
    entry.updatedAt = now;
    await this.storage.put({ ...entry });
  }

  /** The store the command layer uses for this library entry. Every save updates the entry's name, kind, date and size. */
  store(entry: LibraryEntry, now: () => number): FolderStore {
    return new FolderStore(this.storage.folder(entry.id), {
      ...(this.schema ? { schema: this.schema } : {}),
      onSaved: ({ project, bytes, kept }) => {
        const { name, kind } = project;
        if (typeof name === 'string') entry.name = name;
        if (kind === '2d' || kind === '3d' || kind === 'hybrid') entry.kind = kind;
        entry.updatedAt = now();
        entry.bytes = bytes;
        if (kept !== undefined) entry.kept = kept;
        return this.storage.put({ ...entry });
      },
    });
  }

  /** The files of a project as they are stored now: what a ZIP file of it holds. Nothing when there are none yet. */
  async stored(id: string): Promise<ReadonlyMap<string, Uint8Array>> {
    const folder = this.storage.folder(id);
    // Opening it finishes a save that was cut off.
    if ((await folder.list()).has(JOURNAL_FILE)) await new FolderStore(folder).read();
    return filesIn(folder);
  }

  /** The files of a project as they were before it was converted from an older version. */
  async storedBefore(entry: LibraryEntry): Promise<ReadonlyMap<string, Uint8Array>> {
    return entry.kept === undefined ? new Map() : filesIn(this.storage.folder(entry.id), entry.kept);
  }

  remove(id: string): Promise<void> {
    return this.storage.remove(id);
  }
}
