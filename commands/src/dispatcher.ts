/**
 * The dispatcher turns a JSON-RPC 2.0 request into a command call. It owns the
 * rules every command shares, so no command can forget them:
 *
 * - the session's scopes are checked first (PERMISSION_DENIED);
 * - the parameters are scanned (plain JSON, bounded) and checked against the
 *   command's schema before a handler sees them;
 * - commands run one at a time, in the order they arrive;
 * - a command that changes the project runs on a transaction: it is all or
 *   nothing, validated as a whole, and makes one revision (`ifRevision` makes it
 *   fail with REVISION_CONFLICT if someone else changed the project first);
 * - what a person has to approve (`ctx.requireConfirmation`) is held back until
 *   they have;
 * - every call leaves an audit record (hashes of the parameters, never their content).
 */
import { changesBetween, changesJson } from './changes.ts';
import type { Confirmations } from './confirmations.ts';
import { defineCommand } from './define.ts';
import type { Document, Transaction } from './document.ts';
import { S } from './dsl.ts';
import { CommandError, type ErrorCode, RPC_CODES, type Scope } from './errors.ts';
import { canonicalJson, DEFAULT_SCAN, isObject, type Json, type JsonObject, scanJson } from './json.ts';
import { formatIssues, validate } from './schema.ts';
import type { CommandDef, Context, Services, Session } from './types.ts';

export interface RpcError {
  code: number;
  message: string;
  data?: JsonObject;
}
export type RpcId = string | number | null;
export type RpcResponse = { jsonrpc: '2.0'; id: RpcId; result: JsonObject } | { jsonrpc: '2.0'; id: RpcId; error: RpcError };

export interface AuditRecord {
  at: number;
  session: string;
  label?: string;
  method: string;
  scope: Scope | undefined;
  mutates: boolean;
  dryRun: boolean;
  ok: boolean;
  code?: ErrorCode;
  revisionBefore: number;
  revisionAfter: number;
  ms: number;
  requestChars: number;
  resultChars: number;
  /** First 16 hex characters of the SHA-256 of the canonical parameters. */
  paramsHash: string;
}

export interface DispatcherOptions {
  doc: Document;
  confirmations: Confirmations;
  services: Services;
  commands: readonly CommandDef[];
  audit?(record: AuditRecord): void;
  /** Called with errors that were not CommandErrors (a bug in a handler), so the host can keep the stack. */
  onInternalError?(error: unknown, method: string): void;
  /** Largest result, in characters of JSON. Default 1,000,000. */
  maxResultChars?: number;
  /** Largest parameters, in characters of JSON. Default 2,000,000, and room for the files that a command takes. */
  maxParamsChars?: number;
  /** Calls per session: a bucket of `burst` calls that refills `perSecond` per second. Default 50 and 25. */
  rate?: { perSecond: number; burst: number };
  /** Check every result against its schema (tests turn this on). */
  validateResults?: boolean;
}

export const BATCH_MAX = 200;

export function makeSession(
  id: string,
  scopes: Iterable<Scope>,
  extra: { label?: string; allowTrusted?: boolean; owner?: boolean; signal?: AbortSignal } = {},
): Session {
  const set = new Set<Scope>(scopes);
  if (set.size > 0) set.add('read');
  return { id, scopes: set, ...extra };
}

export function toCommandError(e: unknown): CommandError {
  if (e instanceof CommandError) return e;
  const message = e instanceof Error ? e.message : String(e);
  return new CommandError('INTERNAL', `internal error: ${message.slice(0, 300)}`);
}

async function sha256Hex(text: string): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)]
    .slice(0, 8)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

/** Raised inside a handler (outside batches) when a person has to approve first; the dispatcher turns it into CONFIRMATION_REQUIRED. */
class NeedsConfirmation extends Error {}

/** What one call to a command knows about confirmations. */
class Call {
  readonly summaries: string[] = [];
  readonly notes: string[] = [];
  confirmed = false;
  /** Why the confirmation the caller gave could not be used. */
  refused: string | undefined;
  readonly def: CommandDef;
  readonly key: string;
  readonly session: Session;
  readonly confirmationId: string | undefined;
  readonly collect: boolean;
  readonly dryRun: boolean;
  private readonly confirmations: Confirmations;
  private tried = false;

