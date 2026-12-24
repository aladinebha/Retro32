/**
 * The editor's command host: the command layer put together for a page, the way `tools/src/headless/host.ts` puts it
 * together for a terminal. Everything the editor changes goes through `call`, which is one `Dispatcher` session with
 * the scopes `read`, `edit` and `run`. The editor reads the committed project from `doc` for display; it never writes
 * to it.
 *
 * What a person has to approve (the command layer asks with CONFIRMATION_REQUIRED) is held in `approvals`: the
 * interface shows each one with the command's own summary text and calls `answer`. Nothing approves by itself, and
 * autosave in particular asks like any other caller.
 */
import {
  type BuiltinInfo,
  CommandError,
  Confirmations,
  type Confirmations as ConfirmationsType,
  Dispatcher,
  Document,
  documentCommands,
  type JsonObject,
  makeSession,
  type ProjectStore,
  type RObject,
  type ScriptService,
  type Services,
  type Session,
} from '@retro32/commands';
import { type SchemaCheck, validateProjectWith } from '@retro32/protocol/project-validate';
import type { GameCore } from '@retro32/runtime';
import { Store } from './store.ts';

export interface HostOptions {
  store: ProjectStore;
  schemaCheck: SchemaCheck;
  projectSchema: JsonObject;
  scriptApi: string;
  engineVersion: string;
  builtins: readonly BuiltinInfo[];
  scripts?: ScriptService;
  /** A core of the engine for the commands, to ask how a character stands in the middle of a movement. */
  core?: () => Promise<GameCore>;
  now?: () => number;
  /** Milliseconds of quiet after a change before the project is saved. 0 turns autosave off. Default 1000. */
  autosaveMs?: number;
  /** Seconds a request for approval stays open. Default 900: a person may be away from the screen. */
  approvalSeconds?: number;
}

/** What the interface needs to know about the project's state. */
export interface HostState {
  /** Counts every change to the project (the command layer's revision); the viewport and panels redraw when it changes. */
  revision: number;
  open: boolean;
  /** There are changes that are not saved. */
  dirty: boolean;
  saving: boolean;
  /** Milliseconds since 1970 of the last successful save of this session, if any. */
  savedAt: number | undefined;
  /** The last problem saving, in a sentence; cleared by the next save. */
  saveError: string | undefined;
  undoLabel: string | undefined;
  redoLabel: string | undefined;
  /** Requests waiting for the person, oldest first. */
  approvals: readonly Approval[];
}

export interface Approval {
  /** The command layer's request id. */
  id: string;
  method: string;
  /** What will happen, in the command's own words. */
  summary: string;
  /** `autosave` asks while the person is doing something else; `action` asks because the person just pressed something. */
  origin: 'autosave' | 'action';
}

/** A command that failed, with the command layer's code and message. */
export class CallError extends Error {
  readonly code: string;
  readonly data: JsonObject | undefined;
  constructor(code: string, message: string, data?: JsonObject) {
    super(message);
    this.name = 'CallError';
    this.code = code;
    this.data = data;
  }
}

/** How a question ended: the person said yes, said no (or the screen was closed), or the project changed while it was open and the question no longer fits it. */
type Answer = 'approved' | 'declined' | 'stale';

interface Waiting extends Approval {
  /** The project's revision when the question was asked: an answer holds for that project and no other. */
  revision: number;
  settle(answer: Answer): void;
}

export class EditorHost {
  readonly doc: Document;
  readonly dispatcher: Dispatcher;
  readonly confirmations: ConfirmationsType;
  readonly session: Session;
  readonly state: Store<HostState>;
  /** Every command the dispatcher ran, newest last: method, whether it worked, the revision it left (for the console and the tests). */
  readonly log: { at: number; method: string; ok: boolean; code?: string; revision: number }[] = [];
  private readonly now: () => number;
  private readonly autosaveMs: number;
  private waiting: Waiting[] = [];
  private saveTimer: ReturnType<typeof setTimeout> | undefined;
  private saving: Promise<void> | undefined;
  private saveAgain = false;
  private savedAt: number | undefined;
  private saveError: string | undefined;
  /** Something that is not stored yet was changed by somebody else than the person at the screen. */
  private foreign = false;
  private disposed = false;

