/** The editing screen: a top bar, the panels around the viewport, and (on a phone) a bar of tabs that opens them as sheets. */
import type { ComponentChildren } from 'preact';
import { useEffect, useMemo, useState } from 'preact/hooks';
import type { EditorApp, Session } from './app-state.ts';
import { Approvals } from './approvals.tsx';
import { AssetList } from './assets.tsx';
import { scriptCompiler } from './compile-client.ts';
import { downloadProject } from './download.ts';
import { Edits } from './edit.ts';
import { Hierarchy } from './hierarchy.tsx';
import type { EditorHost } from './host.ts';
import { IconBack, IconClose, IconRedo, IconSave, IconUndo } from './icons.tsx';
import { Inspector } from './inspector.tsx';
import { PictureImports, usePictureDrop } from './picture-bring.tsx';
import { ConsolePanel, ConsoleToggle, PlayToggle, PlayView } from './play.tsx';
import { DomFramePort } from './play-frame.ts';
import type { Where } from './play-model.ts';
import { PlaySession, type PlayState } from './play-session.ts';
import { saveStatus } from './save-status.ts';
import { loadSchemas, type SchemaSet } from './schemas.ts';
import { ScriptBuffer } from './script-buffer.ts';
import { CodeScreen, ScriptList } from './scripts.tsx';
import type { SheetEditor } from './sheet-editor.tsx';
import type { BufferState } from './text-buffer.ts';
import type { Painting } from './tile-model.ts';
import { dismissActionToasts, messageOf, toast } from './toasts.ts';
import { EditorUi } from './ui-state.ts';
import type { UpdateWatch } from './update.ts';
import { UpdateBar } from './update-bar.tsx';
import { useMedia, useSelected, useStore } from './use-store.ts';
import { Viewport } from './viewport.tsx';
import { Viewport3D } from './viewport3d.tsx';

export interface EditorScreenProps {
  app: EditorApp;
  session: Session;
  /** Called when the person leaves the project (after it has been saved). */
  onLeave(): void;
  /** Whether a newer editor has taken over; the bar that says so reloads only after saving this project. */
  updates?: UpdateWatch | undefined;
}

type Panel = 'scene' | 'inspector' | 'console';

const phaseOf = (s: PlayState): PlayState['phase'] => s.phase;
const isOpen = (s: BufferState): boolean => s.path !== undefined;
const isPainting = (p: Painting | undefined): boolean => p !== undefined;
const atOf = (s: BufferState): BufferState['at'] => s.at;

