/**
 * Where projects are kept in the browser: one folder for each (`Folder` in the command layer, which `FolderStore` makes a project of), and a list
 * of them for the library.
 *
 * Three kinds exist. OPFS (the origin private file system) is the first choice, IndexedDB the second, and memory the last: it is lost
 * when the page closes, and the editor says so.
 */
import { type Folder, MemoryFolder } from '@retro32/commands';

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
}

/** What another tab would have to do to change this: a new mark for every write. */
export const newMark = (): string => globalThis.crypto.randomUUID();

export class MemoryStorage implements ProjectStorage {
  readonly kind = 'memory';
  private entries = new Map<string, LibraryEntry>();
  private folders = new Map<string, MemoryFolder>();

  async list(): Promise<LibraryEntry[]> {
    return [...this.entries.values()].map((e) => ({ ...e }));
  }
  async put(entry: LibraryEntry): Promise<void> {
    this.entries.set(entry.id, { ...entry });
  }
  async remove(id: string): Promise<void> {
    this.entries.delete(id);
    this.folders.delete(id);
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