  constructor(
    def: CommandDef,
    key: string,
    session: Session,
    confirmationId: string | undefined,
    collect: boolean,
    dryRun: boolean,
    confirmations: Confirmations,
  ) {
    this.def = def;
    this.key = key;
    this.session = session;
    this.confirmationId = confirmationId;
    this.collect = collect;
    this.dryRun = dryRun;
    this.confirmations = confirmations;
  }

  require(...reasons: string[]): void {
    if (this.confirmed) return;
    if (this.confirmationId !== undefined && !this.dryRun && !this.tried) {
      this.tried = true;
      // a call that asks once (everything but a batch) is approved for the description the person saw, and for no other
      const result = this.confirmations.consume(this.confirmationId, this.def.name, this.key, this.session.id, this.collect ? undefined : reasons);
      if (result === 'ok') {
        this.confirmed = true;
        return;
      }
      this.refused = result;
    }
    this.summaries.push(...reasons);
    if (!this.collect) throw new NeedsConfirmation();
  }
}

class Bucket {
  private tokens: number;
  private last: number;
  private readonly perSecond: number;
  private readonly burst: number;
  constructor(perSecond: number, burst: number, now: number) {
    this.perSecond = perSecond;
    this.burst = burst;
    this.tokens = burst;
    this.last = now;
  }
  /** Returns 0 if the call may go on, or the milliseconds to wait. */
  take(now: number): number {
    this.tokens = Math.min(this.burst, this.tokens + ((now - this.last) / 1000) * this.perSecond);
    this.last = now;
    if (this.tokens >= 1) {
      this.tokens -= 1;
      return 0;
    }
    return Math.ceil(((1 - this.tokens) / this.perSecond) * 1000);
  }
}

/** The longest a batch runs without giving the rest of the process a turn, in milliseconds. */
const SLICE_MS = 20;

const isBatchable = (d: CommandDef): boolean => d.transactional || (d.scope === 'read' && !d.mutates);

/** The longest text that a schema allows anywhere in it: a command that takes a whole file says there how large it may be. */
function longestText(schema: unknown): number {
  if (schema === null || typeof schema !== 'object') return 0;
  const own = (schema as { maxLength?: unknown }).maxLength;
  return Math.max(typeof own === 'number' ? own : 0, ...Object.values(schema).map(longestText));
}

export class Dispatcher {
  readonly catalog: ReadonlyMap<string, CommandDef>;
  /** For commands that take files as text: the longest one. A batch passes on what the commands inside it take. */
  private readonly fileChars: ReadonlyMap<string, number>;
  private readonly opts: DispatcherOptions;
  private tail: Promise<unknown> = Promise.resolve();
  private readonly buckets = new Map<string, Bucket>();

  constructor(opts: DispatcherOptions) {
    this.opts = opts;
    const all = [...opts.commands, this.batchCommand()];
    const map = new Map<string, CommandDef>();
    for (const d of all) {
      if (map.has(d.name)) throw new Error(`two commands are called ${d.name}`);
      map.set(d.name, d);
    }
    this.catalog = map;
    const takes = opts.commands.map((d): [string, number] => [d.name, longestText(d.params)]).filter(([, n]) => n > DEFAULT_SCAN.stringChars);
    this.fileChars = new Map([...takes, ['commands.batch', Math.max(0, ...takes.map(([, n]) => n))]]);
  }

