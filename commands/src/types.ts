/** What a command is, what a handler can use, and what the host provides. */

import type { DeclaredNames } from '@retro32/protocol/variables';
import type { GameCore } from '@retro32/runtime';
import type { Document, Transaction } from './document.ts';
import type { Scope } from './errors.ts';
import type { FileContent, Files } from './files.ts';
import type { JsonObject, RObject } from './json.ts';
import type { RuntimeController } from './runtime.ts';
import type { Schema } from './schema.ts';

/** Who is calling: one connection (a terminal, an MCP session) with the scopes it was given. */
export interface Session {
  readonly id: string;
  readonly scopes: ReadonlySet<Scope>;
  readonly label?: string;
  /** May run a game in the trusted in-process runner (the host has to allow it too). */
  readonly allowTrusted?: boolean;
  /**
   * The person whose project it is, at the screen of the host. They may undo what others did; everybody else can take back only their own
   * changes. A host gives this to its own session and never to one that came over a connection.
   */
  readonly owner?: boolean;
  /** Aborted when the session ends (revoked, expired, closed): calls that have not started are refused, and a batch that is running stops. */
  readonly signal?: AbortSignal;
}

export interface StoredProject {
  project: JsonObject;
  files: Map<string, FileContent>;
  /** Identifies what was read, so a later save can tell whether the disk changed in between. */
  fingerprint: string;
}

/** What a save has done. */
export interface Written {
  /** Identifies what is stored now. */
  fingerprint: string;
  /** What is in the folder afterwards. */
  files: number;
  bytes: number;
  /** Files that this save has written, and removed. */
  written: number;
  removed: number;
  /** The folder in which the files of an older version were kept, when this save was the first after the conversion. */
  kept?: string;
}

/** Where the project lives. The host decides where (a folder it is rooted at); commands never see or give a path. */
export interface ProjectStore {
  /** What to call the place in messages (a folder name, not a path). */
  readonly label: string;
  /** Reads the project, or returns undefined if there is none there yet. */
  read(): Promise<StoredProject | undefined>;
  /** The fingerprint of what is there now, or undefined if nothing is. */
  fingerprint(): Promise<string | undefined>;
  /** The project files on disk that writing this set of files would remove (files this session read or wrote that are no longer in the project). */
  removals(files: ReadonlySet<string>): string[];
  /** What is on disk now, read for comparison only (nothing about the store changes), or undefined if there is nothing there or it cannot be read as a project. */
  previous?(): Promise<{ project: RObject; files: Files } | undefined>;
  /** Writes the project and its files, and removes what `removals` names. */
  write(project: RObject, files: Files): Promise<Written>;
}

/** What the engine knows about one built-in asset source (measured from the source itself). */
export interface BuiltinInfo {
  source: string;
  type: 'image' | 'mesh';
  width?: number;
  height?: number;
  triangles?: number;
}

export interface ScriptDiagnostic {
  /** `TS2304` for the TypeScript checker, `RETRO32-1xxx` for the engine's own checks. */
  code: string;
  file: string;
  /** 1-based; 0 when the problem is about the file as a whole. */
  line: number;
  column: number;
  message: string;
  /** The game variable that the project does not declare, when that is the problem. */
  variable?: string;
}

/** Checks gameplay scripts against the script API the way the engine's compiler does. */
export interface ScriptService {
  /** `declared` are the game variables of the project: a name that a script writes out and that is not among them is reported. */
  check(sources: readonly { id: string; file: string; text: string; declared?: DeclaredNames | undefined }[]): Promise<ScriptDiagnostic[]>;
}

/** Everything the host provides to the commands. A command that needs a member the host lacks fails with NOT_SUPPORTED. */
export interface Services {
  now(): number;
  /** The retro32 version written into new projects. */
  readonly engineVersion?: string;
  /** The project file schema (the canonical writer orders keys by it). */
  readonly projectSchema?: JsonObject;
  /** Text of the script API declarations that scripts are checked against. */
  readonly scriptApi?: string;
  readonly store?: ProjectStore;
  readonly builtins?: readonly BuiltinInfo[];
  readonly scripts?: ScriptService;
  /** A core of the engine that belongs to the commands: they load small projects into it to ask how a character stands in the middle of a clip. */
  readonly core?: () => Promise<GameCore>;
  /** Starts, steps and reads the game (`runtime.*`, `replay.*`, `test.*`). */
  readonly runtime?: RuntimeController;
  /**
   * True when everything that changed since the last save was done by the person at the screen, with their own hands: what they took out is no surprise
   * to them and can be undone, so a save does not ask about it. Left out (a host that agents work with), every loss is asked about.
   */
  readonly ownChangesOnly?: () => boolean;
}

export interface Context {
  readonly session: Session;
  readonly services: Services;
  readonly doc: Document;
  /** The committed project, or inside a transaction the project as it stands there. Read-only. */
  readonly project: RObject;
  readonly files: Files;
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
   * does not return normally: the call fails with CONFIRMATION_REQUIRED and nothing has happened yet. Give each reason
   * on its own, the worst one first: when they do not all fit on the person's screen, every one keeps a part of it.
   */
  requireConfirmation(...reasons: string[]): void;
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
