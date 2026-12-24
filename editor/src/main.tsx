/** Starts the editor: opens the browser's storage, builds the library and the app around it, shows the page, registers the service worker. */

import projectSchema from 'virtual:project-schema';
import scriptApi from 'virtual:script-api';
import { measureBuiltins } from '@retro32/commands';
import { GameCore } from '@retro32/runtime';
import { render } from 'preact';
import { App } from './app.tsx';
import { EditorApp } from './app-state.ts';
import { scriptCompiler } from './compile-client.ts';
import { ErrorBoundary } from './error-boundary.tsx';
import { EditorHost } from './host.ts';
import { Library, openStorage } from './storage/library.ts';
import './styles.css';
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

/**
 * The check of the project file, a large piece of generated code, and the screen of an open project are not needed for the list of projects. They are
 * asked for as soon as the list is on the screen, so that they are mostly there when a project is opened.
 */
let rules: Promise<typeof import('./schema-check.ts')> | undefined;
let screen: typeof import('./editor-screen.tsx').EditorScreen | undefined;
function loadRules(): Promise<typeof import('./schema-check.ts')> {
  rules ??= Promise.all([import('./schema-check.ts'), import('./editor-screen.tsx')])
    .then(([check, m]) => {
      screen = m.EditorScreen;
      return check;
    })
    .catch((e: unknown) => {
      // No network, the first time: the next project asks again.
      rules = undefined;
      throw new Error(`A part of the editor could not be loaded: ${e instanceof Error ? e.message : String(e)}`);
    });
  return rules;
}

async function start(): Promise<void> {
  const root = document.getElementById('app');
  if (!root) throw new Error('the page has no #app element');
  const { storage, note } = await openStorage();
  const library = new Library(storage, projectSchema as never);
  const builtins = measureBuiltins();
  let core: Promise<GameCore> | undefined;
  const app = new EditorApp({
    library,
    now: () => Date.now(),
    makeHost: async (entry) => {
      const { schemaCheck } = await loadRules();
      return new EditorHost({
        store: library.store(entry, () => Date.now()),
        schemaCheck,
        projectSchema,
        scriptApi,
        scripts: scriptCompiler(),
        core: () => {
          // One that did not come (no network, the first time) is asked for again the next time.
          if (!core)
            core = GameCore.fromUrl(new URL('retro32_ffi.wasm', document.baseURI).href).catch((e) => {
              core = undefined;
              throw e;
            });
          return core;
        },
        engineVersion: __ENGINE_VERSION__,
        builtins,
      });
    },
  });
  await app.refresh();
  root.replaceChildren();
  render(
    <ErrorBoundary>
      <App app={app} screen={() => screen} storageKind={storage.kind} storageNote={note} updates={updates} install={installOffer} />
    </ErrorBoundary>,
    root,
  );
  void loadRules().catch(() => undefined);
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
