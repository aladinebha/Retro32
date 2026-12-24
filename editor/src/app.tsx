/** The page: shows the library or the open project, follows the address (`#/` and `#/p/<id>`), and keeps the two in step. */
import { useEffect, useState } from 'preact/hooks';
import type { EditorApp } from './app-state.ts';
import type { EditorScreen } from './editor-screen.tsx';
import { Hub } from './hub/hub.tsx';
import { dismiss, type Toast, toast, toasts } from './toasts.ts';
import type { InstallOffer, UpdateWatch } from './update.ts';
import { useStore } from './use-store.ts';

/** The project the address names, if it names one. */
export function projectFromHash(hash: string): string | undefined {
  const m = /^#\/p\/([A-Za-z0-9_-]{1,64})$/.exec(hash);
  return m?.[1];
}

export const navigate = (path: string): void => {
  if (location.hash !== `#${path}`) location.hash = path;
};

function useRoute(): string | undefined {
  const [id, setId] = useState(() => projectFromHash(location.hash));
  useEffect(() => {
    const on = () => setId(projectFromHash(location.hash));
    addEventListener('hashchange', on);
    return () => removeEventListener('hashchange', on);
  }, []);
  return id;
}

export function App({
  app,
  screen,
  storageKind,
  storageNote,
  updates,
  install,
}: {
  app: EditorApp;
  /** The screen of a project: loaded by the time that one is open. */
  screen(): typeof EditorScreen | undefined;
  storageKind: string;
  storageNote: string | undefined;
  updates?: UpdateWatch | undefined;
  install?: InstallOffer | undefined;
}) {
  const state = useStore(app.state);
  const routeId = useRoute();
  /** The project that was opened with Play. */
  const [playing, setPlaying] = useState<string | undefined>(undefined);

  // The address is the person's way to say which project they want (the back button included). It is followed when it changes,
  // not whenever something else does, so a project that was just created is not closed because the address has not caught up yet.
  useEffect(() => {
    const now = app.state.get();
    if (routeId !== undefined) {
      if (now.current?.entry.id === routeId) return;
      // An address that names no project leaves things as they were: the open project stays open, or the library stays up.
      void app.open(routeId).then((ok) => {
        if (!ok) navigate(app.state.get().current ? `/p/${app.state.get().current?.entry.id}` : '/');
      });
    } else if (now.current) {
      const keep = now.current.entry.id;
      void app.close().then((ok) => {
        if (!ok) navigate(`/p/${keep}`);
      });
    }
  }, [routeId, app]);

  const showing = state.current && routeId === state.current.entry.id ? state.current : undefined;
  // The library shows problems in a bar; while a project is open they appear as a message over it.
  useEffect(() => {
    if (state.error !== undefined && showing) {
      toast('error', state.error);
      app.clearError();
    }
  }, [state.error, showing, app]);
  const Screen = screen();
  return (
    <>
      {showing && Screen ? (
        <Screen
          key={showing.entry.id}
          app={app}
          session={showing}
          play={playing === showing.entry.id}
          updates={updates}
          onLeave={() => {
            setPlaying(undefined);
            navigate('/');
          }}
        />
      ) : (
        <Hub
          app={app}
          storageKind={storageKind}
          storageNote={storageNote}
          updates={updates}
          install={install}
          onOpened={(id, play) => {
            setPlaying(play ? id : undefined);
            navigate(`/p/${id}`);
          }}
        />
      )}
      <Toasts />
    </>
  );
}

function Toasts() {
  const list = useStore(toasts);
  return (
    <output class="toasts">
      {list.map((t: Toast) => (
        <p key={t.id} class={`toast ${t.kind}`}>
          <span>{t.text}</span>
          {t.action ? (
            <button
              type="button"
              class="link"
              onClick={() => {
                dismiss(t.id);
                t.action?.run();
              }}
            >
              {t.action.label}
            </button>
          ) : null}
          <button type="button" class="link" aria-label="Dismiss" onClick={() => dismiss(t.id)}>
            ×
          </button>
        </p>
      ))}
    </output>
  );
}
