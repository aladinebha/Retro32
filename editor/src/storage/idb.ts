/**
 * Projects in IndexedDB, the fallback where the origin private file system is missing or cannot be written.
 *
 *   database `retro32-editor`, version 1
 *     `projects`  one record per project: id, name, kind, updatedAt, bytes, kept
 *     `files`     one record per file, keyed by [project id, path], holding its bytes (an earlier version stored text), and one with the index
 *
 * A save is one transaction, so it is all or nothing across files.
 */
import { type Folder, type FolderEntry, isStoredPath, mayWrite } from '@retro32/commands/folder';
import { type LibraryEntry, newMark, type ProjectStorage, STORAGE_LABEL } from './backend.ts';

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

/** What is known about the files of a project without reading them, kept beside them. */
interface Index {
  mark: string;
  files: Record<string, FolderEntry>;
}

/** The place of the index among the files of a project: no project file has this name. */
const INDEX = '.index';

/** The picture for the start page, in the same way. */
const COVER = '.cover';

const bytesOf = (stored: unknown): Uint8Array => (typeof stored === 'string' ? new TextEncoder().encode(stored) : (stored as Uint8Array));

class IdbFolder implements Folder {
  readonly label = STORAGE_LABEL;
  readonly atomic = true;
  private readonly db: IDBDatabase;
  private readonly id: string;

  constructor(db: IDBDatabase, id: string) {
    this.db = db;
    this.id = id;
  }

  private files(mode: IDBTransactionMode): { tx: IDBTransaction; store: IDBObjectStore } {
    const tx = this.db.transaction('files', mode);
    return { tx, store: tx.objectStore('files') };
  }

  /** The index. A project that an earlier version of the editor has stored has none, so its files are looked at. */
  private async index(store: IDBObjectStore): Promise<Index> {
    const found = (await request(store.get([this.id, INDEX]))) as Index | undefined;
    if (found) return found;
    const files: Index['files'] = {};
    const range = IDBKeyRange.bound([this.id, ''], [this.id, '\uffff']);
    const keys = (await request(store.getAllKeys(range))) as [string, string][];
    const values = await request(store.getAll(range));
    for (const [i, [, path]] of keys.entries()) if (path !== COVER) files[path] = { size: bytesOf(values[i]).length, stamp: '' };
    return { mark: '', files };
  }

  async list(below = ''): Promise<ReadonlyMap<string, FolderEntry>> {
    const { files } = await this.index(this.files('readonly').store);
    const start = below === '' ? '' : `${below}/`;
    return new Map(
      Object.entries(files).flatMap(([path, entry]): [string, FolderEntry][] => {
        const rest = path.slice(start.length);
        return path.startsWith(start) && isStoredPath(rest) ? [[rest, entry]] : [];
      }),
    );
  }

  async read(path: string): Promise<Uint8Array> {
    const stored: unknown = await request(this.files('readonly').store.get([this.id, path]));
    if (stored === undefined) throw new Error(`the file ${path} is not there any more`);
    return bytesOf(stored);
  }

  async write(files: ReadonlyMap<string, Uint8Array>, remove: readonly string[]): Promise<void> {
    for (const path of files.keys()) if (!mayWrite(path)) throw new Error(`"${path}" is not a project file`);
    const { tx, store } = this.files('readwrite');
    const finished = done(tx);
    const index = await this.index(store);
    const mark = newMark();
    for (const [path, bytes] of files) {
      store.put(bytes, [this.id, path]);
      index.files[path] = { size: bytes.length, stamp: mark };
    }
    for (const path of remove) {
      store.delete([this.id, path]);
      delete index.files[path];
    }
    store.put({ mark, files: index.files } satisfies Index, [this.id, INDEX]);
    await finished;
  }

  async mark(): Promise<string | undefined> {
    const found = (await request(this.files('readonly').store.get([this.id, INDEX]))) as Index | undefined;
    return found?.mark;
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

  async cover(id: string): Promise<Blob | undefined> {
    const found: unknown = await request(this.db.transaction('files', 'readonly').objectStore('files').get([id, COVER]));
    return found instanceof Blob ? found : undefined;
  }

  async setCover(id: string, picture: Blob): Promise<void> {
    const tx = this.db.transaction(['projects', 'files'], 'readwrite');
    const finished = done(tx);
    if ((await request(tx.objectStore('projects').getKey(id))) !== undefined) tx.objectStore('files').put(picture, [id, COVER]);
    await finished;
  }

  folder(id: string): Folder {
    return new IdbFolder(this.db, id);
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
