/** The files of the projects in the library: the store that a project is opened from and saved to, and everything that it holds, for a ZIP file or a copy. */
import { type Folder, FolderStore, fileKind, JOURNAL_FILE, pictureBytes, type Schema } from '@retro32/commands';
import type { LibraryEntry } from './backend.ts';
import type { Library } from './library.ts';

async function filesIn(folder: Folder, below = ''): Promise<ReadonlyMap<string, Uint8Array>> {
  const out = new Map<string, Uint8Array>();
  for (const path of (await folder.list(below)).keys())
    if (path !== JOURNAL_FILE) {
      const bytes = await folder.read(below === '' ? path : `${below}/${path}`);
      out.set(path, fileKind(path) === 'picture' ? pictureBytes(bytes) : bytes);
    }
  return out;
}

/**
 * The store the command layer uses for a library entry. Every save updates the entry's name, kind, date and size. The project schema says in which order
 * the keys stand in the files.
 */
export function storeOf(library: Library, entry: LibraryEntry, now: () => number, schema?: Schema): FolderStore {
  return new FolderStore(library.storage.folder(entry.id), {
    ...(schema ? { schema } : {}),
    onSaved: ({ project, bytes, kept }) => {
      const { name, kind } = project;
      if (typeof name === 'string') entry.name = name;
      if (kind === '2d' || kind === '3d' || kind === 'hybrid') entry.kind = kind;
      entry.updatedAt = now();
      entry.bytes = bytes;
      if (kept !== undefined) entry.kept = kept;
      return library.storage.put({ ...entry });
    },
  });
}

/** The files of a project as they are stored now: what a ZIP file of it holds. Nothing when there are none yet. */
export async function stored(library: Library, id: string): Promise<ReadonlyMap<string, Uint8Array>> {
  const folder = library.storage.folder(id);
  // Opening it finishes a save that was cut off.
  if ((await folder.list()).has(JOURNAL_FILE)) await new FolderStore(folder).read();
  return filesIn(folder);
}

/** The files of a project as they were before it was converted from an older version. */
export async function storedBefore(library: Library, entry: LibraryEntry): Promise<ReadonlyMap<string, Uint8Array>> {
  return entry.kept === undefined ? new Map() : filesIn(library.storage.folder(entry.id), entry.kept);
}
