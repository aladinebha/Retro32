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
  type CompileOutput,
  type ConfirmationOptions,
  Confirmations,
  Dispatcher,
  Document,
  documentCommands,
  type JsonObject,
  type Pending,
  type RObject,
  type RunnerKind,
  RuntimeController,
  type Schema,
  type Services,
} from '@retro32/commands';
import { type RunFiles, type Runner, RunnerError, type RunSession } from '@retro32/commands/runner';
import { BUILTIN_SOURCES } from '@retro32/runtime';
import { validateProject } from '../project-validate.ts';
import { compileScripts } from '../script-compiler.ts';
import { closeOnExit } from './cleanup.ts';
import { DiskStore } from './disk-store.ts';
import { type SandboxOptions, SandboxRunner } from './sandbox-runner.ts';
import { TrustedRunner } from './trusted-runner.ts';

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
  /** Extra commands. */
  extraCommands?: readonly CommandDef[];
  /**
   * Lets sessions that are allowed too run games in the trusted runner: in this process, with no protection. Off unless the person who
   * starts the host asks for it.
   */
  allowTrusted?: boolean;
  /** How the sandboxed runner starts Chrome (tests). */
  sandbox?: SandboxOptions;
}

export interface Host {
  doc: Document;
  confirmations: Confirmations;
  dispatcher: Dispatcher;
  services: Services;
  runtime: RuntimeController;
  /** Ends the running game and the runners (Chrome). The host cannot run games afterwards. */
  close(): Promise<void>;
}

/** A runner that is created when the first game asks for it, so a host that never runs a game never starts Chrome or its server. */
class LazyRunner implements Runner {
  readonly kind: RunnerKind;
  private real: Promise<Runner> | undefined;
  private readonly make: () => Promise<Runner>;

  constructor(kind: RunnerKind, make: () => Promise<Runner>) {
    this.kind = kind;
    this.make = make;
  }

  private get(): Promise<Runner> {
    this.real ??= this.make().catch((e: unknown) => {
      this.real = undefined;
      throw e instanceof RunnerError ? e : new RunnerError('RUNNER_UNAVAILABLE', e instanceof Error ? e.message : String(e));
    });
    return this.real;
  }

  async open(files: RunFiles): Promise<RunSession> {
    return (await this.get()).open(files);
  }

  async close(): Promise<void> {
    const real = this.real;
    this.real = undefined;
    if (real) await (await real.catch(() => undefined))?.close();
  }
}

/** Compiles scripts, remembering the last few answers: the same sources compile to the same output. */
function cachedCompiler(): (sources: readonly { id: string; file: string; text: string }[]) => Promise<CompileOutput> {
  const cache = new Map<string, CompileOutput>();
  return async (sources) => {
    const key = JSON.stringify(sources);
    const hit = cache.get(key);
    if (hit) return hit;
    const out = await compileScripts(sources);
    cache.set(key, out);
    if (cache.size > 8) cache.delete(cache.keys().next().value as string);
    return out;
  };
}

export function createHost(options: HostOptions = {}): Host {
  const now = options.now ?? (() => Date.now());
  const schema = JSON.parse(read('protocol/project-schema/project.schema.json')) as JsonObject;
  const compile = cachedCompiler();
  const sandbox = new LazyRunner('sandbox', () => SandboxRunner.create(options.sandbox));
  const trusted = new LazyRunner('trusted', async () => new TrustedRunner());
  const runtime = new RuntimeController({
    runner: (kind) => (kind === 'trusted' ? trusted : sandbox),
    compile,
    allowTrusted: options.allowTrusted ?? false,
  });
  const services: Services = {
    now,
    runtime,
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
  const forget = closeOnExit(() => runtime.close());
  return {
    doc,
    confirmations,
    dispatcher,
    services,
    runtime,
    close: async () => {
      forget();
      await runtime.close();
    },
  };
}