export function EditorScreen({ app, session, onLeave, updates }: EditorScreenProps) {
  const { host } = session;
  const wide = useMedia('(min-width: 900px)');
  const [sheet, setSheet] = useState<Panel | undefined>(undefined);
  const ui = useMemo(() => new EditorUi(host), [host]);
  const scripts = useMemo(() => new ScriptBuffer(host), [host]);
  const edits = useMemo(() => new Edits(host, ui, scripts), [host, ui, scripts]);
  useEffect(() => () => ui.dispose(), [ui]);
  // A message with an Undo button is about this project; it must not outlive it.
  useEffect(() => dismissActionToasts, []);
  useEffect(() => () => scripts.dispose(), [scripts]);
  useEffect(() => {
    if (wide) setSheet(undefined);
  }, [wide]);
  const schemas = useSchemas(host);
  useShortcuts(host, ui, edits);
  useKeepSafe(host, scripts);
  const sel = useStore(ui.selection);
  const port = useMemo(() => new DomFramePort(), [host]);
  const play = useMemo(
    () =>
      new PlaySession({
        read: () => ({ project: host.project, files: host.files, revision: host.state.get().revision }),
        compiler: scriptCompiler(),
        port,
        // What is being typed goes into the project before the game is made from it.
        before: () => scripts.flush(),
      }),
    [host, port, scripts],
  );
  useEffect(
    () => () => {
      play.dispose();
      port.dispose();
    },
    [play, port],
  );
  // The screen redraws when the game starts or stops, not for every statistic the game reports.
  const phase = useSelected(play.state, phaseOf);
  const playing = phase !== 'idle';
  const [consoleOpen, setConsoleOpen] = useState(false);
  const [left, setLeft] = useState<'scene' | 'scripts' | 'assets'>('scene');
  const codeOpen = useSelected(scripts.state, isOpen);
  const at = useSelected(scripts.state, atOf);
  // A script that is opened (from the list, or from a line of the console) is what the person wants to see: the panels over it make way.
  useEffect(() => {
    if (codeOpen || at) setSheet((cur) => (cur === 'scene' || cur === 'console' ? undefined : cur));
  }, [codeOpen, at]);
  // A game that did not start, or stopped with an error, is explained in the console: on a phone it is brought up, on a large screen it is already there.
  useEffect(() => {
    if (phase === 'error' && !wide) setSheet('console');
  }, [phase, wide]);
  const sheetId = useStore(ui.sheet);
  const dropping = usePictureDrop(ui);
  useEffect(() => {
    if (sheetId !== undefined) setSheet((cur) => (cur === 'scene' ? undefined : cur));
  }, [sheetId]);
  const painting = useSelected(ui.painting, isPainting);
  useEffect(() => {
    // The level is under the panels of a phone.
    if (painting) setSheet((cur) => (cur === 'scene' || cur === 'inspector' ? undefined : cur));
  }, [painting]);
  const onPlay = (): void => {
    if (wide) setConsoleOpen(true);
    else setSheet(undefined);
    // The game takes the place of the code.
    void scripts.close();
  };
  const openFromConsole = (where: Where): void => void edits.openScript(where.file, { line: where.line, column: where.column });

  return (
    <div class="screen editor">
      <TopBar app={app} host={host} edits={edits} scripts={scripts} onLeave={onLeave}>
        {wide ? (
          <>
            <ConsoleToggle session={play} open={consoleOpen} onToggle={() => setConsoleOpen(!consoleOpen)} />
            <PlayToggle session={play} onPlay={onPlay} />
          </>
        ) : null}
      </TopBar>
      <Approvals host={host} />
      <UpdateBar watch={updates} beforeReload={() => edits.save()} />
      {session.issues.length > 0 ? (
        <output class="bar warn">
          This project opened with {session.issues.length} problem{session.issues.length === 1 ? '' : 's'}; the first change has to fix{' '}
          {session.issues.length === 1 ? 'it' : 'them'}. First: {session.issues[0]}
        </output>
      ) : null}
      <div class={`workspace ${wide ? 'wide' : 'narrow'}${wide && sheetId !== undefined ? ' no-inspector' : ''}`}>
        {wide || sheet === 'scene' ? (
          <aside class={`panel scene${wide ? '' : ' sheet'}`} aria-label="Project">
            <PanelHead title={left === 'scene' ? 'Scene' : left === 'scripts' ? 'Scripts' : 'Assets'} onClose={wide ? undefined : () => setSheet(undefined)} />
            <fieldset class="seg">
              <legend class="sr-only">Show</legend>
              <button type="button" aria-pressed={left === 'scene'} onClick={() => setLeft('scene')}>
                Scene
              </button>
              <button type="button" aria-pressed={left === 'assets'} onClick={() => setLeft('assets')}>
                Assets
              </button>
              <button type="button" aria-pressed={left === 'scripts'} onClick={() => setLeft('scripts')}>
                Scripts
              </button>
            </fieldset>
            {left === 'scene' ? (
              <Hierarchy host={host} ui={ui} edits={edits} />
            ) : left === 'assets' ? (
              <AssetList host={host} ui={ui} edits={edits} />
            ) : (
              <ScriptList host={host} buffer={scripts} edits={edits} />
            )}
          </aside>
        ) : null}
        <div class="stage-col">
          <section class="viewport" aria-label="Viewport">
            {/* While the game is on screen the scene view stays where it is, under it, and cannot be reached. */}
            <div class="vp-holder" inert={playing || codeOpen || sheetId !== undefined}>
              <SceneViewport host={host} ui={ui} edits={edits} />
            </div>
            {sheetId !== undefined ? (
              <div class="sheet-holder" inert={playing || codeOpen}>
                <SheetScreen key={sheetId} id={sheetId} host={host} ui={ui} edits={edits} />
              </div>
            ) : null}
            {playing ? <PlayView session={play} host={host} port={port} inert={codeOpen} /> : null}
            {codeOpen ? <CodeScreen host={host} buffer={scripts} edits={edits} /> : null}
          </section>
          {wide && consoleOpen ? <ConsolePanel session={play} onClose={() => setConsoleOpen(false)} onOpen={openFromConsole} /> : null}
        </div>
        {/* The sprite editor has its own panel on the right; it takes the Inspector's room on a large screen. */}
        {(wide && sheetId === undefined) || sheet === 'inspector' ? (
          <aside class={`panel inspector${wide ? '' : ' sheet'}`} aria-label="Inspector">
            <PanelHead title="Inspector" onClose={wide ? undefined : () => setSheet(undefined)} />
            <Inspector host={host} ui={ui} edits={edits} schemas={schemas} onDownload={() => void downloadProject(app, session.entry.id)} />
          </aside>
        ) : null}
        {wide || sheet !== 'console' ? null : (
          <aside class="panel sheet" aria-label="Console">
            <ConsolePanel session={play} onClose={() => setSheet(undefined)} onOpen={openFromConsole} />
          </aside>
        )}
      </div>
      <PictureImports host={host} ui={ui} edits={edits} />
      {dropping ? <output class="drop-hint">Drop the picture to bring it into the project</output> : null}
      {wide ? null : (
        <nav class="tabs" aria-label="Panels">
          {(['scene', 'inspector'] as const).map((p) => (
            <button key={p} type="button" aria-pressed={sheet === p} onClick={() => setSheet(sheet === p ? undefined : p)}>
              {p === 'scene' ? 'Scene' : sel.entity === undefined ? 'Inspector' : 'Inspector ●'}
            </button>
          ))}
          <ConsoleToggle session={play} open={sheet === 'console'} onToggle={() => setSheet(sheet === 'console' ? undefined : 'console')} />
          <PlayToggle session={play} onPlay={onPlay} />
        </nav>
      )}
    </div>
  );
}

