/**
 * Where projects are kept in the browser: one folder for each (`Folder` in the command layer, which `FolderStore` makes a project of), and a list
 * of them for the library.
 *
 * Three kinds exist. OPFS (the origin private file system) is the first choice, IndexedDB the second, and memory the last: it is lost
 * when the page closes, and the editor says so.
 */
import { type Folder, MemoryFolder } from '@retro32/commands/folder';

export type StorageKind = 'opfs' | 'idb' | 'memory';

/** What to call the storage in messages. */
export const STORAGE_LABEL = "this browser's storage";

/** Everything the library keeps about a project besides its files. */
export interface LibraryEntry {
  id: string;
  name: string;
  kind: '2d' | '3d' | 'hybrid';
  /** Milliseconds since 1970 of the last save (or of creation). */
  updatedAt: number;
  /** Bytes of the project's files at the last save. */
  bytes: number;
  /** The folder with the project's files as they were before they were converted from an older version, when there is one. */
  kept?: string;
}

/** The place the library lives in: one per kind. */
export interface ProjectStorage {
  readonly kind: StorageKind;
  list(): Promise<LibraryEntry[]>;
  put(entry: LibraryEntry): Promise<void>;
  /** Removes the entry and every file of the project. */
  remove(id: string): Promise<void>;
  folder(id: string): Folder;
  /** The picture of the project for the start page. It is no file of the project: nothing in the project's folder changes with it. */
  cover(id: string): Promise<Blob | undefined>;
  /** Keeps a picture for a project that is there, and does nothing for one that is not. */
  setCover(id: string, picture: Blob): Promise<void>;
}

/** What another tab would have to do to change this: a new mark for every write. */
export const newMark = (): string => globalThis.crypto.randomUUID();

export class MemoryStorage implements ProjectStorage {
  readonly kind = 'memory';
  private entries = new Map<string, LibraryEntry>();
  private folders = new Map<string, MemoryFolder>();
  private covers = new Map<string, Blob>();

  async list(): Promise<LibraryEntry[]> {
    return [...this.entries.values()].map((e) => ({ ...e }));
  }
  async put(entry: LibraryEntry): Promise<void> {
    this.entries.set(entry.id, { ...entry });
  }
  async remove(id: string): Promise<void> {
    this.entries.delete(id);
    this.folders.delete(id);
    this.covers.delete(id);
  }
  async cover(id: string): Promise<Blob | undefined> {
    return this.covers.get(id);
  }
  async setCover(id: string, picture: Blob): Promise<void> {
    if (this.entries.has(id)) this.covers.set(id, picture);
  }
  folder(id: string): MemoryFolder {
    let b = this.folders.get(id);
    if (!b) {
      b = new MemoryFolder(new Map(), { label: STORAGE_LABEL });
      this.folders.set(id, b);
    }
    return b;
  }
}
