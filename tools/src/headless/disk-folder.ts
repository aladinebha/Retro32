/**
 * The project folder on disk. This is the only place the command layer touches the file system, and it is rooted at one folder the host was
 * started with. What is in it is told by `folder-store.ts`.
 *
 * Paths are never taken from a caller: every path is one that `mayWrite` accepted, and symbolic links are neither followed nor written through,
 * so nothing outside the folder is read or changed. A write puts every file under a temporary name into its own folder first, and only when all
 * of them are there does it rename them into place, in the order it was given. A disk that fills up leaves the old files, and a file is never
 * there in half.
 */
import { randomBytes } from 'node:crypto';
import type { BigIntStats, Dirent } from 'node:fs';
import { lstat, mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { CommandError, type Folder, type FolderEntry, isKeptFolder, isStoredPath, mayWrite, STORED_FOLDERS } from '@retro32/commands';

/** Folders inside `scripts` and `assets` go no deeper than this. */
const DEEPEST = 6;

export class DiskFolder implements Folder {
  readonly label: string;
  readonly atomic = false;
  private readonly root: string;

  constructor(root: string) {
    this.root = root;
    this.label = `the project folder "${basename(root) || root}"`;
  }

  private abs(path: string): string {
    if (!mayWrite(path)) throw new CommandError('INTERNAL', `"${path}" is not a project file`);
    return join(this.root, ...path.split('/'));
  }

  private async stat(path: string): Promise<BigIntStats | undefined> {
    try {
      return await lstat(path, { bigint: true });
    } catch {
      return undefined;
    }
  }

  /** Whether a path is no symbolic link. One that is not there is fine. */
  private async plain(path: string): Promise<boolean> {
    return !(await this.stat(path))?.isSymbolicLink();
  }

  private async follow(path: string, what: string): Promise<void> {
    if (!(await this.plain(path))) throw new CommandError('INVALID_STATE', `${what} is a symbolic link, which is not followed`);
  }

  /** Puts a file in the place of another one. On Windows a program that looks at the old one for a moment is in the way, so it is tried again. */
  private async replace(from: string, to: string): Promise<void> {
    for (let attempt = 1; ; attempt++) {
      try {
        await rename(from, to);
        return;
      } catch (e) {
        if (attempt >= 8 || !['EPERM', 'EACCES', 'EBUSY'].includes((e as NodeJS.ErrnoException).code ?? '')) throw e;
        await new Promise((done) => setTimeout(done, 25 * attempt));
      }
    }
  }

  async list(below = ''): Promise<ReadonlyMap<string, FolderEntry>> {
    if (below !== '' && !isKeptFolder(below)) throw new CommandError('INTERNAL', `"${below}" is not a folder of a project`);
    await this.follow(this.root, this.label);
    const start = join(this.root, below);
    const out = new Map<string, FolderEntry>();
    if (!(await this.plain(start))) return out;
    const walk = async (rel: string, depth: number): Promise<void> => {
      let entries: Dirent[];
      try {
        entries = await readdir(join(start, ...rel.split('/')), { withFileTypes: true });
      } catch {
        return;
      }
      for (const e of entries) {
        const path = rel === '' ? e.name : `${rel}/${e.name}`;
        if (e.isSymbolicLink()) {
          if (path === 'project.json') throw new CommandError('INVALID_STATE', `${path} is a symbolic link, which is not followed`);
          continue;
        }
        if (e.isDirectory()) {
          if (depth < DEEPEST && (depth > 0 || STORED_FOLDERS.includes(e.name))) await walk(path, depth + 1);
        } else if (e.isFile() && isStoredPath(path)) {
          const s = await this.stat(join(start, ...path.split('/')));
          if (s) out.set(path, { size: Number(s.size), stamp: `${s.mtimeNs}-${s.ino}` });
        }
      }
    };
    await walk('', 0);
    return out;
  }

  async read(path: string): Promise<Uint8Array> {
    const full = this.abs(path);
    await this.follow(full, path);
    return new Uint8Array(await readFile(full));
  }

  async write(files: ReadonlyMap<string, Uint8Array>, remove: readonly string[]): Promise<void> {
    await this.follow(this.root, this.label);
    await mkdir(this.root, { recursive: true });
    const staged: { temp: string; target: string }[] = [];
    try {
      for (const [path, bytes] of files) {
        const target = this.abs(path);
        let dir = this.root;
        for (const part of path.split('/').slice(0, -1)) {
          dir = join(dir, part);
          if (!(await this.plain(dir))) throw new CommandError('INVALID_STATE', `"${part}" in ${this.label} is a symbolic link, which is not followed`);
          await mkdir(dir, { recursive: true });
        }
        if (!(await this.plain(target))) throw new CommandError('INVALID_STATE', `${path} is a symbolic link, which is not written through`);
        const temp = `${target}.tmp-${randomBytes(4).toString('hex')}`;
        staged.push({ temp, target });
        await writeFile(temp, bytes, { flag: 'wx' });
      }
    } catch (e) {
      // Nothing has been replaced yet: take the temporary files away and leave the folder as it was.
      await Promise.all(staged.map((f) => rm(f.temp, { force: true }).catch(() => undefined)));
      throw e;
    }
    for (const [i, f] of staged.entries()) {
      try {
        await this.replace(f.temp, f.target);
      } catch (e) {
        await Promise.all(staged.slice(i).map((g) => rm(g.temp, { force: true }).catch(() => undefined)));
        throw e;
      }
    }
    for (const path of remove) {
      const target = this.abs(path);
      if (!(await this.plain(target))) continue;
      await rm(target, { force: true });
    }
  }
}
