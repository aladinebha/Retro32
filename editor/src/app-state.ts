/**
 * What the editor as a whole is doing: which projects the library holds, which one is open, and what is going on
 * (opening, creating, a problem to show). Everything about a project's contents goes through the project's
 * `EditorHost`; this file is only about choosing, creating, opening, closing and deleting projects.
 */

import type { FolderStore } from '@retro32/commands';
import { PROJECT_FILE } from '@retro32/project/layout';
import { dropDrafts } from './drafts.ts';
import type { ExampleBundle, Kind } from './examples.ts';
import { forgetOrigin, originOf, rememberOrigin } from './first-steps.ts';
import { projectIdFor } from './format.ts';
import type { EditorHost, HostOptions } from './host.ts';
import { forgetWhere } from './places/place-keep.ts';
import type { LibraryEntry } from './storage/backend.ts';
import type { Library } from './storage/library.ts';
import { Store } from './store.ts';

export interface Session {
  entry: LibraryEntry;
  host: EditorHost;
  /** Problems the project had when it was opened (it opens anyway; the first change has to fix them). */
  issues: readonly string[];
  /** The version of the project format that it had, when it was an older one and has been converted. */
  convertedFrom?: number;
}

/** What an import made. */
export interface ImportedProject {
  id: string;
  name: string;
  files: number;
  /** What was done to the ZIP file to read it, for the person to hear. */
  notes: string[];
}

export interface AppState {
  /** The library is being read. */
  loading: boolean;
  projects: readonly LibraryEntry[];
  current: Session | undefined;
  /** A sentence about what is happening now ("Opening Coin Run…"), while it takes a moment. */
  busy: string | undefined;
  /** The last thing that went wrong, in a sentence. */
  error: string | undefined;
}

export interface AppDeps {
  library: Library;
  /** Makes the command host for a library entry; `EditorHost`'s options except where the project lives. */
  makeHost(entry: LibraryEntry): EditorHost | Promise<EditorHost>;
  /** Where the project of an entry is read from and written to. */
  makeStore(entry: LibraryEntry): FolderStore | Promise<FolderStore>;
  now(): number;
}

// Neither is needed to show the list of projects.
const projectFiles = () => import('./storage/project-files.ts');
const zips = () => import('./project-zip.ts');

const message = (e: unknown): string => (e instanceof Error ? e.message : String(e));

export class EditorApp {
  readonly state = new Store<AppState>({ loading: true, projects: [], current: undefined, busy: undefined, error: undefined });
  private readonly deps: AppDeps;
  /** Operations run one at a time: opening a project while another is being created would leave two hosts behind. */
  private queue: Promise<unknown> = Promise.resolve();

  constructor(deps: AppDeps) {
    this.deps = deps;
  }

  private patch(change: Partial<AppState>): void {
    this.state.set({ ...this.state.get(), ...change });
  }

  private exclusive<T>(busy: string, work: () => Promise<T>): Promise<T | undefined> {
    const run = this.queue.then(async () => {
      this.patch({ busy, error: undefined });
      try {
        return await work();
      } catch (e) {
        this.patch({ error: message(e) });
        return undefined;
      } finally {
        this.patch({ busy: undefined });
      }
    });
    this.queue = run.catch(() => undefined);
    return run;
  }

  async refresh(): Promise<void> {
    try {
      this.patch({ projects: await this.deps.library.list(), loading: false });
    } catch (e) {
      this.patch({ loading: false, error: `The project list could not be read: ${message(e)}` });
    }
  }

  clearError(): void {
    this.patch({ error: undefined });
  }

  /** Makes a project from a template, saves it, and opens it. */
  create(name: string, kind: Kind): Promise<boolean> {
    const title = name.trim() || 'My game';
    return this.exclusive(`Creating ${title}…`, async () => {
      await this.closeCurrent();
      const entry = await this.deps.library.allocate(title, kind, this.deps.now());
      let host: EditorHost | undefined;
      try {
        host = await this.deps.makeHost(entry);
        await host.call('project.create', { id: projectIdFor(title), name: title.slice(0, 128), kind });
        // The first save writes the files (nothing is in the way, so nothing needs approving).
        await host.save();
      } catch (e) {
        host?.dispose();
        await this.deps.library.remove(entry.id).catch(() => undefined);
        throw e;
      }
      this.patch({ current: { entry, host, issues: [] } });
      await this.refresh();
      return true;
    }).then((ok) => ok === true);
  }

  /** Copies a sample project into the library and opens the copy. */
  createFromExample(bundle: ExampleBundle): Promise<boolean> {
    return this.exclusive(`Copying ${bundle.name}…`, async () => {
      await this.closeCurrent();
      const entry = await this.deps.library.allocate(bundle.name, bundle.kind, this.deps.now());
      try {
        await (await this.deps.makeStore(entry)).write(bundle.project, bundle.files);
        rememberOrigin(entry.id, bundle.id);
        await this.openEntry(entry);
      } catch (e) {
        await this.deps.library.remove(entry.id).catch(() => undefined);
        forgetOrigin(entry.id);
        throw e;
      }
      await this.refresh();
      return true;
    }).then((ok) => ok === true);
  }

