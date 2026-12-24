/** The first screen: the projects in this browser, and a way to start a new one. */
import { useRef, useState } from 'preact/hooks';
import type { EditorApp } from './app-state.ts';
import { Confirm, useEscape, useModal } from './dialogs.tsx';
import { downloadProject } from './download.ts';
import { EXAMPLE_INFO, fetchExample, type Kind, named, TEMPLATES } from './examples.ts';
import { formatBytes, formatWhen, KIND_LABEL } from './format.ts';
import { IconDownload, IconPlus, IconTrash, IconUpload } from './icons.tsx';
import type { LibraryEntry } from './storage/backend.ts';
import { messageOf, toast } from './toasts.ts';
import type { InstallOffer, UpdateWatch } from './update.ts';
import { InstallButton, UpdateBar } from './update-bar.tsx';
import { useStore } from './use-store.ts';

export interface LibraryScreenProps {
  app: EditorApp;
  /** Why the browser's first-choice storage is not in use, if it is not. */
  storageNote: string | undefined;
  storageKind: string;
  /** Called once a project has been created or opened, with its library id. */
  onOpened(id: string): void;
  /** Whether a newer editor has taken over (the bar that says so), and the browser's offer to install the editor as an app (the button). */
  updates?: UpdateWatch | undefined;
  install?: InstallOffer | undefined;
}