  /** The JSON-RPC entry. Returns the response to send, or nothing for a notification (which is never run). */
  async handle(message: unknown, session: Session): Promise<RpcResponse | undefined> {
    const fail = (id: RpcId, code: ErrorCode, text: string, data?: JsonObject): RpcResponse => ({
      jsonrpc: '2.0',
      id,
      error: { code: RPC_CODES[code], message: text, data: { code, ...data } },
    });
    if (Array.isArray(message)) return fail(null, 'INVALID_REQUEST', 'send one request per message; use commands.batch to group commands');
    if (!isObject(message) || message.jsonrpc !== '2.0' || typeof message.method !== 'string') {
      return fail(null, 'INVALID_REQUEST', 'a request is an object {"jsonrpc":"2.0","id":…,"method":"…","params":{…}}');
    }
    if (!('id' in message)) return undefined;
    const id = message.id;
    if (!(typeof id === 'string' && id.length <= 128) && !(typeof id === 'number' && Number.isSafeInteger(id))) {
      return fail(null, 'INVALID_REQUEST', 'the id must be a string of at most 128 characters or an integer');
    }
    const params = message.params === undefined ? {} : message.params;
    if (!isObject(params)) return fail(id, 'INVALID_PARAMS', 'params must be an object with named parameters');
    try {
      return { jsonrpc: '2.0', id, result: await this.execute(message.method, params, session) };
    } catch (e) {
      const err = toCommandError(e);
      return fail(id, err.code, err.message, err.data);
    }
  }

  /** Runs a command and returns its result, or throws a CommandError. */
  async execute(method: string, rawParams: unknown, session: Session): Promise<JsonObject> {
    const started = performance.now();
    const def = this.catalog.get(method);
    let before = this.opts.doc.revision;
    let dryRun = false;
    let requestChars = 0;
    let resultChars = 0;
    let paramsKey = '{}';
    let error: CommandError | undefined;
    let result: JsonObject | undefined;
    try {
      if (!def) throw this.unknown(method);
      this.authorize(def, session);
      this.limit(session);
      const params = this.prepare(def, rawParams);
      paramsKey = canonicalJson(params);
      requestChars = paramsKey.length;
      dryRun = def.transactional && params.dryRun === true;
      result = await this.queued(async () => {
        this.alive(session);
        before = this.opts.doc.revision;
        const r = await this.run(def, params, session);
        return this.finish(def, r);
      });
      resultChars = JSON.stringify(result).length;
      return result;
    } catch (e) {
      if (!(e instanceof CommandError)) this.opts.onInternalError?.(e, method);
      error = toCommandError(e);
      throw error;
    } finally {
      const audit = this.opts.audit;
      if (audit) {
        const record: AuditRecord = {
          at: this.opts.services.now(),
          session: session.id,
          method,
          scope: def?.scope,
          mutates: def?.mutates ?? false,
          dryRun,
          ok: error === undefined,
          revisionBefore: before,
          revisionAfter: this.opts.doc.revision,
          ms: Math.round((performance.now() - started) * 10) / 10,
          requestChars,
          resultChars,
          paramsHash: await sha256Hex(paramsKey),
        };
        if (session.label) record.label = session.label;
        if (error) record.code = error.code;
        try {
          audit(record);
        } catch {
          // a failing audit sink must not change what a command did
        }
      }
    }
  }

  private unknown(method: string): CommandError {
    const names = [...this.catalog.keys()];
    const close = names.filter((n) => n.split('.')[0] === method.split('.')[0]).slice(0, 8);
    return new CommandError(
      'METHOD_NOT_FOUND',
      `there is no command "${method}"; api.describe lists them${close.length ? ` (same group: ${close.join(', ')})` : ''}`,
      { available: close },
    );
  }

  /** A call of a session that has ended while it waited its turn is not run: revoking a session also takes back what it queued. */
  private alive(session: Session): void {
    if (session.signal?.aborted) {
      throw new CommandError('PERMISSION_DENIED', 'this session has ended (it was revoked or it expired), so this call was not run and nothing was changed');
    }
  }

  private authorize(def: CommandDef, session: Session): void {
    if (session.scopes.has(def.scope)) return;
    throw new CommandError(
      'PERMISSION_DENIED',
      `this session may not use ${def.name}: it needs the "${def.scope}" scope and the session has ${[...session.scopes].join(', ') || 'no scopes'}`,
      { required: def.scope, granted: [...session.scopes] },
    );
  }

