/** The start page: the game that was worked on last, the others in this browser, and games to begin with. */
import { useEffect, useRef, useState } from 'preact/hooks';
import type { EditorApp } from '../app-state.ts';
import { Confirm, Prompt } from '../dialogs.tsx';
import { downloadProject } from '../download.ts';
import { EXAMPLE_INFO, fetchExample, type Kind, named } from '../examples.ts';
import type { Found, Group } from '../finder.ts';
import { originOf } from '../first-steps.ts';
import { formatBytes, formatWhen, KIND_LABEL } from '../format.ts';
import { IconCopy, IconDownload, IconMore, IconPen, IconPlay, IconPlus, IconTrash, IconUpload, IconZoom, LogoMark } from '../icons.tsx';
import { Palette } from '../palette.tsx';
import { type Whereabouts, whereWas } from '../places/place-keep.ts';
import type { PlaceId } from '../places/places.ts';
import type { LibraryEntry } from '../storage/backend.ts';
import { messageOf, toast } from '../toasts.ts';
import { MenuButton, type MenuItem } from '../ui/menu.tsx';
import type { InstallOffer, UpdateWatch } from '../update.ts';
import { InstallButton, UpdateBar } from '../update-bar.tsx';
import { useStore } from '../use-store.ts';
import { NewProject } from './new-project.tsx';

export interface HubProps {
  app: EditorApp;
  /** Why the browser's first-choice storage is not in use, if it is not. */
  storageNote: string | undefined;
  storageKind: string;
  /** Called once a project has been created or opened, with its library id; `play` when it is to be played at once. */
  onOpened(id: string, play?: boolean): void;
  /** Whether a newer editor has taken over (the bar that says so), and the browser's offer to install the editor as an app (the button). */
  updates?: UpdateWatch | undefined;
  install?: InstallOffer | undefined;
}

type Asking = { what: 'new' | 'find' } | { what: 'delete' | 'rename'; entry: LibraryEntry } | undefined;

const GO_ON: Record<PlaceId, string> = { story: 'Keep writing', scene: 'Keep building', animate: 'Keep animating', code: 'Keep coding', play: 'Keep building' };

