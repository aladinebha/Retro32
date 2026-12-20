/**
 * Projects in IndexedDB, the fallback where the origin private file system is missing or cannot be written.
 *
 *   database `retro32-editor`, version 1
 *     `projects`  one record per project: id, name, kind, updatedAt, bytes
 *     `files`     one record per file, keyed by [project id, path], holding the text
 *
 * A save is one transaction, so it is all or nothing across files.
 */
import type { FileBackend, LibraryEntry, ProjectStorage } from './backend.ts';
import { PROJECT_FILE, writeOrder } from './backend.ts';

const DB_NAME = 'retro32-editor';

function request<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((ok, fail) => {
    r.onsuccess = () => ok(r.result);
    r.onerror = () => fail(r.error ?? new Error('IndexedDB request failed'));
  });
}

function done(tx: IDBTransaction): Promise<void> {
  return new Promise((ok, fail) => {
    tx.oncomplete = () => ok();
    tx.onerror = () => fail(tx.error ?? new Error('IndexedDB transaction failed'));
    tx.onabort = () => fail(tx.error ?? new Error('IndexedDB transaction was aborted'));
  });
}

class IdbBackend implements FileBackend {
  readonly kind = 'idb';
  private readonly db: IDBDatabase;
  private readonly id: string;

  constructor(db: IDBDatabase, id: string) {
    this.db = db;
    this.id = id;
  }

  async readAll(): Promise<Map<string, string> | undefined> {
    const tx = this.db.transaction('files', 'readonly');
    const store = tx.objectStore('files');
    const range = IDBKeyRange.bound([this.id, ''], [this.id, '\uffff']);
    const keys = (await request(store.getAllKeys(range))) as [string, string][];
    const values = (await request(store.getAll(range))) as string[];
    const out = new Map<string, string>();
    for (const [i, k] of keys.entries()) out.set(k[1], values[i] as string);
    return out.has(PROJECT_FILE) ? out : undefined;
  }

  async commit(files: ReadonlyMap<string, string>, remove: readonly string[]): Promise<void> {
    const tx = this.db.transaction('files', 'readwrite');
    const store = tx.objectStore('files');
    for (const [path, text] of writeOrder(files)) store.put(text, [this.id, path]);
    for (const path of remove) store.delete([this.id, path]);
    await done(tx);
  }
}

export class IdbStorage implements ProjectStorage {
  readonly kind = 'idb';
  private readonly db: IDBDatabase;

  constructor(db: IDBDatabase) {
    this.db = db;
  }

  async list(): Promise<LibraryEntry[]> {
    const tx = this.db.transaction('projects', 'readonly');
    return (await request(tx.objectStore('projects').getAll())) as LibraryEntry[];
  }

  async put(entry: LibraryEntry): Promise<void> {
    const tx = this.db.transaction('projects', 'readwrite');
    tx.objectStore('projects').put({ ...entry });
    await done(tx);
  }

  async remove(id: string): Promise<void> {
    const tx = this.db.transaction(['projects', 'files'], 'readwrite');
    tx.objectStore('projects').delete(id);
    tx.objectStore('files').delete(IDBKeyRange.bound([id, ''], [id, '\uffff']));
    await done(tx);
  }

  backend(id: string): FileBackend {
    return new IdbBackend(this.db, id);
  }
}

export async function openIdb(): Promise<IdbStorage> {
  if (typeof indexedDB === 'undefined') throw new Error('this browser has no IndexedDB');
  const open = indexedDB.open(DB_NAME, 1);
  open.onupgradeneeded = () => {
    const db = open.result;
    if (!db.objectStoreNames.contains('projects')) db.createObjectStore('projects', { keyPath: 'id' });
    if (!db.objectStoreNames.contains('files')) db.createObjectStore('files');
  };
  return new IdbStorage(await request(open));
}