  constructor(options: HostOptions) {
    this.now = options.now ?? (() => Date.now());
    this.autosaveMs = options.autosaveMs ?? 1000;
    const services: Services = {
      now: this.now,
      engineVersion: options.engineVersion,
      projectSchema: options.projectSchema,
      scriptApi: options.scriptApi,
      builtins: options.builtins,
      store: options.store,
      ownChangesOnly: () => !this.foreign,
      ...(options.scripts ? { scripts: options.scripts } : {}),
      ...(options.core ? { core: options.core } : {}),
    };
    this.doc = new Document({ now: this.now, rules: { validate: (project: RObject) => validateProjectWith(options.schemaCheck, project) } });
    this.confirmations = new Confirmations({ now: this.now, ttlSeconds: options.approvalSeconds ?? 900 });
    this.dispatcher = new Dispatcher({
      doc: this.doc,
      confirmations: this.confirmations,
      services,
      commands: documentCommands,
      // One person at a mouse is not a flood; a drag makes dozens of calls a second.
      rate: { perSecond: 2000, burst: 2000 },
      audit: (r) => {
        this.log.push({ at: r.at, method: r.method, ok: r.ok, ...(r.code ? { code: r.code } : {}), revision: r.revisionAfter });
        if (this.log.length > 2000) this.log.splice(0, this.log.length - 2000);
        if (r.session !== this.session.id && r.revisionAfter !== r.revisionBefore) this.foreign = true;
      },
    });
    // The person at the screen: it is their project, so Undo takes back whatever was done last, also by somebody else.
    this.session = makeSession('editor', ['read', 'edit', 'run'], { label: 'editor', owner: true });
    this.state = new Store<HostState>(this.snapshot());
  }

  private snapshot(): HostState {
    return {
      revision: this.doc.revision,
      open: this.doc.isOpen,
      dirty: this.doc.isOpen && this.doc.dirty,
      saving: this.saving !== undefined,
      savedAt: this.savedAt,
      saveError: this.saveError,
      undoLabel: this.labelOf(this.doc.nextUndoOf()),
      redoLabel: this.labelOf(this.doc.nextRedoOf(this.session?.id ?? '')),
      approvals: this.waiting.map(({ id, method, summary, origin }) => ({ id, method, summary, origin })),
    };
  }

  /** What Undo and Redo say they do. A change of somebody else is named as theirs, so that nobody takes it back without knowing. */
  private labelOf(change: { summary: string; by: string; name?: string } | undefined): string | undefined {
    if (!change) return undefined;
    return change.by === this.session.id ? change.summary : `${change.summary} (made by ${change.name ?? change.by})`;
  }

  private publish(): void {
    if (this.disposed) return;
    const next = this.snapshot();
    const cur = this.state.get();
    const same =
      cur.revision === next.revision &&
      cur.open === next.open &&
      cur.dirty === next.dirty &&
      cur.saving === next.saving &&
      cur.savedAt === next.savedAt &&
      cur.saveError === next.saveError &&
      cur.undoLabel === next.undoLabel &&
      cur.redoLabel === next.redoLabel &&
      cur.approvals.length === next.approvals.length &&
      cur.approvals.every((a, i) => a.id === next.approvals[i]?.id);
    if (!same) this.state.set(next);
  }

  /** The committed project, for display only. */
  get project(): RObject {
    return this.doc.project;
  }

  get files(): ReadonlyMap<string, string> {
    return this.doc.files;
  }

  /**
   * Runs a command. When the command layer wants a person to approve it, the approval is queued for the interface and this
   * waits for the answer; if the person approves, the same call is repeated with the approval, and if they refuse it fails
   * with the code CONFIRMATION_REQUIRED and `declined` in its data.
   */
  async call(method: string, params: JsonObject = {}, options: { origin?: Approval['origin'] } = {}): Promise<JsonObject> {
    try {
      const result = await this.dispatcher.execute(method, params, this.session);
      this.afterCall(method);
      return result;
    } catch (e) {
      if (e instanceof CommandError && e.code === 'CONFIRMATION_REQUIRED') {
        const c = (e.data as { confirmation?: { id?: string; summary?: string; state?: string } } | undefined)?.confirmation;
        if (c?.id && c.state === 'pending') {
          const answer = await this.ask({ id: c.id, method, summary: c.summary ?? method, origin: options.origin ?? 'action' });
          if (answer === 'stale')
            throw new CallError(
              'CONFIRMATION_REQUIRED',
              'The project changed while the question was open, so nothing was saved; it is saved again a moment after the change.',
              {
                declined: true,
                stale: true,
              },
            );
          if (answer !== 'approved') throw new CallError('CONFIRMATION_REQUIRED', `${method} was not approved`, { declined: true });
          try {
            const result = await this.dispatcher.execute(method, { ...params, confirmation: c.id }, this.session);
            this.afterCall(method);
            return result;
          } catch (again) {
            this.publish();
            throw this.wrap(again);
          }
        }
      }
      this.publish();
      throw this.wrap(e);
    }
  }