  private limit(session: Session): void {
    const cfg = this.opts.rate ?? { perSecond: 25, burst: 50 };
    const now = this.opts.services.now();
    let b = this.buckets.get(session.id);
    if (!b) {
      b = new Bucket(cfg.perSecond, cfg.burst, now);
      this.buckets.set(session.id, b);
      if (this.buckets.size > 256) this.buckets.delete(this.buckets.keys().next().value as string);
    }
    const wait = b.take(now);
    if (wait > 0) throw new CommandError('LIMIT_EXCEEDED', `too many commands from this session: wait ${wait} ms and try again`, { retryAfterMs: wait });
  }

  /** Checks the parameters of a call: plain bounded JSON that matches the command's schema. */
  private prepare(def: CommandDef, raw: unknown): JsonObject {
    const params = raw === undefined ? {} : raw;
    const file = this.fileChars.get(def.name) ?? 0;
    const problem = scanJson(params, { ...DEFAULT_SCAN, stringChars: Math.max(DEFAULT_SCAN.stringChars, file) });
    if (problem) throw new CommandError('INVALID_PARAMS', `the parameters are not usable: ${problem}`);
    if (!isObject(params)) throw new CommandError('INVALID_PARAMS', 'the parameters must be an object with named parameters');
    // Twice: a figure comes with its pictures beside it.
    const max = this.opts.maxParamsChars ?? 2_000_000 + 2 * file;
    if (JSON.stringify(params).length > max) throw new CommandError('LIMIT_EXCEEDED', `the parameters are larger than ${max} characters`);
    const issues = validate(def.params, params);
    if (issues.length > 0) {
      throw new CommandError('INVALID_PARAMS', `${def.name}: ${formatIssues(issues)} (api.describe shows the parameters of ${def.name})`, {
        issues: issues.map((i) => ({ path: i.path, message: i.message })),
      });
    }
    return params;
  }

