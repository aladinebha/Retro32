/** The first screen: the projects in this browser, and a way to start a new one. */
import { useEffect, useRef, useState } from 'preact/hooks';
import type { EditorApp } from './app-state.ts';
import { EXAMPLE_INFO, fetchExample, type Kind, TEMPLATES } from './examples.ts';
import { formatBytes, formatWhen, KIND_LABEL } from './format.ts';
import { IconPlus, IconTrash } from './icons.tsx';
import type { LibraryEntry } from './storage/backend.ts';
import { messageOf, toast } from './toasts.ts';
import { useStore } from './use-store.ts';

export interface LibraryScreenProps {
  app: EditorApp;
  /** Why the browser's first-choice storage is not in use, if it is not. */
  storageNote: string | undefined;
  storageKind: string;
  /** Called once a project has been created or opened, with its library id. */
  onOpened(id: string): void;
}

export function LibraryScreen({ app, storageNote, storageKind, onOpened }: LibraryScreenProps) {
  const state = useStore(app.state);
  const [creating, setCreating] = useState(false);
  const [deleting, setDeleting] = useState<LibraryEntry | undefined>(undefined);
  const now = Date.now();

  const open = async (id: string): Promise<void> => {
    if (await app.open(id)) onOpened(id);
  };

  return (
    <div class="screen library">
      <header class="topbar">
        <img src="./icons/icon.svg" alt="" width="32" height="32" class="logo" />
        <h1>retro32 editor</h1>
        <span class="grow" />
        <button type="button" class="primary" onClick={() => setCreating(true)} disabled={state.busy !== undefined}>
          <IconPlus /> New project
        </button>
      </header>
      <main class="content">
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
            <p>Make a small game from a template, or copy one of the sample games and change it. Everything stays in this browser.</p>
            <button type="button" class="primary" onClick={() => setCreating(true)}>
              <IconPlus /> New project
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
                  aria-label={`Delete ${p.name}`}
                  title="Delete"
                  onClick={() => setDeleting(p)}
                  disabled={state.busy !== undefined}
                >
                  <IconTrash />
                </button>
              </li>
            ))}
          </ul>
        )}
      </main>
      {creating ? (
        <NewProject
          onClose={() => setCreating(false)}
          onCreate={async (name, kind) => {
            setCreating(false);
            const id = (await app.create(name, kind)) ? app.state.get().current?.entry.id : undefined;
            if (id) onOpened(id);
          }}
          onCopy={async (exampleId) => {
            setCreating(false);
            try {
              const bundle = await fetchExample(exampleId);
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

function NewProject({ onClose, onCreate, onCopy }: { onClose(): void; onCreate(name: string, kind: Kind): void; onCopy(exampleId: string): void }) {
  const [name, setName] = useState('My game');
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    input.current?.focus();
    input.current?.select();
  }, []);
  useEscape(onClose);
  return (
    <div class="scrim">
      <div class="dialog wide" role="dialog" aria-modal="true" aria-labelledby="new-title">
        <h2 id="new-title">New project</h2>
        <label class="field">
          <span>Name</span>
          <input ref={input} type="text" value={name} maxLength={128} onInput={(e) => setName(e.currentTarget.value)} />
        </label>
        <h3>Start empty</h3>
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
        <h3>Or copy a sample game</h3>
        <ul class="choices">
          {EXAMPLE_INFO.map((e) => (
            <li key={e.id}>
              <button type="button" class="choice" onClick={() => onCopy(e.id)}>
                <strong>
                  {e.title} <span class="badge">{KIND_LABEL[e.kind]}</span>
                </strong>
                <span class="muted">{e.blurb}</span>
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

export function Confirm(props: { title: string; text: string; action: string; onCancel(): void; onConfirm(): void }) {
  const cancel = useRef<HTMLButtonElement>(null);
  useEffect(() => cancel.current?.focus(), []);
  useEscape(props.onCancel);
  return (
    <div class="scrim">
      <div class="dialog" role="alertdialog" aria-modal="true" aria-labelledby="confirm-title" aria-describedby="confirm-text">
        <h2 id="confirm-title">{props.title}</h2>
        <p id="confirm-text">{props.text}</p>
        <div class="row end">
          <button type="button" ref={cancel} onClick={props.onCancel}>
            Cancel
          </button>
          <button type="button" class="danger" onClick={props.onConfirm}>
            {props.action}
          </button>
        </div>
      </div>
    </div>
  );
}

function useEscape(close: () => void): void {
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
    };
    document.addEventListener('keydown', on);
    return () => document.removeEventListener('keydown', on);
  }, [close]);
}