export function Hub({ app, storageNote, storageKind, onOpened, updates, install }: HubProps) {
  const state = useStore(app.state);
  const [asking, setAsking] = useState<Asking>(undefined);
  const picker = useRef<HTMLInputElement>(null);
  const busy = state.busy !== undefined;
  const now = Date.now();
  const [last, ...others] = state.projects;

  const open = async (id: string, play = false): Promise<void> => {
    if (await app.open(id)) onOpened(id, play);
  };
  const opened = (): void => {
    const id = app.state.get().current?.entry.id;
    if (id) onOpened(id);
  };
  const importFile = async (file: File): Promise<void> => {
    const done = await app.importZip(file);
    if (!done) return;
    onOpened(done.id);
    toast('info', `Opened ${done.name}: ${done.files} file${done.files === 1 ? '' : 's'}.`);
    for (const note of done.notes) toast('info', note, { ms: 9000 });
  };
  const copyGame = async (game: string, name = ''): Promise<void> => {
    try {
      if (await app.createFromExample(named(await fetchExample(game), name))) opened();
    } catch (e) {
      toast('error', messageOf(e));
    }
  };
  const create = async (name: string, kind: Kind): Promise<void> => {
    if (await app.create(name, kind)) opened();
  };

  useEffect(() => {
    const on = (e: KeyboardEvent): void => {
      if (e.key.toLowerCase() !== 'k' || !(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey) return;
      e.preventDefault();
      if (asking === undefined && !busy) setAsking({ what: 'find' });
    };
    addEventListener('keydown', on);
    return () => removeEventListener('keydown', on);
  }, [asking, busy]);

  const menuOf = (p: LibraryEntry): MenuItem[] => [
    { title: 'Rename', icon: IconPen, run: () => setAsking({ what: 'rename', entry: p }) },
    { title: 'Make a copy', icon: IconCopy, run: () => void app.copy(p.id) },
    { title: 'Download as a ZIP file', icon: IconDownload, run: () => void downloadProject(app, p.id) },
    ...(p.kept === undefined
      ? []
      : [{ title: 'Download the files from before the conversion', icon: IconDownload, run: () => void downloadProject(app, p.id, { before: true }) }]),
    { title: 'Delete', icon: IconTrash, apart: true, run: () => setAsking({ what: 'delete', entry: p }) },
  ];
  const more = (p: LibraryEntry) => (
    <MenuButton label={`More for ${p.name}`} class="icon" items={() => (app.state.get().busy === undefined ? menuOf(p) : [])} right>
      <IconMore />
    </MenuButton>
  );
  const openFile = (): void => picker.current?.click();

  const find = (typed: string): Group[] => {
    const words = typed.toLowerCase().split(/\s+/).filter(Boolean);
    const fitting = (all: Found[]): Found[] => all.filter((f) => words.every((w) => `${f.name} ${f.where} ${f.words ?? ''}`.toLowerCase().includes(w)));
    const act = (id: string, title: string, icon: Found['icon'], run: () => void): Found => ({
      kind: 'action',
      key: `do-${id}`,
      name: title,
      where: '',
      ...(icon ? { icon } : {}),
      action: { id, title, where: '', run },
    });
    return [
      {
        title: 'Your games',
        entries: fitting(
          state.projects.map((p) => ({
            kind: 'scene',
            key: p.id,
            name: p.name,
            where: `${KIND_LABEL[p.kind]} · ${formatWhen(p.updatedAt, now)}`,
            icon: IconPlay,
            action: { id: p.id, title: p.name, where: '', run: () => void open(p.id) },
          })),
        ),
      },
      {
        title: 'Do',
        entries: fitting([act('new', 'New project', IconPlus, () => setAsking({ what: 'new' })), act('open', 'Open a ZIP file', IconUpload, openFile)]),
      },
      {
        title: 'Games to begin with',
        entries: fitting(
          EXAMPLE_INFO.map((e) => ({
            kind: 'scene',
            key: `game-${e.id}`,
            name: e.title,
            where: e.genre,
            icon: IconCopy,
            action: { id: e.id, title: e.title, where: '', run: () => void copyGame(e.id) },
          })),
        ),
      },
    ].filter((g) => g.entries.length > 0) as Group[];
  };

  return (
    <div class="screen library hub">
      <header class="hub-bar">
        <h1>
          <LogoMark />
          <span class="sr-only">retro32 editor</span>
        </h1>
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
        <button type="button" class="find" onClick={() => setAsking({ what: 'find' })} disabled={busy} aria-label="Find a game">
          <IconZoom /> <span class="label">Find a game</span>
          <kbd>Ctrl K</kbd>
        </button>
        <button type="button" class="import" aria-label="Open a project from a ZIP file" onClick={openFile} disabled={busy}>
          <IconUpload /> <span class="label">Open a file</span>
        </button>
        <button type="button" onClick={() => setAsking({ what: 'new' })} disabled={busy}>
          <IconPlus /> New project
        </button>
      </header>
      <main class="hub-main">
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
        {state.loading ? <p class="muted">Loading your projects…</p> : null}
        {last ? <LastGame app={app} entry={last} now={now} disabled={busy} onOpen={open} more={more(last)} /> : null}
        {others.length > 0 ? (
          <section>
            <h2>Your other games</h2>
            <ul class="cards" aria-label="Your other games">
              {others.map((p) => (
                <li key={p.id} class="card">
                  <button type="button" class="card-open" onClick={() => void open(p.id)} disabled={busy} aria-label={`Open ${p.name}`}>
                    <Cover app={app} entry={p} />
                  </button>
                  <div class="card-foot">
                    <span class="card-title">{p.name}</span>
                    <span class="muted">{p.bytes > 0 ? formatWhen(p.updatedAt, now) : 'not saved yet'}</span>
                    {more(p)}
                  </div>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
        {state.loading ? null : (
          <section>
            <div class="hub-title">
              <h2>{last ? 'Begin with a game that already works' : 'No projects yet: begin with a game that already works'}</h2>
              <span class="muted">Each opens as your own copy, with a few small things to change first. Everything stays in this browser.</span>
            </div>
            <ul class="starts">
              {EXAMPLE_INFO.map((e) => (
                <li key={e.id}>
                  <button type="button" class="start" onClick={() => void copyGame(e.id)} disabled={busy} title={e.blurb}>
                    <img src={`./gallery/${e.id}.png`} alt="" loading="lazy" width="512" height="384" />
                    <strong>{e.title}</strong>
                    <span class="muted">{e.genre}</span>
                  </button>
                </li>
              ))}
              <li>
                <button type="button" class="start" onClick={() => setAsking({ what: 'new' })} disabled={busy}>
                  <span class="empty-picture">
                    <IconPlus />
                  </span>
                  <strong>An empty game</strong>
                  <span class="muted">2D, 3D or both</span>
                </button>
              </li>
            </ul>
          </section>
        )}
        <p class="about">
          <a href="LICENSES.txt" target="_blank" rel="noopener">
            Licences of the programs in this editor
          </a>
        </p>
      </main>
      {asking?.what === 'new' ? (
        <NewProject
          onClose={() => setAsking(undefined)}
          onCreate={(name, kind) => {
            setAsking(undefined);
            void create(name, kind);
          }}
          onCopy={(game, name) => {
            setAsking(undefined);
            void copyGame(game, name);
          }}
        />
      ) : asking?.what === 'find' ? (
        <Palette
          label="Find a game"
          placeholder="The name of a game"
          find={find}
          foot={['Arrow keys choose', 'Enter opens']}
          none="No game has that name."
          onOpen={(f) => f.action?.run()}
          // What was chosen may have asked something of its own already.
          onClose={() => setAsking((a) => (a?.what === 'find' ? undefined : a))}
        />
      ) : asking?.what === 'delete' ? (
        <Confirm
          title={`Delete "${asking.entry.name}"?`}
          text="The project and all its files are removed from this browser. This cannot be undone."
          action="Delete"
          onCancel={() => setAsking(undefined)}
          onConfirm={() => {
            setAsking(undefined);
            void app.remove(asking.entry.id);
          }}
        />
      ) : asking?.what === 'rename' ? (
        <Prompt
          title="Rename"
          label="Name"
          initial={asking.entry.name}
          action="Rename"
          max={128}
          onCancel={() => setAsking(undefined)}
          onSubmit={(name) => {
            setAsking(undefined);
            void app.rename(asking.entry.id, name);
          }}
        />
      ) : null}
    </div>
  );
}

/** The large card: the picture of the game, where the person stopped in it, and the one filled button of the page. */
function LastGame(p: {
  app: EditorApp;
  entry: LibraryEntry;
  now: number;
  disabled: boolean;
  onOpen(id: string, play?: boolean): Promise<void>;
  more: preact.ComponentChildren;
}) {
  const { entry } = p;
  const where: Whereabouts | undefined = whereWas(entry.id);
  const first = EXAMPLE_INFO.find((e) => e.id === originOf(entry.id))?.steps[0];
  return (
    <section class="card hero" aria-label={entry.name}>
      <button type="button" class="card-open" onClick={() => void p.onOpen(entry.id)} disabled={p.disabled} aria-label={`Open ${entry.name}`}>
        <Cover app={p.app} entry={entry} />
      </button>
      <div class="hero-text">
        <div class="hero-when">
          <span class="muted">{entry.bytes > 0 ? `You were here ${formatWhen(entry.updatedAt, p.now)}` : 'Not saved yet'}</span>
          {p.more}
        </div>
        <h2 class="card-title">{entry.name}</h2>
        {where?.note ? <p>{where.note}</p> : null}
        <p class="muted">
          <span class="badge">{KIND_LABEL[entry.kind]}</span> {entry.bytes > 0 ? formatBytes(entry.bytes) : null}
          {first ? ` · To change first: ${first.title.charAt(0).toLowerCase()}${first.title.slice(1)}` : null}
        </p>
        <div class="hero-do">
          <button type="button" class="primary large" onClick={() => void p.onOpen(entry.id)} disabled={p.disabled}>
            {GO_ON[where?.place ?? 'scene']}
          </button>
          <button type="button" class="large" onClick={() => void p.onOpen(entry.id, true)} disabled={p.disabled}>
            <IconPlay /> Play
          </button>
        </div>
      </div>
    </section>
  );
}

/** The picture of a project; until there is one, the picture of the game that it was made from, or a plain field. */
function Cover({ app, entry }: { app: EditorApp; entry: LibraryEntry }) {
  const kept = useStore(app.covers);
  const [src, setSrc] = useState<string | undefined>(undefined);
  const made = useRef<string[]>([]);
  useEffect(() => {
    let live = true;
    void app.cover(entry.id).then((picture) => {
      if (!live || !picture) return;
      const url = URL.createObjectURL(picture);
      made.current.push(url);
      setSrc(url);
    });
    return () => {
      live = false;
    };
  }, [app, entry.id, kept]);
  // An address is given up when the page shows the next one, not before: a picture that is just being read would be missing.
  useEffect(() => {
    for (const url of made.current) if (url !== src) URL.revokeObjectURL(url);
    made.current = made.current.filter((url) => url === src);
  }, [src]);
  useEffect(
    () => () => {
      for (const url of made.current) URL.revokeObjectURL(url);
    },
    [],
  );
  const from = originOf(entry.id);
  const shown = src ?? (EXAMPLE_INFO.some((e) => e.id === from) ? `./gallery/${from}.png` : undefined);
  return shown ? <img class="cover" src={shown} alt="" /> : <span class="cover none">{KIND_LABEL[entry.kind]}</span>;
}
