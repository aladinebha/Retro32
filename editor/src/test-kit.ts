/** Shared by the editor's tests: a host over in-memory storage, with the project rules checked by Ajv as the command line does. */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { type JsonObject, type MemoryFolder, measureBuiltins, type Schema } from '@retro32/commands';
import type { SchemaCheck } from '@retro32/protocol/project-validate';
import { Ajv2020 } from 'ajv/dist/2020.js';
import { EditorHost, type HostOptions } from './host.ts';
import { MemoryStorage } from './storage/backend.ts';
import { Library } from './storage/library.ts';
import { storeOf } from './storage/project-files.ts';

const root = fileURLToPath(new URL('../../', import.meta.url));
export const projectSchema = JSON.parse(readFileSync(`${root}protocol/project-schema/project.schema.json`, 'utf8')) as JsonObject;
const scriptApi = readFileSync(`${root}protocol/scripting/retro32.d.ts`, 'utf8');
const ajv = new Ajv2020({ allErrors: true, strict: true, strictTypes: false, strictRequired: false, discriminator: true });
const validateSchema = ajv.compile(projectSchema);
export const schemaCheck: SchemaCheck = (data) =>
  validateSchema(data) ? undefined : (validateSchema.errors ?? []).map((e) => `${e.instancePath || '/'} ${e.message ?? 'is invalid'}`);

export function memoryLibrary(): Library {
  return new Library(new MemoryStorage());
}

/** A host on a new library entry. `clock` lets a test control time. */
export async function newHost(
  library: Library,
  options: Partial<HostOptions> & { name?: string; kind?: '2d' | '3d' | 'hybrid' } = {},
): Promise<{ host: EditorHost; entry: Awaited<ReturnType<Library['allocate']>> }> {
  const now = options.now ?? (() => Date.now());
  const entry = await library.allocate(options.name ?? 'Test game', options.kind ?? '2d', now());
  const host = openHost(library, entry, options);
  return { host, entry };
}

export function openHost(library: Library, entry: Awaited<ReturnType<Library['allocate']>>, options: Partial<HostOptions> = {}): EditorHost {
  const now = options.now ?? (() => Date.now());
  return new EditorHost({
    store: storeOf(library, entry, now, projectSchema as Schema),
    schemaCheck,
    projectSchema,
    scriptApi,
    engineVersion: '0.1.0',
    builtins: measureBuiltins(),
    autosaveMs: 0,
    now,
    ...options,
  });
}

/** Lets the next write to the storage of a project fail before anything is changed. */
export function failOnce(library: Library, id: string, why: string): void {
  const folder = library.storage.folder(id) as MemoryFolder;
  folder.before = () => {
    folder.before = undefined;
    throw new Error(why);
  };
}
