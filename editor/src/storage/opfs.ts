/**
 * Projects in the origin private file system (OPFS), the first choice for storage:
 *
 *   retro32-editor/projects/<id>/meta.json     what the library shows
 *   retro32-editor/projects/<id>/mark          a mark that every write changes
 *   retro32-editor/projects/<id>/cover         its picture for the start page
 *   retro32-editor/projects/<id>/...           the files of the project, as in a folder on a disk
 *
 * Each file is written through `createWritable`, which writes to a swap file and replaces the real one only when the
 * stream is closed, so a file is never half written. A save that is cut off between files is finished by `FolderStore`.
 */
import { type Folder, type FolderEntry, isKeptFolder, isStoredPath, mayWrite, STORED_FOLDERS } from '@retro32/commands/folder';
import { PROJECT_FILE } from '@retro32/project/layout';
import { type LibraryEntry, newMark, type ProjectStorage, STORAGE_LABEL } from './backend.ts';

const ROOT = 'retro32-editor';
/** A project file path (see `fileKind`) has at most 7 parts. */
const MAX_DEPTH = 6;
const MARK_FILE = 'mark';
const COVER_FILE = 'cover';

async function child(dir: FileSystemDirectoryHandle, name: string, create: boolean): Promise<FileSystemDirectoryHandle | undefined> {
  try {
    return await dir.getDirectoryHandle(name, { create });
  } catch (e) {
    if (!create && e instanceof DOMException && (e.name === 'NotFoundError' || e.name === 'TypeMismatchError')) return undefined;
    throw e;
  }
}

async function fileIn(dir: FileSystemDirectoryHandle, name: string, create: boolean): Promise<FileSystemFileHandle | undefined> {
  try {
    return await dir.getFileHandle(name, { create });
  } catch (e) {
    if (!create && e instanceof DOMException && (e.name === 'NotFoundError' || e.name === 'TypeMismatchError')) return undefined;
    throw e;
  }
}

async function writeFile(dir: FileSystemDirectoryHandle, name: string, content: string | Uint8Array | Blob): Promise<void> {
  const handle = await fileIn(dir, name, true);
  if (!handle) throw new Error(`could not create ${name}`);
  const stream = await handle.createWritable();
  try {
    await stream.write(content as string | Uint8Array<ArrayBuffer> | Blob);
    await stream.close();
  } catch (e) {
    await stream.abort().catch(() => undefined);
    throw e;
  }
}

async function readText(dir: FileSystemDirectoryHandle, name: string): Promise<string | undefined> {
  const handle = await fileIn(dir, name, false);
  return handle && (await handle.getFile()).text();
}

export class OpfsFolder implements Folder {
  readonly label = STORAGE_LABEL;
  readonly atomic = false;
  /** The project's folder; with `create` false it is `undefined` when there is none (reading must not make one: a project that was removed would come back empty). */
  private readonly dir: (create: boolean) => Promise<FileSystemDirectoryHandle | undefined>;

  constructor(dir: (create: boolean) => Promise<FileSystemDirectoryHandle | undefined>) {
    this.dir = dir;
  }

  /** The folder that a path is in, and the name in it. */
  private async place(path: string, create: boolean): Promise<{ dir: FileSystemDirectoryHandle | undefined; name: string }> {
    const parts = path.split('/');
    let dir = await this.dir(create);
    for (const part of parts.slice(0, -1)) dir = dir && (await child(dir, part, create));
    return { dir, name: parts.at(-1) as string };
  }

  async list(below = ''): Promise<ReadonlyMap<string, FolderEntry>> {
    const out = new Map<string, FolderEntry>();
    const top = await this.dir(false);
    const start = top && below !== '' ? await child(top, below, false) : top;
    const walk = async (dir: FileSystemDirectoryHandle, prefix: string, depth: number): Promise<void> => {
      for await (const [name, handle] of dir.entries()) {
        const path = `${prefix}${name}`;
        if (handle.kind === 'directory') {
          if (depth < MAX_DEPTH && (depth > 0 || STORED_FOLDERS.includes(name))) await walk(handle as FileSystemDirectoryHandle, `${path}/`, depth + 1);
        } else if (isStoredPath(path)) {
          const file = await (handle as FileSystemFileHandle).getFile();
          out.set(path, { size: file.size, stamp: String(file.lastModified) });
        }
      }
    };
    if (start) await walk(start, '', 0);
    return out;
  }

  async read(path: string): Promise<Uint8Array> {
    const { dir, name } = await this.place(path, false);
    const handle = dir && (await fileIn(dir, name, false));
    if (!handle) throw new Error(`the file ${path} is not there any more`);
    return new Uint8Array(await (await handle.getFile()).arrayBuffer());
  }

