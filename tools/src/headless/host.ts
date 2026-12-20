/**
 * Puts the command layer together with what this repository provides: the
 * project rules (JSON Schema and semantic checks), the script compiler, the
 * built-in art, the script API text and, when there is a project folder, the
 * disk store. The CLI, the MCP relay and the tests all build their host here,
 * so what one tests is what the others run.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  type AuditRecord,
  type BuiltinInfo,
  type CommandDef,
  type ConfirmationOptions,
  Confirmations,
  Dispatcher,
  Document,
  documentCommands,
  type JsonObject,
  type Pending,
  type RObject,
  type Schema,
  type Services,
} from '@retro32/commands';
import { BUILTIN_SOURCES } from '@retro32/runtime';
import { validateProject } from '../project-validate.ts';
import { compileScripts } from '../script-compiler.ts';
import { DiskStore } from './disk-store.ts';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const read = (rel: string): string => readFileSync(`${root}${rel}`, 'utf8');

export const ENGINE_VERSION = (JSON.parse(read('package.json')) as { version: string }).version;

let cachedBuiltins: BuiltinInfo[] | undefined;
/** The size of every built-in source, measured from the source itself. */
export function measureBuiltins(): readonly BuiltinInfo[] {
  cachedBuiltins ??= [...BUILTIN_SOURCES].map(([source, b]): BuiltinInfo => {
    if (b.type === 'image') {
      const img = b.create();
      return { source, type: 'image', width: img.width, height: img.height };
    }
    const m = b.create();
    return { source, type: 'mesh', triangles: Math.floor(m.indices.length / 3) };
  });
  return cachedBuiltins;
}

export interface HostOptions {
  /** The project folder. Without one, project.open and project.save are NOT_SUPPORTED. */
  folder?: string;
  now?: () => number;
  audit?: (record: AuditRecord) => void;
  /** Called when a command needs a person's approval. */
  onConfirmation?: ConfirmationOptions['onRequest'];
  confirmationSeconds?: number;
  /** Check every result against its schema (tests). */
  validateResults?: boolean;
  rate?: { perSecond: number; burst: number };
  onInternalError?: (error: unknown, method: string) => void;
  /** Extra commands (the runtime commands are added by the host that has a runner). */
  extraCommands?: readonly CommandDef[];
}

export interface Host {
  doc: Document;
  confirmations: Confirmations;
  dispatcher: Dispatcher;
  services: Services;
}

export function createHost(options: HostOptions = {}): Host {
  const now = options.now ?? (() => Date.now());
  const schema = JSON.parse(read('protocol/project-schema/project.schema.json')) as JsonObject;
  const services: Services = {
    now,
    engineVersion: ENGINE_VERSION,
    projectSchema: schema,
    scriptApi: read('protocol/scripting/retro32.d.ts'),
    builtins: measureBuiltins(),
    scripts: { check: async (sources) => (await compileScripts(sources)).diagnostics },
    ...(options.folder ? { store: new DiskStore(options.folder, schema as Schema) } : {}),
  };
  const doc = new Document({ now, rules: { validate: (project: RObject) => validateProject(project) } });
  const confirmations = new Confirmations({
    now,
    ...(options.onConfirmation ? { onRequest: options.onConfirmation as (p: Readonly<Pending>) => void } : {}),
    ...(options.confirmationSeconds ? { ttlSeconds: options.confirmationSeconds } : {}),
  });
  const dispatcher = new Dispatcher({
    doc,
    confirmations,
    services,
    commands: [...documentCommands, ...(options.extraCommands ?? [])],
    ...(options.audit ? { audit: options.audit } : {}),
    ...(options.rate ? { rate: options.rate } : {}),
    ...(options.onInternalError ? { onInternalError: options.onInternalError } : {}),
    ...(options.validateResults ? { validateResults: true } : {}),
  });
  return { doc, confirmations, dispatcher, services };
}
