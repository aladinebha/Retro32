/**
 * The project folder on disk. This is the only place the command layer touches
 * the file system, and it is rooted at one folder the host was started with:
 *
 *   project.json                 the project
 *   scripts/**.ts                gameplay scripts
 *   replays/<name>.json          recorded replays
 *   tests/<name>.test.json       test files
 *
 * Paths are never taken from a caller: every path is built from a name that
 * `fileKind` accepted, and symbolic links are neither followed nor written
 * through, so nothing outside the folder is read or changed. Files are written
 * to a temporary file in the same folder and renamed, so a crash leaves the old
 * file or the new one, never half of one.
 */
import { createHash, randomBytes } from 'node:crypto';
import { type Dirent, existsSync } from 'node:fs';
import { lstat, mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { basename, join, sep } from 'node:path';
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
import { findDuplicateKey } from '../project-validate.ts';

const PROJECT_FILE = 'project.json';
const FOLDERS = ['scripts', 'replays', 'tests'] as const;

export class DiskStore implements ProjectStore {
  readonly label: string;
  private readonly root: string;
  private readonly schema: Schema | undefined;
  /** Files this store has read or written, so it removes only those and never a file it has not seen. */
  private known = new Set<string>();

  constructor(root: string, schema?: Schema) {
    this.root = root;
    this.label = `the project folder "${basename(root) || root}"`;
    this.schema = schema;
  }

  private abs(rel: string): string {
    if (rel !== PROJECT_FILE && fileKind(rel) === undefined) throw new CommandError('INTERNAL', `"${rel}" is not a project file`);
    return join(this.root, ...rel.split('/'));
  }

  /** Refuses a path that is, or goes through, a symbolic link. */
  private async plain(path: string): Promise<boolean> {
    try {
      return !(await lstat(path)).isSymbolicLink();
    } catch {
      return true;
    }
  }

  private async list(rel: string, depth: number): Promise<string[]> {
    const dir = join(this.root, ...rel.split('/'));
    if (!(await this.plain(dir))) return [];
    let entries: Dirent[];
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return [];
    }
    const out: string[] = [];
    for (const e of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      const path = `${rel}/${e.name}`;
      if (e.isSymbolicLink()) continue;
      if (e.isDirectory()) {
        if (depth < 6) out.push(...(await this.list(path, depth + 1)));
      } else if (e.isFile() && fileKind(path) !== undefined) out.push(path);
    }
    return out;
  }

  private async scan(): Promise<{ files: Map<string, string>; project: string } | undefined> {
    if (!(await this.plain(this.root))) throw new CommandError('INVALID_STATE', `${this.label} is a symbolic link, which is not followed`);
    const projectPath = join(this.root, PROJECT_FILE);
    if (!existsSync(projectPath)) return undefined;
    if (!(await this.plain(projectPath))) throw new CommandError('INVALID_STATE', `${PROJECT_FILE} is a symbolic link, which is not followed`);
    const info = await lstat(projectPath);
    if (info.size > DOCUMENT_LIMITS.projectChars * 4) throw new CommandError('LIMIT_EXCEEDED', `${PROJECT_FILE} is larger than the limit`);
    const project = await readFile(projectPath, 'utf8');
    const files = new Map<string, string>();
    let total = 0;
    for (const folder of FOLDERS) {
      for (const rel of await this.list(folder, 0)) {
        const text = await readFile(this.abs(rel), 'utf8');
        total += text.length;
        if (text.length > DOCUMENT_LIMITS.fileChars)
          throw new CommandError('LIMIT_EXCEEDED', `${rel} is ${text.length} characters; the limit is ${DOCUMENT_LIMITS.fileChars}`);
        if (files.size >= DOCUMENT_LIMITS.files || total > DOCUMENT_LIMITS.totalFileChars)
          throw new CommandError('LIMIT_EXCEEDED', 'the project folder holds more files than a project may have');
        files.set(rel, text);
      }
    }
    return { files, project };
  }

  private fingerprintOf(project: string, files: ReadonlyMap<string, string>): string {
    const h = createHash('sha256');
    h.update(project);
    for (const path of [...files.keys()].sort())
      h.update(
        `\0${path}\0${createHash('sha256')
          .update(files.get(path) as string)
          .digest('hex')}`,
      );
    return h.digest('hex').slice(0, 32);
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
    return { project: project as JsonObject, files: found.files, fingerprint: this.fingerprintOf(found.project, found.files) };
  }

  async fingerprint(): Promise<string | undefined> {
    const found = await this.scan();
    return found ? this.fingerprintOf(found.project, found.files) : undefined;
  }

  removals(files: ReadonlySet<string>): string[] {
    return [...this.known].filter((p) => !files.has(p)).sort();
  }

  async write(project: RObject, files: ReadonlyMap<string, string>): Promise<{ fingerprint: string; bytes: number; files: number; removed: number }> {
    if (!(await this.plain(this.root))) throw new CommandError('INVALID_STATE', `${this.label} is a symbolic link, which is not followed`);
    await mkdir(this.root, { recursive: true });
    const text = formatProject(project, this.schema);
    const outputs: [string, string][] = [[PROJECT_FILE, text], ...[...files.entries()].sort(([a], [b]) => a.localeCompare(b))];
    let bytes = 0;
    for (const [rel, content] of outputs) {
      const target = this.abs(rel);
      let dir = this.root;
      for (const part of rel.split('/').slice(0, -1)) {
        dir = join(dir, part);
        if (!(await this.plain(dir))) throw new CommandError('INVALID_STATE', `"${part}" in ${this.label} is a symbolic link, which is not followed`);
        await mkdir(dir, { recursive: true });
      }
      if (!(await this.plain(target))) throw new CommandError('INVALID_STATE', `${rel} is a symbolic link, which is not written through`);
      const temp = `${target}.tmp-${randomBytes(4).toString('hex')}`;
      await writeFile(temp, content, { encoding: 'utf8', flag: 'wx' });
      await rename(temp, target);
      bytes += Buffer.byteLength(content);
    }
    let removed = 0;
    for (const rel of this.removals(new Set(files.keys()))) {
      const target = this.abs(rel);
      if (target.startsWith(this.root + sep) && (await this.plain(target))) {
        await rm(target, { force: true });
        removed++;
      }
    }
    this.known = new Set(files.keys());
    const fp = this.fingerprintOf(text, files);
    return { fingerprint: fp, bytes, files: outputs.length, removed };
  }
}