  async write(files: ReadonlyMap<string, Uint8Array>, remove: readonly string[]): Promise<void> {
    const top = (await this.dir(true)) as FileSystemDirectoryHandle;
    // Before and after: whoever looks in between, or finds what was cut off, sees that something has changed.
    await writeFile(top, MARK_FILE, newMark());
    for (const [path, bytes] of files) {
      if (!mayWrite(path)) throw new Error(`"${path}" is not a project file`);
      const { dir, name } = await this.place(path, true);
      await writeFile(dir as FileSystemDirectoryHandle, name, bytes);
    }
    for (const path of remove) {
      const { dir, name } = await this.place(path, false);
      try {
        await dir?.removeEntry(name);
      } catch (e) {
        if (!(e instanceof DOMException && e.name === 'NotFoundError')) throw e;
      }
    }
    await writeFile(top, MARK_FILE, newMark());
  }

  async mark(): Promise<string | undefined> {
    const dir = await this.dir(false);
    const mark = dir && (await readText(dir, MARK_FILE));
    // An earlier version of the editor, still open in another tab, does not know the mark. It writes `project.json`.
    const main = mark === undefined || !dir ? undefined : await (await fileIn(dir, PROJECT_FILE, false))?.getFile();
    return main ? `${mark} ${main.size} ${main.lastModified}` : mark;
  }
}

export class OpfsStorage implements ProjectStorage {
  readonly kind = 'opfs';
  private readonly root: FileSystemDirectoryHandle;

  constructor(root: FileSystemDirectoryHandle) {
    this.root = root;
  }

  private async projects(create: boolean): Promise<FileSystemDirectoryHandle | undefined> {
    const app = await child(this.root, ROOT, create);
    return app ? child(app, 'projects', create) : undefined;
  }

  async list(): Promise<LibraryEntry[]> {
    const projects = await this.projects(false);
    if (!projects) return [];
    const out: LibraryEntry[] = [];
    for await (const [id, handle] of projects.entries()) {
      if (handle.kind !== 'directory') continue;
      try {
        const text = await readText(handle as FileSystemDirectoryHandle, 'meta.json');
        const meta = text === undefined ? undefined : (JSON.parse(text) as Partial<LibraryEntry>);
        if (meta && typeof meta.name === 'string' && (meta.kind === '2d' || meta.kind === '3d' || meta.kind === 'hybrid'))
          out.push({
            id,
            name: meta.name,
            kind: meta.kind,
            updatedAt: Number(meta.updatedAt) || 0,
            bytes: Number(meta.bytes) || 0,
            ...(typeof meta.kept === 'string' && isKeptFolder(meta.kept) ? { kept: meta.kept } : {}),
          });
      } catch {
        // a project whose entry cannot be read is not listed; its files are untouched
      }
    }
    return out;
  }

  async put(entry: LibraryEntry): Promise<void> {
    const projects = await this.projects(true);
    const dir = await child(projects as FileSystemDirectoryHandle, entry.id, true);
    await writeFile(
      dir as FileSystemDirectoryHandle,
      'meta.json',
      JSON.stringify({ name: entry.name, kind: entry.kind, updatedAt: entry.updatedAt, bytes: entry.bytes, kept: entry.kept }),
    );
  }

  async remove(id: string): Promise<void> {
    const projects = await this.projects(false);
    if (!projects) return;
    try {
      await projects.removeEntry(id, { recursive: true });
    } catch (e) {
      if (!(e instanceof DOMException && e.name === 'NotFoundError')) throw e;
    }
  }

  private async own(id: string): Promise<FileSystemDirectoryHandle | undefined> {
    const projects = await this.projects(false);
    return projects && child(projects, id, false);
  }

  async cover(id: string): Promise<Blob | undefined> {
    const dir = await this.own(id);
    const handle = dir && (await fileIn(dir, COVER_FILE, false));
    return handle?.getFile();
  }

  async setCover(id: string, picture: Blob): Promise<void> {
    const dir = await this.own(id);
    if (dir && (await fileIn(dir, 'meta.json', false))) await writeFile(dir, COVER_FILE, picture);
  }

  folder(id: string): Folder {
    return new OpfsFolder(async (create) => {
      const projects = await this.projects(create);
      return projects ? child(projects, id, create) : undefined;
    });
  }
}

/** Opens OPFS and checks that it can be written; throws with the reason when it cannot. */
export async function openOpfs(): Promise<OpfsStorage> {
  if (typeof navigator === 'undefined' || !navigator.storage || typeof navigator.storage.getDirectory !== 'function')
    throw new Error('this browser has no origin private file system');
  if (typeof FileSystemFileHandle === 'undefined' || typeof FileSystemFileHandle.prototype.createWritable !== 'function')
    throw new Error('this browser cannot write files in its private file system with createWritable');
  const root = await navigator.storage.getDirectory();
  const app = await root.getDirectoryHandle(ROOT, { create: true });
  await writeFile(app, 'probe', 'ok');
  if ((await readText(app, 'probe')) !== 'ok') throw new Error('the private file system did not return what was written');
  await app.removeEntry('probe');
  return new OpfsStorage(root);
}
