/**
 * A place that holds the files of one project: a folder on a disk, the storage of a browser, a ZIP file that is being made or read. It knows
 * names and bytes and nothing about projects; `FolderStore` makes a project of them.
 */
import { isPartPath, PART_FOLDERS, PROJECT_FILE } from '@retro32/project/layout';
import { fileKind, PROJECT_FOLDERS } from './files.ts';

/** What tells that a file has changed without reading it. */
export interface FolderEntry {
  readonly size: number;
  readonly stamp: string;
}

export interface Folder {
  /** What to call the place in messages. */
  readonly label: string;
  /** Whether everything that one `write` is given happens or nothing of it, also when the power goes. */
  readonly atomic: boolean;
  /** The files that are there and that a project may have (`isStoredPath`); with `below`, those in that folder, named from there. */
  list(below?: string): Promise<ReadonlyMap<string, FolderEntry>>;
  read(path: string): Promise<Uint8Array>;
  /** Writes these files in this order, none of them ever half, and then removes the others. Removing what is not there is no error. */
  write(files: ReadonlyMap<string, Uint8Array>, remove: readonly string[]): Promise<void>;
  /** A mark that every write changes, for places that only this program writes to. Left out, the files themselves are looked at. */
  mark?(): Promise<string | undefined>;
}

/** Where a save is written down before it is made, when it changes several files. */
export const JOURNAL_FILE = 'saving.json';

/** Whether a store keeps something under this path. */
export const isStoredPath = (path: string): boolean => path === PROJECT_FILE || path === JOURNAL_FILE || isPartPath(path) || fileKind(path) !== undefined;

/** The folders in which a store keeps something. */
export const STORED_FOLDERS: readonly string[] = [...PART_FOLDERS, ...PROJECT_FOLDERS];

const KEPT = /^before-version-[0-9]{1,4}(-[0-9]{1,2})?$/;

/** Splits off the folder that holds a project as it was before it was converted. */
export function keptPath(path: string): { kept: string | undefined; rest: string } {
  const slash = path.indexOf('/');
  const first = path.slice(0, Math.max(0, slash));
  return KEPT.test(first) ? { kept: first, rest: path.slice(slash + 1) } : { kept: undefined, rest: path };
}

/** The name of such a folder: the first one that is free. */
export const keptFolder = (version: number, n: number): string => `before-version-${version}${n > 1 ? `-${n}` : ''}`;
export const isKeptFolder = (name: string): boolean => KEPT.test(name);

/** Whether a store may write to this path. */
export const mayWrite = (path: string): boolean => isStoredPath(keptPath(path).rest);

/** A folder in memory: for a ZIP file, for tests, and for a browser that has nowhere to store. */
export class MemoryFolder implements Folder {
  readonly label: string;
  readonly atomic: boolean;
  files: Map<string, Uint8Array>;
  /** Paths that were written and removed so far, in this order. */
  readonly log: string[] = [];
  /** For tests: called before each file is written or removed; what it throws ends the write there. */
  before: ((path: string) => void) | undefined;
  private stamps = new Map<string, string>();
  private count = 0;

  constructor(files: ReadonlyMap<string, Uint8Array> = new Map(), options: { label?: string; atomic?: boolean } = {}) {
    this.files = new Map(files);
    this.label = options.label ?? 'memory';
    this.atomic = options.atomic ?? true;
  }

  async list(below = ''): Promise<ReadonlyMap<string, FolderEntry>> {
    const out = new Map<string, FolderEntry>();
    const start = below === '' ? '' : `${below}/`;
    for (const [path, bytes] of this.files) {
      const rest = path.slice(start.length);
      if (path.startsWith(start) && isStoredPath(rest)) out.set(rest, { size: bytes.length, stamp: this.stamps.get(path) ?? '' });
    }
    return out;
  }

  async read(path: string): Promise<Uint8Array> {
    const bytes = this.files.get(path);
    if (!bytes) throw new Error(`there is no file ${path}`);
    return bytes;
  }

  async write(files: ReadonlyMap<string, Uint8Array>, remove: readonly string[]): Promise<void> {
    const old = this.atomic ? new Map(this.files) : undefined;
    try {
      for (const [path, bytes] of files) {
        if (!mayWrite(path)) throw new Error(`"${path}" is not a project file`);
        this.before?.(path);
        this.files.set(path, bytes);
        this.stamps.set(path, String(++this.count));
        this.log.push(path);
      }
      for (const path of remove) {
        this.before?.(path);
        this.files.delete(path);
        this.log.push(`-${path}`);
      }
    } catch (e) {
      if (old) this.files = old;
      throw e;
    }
  }
}