/** The scene as the project's kind has it: a 2D game's 2D view, a 3D game's 3D view, and for a game that is both, either one (the 3D view first). */
function SceneViewport({ host, ui, edits }: { host: EditorHost; ui: EditorUi; edits: Edits }) {
  const [part, setPart] = useState<'2d' | '3d'>('3d');
  const painting = useSelected(ui.painting, isPainting);
  useEffect(() => {
    if (painting) setPart('2d');
  }, [painting]);
  const kind = host.project.kind;
  const lead =
    kind === 'hybrid' ? (
      <>
        <fieldset class="vp-dim">
          <legend class="sr-only">Part of the scene</legend>
          {(['3d', '2d'] as const).map((d) => (
            <button
              key={d}
              type="button"
              aria-pressed={part === d}
              onClick={() => {
                if (d === '3d') ui.paint(undefined);
                setPart(d);
              }}
            >
              {d === '3d' ? '3D' : '2D'}
            </button>
          ))}
        </fieldset>
        <span class="vp-sep" aria-hidden="true" />
      </>
    ) : undefined;
  return kind === '3d' || (kind === 'hybrid' && part === '3d') ? (
    <Viewport3D host={host} ui={ui} edits={edits} lead={lead} />
  ) : (
    <Viewport host={host} ui={ui} edits={edits} lead={lead} />
  );
}

/** The sprite editor, which is a part of the page that loads when a sheet is first opened. */
function SheetScreen(p: { id: string; host: EditorHost; ui: EditorUi; edits: Edits }) {
  const [Screen, setScreen] = useState<{ view: typeof SheetEditor } | undefined>(undefined);
  useEffect(() => {
    let live = true;
    import('./sheet-editor.tsx').then(
      (m) => live && setScreen({ view: m.SheetEditor }),
      (e) => {
        toast('error', `Could not load the sprite editor: ${messageOf(e)}`);
        p.ui.openSheet(undefined);
      },
    );
    return () => {
      live = false;
    };
  }, []);
  return Screen ? <Screen.view {...p} /> : <output class="muted sheet-none">Loading…</output>;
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
function useKeepSafe(host: EditorHost, scripts: ScriptBuffer): void {
  useEffect(() => {
    // What is typed in the code editor goes into the project first, then the project is saved.
    const saveAll = (): void =>
      void scripts
        .flush()
        .then(() => host.save('autosave'))
        .catch(() => undefined);
    const flush = (): void => {
      if (document.visibilityState === 'hidden') saveAll();
    };
    const leave = saveAll;
    const warn = (e: BeforeUnloadEvent): void => {
      const s = host.state.get();
      if (s.dirty || s.saving || s.saveError || scripts.pending) {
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
  }, [host, scripts]);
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

function TopBar({
  app,
  host,
  edits,
  scripts,
  onLeave,
  children,
}: {
  app: EditorApp;
  host: EditorHost;
  edits: Edits;
  scripts: ScriptBuffer;
  onLeave(): void;
  children?: ComponentChildren;
}) {
  const state = useStore(host.state);
  const name = String(host.project.name ?? '');
  const typing = useStore(scripts.state);
  const status = saveStatus(state, typing);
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
            await scripts.flush();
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
      {children}
    </header>
  );
}
