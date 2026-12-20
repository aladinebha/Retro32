/** Starts the editor: opens the browser's storage, builds the library and the app around it, shows the page, registers the service worker. */

import projectSchema from 'virtual:project-schema';
import scriptApi from 'virtual:script-api';
import { measureBuiltins } from '@retro32/commands';
import { render } from 'preact';
import { App } from './app.tsx';
import { EditorApp } from './app-state.ts';
import { scriptCompiler } from './compile-client.ts';
import { EditorHost } from './host.ts';
import { schemaCheck } from './schema-check.ts';
import { Library, openStorage } from './storage/library.ts';
import './styles.css';

async function start(): Promise<void> {
  const root = document.getElementById('app');
  if (!root) throw new Error('the page has no #app element');
  const { storage, note } = await openStorage();
  const library = new Library(storage, projectSchema as never);
  const builtins = measureBuiltins();
  const app = new EditorApp({
    library,
    now: () => Date.now(),
    makeHost: (entry) =>
      new EditorHost({
        store: library.store(entry, () => Date.now()),
        schemaCheck,
        projectSchema,
        scriptApi,
        scripts: scriptCompiler(),
        engineVersion: __ENGINE_VERSION__,
        builtins,
      }),
  });
  await app.refresh();
  root.replaceChildren();
  render(<App app={app} storageKind={storage.kind} storageNote={note} />, root);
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