  private queued<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.tail.then(fn, fn);
    this.tail = next.catch(() => undefined);
    return next;
  }

  private makeContext(def: CommandDef, session: Session, call: Call, tx: Transaction | undefined): Context {
    const { doc, services } = this.opts;
    const ctx: Context = {
      session,
      services,
      doc,
      catalog: this.catalog,
      get project() {
        return tx ? tx.project : doc.project;
      },
      get files() {
        return tx ? tx.files : doc.files;
      },
      tx,
      dryRun: call.dryRun,
      describe: (text) => {
        if (call.notes.length < 50) call.notes.push(text.slice(0, 200));
      },
      requireConfirmation: (...reasons) => call.require(...reasons),
    };
    if (def.name === 'commands.batch') return { ...ctx, inner: this.innerRunner(session, call, tx) };
    return ctx;
  }

  private innerRunner(session: Session, call: Call, tx: Transaction | undefined): NonNullable<Context['inner']> {
    let sliceStart = performance.now();
    return {
      run: async (method, rawParams) => {
        // A long batch lets the host breathe: the console, other connections and a revoke are served between commands, and a session
        // that has been revoked stops here, with nothing committed.
        if (performance.now() - sliceStart >= SLICE_MS) {
          await new Promise<void>((resolve) => setTimeout(resolve, 0));
          sliceStart = performance.now();
        }
        this.alive(session);
        const inner = this.catalog.get(method);
        if (!inner) throw this.unknown(method);
        this.authorize(inner, session);
        if (inner.name === 'commands.batch') throw new CommandError('INVALID_PARAMS', 'a batch cannot contain a batch');
        if (!isBatchable(inner)) {
          throw new CommandError(
            'INVALID_PARAMS',
            `${method} cannot be part of a batch: only commands that edit the project, and reads, can (${method} would act outside the project)`,
          );
        }
        const params = this.prepare(inner, rawParams);
        for (const k of ['ifRevision', 'dryRun', 'confirmation']) {
          if (k in params) throw new CommandError('INVALID_PARAMS', `"${k}" belongs on the batch itself, not on a command inside it`);
        }
        const result = await inner.handler(this.makeContext(inner, session, call, tx), params);
        if (!isObject(result)) throw new CommandError('INTERNAL', `${method} did not return an object`);
        return result;
      },
    };
  }

  private async run(def: CommandDef, params: JsonObject, session: Session): Promise<{ result: JsonObject; changed: boolean }> {
    const doc = this.opts.doc;
    if (!def.noProject && !doc.isOpen) throw new CommandError('INVALID_STATE', 'no project is open: call project.create or project.open first');
    const before = doc.revision;
    if (def.mutates && params.ifRevision !== undefined && params.ifRevision !== before) {
      throw new CommandError('REVISION_CONFLICT', `the project is at revision ${before}, not ${String(params.ifRevision)}: read it again and redo the change`, {
        revision: before,
        ifRevision: params.ifRevision,
      });
    }
    const dryRun = def.transactional && params.dryRun === true;
    const { confirmation, ifRevision: _ifRevision, dryRun: _dryRun, ...rest } = params;
    const key = canonicalJson({ params: rest as Json, revision: before });
    const call = new Call(def, key, session, typeof confirmation === 'string' ? confirmation : undefined, def.transactional, dryRun, this.opts.confirmations);
    const ask = (): CommandError => this.confirmationError(def, call, key, session, canonicalJson(rest as Json));

    if (!def.transactional) {
      let result: JsonObject;
      try {
        result = await def.handler(this.makeContext(def, session, call, undefined), params);
      } catch (e) {
        if (e instanceof NeedsConfirmation) throw ask();
        throw e;
      }
      if (!isObject(result)) throw new CommandError('INTERNAL', `${def.name} did not return an object`);
      return { result, changed: doc.revision !== before };
    }

    const tx = doc.begin();
    let finished = false;
    try {
      const result = await def.handler(this.makeContext(def, session, call, tx), params);
      if (!isObject(result)) throw new CommandError('INTERNAL', `${def.name} did not return an object`);
      if (dryRun) {
        const issues = tx.check();
        const wouldChange = tx.size > 0;
        const changes = wouldChange ? changesJson(changesBetween(doc, tx)) : {};
        doc.abort(tx);
        finished = true;
        return {
          result: {
            ...result,
            dryRun: true,
            wouldChange,
            ...changes,
            ...(issues.length > 0 ? { issues: issues.slice(0, 20) } : {}),
            ...(call.summaries.length > 0 ? { needsConfirmation: call.summaries } : {}),
          },
          changed: false,
        };
      }
      if (call.summaries.length > 0) throw ask();
      const summary = call.notes.length > 0 ? call.notes.join('; ').slice(0, 300) : def.title;
      finished = true;
      const committed = doc.commit(tx, { method: def.name, summary, by: session.id, ...(session.label ? { name: session.label } : {}) });
      return { result, changed: committed.changed };
    } finally {
      if (!finished) doc.abort(tx);
    }
  }

  private confirmationError(def: CommandDef, call: Call, key: string, session: Session, params: string): CommandError {
    const summary = call.summaries.join('; ');
    const request = this.opts.confirmations.request(def.name, key, call.summaries, session.id, params);
    const why = call.refused ? ` (the confirmation you gave could not be used: ${call.refused})` : '';
    const data = { confirmation: { id: request.id, summary: request.summary, expiresAt: request.expiresAt, state: request.state } };
    if (request.state === 'denied' && request.limited) {
      return new CommandError(
        'CONFIRMATION_REQUIRED',
        `${request.note}. Nothing has been changed. Wait until the person has answered those requests or they expire (${this.opts.confirmations.ttlSeconds} seconds), then ask again, and ask for less.`,
        { ...data, limited: true },
      );
    }
    if (request.state === 'denied' && request.note) {
      return new CommandError(
        'CONFIRMATION_REQUIRED',
        `this request (${request.id}) was denied without asking a person: ${request.note}. Nothing has been changed. Do not ask again until the person has said that this can be approved.`,
        data,
      );
    }
    if (request.state === 'denied') {
      return new CommandError(
        'CONFIRMATION_REQUIRED',
        `a person denied this request (${request.id}): ${summary}. Nothing has been changed. Do not ask again unless the person tells you to: the denial stands until ${request.id} expires, ` +
          `within ${this.opts.confirmations.ttlSeconds} seconds, and a changed project makes a new request.`,
        data,
      );
    }
    if (request.state === 'approved') {
      return new CommandError(
        'CONFIRMATION_REQUIRED',
        `a person approved this (${request.id}) but the call did not name it: repeat this exact call with "confirmation": "${request.id}". Nothing has been changed yet.`,
        data,
      );
    }
    return new CommandError(
      'CONFIRMATION_REQUIRED',
      `a person has to approve this first: ${summary}${why}. The request is ${request.id} and stays open for ${this.opts.confirmations.ttlSeconds} seconds. ` +
        `Nothing has been changed. After a person has approved it in the retro32 host, repeat this exact call with "confirmation": "${request.id}".`,
      data,
    );
  }

  /** Adds what every result carries and keeps results within bounds. */
  private finish(def: CommandDef, r: { result: JsonObject; changed: boolean }): JsonObject {
    const out: JsonObject = { ...r.result, revision: this.opts.doc.revision };
    if (def.mutates) out.changed = r.changed;
    const max = this.opts.maxResultChars ?? 1_000_000;
    if (JSON.stringify(out).length > max) {
      if (!def.mutates) {
        throw new CommandError('LIMIT_EXCEEDED', `${def.name} would return more than ${max} characters; ask for less (a path, a limit, a filter)`);
      }
      return {
        revision: out.revision as number,
        changed: r.changed,
        resultOmitted: true,
        note: `the result was larger than ${max} characters and is left out; the change was made`,
      } as JsonObject;
    }
    if (this.opts.validateResults) {
      const issues = validate(def.result, out);
      if (issues.length > 0) throw new CommandError('INTERNAL', `${def.name} returned a result that does not match its schema: ${formatIssues(issues)}`);
    }
    return out;
  }

  private batchCommand(): CommandDef {
    return defineCommand<{ commands: { method: string; params?: JsonObject }[] }>({
      name: 'commands.batch',
      title: 'Run several commands as one change',
      description:
        'Runs commands that edit the project (and reads) in order as ONE change: all of them are applied or none, the whole project is validated once at the end, and it makes one revision ' +
        '(one undo step). Inside a batch each command sees the changes of the ones before it. A batch cannot hold commands that act outside the project (open, save, run, test) or another batch. ' +
        'Use `ifRevision` and `dryRun` here, not on the commands inside. At most 200 commands.',
      scope: 'edit',
      transactional: true,
      confirms: true,
      params: S.obj({
        commands: S.arr(
          S.obj(
            { method: S.str({ min: 3, max: 64, description: 'The command name, for example entity.create.' }) },
            { params: S.free('The parameters of that command.') },
          ),
          { min: 1, max: BATCH_MAX },
        ),
      }),
      result: S.obj({
        results: S.arr(S.free(), { description: 'The result of each command, in order (without their own revision).' }),
        count: S.int(0, BATCH_MAX),
      }),
      examples: [
        {
          title: 'Add a scene and an entity in it',
          params: {
            commands: [
              { method: 'scene.create', params: { id: 'level2', name: 'Level 2' } },
              { method: 'entity.create', params: { scene: 'level2', name: 'Hero', components: { Transform2D: { position: [32, 32] } } } },
            ],
          },
        },
      ],
      handler: async (ctx, p) => {
        const inner = ctx.inner;
        if (!inner) throw new CommandError('INTERNAL', 'the batch has no runner');
        const results: JsonObject[] = [];
        for (const [i, c] of p.commands.entries()) {
          try {
            results.push(await inner.run(c.method, c.params ?? {}));
          } catch (e) {
            const err = toCommandError(e);
            if (err instanceof CommandError && err.code === 'INTERNAL') throw err;
            throw new CommandError(
              err.code,
              `command ${i + 1} of ${p.commands.length} (${c.method}) failed, so none of the batch was applied: ${err.message}`,
              {
                ...err.data,
                index: i,
                method: c.method,
              },
            );
          }
        }
        return { results, count: results.length };
      },
    });
  }
}