  private wrap(e: unknown): CallError {
    if (e instanceof CallError) return e;
    if (e instanceof CommandError) return new CallError(e.code, e.message, e.data);
    return new CallError('INTERNAL', e instanceof Error ? e.message : String(e));
  }

  private afterCall(method: string): void {
    if (method !== 'project.save') this.scheduleSave();
    this.withdrawStale();
    this.publish();
  }

  private ask(a: Approval): Promise<Answer> {
    return new Promise((settle) => {
      this.waiting.push({ ...a, revision: this.doc.revision, settle });
      this.publish();
    });
  }

  /**
   * A question about saving was asked about the project as it was. When the project has changed since (an edit, an Undo that put things back
   * as they were stored), the question is about something that no longer exists: it goes away, and the save that waited for it ends. The change
   * that made it stale has set the next autosave going, which asks again if there is still something to ask.
   */
  private withdrawStale(): void {
    const stale = this.waiting.filter((w) => w.method === 'project.save' && w.revision !== this.doc.revision);
    if (stale.length === 0) return;
    this.waiting = this.waiting.filter((w) => !stale.includes(w));
    for (const w of stale) {
      this.confirmations.withdraw(w.id);
      w.settle('stale');
    }
  }

  /** The person's answer to the oldest request, or to the one with this id. */
  answer(id: string, approved: boolean): void {
    const w = this.waiting.find((x) => x.id === id);
    if (!w) return;
    this.waiting = this.waiting.filter((x) => x !== w);
    // Cancel is "not now", not "never": the request is taken back so that the next attempt asks again (a denial would stand until it expires).
    if (approved) this.confirmations.decide(w.id, true);
    else this.confirmations.withdraw(w.id);
    w.settle(approved ? 'approved' : 'declined');
    this.publish();
  }

  // -- saving --------------------------------------------------------------------------------

  private scheduleSave(): void {
    if (this.autosaveMs <= 0 || this.disposed) return;
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => {
      this.saveTimer = undefined;
      void this.save('autosave').catch(() => undefined);
    }, this.autosaveMs);
  }

  /** Saves now (and waits for a save that is already running). Resolves when the project is as saved as it can be; rejects with the reason. */
  async save(origin: Approval['origin'] = 'action'): Promise<void> {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = undefined;
    }
    if (this.saving) {
      this.saveAgain = true;
      return this.saving;
    }
    // A project that was never written (just created) needs its first save even though nothing changed since it was made.
    if (!this.doc.isOpen || (!this.doc.dirty && this.doc.disk !== undefined)) return;
    const run = (async () => {
      this.saveError = undefined;
      try {
        await this.call('project.save', {}, { origin });
        this.savedAt = this.now();
        if (!this.doc.dirty) this.foreign = false;
      } catch (e) {
        const declined = e instanceof CallError && e.data?.declined === true;
        const stale = e instanceof CallError && e.data?.stale === true;
        // A question that went stale is not a failure: the change that made it stale has already set the next autosave going.
        this.saveError = stale
          ? undefined
          : declined
            ? 'Saving needs your approval; the changes are not saved yet.'
            : e instanceof Error
              ? e.message
              : String(e);
        throw e;
      }
    })();
    this.saving = run.finally(() => {
      this.saving = undefined;
      this.publish();
      if (this.saveAgain && !this.disposed) {
        this.saveAgain = false;
        if (this.doc.isOpen && this.doc.dirty && this.saveError === undefined) this.scheduleSave();
      }
    });
    this.publish();
    return this.saving;
  }

  /** Stops timers and answers every waiting request with "no". The host cannot be used afterwards. */
  dispose(): void {
    this.disposed = true;
    if (this.saveTimer) clearTimeout(this.saveTimer);
    for (const w of this.waiting) {
      this.confirmations.withdraw(w.id);
      w.settle('declined');
    }
    this.waiting = [];
  }
}
