/** The editing screen: a top bar, the panels around the viewport, and (on a phone) a bar of tabs that opens them as sheets. */
import { useEffect, useMemo, useState } from 'preact/hooks';
import type { EditorApp, Session } from './app-state.ts';
import { Approvals } from './approvals.tsx';
import { Edits } from './edit.ts';
import { formatClock, KIND_LABEL } from './format.ts';
import { Hierarchy } from './hierarchy.tsx';
import type { EditorHost } from './host.ts';
import { IconBack, IconClose, IconRedo, IconSave, IconUndo } from './icons.tsx';
import { Inspector } from './inspector.tsx';
import { loadSchemas, type SchemaSet } from './schemas.ts';
import { messageOf, toast } from './toasts.ts';
import { EditorUi } from './ui-state.ts';
import { useMedia, useStore } from './use-store.ts';
import { Viewport } from './viewport.tsx';

export interface EditorScreenProps {
  app: EditorApp;
  session: Session;
  /** Called when the person leaves the project (after it has been saved). */
  onLeave(): void;
}

type Panel = 'scene' | 'inspector';

export function EditorScreen({ app, session, onLeave }: EditorScreenProps) {
  const { host } = session;
  const wide = useMedia('(min-width: 900px)');
  const [sheet, setSheet] = useState<Panel | undefined>(undefined);
  const ui = useMemo(() => new EditorUi(host), [host]);
  const edits = useMemo(() => new Edits(host, ui), [host, ui]);
  useEffect(() => () => ui.dispose(), [ui]);
  useEffect(() => {
    if (wide) setSheet(undefined);
  }, [wide]);
  const schemas = useSchemas(host);
  useShortcuts(host, ui, edits);
  useKeepSafe(host);
  const sel = useStore(ui.selection);

  return (
    <div class="screen editor">
      <TopBar app={app} host={host} edits={edits} onLeave={onLeave} />
      <Approvals host={host} />
      {session.issues.length > 0 ? (
        <output class="bar warn">
          This project opened with {session.issues.length} problem{session.issues.length === 1 ? '' : 's'}; the first change has to fix{' '}
          {session.issues.length === 1 ? 'it' : 'them'}. First: {session.issues[0]}
        </output>
      ) : null}
      <div class={`workspace ${wide ? 'wide' : 'narrow'}`}>
        {wide || sheet === 'scene' ? (
          <aside class={`panel scene${wide ? '' : ' sheet'}`} aria-label="Scene">
            <PanelHead title="Scene" onClose={wide ? undefined : () => setSheet(undefined)} />
            <Hierarchy host={host} ui={ui} edits={edits} />
          </aside>
        ) : null}
        <section class="viewport" aria-label="Viewport">
          {host.project.kind === '3d' ? <ViewportNote host={host} /> : <Viewport host={host} ui={ui} edits={edits} />}
        </section>
        {wide || sheet === 'inspector' ? (
          <aside class={`panel inspector${wide ? '' : ' sheet'}`} aria-label="Inspector">
            <PanelHead title="Inspector" onClose={wide ? undefined : () => setSheet(undefined)} />
            <Inspector host={host} ui={ui} edits={edits} schemas={schemas} />
          </aside>
        ) : null}
      </div>
      {wide ? null : (
        <nav class="tabs" aria-label="Panels">
          {(['scene', 'inspector'] as const).map((p) => (
            <button key={p} type="button" aria-pressed={sheet === p} onClick={() => setSheet(sheet === p ? undefined : p)}>
              {p === 'scene' ? 'Scene' : sel.entity === undefined ? 'Inspector' : 'Inspector ●'}
            </button>
          ))}
        </nav>
      )}
    </div>
  );
}

function ViewportNote({ host }: { host: EditorHost }) {
  useStore(host.state);
  return (
    <p class="muted center">
      {String(host.project.name ?? '')} · {KIND_LABEL[host.project.kind as keyof typeof KIND_LABEL] ?? ''}
    </p>
  );
}

/** What the project allows, asked of the command layer once when the editor opens. */
function useSchemas(host: EditorHost): SchemaSet | undefined {
  const [schemas, setSchemas] = useState<SchemaSet | undefined>(undefined);
  useEffect(() => {
    let live = true;
    loadSchemas(host).then(
      (s) => live && setSchemas(s),
      (e) => toast('error', `Could not read what the project allows: ${messageOf(e)}`),
    );
    return () => {
      live = false;
    };
  }, [host]);
  return schemas;
}

const TYPING = new Set(['INPUT', 'TEXTAREA', 'SELECT']);
const NOT_TEXT = new Set(['checkbox', 'radio', 'button', 'color', 'range']);

/** Is the person typing in a field (where Ctrl+Z means "undo my typing")? */
function typingIn(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el?.tagName) return false;
  if (el.isContentEditable) return true;
  return TYPING.has(el.tagName) && !(el instanceof HTMLInputElement && NOT_TEXT.has(el.type));
}

