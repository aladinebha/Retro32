/** What a command is, what a handler can use, and what the host provides. */
import type { Document, Transaction } from './document.ts';
import type { Scope } from './errors.ts';
import type { JsonObject, RObject } from './json.ts';
import type { Schema } from './schema.ts';

/** Who is calling: one connection (a terminal, an MCP session) with the scopes it was given. */
export interface Session {
  readonly id: string;
  readonly scopes: ReadonlySet<Scope>;
  readonly label?: string;
  /** May run a game in the trusted in-process runner (the host has to allow it too). */
  readonly allowTrusted?: boolean;
}

/** Everything the host provides to the commands. The members a command needs but the host lacks make that command fail with NOT_SUPPORTED. */
export interface Services {
  now(): number;
  /** The project file schema (the canonical writer orders keys by it). */
  readonly projectSchema?: JsonObject;
  /** Text of the script API declarations that scripts are checked against. */
  readonly scriptApi?: string;
}

export interface Context {
  readonly session: Session;
  readonly services: Services;
  readonly doc: Document;
  /** The committed project, or inside a transaction the project as it stands there. Read-only. */
  readonly project: RObject;
  readonly files: ReadonlyMap<string, string>;
  /** Present when the command is `transactional`: change the project only through it. */
  readonly tx: Transaction | undefined;
  readonly dryRun: boolean;
  /** Every command the dispatcher knows, by name (what `api.describe` lists). */
  readonly catalog: ReadonlyMap<string, CommandDef>;
  /** Says in a sentence what this call changed; it becomes the label of the change in the history and the undo stack. */
  describe(text: string): void;
  /** Only `commands.batch` has this: runs a command inside the batch's transaction. */
  readonly inner?: { run(method: string, params: unknown): Promise<JsonObject> };
  /**
   * Call this before doing anything that cannot be undone. Unless a person already approved this exact call it
   * does not return normally: the call fails with CONFIRMATION_REQUIRED and nothing has happened yet.
   */
  requireConfirmation(summary: string): void;
}

export interface CommandExample {
  title: string;
  params: JsonObject;
}

export interface CommandSpec<P = JsonObject> {
  name: string;
  title: string;
  description: string;
  /** The scope a session needs (`edit`, `run` and `export` each include `read`). */
  scope: Scope;
  /** Changes the project or its files, or the files on disk: such a command accepts `ifRevision` and is recorded in the audit log. */
  mutates?: boolean;
  /** Runs on a transaction: it can be a dry run, it can be part of `commands.batch`, and it makes one revision. */
  transactional?: boolean;
  /** May ask for a person's approval (`ctx.requireConfirmation`). */
  confirms?: boolean;
  /** Works without an open project. */
  noProject?: boolean;
  /** The parameters, as a JSON Schema object. `ifRevision`, `dryRun` and `confirmation` are added by the flags above. */
  params: Schema;
  /** The result, as a JSON Schema object. Every result also carries `revision`. */
  result: Schema;
  examples?: readonly CommandExample[];
  handler(ctx: Context, params: P): JsonObject | Promise<JsonObject>;
}

/** A command as the dispatcher holds it: the flags are settled and the schemas are complete. */
export interface CommandDef extends Omit<CommandSpec<never>, 'handler' | 'mutates' | 'transactional' | 'confirms' | 'noProject' | 'examples'> {
  mutates: boolean;
  transactional: boolean;
  confirms: boolean;
  noProject: boolean;
  examples: readonly CommandExample[];
  // biome-ignore lint/suspicious/noExplicitAny: the handler's parameter type is checked against the schema before the call
  handler: (ctx: Context, params: any) => JsonObject | Promise<JsonObject>;
}
