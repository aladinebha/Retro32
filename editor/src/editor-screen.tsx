/** The editing screen: a top bar, the panels around the viewport, and (on a phone) a bar of tabs that opens them as sheets. */
import { useEffect, useState } from 'preact/hooks';
import type { EditorApp, Session } from './app-state.ts';
import { Approvals } from './approvals.tsx';
import { formatClock, KIND_LABEL } from './format.ts';
import { CallError, type EditorHost } from './host.ts';
import { IconBack, IconClose, IconRedo, IconSave, IconUndo } from './icons.tsx';
import { messageOf, toast } from './toasts.ts';
import { useMedia, useStore } from './use-store.ts';

export interface EditorScreenProps {
  app: EditorApp;
  session: Session;
  /** Called when the person leaves the project (after it has been saved). */
  onLeave(): void;
}

/** Runs a command for a button, and says so in a toast if it fails. A refusal by the person is not an error. */
export async function run(host: EditorHost, method: string, params: Record<string, never> | Record<string, unknown> = {}): Promise<boolean> {
  try {
    await host.call(method, params as never);
    return true;
  } catch (e) {
    if (!(e instanceof CallError && e.data?.declined === true)) toast('error', messageOf(e));
    return false;
  }
}

type Panel = 'scene' | 'inspector';

export function EditorScreen({ app, session, onLeave }: EditorScreenProps) {
  const { host } = session;
  const wide = useMedia('(min-width: 900px)');
  const [sheet, setSheet] = useState<Panel | undefined>(undefined);
  useEffect(() => {
    if (wide) setSheet(undefined);
  }, [wide]);

  return (
    <div class="screen editor">
      <TopBar app={app} host={host} name={String(host.project.name ?? '')} onLeave={onLeave} />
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
            <Outline host={host} />
          </aside>
        ) : null}
        <section class="viewport" aria-label="Viewport">
          <p class="muted center">
            {String(host.project.name ?? '')} · {KIND_LABEL[host.project.kind as keyof typeof KIND_LABEL] ?? ''}
          </p>
        </section>
        {wide || sheet === 'inspector' ? (
          <aside class={`panel inspector${wide ? '' : ' sheet'}`} aria-label="Inspector">
            <PanelHead title="Inspector" onClose={wide ? undefined : () => setSheet(undefined)} />
            <ProjectInfo host={host} />
          </aside>
        ) : null}
      </div>
      {wide ? null : (
        <nav class="tabs" aria-label="Panels">
          {(['scene', 'inspector'] as const).map((p) => (
            <button key={p} type="button" aria-pressed={sheet === p} onClick={() => setSheet(sheet === p ? undefined : p)}>
              {p === 'scene' ? 'Scene' : 'Inspector'}
            </button>
          ))}
        </nav>
      )}
    </div>
  );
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

function TopBar({ app, host, name, onLeave }: { app: EditorApp; host: EditorHost; name: string; onLeave(): void }) {
  const state = useStore(host.state);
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
        onClick={() => void run(host, 'history.undo')}
      >
        <IconUndo />
      </button>
      <button
        type="button"
        class="icon"
        aria-label={state.redoLabel ? `Redo ${state.redoLabel}` : 'Redo'}
        title={state.redoLabel ? `Redo ${state.redoLabel}` : 'Nothing to redo'}
        disabled={!state.redoLabel}
        onClick={() => void run(host, 'history.redo')}
      >
        <IconRedo />
      </button>
      <button
        type="button"
        class="icon"
        aria-label="Save"
        title="Save"
        disabled={state.saving || (!state.dirty && !state.saveError)}
        onClick={() => void host.save().catch((e) => !(e instanceof CallError && e.data?.declined === true) && toast('error', messageOf(e)))}
      >
        <IconSave />
      </button>
    </header>
  );
}

interface SceneView {
  id: string;
  name: string;
  entities: { id: number; name: string; parent?: number }[];
}

/** The scenes and their entities, read from the committed project. */
function Outline({ host }: { host: EditorHost }) {
  useStore(host.state);
  const scenes = host.project.scenes as unknown as SceneView[];
  return (
    <div class="panel-body">
      {scenes.map((scene) => (
        <section key={scene.id}>
          <h3 class="scene-name">{scene.name}</h3>
          <ul class="tree">
            {orderForTree(scene.entities).map(({ entity, depth }) => (
              <li key={entity.id} style={{ paddingInlineStart: `${depth * 16}px` }}>
                {entity.name}
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

/** Parents before their children, children after their parent, in the order the project lists them. */
export function orderForTree<E extends { id: number; parent?: number }>(entities: readonly E[]): { entity: E; depth: number }[] {
  const byParent = new Map<number | undefined, E[]>();
  const ids = new Set(entities.map((e) => e.id));
  for (const e of entities) {
    const key = e.parent !== undefined && ids.has(e.parent) ? e.parent : undefined;
    byParent.set(key, [...(byParent.get(key) ?? []), e]);
  }
  const out: { entity: E; depth: number }[] = [];
  const visit = (parent: number | undefined, depth: number, seen: Set<number>): void => {
    for (const e of byParent.get(parent) ?? []) {
      if (seen.has(e.id)) continue;
      seen.add(e.id);
      out.push({ entity: e, depth });
      visit(e.id, depth + 1, seen);
    }
  };
  visit(undefined, 0, new Set());
  return out;
}

function ProjectInfo({ host }: { host: EditorHost }) {
  useStore(host.state);
  const p = host.project;
  const scenes = p.scenes as unknown as SceneView[];
  const count = scenes.reduce((n, s) => n + s.entities.length, 0);
  return (
    <div class="panel-body">
      <dl class="facts">
        <dt>Kind</dt>
        <dd>{KIND_LABEL[p.kind as keyof typeof KIND_LABEL]}</dd>
        <dt>Scenes</dt>
        <dd>{scenes.length}</dd>
        <dt>Entities</dt>
        <dd>{count}</dd>
        <dt>Files</dt>
        <dd>{host.files.size}</dd>
      </dl>
    </div>
  );
}