  /**
   * Makes a project of a ZIP file and opens it. The file is read and checked before anything else happens (an open project stays open if
   * the file is refused as a ZIP file or as a project); a file whose project does not open, or opens with problems, leaves nothing in the
   * library. On failure the answer is `undefined` and `state.error` says why.
   */
  importZip(file: { name: string; size: number; arrayBuffer(): Promise<ArrayBuffer> }): Promise<ImportedProject | undefined> {
    return this.exclusive(`Reading ${file.name.slice(0, 60)}…`, async () => {
      const { baseName, tooBigToRead, unzipProject } = await zips();
      const big = tooBigToRead(file.name, file.size);
      if (big !== undefined) throw new Error(big);
      const bundle = await unzipProject(new Uint8Array(await file.arrayBuffer()), baseName(file.name));
      await this.closeCurrent();
      const entry = await this.deps.library.allocate(bundle.name, bundle.kind, this.deps.now());
      try {
        await this.deps.library.install(entry, bundle.files, this.deps.now());
        await this.openEntry(entry);
        // A project from outside is held to more than one from this library: opening one with problems is for repairing what was made
        // here, and a file the person did not make is not brought in to be repaired.
        const issues = this.state.get().current?.issues ?? [];
        if (issues.length > 0)
          throw new Error(
            `The project in this ZIP file has ${issues.length} problem${issues.length === 1 ? '' : 's'}, so it was not imported. First: ${issues[0]}`,
          );
      } catch (e) {
        const open = this.state.get().current;
        if (open?.entry.id === entry.id) {
          open.host.dispose();
          this.patch({ current: undefined });
        }
        await this.deps.library.remove(entry.id).catch(() => undefined);
        throw e;
      }
      await this.refresh();
      return { id: entry.id, name: bundle.name, files: bundle.files.size, notes: bundle.notes };
    });
  }

  /**
   * The ZIP file of a project, as it is saved: an open project is saved first, so that what is downloaded is what the editor shows (a
   * save that the person does not approve is no download). On failure the answer is `undefined` and `state.error` says why.
   */
  exportZip(id: string): Promise<{ fileName: string; bytes: Uint8Array } | undefined> {
    return this.exclusive('Preparing the ZIP file…', async () => {
      const current = this.state.get().current;
      if (current?.entry.id === id) await current.host.save();
      const entry = (await this.deps.library.list()).find((e) => e.id === id);
      if (!entry) throw new Error('That project is not in this browser any more (it may have been deleted in another tab).');
      const files = await (await projectFiles()).stored(this.deps.library, id);
      if (!files.has(PROJECT_FILE)) throw new Error(`${entry.name} has no saved files yet, so there is nothing to download. Open it, and it is saved.`);
      const { zipFileName, zipProject } = await zips();
      return { fileName: zipFileName(entry.name), bytes: await zipProject(files, new Date(entry.updatedAt)) };
    });
  }

  /** The ZIP file of a project as it was before it was converted from an older version. */
  exportZipBefore(id: string): Promise<{ fileName: string; bytes: Uint8Array } | undefined> {
    return this.exclusive('Preparing the ZIP file…', async () => {
      const entry = (await this.deps.library.list()).find((e) => e.id === id);
      const files = entry ? await (await projectFiles()).storedBefore(this.deps.library, entry) : new Map<string, Uint8Array>();
      if (!entry || files.size === 0) throw new Error('There is no copy from before the conversion of that project.');
      const { zipFileName, zipProject } = await zips();
      return { fileName: zipFileName(`${entry.name} before the conversion`), bytes: await zipProject(files, new Date(entry.updatedAt)) };
    });
  }

  /** Opens a project of the library. Returns false (and says why in `state.error`) if it could not. */
  open(id: string): Promise<boolean> {
    return this.exclusive('Opening…', async () => {
      const entry = (await this.deps.library.list()).find((e) => e.id === id);
      if (!entry) throw new Error('That project is not in this browser any more (it may have been deleted in another tab).');
      if (this.state.get().current?.entry.id === id) return true;
      await this.closeCurrent();
      await this.openEntry(entry);
      return true;
    }).then((ok) => ok === true);
  }

  private async openEntry(entry: LibraryEntry): Promise<void> {
    const host = await this.deps.makeHost(entry);
    try {
      const opened = await host.call('project.open', {});
      const issues = Array.isArray(opened.issues) ? opened.issues.filter((i): i is string => typeof i === 'string') : [];
      const { convertedFrom } = opened;
      this.patch({ current: { entry, host, issues, ...(typeof convertedFrom === 'number' ? { convertedFrom } : {}) } });
    } catch (e) {
      host.dispose();
      throw e;
    }
  }

