/**
 * Where a project's files are kept in the browser. A backend stores text files by project-relative path
 * (`project.json`, `scripts/player.ts`, `replays/win.json`, `tests/win.test.json`) and nothing else; the
 * rules about which paths a project may hold live in the command layer (`fileKind`), not here, and the
 * store above a backend refuses any other path before it gets here.
 *
 * Three backends exist. OPFS (the origin private file system) is the first choice, IndexedDB the
 * fallback, and memory is for tests and for a browser that offers neither: that one loses everything
 * when the page closes, and the editor says so.
 */

export type BackendKind = 'opfs' | 'idb' | 'memory';

export interface FileBackend {
  readonly kind: BackendKind;
  /** Every project file, or `undefined` when no project is stored here. A file that is not valid UTF-8 text is an error. */
  readAll(): Promise<Map<string, string> | undefined>;
  /**
   * Stores `files` (and keeps nothing else of what the caller names in `remove`). `project.json` is written last, so a
   * `project.json` that is present always finds the scripts it refers to.
   */
  commit(files: ReadonlyMap<string, string>, remove: readonly string[]): Promise<void>;
}

/** Everything the library keeps about a project besides its files. */
export interface LibraryEntry {
  id: string;
  name: string;
  kind: '2d' | '3d' | 'hybrid';
  /** Milliseconds since 1970 of the last save (or of creation). */
  updatedAt: number;
  /** UTF-8 bytes of the project's files at the last save. */
  bytes: number;
}

/** The place the library lives in: one per backend kind. */
export interface ProjectStorage {
  readonly kind: BackendKind;
  list(): Promise<LibraryEntry[]>;
  put(entry: LibraryEntry): Promise<void>;
  /** Removes the entry and every file of the project. */
  remove(id: string): Promise<void>;
  backend(id: string): FileBackend;
}

export const PROJECT_FILE = 'project.json';

/** A path in the order a backend writes them: everything but `project.json`, sorted, then `project.json`. */
export function writeOrder(files: ReadonlyMap<string, string>): [string, string][] {
  const rest = [...files.entries()].filter(([p]) => p !== PROJECT_FILE).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  const project = files.get(PROJECT_FILE);
  return project === undefined ? rest : [...rest, [PROJECT_FILE, project]];
}

/** Reads bytes as UTF-8 and refuses anything else: text that would come back changed when saved is not loaded. A byte order mark is kept. */
export function decodeUtf8(bytes: ArrayBuffer | Uint8Array, name: string): string {
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    throw new Error(`${name} is not valid UTF-8 text, so it cannot be read without changing it`);
  }
}

export class MemoryBackend implements FileBackend {
  readonly kind = 'memory';
  files: Map<string, string> | undefined;
  /** Test hook: when set, the next `commit` fails with this message before changing anything. */
  failNextCommit: string | undefined;

  async readAll(): Promise<Map<string, string> | undefined> {
    return this.files ? new Map(this.files) : undefined;
  }

  async commit(files: ReadonlyMap<string, string>, remove: readonly string[]): Promise<void> {
    if (this.failNextCommit !== undefined) {
      const message = this.failNextCommit;
      this.failNextCommit = undefined;
      throw new Error(message);
    }
    const next = new Map(this.files ?? []);
    for (const [path, text] of writeOrder(files)) next.set(path, text);
    for (const path of remove) next.delete(path);
    this.files = next;
  }
}

export class MemoryStorage implements ProjectStorage {
  readonly kind = 'memory';
  private entries = new Map<string, LibraryEntry>();
  private backends = new Map<string, MemoryBackend>();

  async list(): Promise<LibraryEntry[]> {
    return [...this.entries.values()].map((e) => ({ ...e }));
  }
  async put(entry: LibraryEntry): Promise<void> {
    this.entries.set(entry.id, { ...entry });
  }
  async remove(id: string): Promise<void> {
    this.entries.delete(id);
    this.backends.delete(id);
  }
  backend(id: string): MemoryBackend {
    let b = this.backends.get(id);
    if (!b) {
      b = new MemoryBackend();
      this.backends.set(id, b);
    }
    return b;
  }
}
