/**
 * The command layer's `ProjectStore` over a file backend: what `project.open` reads and `project.save` writes in the
 * editor. It mirrors the disk store of the command line (`tools/src/headless/disk-store.ts`): the same canonical text
 * for `project.json`, the same fingerprint of what was read, the same rule that a save removes only files this store
 * has seen, and the same limits on sizes.
 */
import {
  CommandError,
  DOCUMENT_LIMITS,
  fileKind,
  formatProject,
  type JsonObject,
  type ProjectStore,
  type RObject,
  type Schema,
  type StoredProject,
  scanJson,
} from '@retro32/commands';
import { findDuplicateKey } from '@retro32/protocol/project-validate';
import { type FileBackend, PROJECT_FILE } from './backend.ts';

export interface SavedInfo {
  project: RObject;
  bytes: number;
}

export interface BrowserStoreOptions {
  /** Says what the store is in messages: "this browser's storage". */
  label?: string;
  /** The project file's key order (the canonical writer follows it). */
  schema?: Schema;
  /**
   * Called after every save with the project as written. The library uses it to update the project's name and date. A save is not
   * finished until what this returns is, so that a list read right after a save shows the project as it was saved. An error is warned
   * about and does not undo the save: the files are written, and only what the library shows is out of date.
   */
  onSaved?: (info: SavedInfo) => void | Promise<void>;
}

async function sha256Hex(text: string): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export class BrowserStore implements ProjectStore {
  readonly label: string;
  private readonly backend: FileBackend;
  private readonly schema: Schema | undefined;
  private readonly onSaved: ((info: SavedInfo) => void | Promise<void>) | undefined;
  /** Files this store has read or written, so a save removes only those and never one it has not seen. */
  private known = new Set<string>();

  constructor(backend: FileBackend, options: BrowserStoreOptions = {}) {
    this.backend = backend;
    this.label = options.label ?? "this browser's storage";
    this.schema = options.schema;
    this.onSaved = options.onSaved;
  }

  /** The stored files, checked against the limits, or `undefined` if nothing is stored. */
  private async scan(): Promise<{ files: Map<string, string>; project: string } | undefined> {
    const all = await this.backend.readAll();
    const project = all?.get(PROJECT_FILE);
    if (!all || project === undefined) return undefined;
    if (project.length > DOCUMENT_LIMITS.projectBytes * 2) throw new CommandError('LIMIT_EXCEEDED', `${PROJECT_FILE} is larger than the limit`);
    const files = new Map<string, string>();
    let total = 0;
    for (const [rel, text] of [...all].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
      if (rel === PROJECT_FILE) continue;
      // a path a project may not hold is not part of the project: it is left alone, as the disk store leaves other files in a folder
      if (fileKind(rel) === undefined) continue;
      total += text.length;
      if (text.length > DOCUMENT_LIMITS.fileChars)
        throw new CommandError('LIMIT_EXCEEDED', `${rel} is ${text.length} characters; the limit is ${DOCUMENT_LIMITS.fileChars}`);
      if (files.size >= DOCUMENT_LIMITS.files || total > DOCUMENT_LIMITS.totalFileChars)
        throw new CommandError('LIMIT_EXCEEDED', 'the stored project holds more files than a project may have');
      files.set(rel, text);
    }
    return { files, project };
  }

  private async fingerprintOf(project: string, files: ReadonlyMap<string, string>): Promise<string> {
    let data = project;
    for (const path of [...files.keys()].sort()) data += `\0${path}\0${await sha256Hex(files.get(path) as string)}`;
    return (await sha256Hex(data)).slice(0, 32);
  }

  async read(): Promise<StoredProject | undefined> {
    const found = await this.scan();
    if (!found) return undefined;
    const dup = findDuplicateKey(found.project);
    if (dup) throw new CommandError('VALIDATION_FAILED', `${PROJECT_FILE} has the key "${dup.key}" twice (at character ${dup.offset}); remove one of them`);
    let project: unknown;
    try {
      project = JSON.parse(found.project);
    } catch (e) {
      throw new CommandError('VALIDATION_FAILED', `${PROJECT_FILE} is not valid JSON: ${(e as Error).message}`);
    }
    const problem = scanJson(project, { depth: 40, nodes: 2_000_000, stringChars: 1_048_576 });
    if (problem) throw new CommandError('VALIDATION_FAILED', `${PROJECT_FILE} cannot be used: ${problem}`);
    if (typeof project !== 'object' || project === null || Array.isArray(project))
      throw new CommandError('VALIDATION_FAILED', `${PROJECT_FILE} must hold a JSON object`);
    this.known = new Set(found.files.keys());
    return { project: project as JsonObject, files: found.files, fingerprint: await this.fingerprintOf(found.project, found.files) };
  }

  async previous(): Promise<{ project: RObject; files: ReadonlyMap<string, string> } | undefined> {
    let found: Awaited<ReturnType<BrowserStore['scan']>>;
    try {
      found = await this.scan();
    } catch {
      return undefined;
    }
    if (!found) return undefined;
    try {
      const project: unknown = JSON.parse(found.project);
      if (typeof project !== 'object' || project === null || Array.isArray(project)) return undefined;
      return { project: project as RObject, files: found.files };
    } catch {
      return undefined;
    }
  }

  async fingerprint(): Promise<string | undefined> {
    const found = await this.scan();
    return found ? this.fingerprintOf(found.project, found.files) : undefined;
  }

  removals(files: ReadonlySet<string>): string[] {
    return [...this.known].filter((p) => !files.has(p)).sort();
  }

  async write(project: RObject, files: ReadonlyMap<string, string>): Promise<{ fingerprint: string; bytes: number; files: number; removed: number }> {
    for (const rel of files.keys()) if (fileKind(rel) === undefined) throw new CommandError('INTERNAL', `"${rel}" is not a project file`);
    const text = formatProject(project, this.schema);
    const outputs = new Map<string, string>(files);
    outputs.set(PROJECT_FILE, text);
    const remove = this.removals(new Set(files.keys()));
    try {
      await this.backend.commit(outputs, remove);
    } catch (e) {
      // The browser's own sentence often ends with a full stop already.
      const why = (e instanceof Error ? e.message : String(e)).replace(/[.\s]+$/, '');
      throw new CommandError(
        'INTERNAL',
        `the project could not be written to ${this.label}: ${why}. The files that were there are unchanged or, if the storage was interrupted, may be partly new.`,
      );
    }
    this.known = new Set(files.keys());
    let bytes = 0;
    for (const t of outputs.values()) bytes += new TextEncoder().encode(t).length;
    try {
      await this.onSaved?.({ project, bytes });
    } catch (e) {
      console.warn('the project is saved, but the library could not be told:', e);
    }
    return { fingerprint: await this.fingerprintOf(text, files), bytes, files: outputs.size, removed: remove.length };
  }
}