  /**
   * Saves and closes the open project. Returns false (the project stays open, and `state.error` says why) if it could not be saved.
   * The library appears in one step, with the list as it is now and nothing busy: showing it first and filling it in a moment later
   * left a screen with a list that was out of date and a New project button that did nothing for as long as the list took to read.
   */
  close(): Promise<boolean> {
    return this.exclusive('Saving…', async () => {
      const current = this.state.get().current;
      if (current) {
        await current.host.save();
        current.host.dispose();
      }
      try {
        const projects = await this.deps.library.list();
        this.patch({ current: undefined, projects, loading: false, busy: undefined });
      } catch (e) {
        this.patch({ current: undefined, busy: undefined, loading: false, error: `The project list could not be read: ${message(e)}` });
      }
      return true;
    }).then((ok) => ok === true);
  }

  /** Saves what changed, then lets the host go. A save that fails (or that the person does not approve) keeps the project open. */
  private async closeCurrent(): Promise<void> {
    const current = this.state.get().current;
    if (!current) return;
    await current.host.save();
    current.host.dispose();
    this.patch({ current: undefined });
  }

  /** Gives a project of the library another name. The one that is open is renamed in its own screen, where it can be undone. */
  rename(id: string, name: string): Promise<boolean> {
    const title = name.trim().slice(0, 128);
    return this.exclusive('Renaming…', async () => {
      const entry = await this.entryOf(id);
      if (title === '' || title === entry.name) return true;
      await this.putName(entry, title);
      await this.refresh();
      return true;
    }).then((ok) => ok === true);
  }

  /** Makes a second project with the same files, with a name of its own. */
  copy(id: string): Promise<boolean> {
    return this.exclusive('Copying…', async () => {
      const from = await this.entryOf(id);
      const names = new Set((await this.deps.library.list()).map((e) => e.name));
      const base = from.name.slice(0, 116);
      let name = `${base} copy`;
      for (let n = 2; names.has(name); n++) name = `${base} copy ${n}`;
      const files = await (await projectFiles()).stored(this.deps.library, id);
      if (!files.has(PROJECT_FILE)) throw new Error(`${from.name} has no saved files yet, so there is nothing to copy. Open it, and it is saved.`);
      const entry = await this.deps.library.allocate(from.name, from.kind, this.deps.now());
      try {
        await this.deps.library.install(entry, files, this.deps.now());
        await this.putName(entry, name);
      } catch (e) {
        await this.deps.library.remove(entry.id).catch(() => undefined);
        throw e;
      }
      const cover = await this.cover(id);
      if (cover) await this.deps.library.storage.setCover(entry.id, cover).catch(() => undefined);
      const origin = originOf(id);
      if (origin !== undefined) rememberOrigin(entry.id, origin);
      await this.refresh();
      return true;
    }).then((ok) => ok === true);
  }

  private async entryOf(id: string): Promise<LibraryEntry> {
    const entry = (await this.deps.library.list()).find((e) => e.id === id);
    if (!entry) throw new Error('That project is not in this browser any more (it may have been deleted in another tab).');
    return entry;
  }

  /** The name is in the project's own files, so it is changed the way everything in them is. */
  private async putName(entry: LibraryEntry, name: string): Promise<void> {
    const host = await this.deps.makeHost(entry);
    try {
      const opened = await host.call('project.open', {});
      if (opened.convertedFrom !== undefined)
        throw new Error(
          `${entry.name} was made with an older version of the editor. Open it once, so that it is brought up to date, and then rename or copy it.`,
        );
      await host.call('project.update', { name });
      await host.save();
    } finally {
      host.dispose();
    }
  }

  // -- the pictures of the start page

  /** Goes up when a picture was kept, so that a start page that is up already shows it. */
  readonly covers = new Store(0);

  async keepCover(id: string, picture: Promise<Blob | null>): Promise<void> {
    try {
      const made = await picture;
      if (!made) return;
      await this.deps.library.storage.setCover(id, made);
      this.covers.set(this.covers.get() + 1);
    } catch {
      // The project has the picture that it had before, or none.
    }
  }

  cover(id: string): Promise<Blob | undefined> {
    return this.deps.library.storage.cover(id).catch(() => undefined);
  }

  /** Deletes a project and its files. The caller asks the person first. */
  remove(id: string): Promise<boolean> {
    return this.exclusive('Deleting…', async () => {
      if (this.state.get().current?.entry.id === id) {
        const current = this.state.get().current;
        current?.host.dispose();
        this.patch({ current: undefined });
      }
      await this.deps.library.remove(id);
      dropDrafts(id);
      forgetOrigin(id);
      forgetWhere(id);
      await this.refresh();
      return true;
    }).then((ok) => ok === true);
  }
}

/** The options the browser's page gives every host (the library adds where the project lives). */
export type PageHostOptions = Omit<HostOptions, 'store'>;
