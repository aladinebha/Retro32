/**
 * What an open project needs and the list of projects does not: its screen, the check of the project file (a large piece of generated code), the
 * commands, the engine and the description of the scripts. It is asked for as soon as the start page is on the screen, so that it is mostly there when a
 * project is opened.
 */
import projectSchema from 'virtual:project-schema';
import scriptApi from 'virtual:script-api';
import { type FolderStore, measureBuiltins, type Schema } from '@retro32/commands';
import { GameCore } from '@retro32/runtime';
import { scriptCompiler } from './compile-client.ts';
import { EditorHost } from './host.ts';
import { schemaCheck } from './schema-check.ts';
import type { LibraryEntry } from './storage/backend.ts';
import type { Library } from './storage/library.ts';
import { storeOf } from './storage/project-files.ts';

export { EditorScreen } from './editor-screen.tsx';

const builtins = measureBuiltins();
let core: Promise<GameCore> | undefined;

export const storeFor = (library: Library, entry: LibraryEntry): FolderStore => storeOf(library, entry, () => Date.now(), projectSchema as unknown as Schema);

/** The host of a project of the library: the commands work on it, and it saves to where the project lives. */
export function hostFor(library: Library, entry: LibraryEntry): EditorHost {
  return new EditorHost({
    store: storeFor(library, entry),
    schemaCheck,
    projectSchema,
    scriptApi,
    scripts: scriptCompiler(),
    core: () => {
      // One that did not come (no network, the first time) is asked for again the next time.
      core ??= GameCore.fromUrl(new URL('retro32_ffi.wasm', document.baseURI).href).catch((e) => {
        core = undefined;
        throw e;
      });
      return core;
    },
    engineVersion: __ENGINE_VERSION__,
    builtins,
  });
}
