/**
 * The project library: the list of projects in this browser, and what creating, opening, saving, renaming and
 * deleting one means for storage. It is not part of the command layer: commands work on the one project that
 * is open, and "which project" is the host's decision, as it is for the command line (a folder).
 */
import type { RObject, Schema } from '@retro32/commands';
import { type FileBackend, type LibraryEntry, MemoryStorage, type ProjectStorage } from './backend.ts';
import { BrowserStore } from './browser-store.ts';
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
   * Writes the files of a project that did not come from a save (a copied sample, an imported ZIP file) and records their size and date,
   * so that the library lists a stored project as stored and not as "not saved yet".
   */
  async install(entry: LibraryEntry, files: ReadonlyMap<string, string>, now: number): Promise<void> {
    await this.storage.backend(entry.id).commit(files, []);
    let bytes = 0;
    for (const text of files.values()) bytes += new TextEncoder().encode(text).length;
    entry.bytes = bytes;
    entry.updatedAt = now;
    await this.storage.put({ ...entry });
  }

  backend(id: string): FileBackend {
    return this.storage.backend(id);
  }

  /** The store the command layer uses for this library entry. Every save updates the entry's name, kind, date and size. */
  store(entry: LibraryEntry, now: () => number): BrowserStore {
    return new BrowserStore(this.storage.backend(entry.id), {
      ...(this.schema ? { schema: this.schema } : {}),
      onSaved: ({ project, bytes }: { project: RObject; bytes: number }) => {
        const name = typeof project.name === 'string' ? project.name : entry.name;
        const kind = project.kind === '2d' || project.kind === '3d' || project.kind === 'hybrid' ? project.kind : entry.kind;
        entry.name = name;
        entry.kind = kind;
        entry.updatedAt = now();
        entry.bytes = bytes;
        return this.storage.put({ ...entry });
      },
    });
  }

  remove(id: string): Promise<void> {
    return this.storage.remove(id);
  }
}