/** Ctrl+Z, Ctrl+Shift+Z (or Ctrl+Y), Ctrl+S and Ctrl+D. Inside a text field Ctrl+Z is left to the field; a question waiting for an answer blocks them. */
function useShortcuts(host: EditorHost, ui: EditorUi, edits: Edits): void {
  useEffect(() => {
    const on = (e: KeyboardEvent): void => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
      const key = e.key.toLowerCase();
      if (host.state.get().approvals.length > 0 || document.querySelector('.scrim')) return;
      if (key === 's') {
        e.preventDefault();
        void edits.save();
      } else if (typingIn(e.target)) {
        return;
      } else if (key === 'z' && !e.shiftKey) {
        e.preventDefault();
        void edits.undo();
      } else if ((key === 'z' && e.shiftKey) || key === 'y') {
        e.preventDefault();
        void edits.redo();
      } else if (key === 'd' && ui.entity !== undefined) {
        e.preventDefault();
        void edits.duplicateEntity(ui.entity);
      }
    };
    addEventListener('keydown', on);
    return () => removeEventListener('keydown', on);
  }, [host, ui, edits]);
}

/**
 * Work is saved a moment after each change; this also saves when the page is hidden or closed, and warns before a page
 * with unsaved work is closed. A save that has to be approved cannot finish by itself, and a page that is closing may
 * not get to finish one at all, which is why the warning exists.
 */
function useKeepSafe(host: EditorHost): void {
  useEffect(() => {
    const flush = (): void => {
      if (document.visibilityState === 'hidden') void host.save('autosave').catch(() => undefined);
    };
    const leave = (): void => void host.save('autosave').catch(() => undefined);
    const warn = (e: BeforeUnloadEvent): void => {
      const s = host.state.get();
      if (s.dirty || s.saving || s.saveError) {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    document.addEventListener('visibilitychange', flush);
    addEventListener('pagehide', leave);
    addEventListener('beforeunload', warn);
    return () => {
      document.removeEventListener('visibilitychange', flush);
      removeEventListener('pagehide', leave);
      removeEventListener('beforeunload', warn);
    };
  }, [host]);
}

function PanelHead({ title, onClose }: { title: string; onClose?: (() => void) | undefined }) {
  return (
    <header class="panel-head">
      <h2>{title}</h2>
      {onClose ? (
        <button type="button" class="icon" aria-label={`Close ${title}`} onClick={onClose}>
          <IconClose />
        </button>
      ) : null}
    </header>
  );
}

function saveStatus(s: ReturnType<EditorHost['state']['get']>): { text: string; tone: 'ok' | 'busy' | 'warn' | 'error' } {
  if (s.saveError) return { text: `Not saved: ${s.saveError}`, tone: 'error' };
  if (s.saving) return { text: 'Saving…', tone: 'busy' };
  if (s.dirty) return { text: 'Unsaved changes', tone: 'warn' };
  return { text: s.savedAt !== undefined ? `Saved ${formatClock(s.savedAt)}` : 'Saved', tone: 'ok' };
}

function TopBar({ app, host, edits, onLeave }: { app: EditorApp; host: EditorHost; edits: Edits; onLeave(): void }) {
  const state = useStore(host.state);
  const name = String(host.project.name ?? '');
  const status = saveStatus(state);
  const [leaving, setLeaving] = useState(false);
  return (
    <header class="topbar">
      <button
        type="button"
        class="icon"
        aria-label="Back to your projects"
        title="Back to your projects"
        disabled={leaving}
        onClick={async () => {
          setLeaving(true);
          try {
            if (await app.close()) onLeave();
          } finally {
            setLeaving(false);
          }
        }}
      >
        <IconBack />
      </button>
      <h1 class="project-name" title={name}>
        {name}
      </h1>
      <output class={`save-status ${status.tone}`}>{status.text}</output>
      <span class="grow" />
      <button
        type="button"
        class="icon"
        aria-label={state.undoLabel ? `Undo ${state.undoLabel}` : 'Undo'}
        title={state.undoLabel ? `Undo ${state.undoLabel}` : 'Nothing to undo'}
        disabled={!state.undoLabel}
        onClick={() => void edits.undo()}
      >
        <IconUndo />
      </button>
      <button
        type="button"
        class="icon"
        aria-label={state.redoLabel ? `Redo ${state.redoLabel}` : 'Redo'}
        title={state.redoLabel ? `Redo ${state.redoLabel}` : 'Nothing to redo'}
        disabled={!state.redoLabel}
        onClick={() => void edits.redo()}
      >
        <IconRedo />
      </button>
      <button
        type="button"
        class="icon"
        aria-label="Save"
        title="Save"
        disabled={state.saving || (!state.dirty && !state.saveError)}
        onClick={() => void edits.save()}
      >
        <IconSave />
      </button>
    </header>
  );
}