export function LibraryScreen({ app, storageNote, storageKind, onOpened, updates, install }: LibraryScreenProps) {
  const state = useStore(app.state);
  const [creating, setCreating] = useState(false);
  const [deleting, setDeleting] = useState<LibraryEntry | undefined>(undefined);
  const now = Date.now();

  const open = async (id: string): Promise<void> => {
    if (await app.open(id)) onOpened(id);
  };
  const picker = useRef<HTMLInputElement>(null);
  const importFile = async (file: File): Promise<void> => {
    const done = await app.importZip(file);
    if (!done) return;
    onOpened(done.id);
    toast('info', `Imported ${done.name}: ${done.files} file${done.files === 1 ? '' : 's'}.`);
    for (const note of done.notes) toast('info', note, { ms: 9000 });
  };

  return (
    <div class="screen library">
      <header class="topbar">
        <img src="./icons/icon.svg" alt="" width="32" height="32" class="logo" />
        <h1>retro32 editor</h1>
        <span class="grow" />
        <input
          ref={picker}
          type="file"
          hidden
          accept=".zip,application/zip,application/x-zip-compressed"
          onChange={(e) => {
            const file = e.currentTarget.files?.[0];
            e.currentTarget.value = '';
            if (file) void importFile(file);
          }}
        />
        <InstallButton offer={install} />
        <button
          type="button"
          class="import"
          aria-label="Import a project from a ZIP file"
          onClick={() => picker.current?.click()}
          disabled={state.busy !== undefined}
        >
          <IconUpload /> <span class="label">Import ZIP</span>
        </button>
        <button type="button" class="primary" onClick={() => setCreating(true)} disabled={state.busy !== undefined}>
          <IconPlus /> New project
        </button>
      </header>
      <main class="content">
        <UpdateBar watch={updates} />
        {state.busy ? <output class="bar info">{state.busy}</output> : null}
        {state.error ? (
          <p class="bar error" role="alert">
            {state.error}{' '}
            <button type="button" class="link" onClick={() => app.clearError()}>
              Dismiss
            </button>
          </p>
        ) : null}
        {storageKind === 'memory' ? (
          <output class="bar warn">
            This browser does not let the editor keep files, so your projects are kept in memory and are lost when you close this page. Download them (ZIP)
            before you leave.
            {storageNote ? <span class="muted"> ({storageNote})</span> : null}
          </output>
        ) : storageKind === 'idb' ? (
          <output class="bar info">Projects are kept in this browser's IndexedDB, because its private file system is not available here.</output>
        ) : null}
        {state.loading ? (
          <p class="muted">Loading your projects…</p>
        ) : state.projects.length === 0 ? (
          <section class="empty">
            <h2>No projects yet</h2>
            <p>Start from a small finished game and change it, or from nothing. Everything stays in this browser.</p>
            <button type="button" class="primary" onClick={() => setCreating(true)}>
              <IconPlus /> New project
            </button>{' '}
            <button type="button" aria-label="Import a project from a ZIP file" onClick={() => picker.current?.click()}>
              <IconUpload /> Import ZIP
            </button>
          </section>
        ) : (
          <ul class="cards" aria-label="Your projects">
            {state.projects.map((p) => (
              <li key={p.id} class="card">
                <button type="button" class="card-open" onClick={() => void open(p.id)} disabled={state.busy !== undefined}>
                  <span class="card-title">{p.name}</span>
                  <span class="badge">{KIND_LABEL[p.kind]}</span>
                  <span class="muted">{p.bytes > 0 ? `${formatWhen(p.updatedAt, now)} · ${formatBytes(p.bytes)}` : 'not saved yet'}</span>
                </button>
                <button
                  type="button"
                  class="icon"
                  aria-label={`Download ${p.name} as a ZIP file`}
                  title="Download as a ZIP file"
                  onClick={() => void downloadProject(app, p.id)}
                  disabled={state.busy !== undefined}
                >
                  <IconDownload />
                </button>
                <button
                  type="button"
                  class="icon"
                  aria-label={`Delete ${p.name}`}
                  title="Delete"
                  onClick={() => setDeleting(p)}
                  disabled={state.busy !== undefined}
                >
                  <IconTrash />
                </button>
                {p.kept === undefined ? null : (
                  <button
                    type="button"
                    class="link kept"
                    aria-label={`Download ${p.name} as it was before it was converted`}
                    title="The project was made with an older version of the editor. Its files from then are kept."
                    onClick={() => void downloadProject(app, p.id, { before: true })}
                    disabled={state.busy !== undefined}
                  >
                    Download the files from before the conversion
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
        <p class="about">
          <a href="LICENSES.txt" target="_blank" rel="noopener">
            Licences of the programs in this editor
          </a>
        </p>
      </main>
      {creating ? (
        <NewProject
          onClose={() => setCreating(false)}
          onCreate={async (name, kind) => {
            setCreating(false);
            const id = (await app.create(name, kind)) ? app.state.get().current?.entry.id : undefined;
            if (id) onOpened(id);
          }}
          onCopy={async (exampleId, name) => {
            setCreating(false);
            try {
              const bundle = named(await fetchExample(exampleId), name);
              if (await app.createFromExample(bundle)) {
                const id = app.state.get().current?.entry.id;
                if (id) onOpened(id);
              }
            } catch (e) {
              toast('error', messageOf(e));
            }
          }}
        />
      ) : null}
      {deleting ? (
        <Confirm
          title={`Delete "${deleting.name}"?`}
          text="The project and all its files are removed from this browser. This cannot be undone."
          action="Delete"
          onCancel={() => setDeleting(undefined)}
          onConfirm={() => {
            const id = deleting.id;
            setDeleting(undefined);
            void app.remove(id);
          }}
        />
      ) : null}
    </div>
  );
}

interface NewProjectProps {
  onClose(): void;
  onCreate(name: string, kind: Kind): void;
  /** `name` is empty when the copy keeps the name of the game. */
  onCopy(exampleId: string, name: string): void;
}

/** Games to start from, each with a picture of it, and empty projects. */
function NewProject({ onClose, onCreate, onCopy }: NewProjectProps) {
  const [name, setName] = useState('');
  const dialog = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  // With a finger, a field that has the focus would open the keyboard over the games.
  useModal(dialog, matchMedia('(pointer: coarse)').matches ? dialog : input);
  useEscape(onClose);
  return (
    <div class="scrim">
      <div class="dialog gallery" ref={dialog} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="new-title">
        <h2 id="new-title">New project</h2>
        <label class="field">
          <span>Name</span>
          <input ref={input} type="text" value={name} placeholder="My game" maxLength={128} onInput={(e) => setName(e.currentTarget.value)} />
        </label>
        <h3>Start from a game</h3>
        <ul class="choices games">
          {EXAMPLE_INFO.map((e) => (
            <li key={e.id}>
              <button type="button" class="choice game" onClick={() => onCopy(e.id, name)}>
                <img src={`./gallery/${e.id}.png`} alt="" loading="lazy" width="512" height="384" />
                <strong>{e.title}</strong>
                <span class="badge">{e.genre}</span>
                <span class="muted">{e.blurb}</span>
                <span class="muted change">To change first: {e.steps.map((s) => s.title.charAt(0).toLowerCase() + s.title.slice(1)).join(', ')}.</span>
              </button>
            </li>
          ))}
        </ul>
        <h3>Or start empty</h3>
        <ul class="choices">
          {TEMPLATES.map((t) => (
            <li key={t.kind}>
              <button type="button" class="choice" onClick={() => onCreate(name, t.kind)}>
                <strong>{t.title}</strong>
                <span class="muted">{t.blurb}</span>
              </button>
            </li>
          ))}
        </ul>
        <div class="row end">
          <button type="button" onClick={onClose}>
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}
