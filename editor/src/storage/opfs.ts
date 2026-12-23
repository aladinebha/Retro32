/**
 * Projects in the origin private file system (OPFS), the first choice for storage:
 *
 *   retro32-editor/projects/<id>/project.json, scripts/..., assets/..., replays/..., tests/...   the project
 *   retro32-editor/projects/<id>/meta.json                                                        what the library shows
 *
 * Each file is written through `createWritable`, which writes to a swap file and replaces the real one only when the
 * stream is closed, so a file is never half written. Across files a crash can leave some new and some old; the project
 * file goes last, so it never names a script that is not there yet. A picture is written as the text the project holds (base64), like every other file.
 */
import { PROJECT_FOLDERS } from '@retro32/commands';
import { decodeUtf8, type FileBackend, type LibraryEntry, PROJECT_FILE, type ProjectStorage, writeOrder } from './backend.ts';

const ROOT = 'retro32-editor';
/** A project file path (see `fileKind`) has at most 7 parts. */
const MAX_DEPTH = 6;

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

async function writeText(dir: FileSystemDirectoryHandle, name: string, text: string): Promise<void> {
  const handle = await fileIn(dir, name, true);
  if (!handle) throw new Error(`could not create ${name}`);
  const stream = await handle.createWritable();
  try {
    await stream.write(text);
    await stream.close();
  } catch (e) {
    await stream.abort().catch(() => undefined);
    throw e;
  }
}

async function readText(dir: FileSystemDirectoryHandle, name: string, label: string): Promise<string | undefined> {
  const handle = await fileIn(dir, name, false);
  if (!handle) return undefined;
  return decodeUtf8(await (await handle.getFile()).arrayBuffer(), label);
}

export class OpfsBackend implements FileBackend {
  readonly kind = 'opfs';
  /** The project's folder; with `create` false it is `undefined` when there is none (reading must not make one: a project that was removed would come back empty). */
  private readonly dir: (create: boolean) => Promise<FileSystemDirectoryHandle | undefined>;

  constructor(dir: (create: boolean) => Promise<FileSystemDirectoryHandle | undefined>) {
    this.dir = dir;
  }

  private async walk(dir: FileSystemDirectoryHandle, prefix: string, depth: number, out: Map<string, string>): Promise<void> {
    for await (const [name, handle] of dir.entries()) {
      const path = `${prefix}${name}`;
      if (handle.kind === 'directory') {
        if (depth < MAX_DEPTH) await this.walk(handle as FileSystemDirectoryHandle, `${path}/`, depth + 1, out);
      } else if (/\.(ts|json|png)$/.test(name)) {
        out.set(path, decodeUtf8(await (await (handle as FileSystemFileHandle).getFile()).arrayBuffer(), path));
      }
    }
  }

  async readAll(): Promise<Map<string, string> | undefined> {
    const dir = await this.dir(false);
    if (!dir) return undefined;
    const project = await readText(dir, PROJECT_FILE, PROJECT_FILE);
    if (project === undefined) return undefined;
    const out = new Map<string, string>([[PROJECT_FILE, project]]);
    for (const folder of PROJECT_FOLDERS) {
      const sub = await child(dir, folder, false);
      if (sub) await this.walk(sub, `${folder}/`, 1, out);
    }
    return out;
  }

  async commit(files: ReadonlyMap<string, string>, remove: readonly string[]): Promise<void> {
    const root = (await this.dir(true)) as FileSystemDirectoryHandle;
    for (const [path, text] of writeOrder(files)) {
      const parts = path.split('/');
      let dir = root;
      for (const part of parts.slice(0, -1)) dir = (await child(dir, part, true)) as FileSystemDirectoryHandle;
      await writeText(dir, parts.at(-1) as string, text);
    }
    for (const path of remove) {
      const parts = path.split('/');
      let dir: FileSystemDirectoryHandle | undefined = root;
      for (const part of parts.slice(0, -1)) dir = dir ? await child(dir, part, false) : undefined;
      if (!dir) continue;
      try {
        await dir.removeEntry(parts.at(-1) as string);
      } catch (e) {
        if (!(e instanceof DOMException && e.name === 'NotFoundError')) throw e;
      }
    }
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
        const text = await readText(handle as FileSystemDirectoryHandle, 'meta.json', 'meta.json');
        const meta = text === undefined ? undefined : (JSON.parse(text) as Partial<LibraryEntry>);
        if (meta && typeof meta.name === 'string' && (meta.kind === '2d' || meta.kind === '3d' || meta.kind === 'hybrid'))
          out.push({ id, name: meta.name, kind: meta.kind, updatedAt: Number(meta.updatedAt) || 0, bytes: Number(meta.bytes) || 0 });
      } catch {
        // a project whose entry cannot be read is not listed; its files are untouched
      }
    }
    return out;
  }

  async put(entry: LibraryEntry): Promise<void> {
    const projects = await this.projects(true);
    const dir = await child(projects as FileSystemDirectoryHandle, entry.id, true);
    await writeText(
      dir as FileSystemDirectoryHandle,
      'meta.json',
      JSON.stringify({ name: entry.name, kind: entry.kind, updatedAt: entry.updatedAt, bytes: entry.bytes }),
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

  backend(id: string): FileBackend {
    return new OpfsBackend(async (create) => {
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
  await writeText(app, 'probe', 'ok');
  if ((await readText(app, 'probe', 'probe')) !== 'ok') throw new Error('the private file system did not return what was written');
  await app.removeEntry('probe');
  return new OpfsStorage(root);
}
