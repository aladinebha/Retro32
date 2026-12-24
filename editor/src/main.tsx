/** Starts the editor: opens the browser's storage, builds the library and the app around it, shows the page, registers the service worker. */

import { render } from 'preact';
import { App } from './app.tsx';
import { EditorApp } from './app-state.ts';
import { ErrorBoundary } from './error-boundary.tsx';
import { Library, openStorage } from './storage/library.ts';
import './ui/tokens.css';
import './styles.css';
import './shell/shell.css';
import './hub/hub.css';
import { type InstallEvent, InstallOffer, UpdateWatch } from './update.ts';

// The browser's offer to install the editor as an app arrives early, before the page has drawn; it is kept for the library's button.
const installOffer = new InstallOffer();
addEventListener('beforeinstallprompt', (event) => {
  event.preventDefault();
  installOffer.offer(event as InstallEvent);
});
addEventListener('appinstalled', () => installOffer.installed());

// A page that stays open for days would never look for a newer editor, so it looks when it comes back on screen or the network returns.
const updates = 'serviceWorker' in navigator ? new UpdateWatch(navigator.serviceWorker) : undefined;
if (updates) {
  const look = (): void => void updates.check();
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') look();
  });
  addEventListener('online', look);
}

/** The part that an open project needs (see `open-project.ts`): asked for as soon as the start page is on the screen. */
let part: Promise<typeof import('./open-project.ts')> | undefined;
let screen: typeof import('./open-project.ts').EditorScreen | undefined;
function loadPart(): Promise<typeof import('./open-project.ts')> {
  part ??= import('./open-project.ts').then(
    (m) => {
      screen = m.EditorScreen;
      return m;
    },
    (e: unknown) => {
      // No network, the first time: the next project asks again.
      part = undefined;
      throw new Error(`A part of the editor could not be loaded: ${e instanceof Error ? e.message : String(e)}`);
    },
  );
  return part;
}

async function start(): Promise<void> {
  const root = document.getElementById('app');
  if (!root) throw new Error('the page has no #app element');
  const { storage, note } = await openStorage();
  const library = new Library(storage);
  const app = new EditorApp({
    library,
    now: () => Date.now(),
    makeHost: async (entry) => (await loadPart()).hostFor(library, entry),
    makeStore: async (entry) => (await loadPart()).storeFor(library, entry),
  });
  await app.refresh();
  root.replaceChildren();
  render(
    <ErrorBoundary>
      <App app={app} screen={() => screen} storageKind={storage.kind} storageNote={note} updates={updates} install={installOffer} />
    </ErrorBoundary>,
    root,
  );
  void loadPart().catch(() => undefined);
}

start().catch((e) => {
  const root = document.getElementById('app');
  if (root) root.textContent = `The editor could not start: ${e instanceof Error ? e.message : String(e)}`;
  console.error(e);
});

// The service worker keeps the editor's files for offline use. It is not needed to run, so a failure to register is only logged.
if ('serviceWorker' in navigator) {
  addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js', { scope: './' }).catch((e) => console.warn('service worker:', e));
  });
}
