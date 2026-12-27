/**
 * A text that is open in the editor, a script or a dialogue: what the person is typing, and how it gets into the project.
 *
 * Typing is not a command per key. The text is sent to the command layer as one command a moment after the person pauses (and
 * at once when something needs the project to be up to date: Play, undo, leaving), so the project's history has one step per
 * burst of typing, and what is wrong with the text comes back with each write. The text on the screen is the editor's until it
 * is sent; when the project changes under the buffer (an undo of a change to the text), the buffer takes the project's text, and
 * `epoch` tells the editor to show it.
 */
import type { EditorHost } from './host.ts';
import type { Problem } from './script-model.ts';
import { Store } from './store.ts';

export interface BufferState {
  /** Which text is open (the file of a script, the id of a dialogue), or `undefined`. */
  path: string | undefined;
  /** What the editor shows (line ends as `\n`). */
  text: string;
  /** The text is not in the project yet. */
  dirty: boolean;
  /** A write is under way. */
  saving: boolean;
  /** Why the last write failed, in a sentence. */
  error: string | undefined;
  /** What was found in `checked`, by position. */
  problems: readonly Problem[];
  /** The text has mistakes that the project does not take: it stays here, and is sent when they are gone. */
  refused: boolean;
  /** The text the problems are about; they only fit the editor while it shows exactly this text. */
  checked: string | undefined;
  /** Somebody is looking at the text. */
  checking: boolean;
  /** Why nobody could look, in a sentence. */
  checkError: string | undefined;
  /** Counts the times `text` was replaced from outside the editor (another one was opened, an undo changed it): the editor shows `text` again. */
  epoch: number;
  /** A place the editor should bring to the person's attention (a console line that was clicked); `nonce` makes the same place a new request. */
  at: { line: number; column: number; nonce: number } | undefined;
}

export interface BufferOptions {
  /** Milliseconds of quiet after typing before the text is sent. Default 600. */
  debounceMs?: number;
}

const EMPTY: BufferState = {
  path: undefined,
  text: '',
  dirty: false,
  saving: false,
  error: undefined,
  problems: [],
  refused: false,
  checked: undefined,
  checking: false,
  checkError: undefined,
  epoch: 0,
  at: undefined,
};

const messageOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** What became of a text that was sent, and what was found in it. */
export interface Sent {
  problems: readonly Problem[];
  /** The project did not take it, because of the problems. */
  refused?: boolean;
}

export abstract class TextBuffer {
  readonly state = new Store<BufferState>(EMPTY);
  protected readonly host: EditorHost;
  private readonly debounceMs: number;
  /** The text as the project has it, as far as this buffer knows. */
  private committed = '';
  /** The text that was shown or sent last: what differs from it is not in the project yet. The project may write the same text in another way. */
  private sent = '';
  private writing = false;
  private chain: Promise<void> = Promise.resolve();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private checkSeq = 0;
  private nonce = 0;
  /** What else of the project the text was held against. */
  private held: readonly unknown[] = [];
  private readonly unsubscribe: () => void;

  constructor(host: EditorHost, options: BufferOptions = {}) {
    this.host = host;
    this.debounceMs = options.debounceMs ?? 600;
    this.unsubscribe = host.state.subscribe(() => this.follow());
  }

  /** The text as the project has it now; `undefined` when it has none by that name. */
  protected abstract stored(path: string): string | undefined;
  /** Puts a text into the project. What it throws is why that could not be done. */
  protected abstract send(path: string, text: string): Promise<Sent>;
  /** Looks at the text that the project has. */
  protected abstract look(path: string): Promise<readonly Problem[]>;
  /** What else of the project decides what is wrong with the text: the declarations of its variables, and what a kind of text adds. */
  protected around(_path: string): readonly unknown[] {
    return [this.host.project.variables];
  }
  /** A stored text as the editor shows it. */
  protected shown(text: string): string {
    return text;
  }
  /** What was typed the last time and the project did not take. */
  protected draft(_path: string): string | undefined {
    return undefined;
  }
  /** Whether a text that the project does not take may be left: somebody keeps it. */
  protected keeps(_path: string): boolean {
    return false;
  }

  get path(): string | undefined {
    return this.state.get().path;
  }

  /** There is text that is not in the project yet (or on its way there). */
  get pending(): boolean {
    const s = this.state.get();
    return s.dirty || s.saving;
  }

  private patch(change: Partial<BufferState>): void {
    this.state.set({ ...this.state.get(), ...change });
  }

  private clearTimer(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
  }

  private schedule(): void {
    this.clearTimer();
    this.timer = setTimeout(() => {
      this.timer = undefined;
      void this.commit();
    }, this.debounceMs);
  }

  // -- opening and closing -------------------------------------------------------------------------

  /**
   * Opens a text (and brings `at`, a line and a column, to the person's attention). What was open is sent first; if that
   * cannot be sent, nothing changes and this says no. No also when the project has no such text.
   */
  async open(path: string, at?: { line: number; column: number }): Promise<boolean> {
    const cur = this.state.get();
    if (cur.path === path) {
      if (at) this.patch({ at: { ...at, nonce: ++this.nonce } });
      return true;
    }
    if (!(await this.leave())) return false;
    const text = this.stored(path);
    if (text === undefined) return false;
    this.committed = text;
    this.sent = this.shown(text);
    this.held = this.around(path);
    const draft = this.draft(path);
    const dirty = draft !== undefined && draft !== this.sent;
    this.state.set({
      ...EMPTY,
      path,
      text: dirty ? draft : this.sent,
      dirty,
      checking: !dirty,
      epoch: this.state.get().epoch + 1,
      at: at ? { ...at, nonce: ++this.nonce } : undefined,
    });
    if (dirty) void this.commit();
    else void this.check();
    return true;
  }

  /** Sends what is typed and closes the text. Says no, and keeps it open, if what is typed cannot be sent. */
  async close(): Promise<boolean> {
    if (this.state.get().path === undefined) return true;
    if (!(await this.leave())) return false;
    this.drop();
    return true;
  }

  /** Whether nothing of the open text gets lost when another one takes its place. */
  private async leave(): Promise<boolean> {
    const { path } = this.state.get();
    return path === undefined || (await this.settle()) || (this.state.get().refused && this.keeps(path));
  }

  /** Closes what is open (or gone from the project: deleted, or its creation undone). Nothing is left to send. */
  private drop(): void {
    this.clearTimer();
    this.checkSeq++;
    this.state.set({ ...EMPTY, epoch: this.state.get().epoch + 1 });
  }

  // -- typing --------------------------------------------------------------------------------------

  /** The editor's text changed. */
  type(text: string): void {
    const s = this.state.get();
    if (s.path === undefined || text === s.text) return;
    const dirty = text !== this.sent;
    // The problems stay where they are: the editor moves them along with the text, and they are replaced when the next check is done.
    this.patch({ text, dirty, ...(dirty ? {} : { error: undefined, refused: false }) });
    if (dirty) this.schedule();
    else this.clearTimer();
  }

  /** Sends what is typed now, and waits until the project has it (and for a write that was already under way). */
  async flush(): Promise<void> {
    await this.settle();
  }

  /** Sends what is typed until there is nothing left to send; false when something cannot be sent. */
  private async settle(): Promise<boolean> {
    for (let i = 0; i < 6; i++) {
      this.clearTimer();
      if (this.state.get().dirty) await this.commit();
      else await this.chain;
      const s = this.state.get();
      if (!s.dirty) return true;
      // A write that was tried just now and failed would fail again.
      if (s.error !== undefined || s.refused) return false;
    }
    return !this.state.get().dirty;
  }

  /** Sends the text; `again` also when the project has it already. */
  protected commit(again = false): Promise<void> {
    this.clearTimer();
    this.chain = this.chain.then(() => this.write(again));
    return this.chain;
  }

  private async write(again: boolean): Promise<void> {
    const s = this.state.get();
    const path = s.path;
    if (path === undefined || (!s.dirty && !again)) return;
    const text = s.text;
    this.writing = true;
    this.patch({ saving: true, error: undefined });
    let ok = false;
    try {
      const { problems, refused = false } = await this.send(path, text);
      ok = !refused;
      if (ok) {
        this.sent = text;
        this.committed = this.stored(path) ?? text;
      }
      this.checkSeq++;
      if (this.state.get().path === path) this.patch({ problems, refused, checked: text, checking: false, checkError: undefined });
    } catch (e) {
      this.patch({ error: messageOf(e) });
    } finally {
      this.writing = false;
      const now = this.state.get();
      const dirty = now.path !== undefined && now.text !== this.sent;
      this.patch({ saving: false, dirty });
      // The person kept typing while the text was on its way.
      if (ok && dirty) this.schedule();
    }
  }

  // -- looking at the text ---------------------------------------------------------------------------

  /** Asks what there is to say about the text as the project has it. */
  private async check(): Promise<void> {
    const seq = ++this.checkSeq;
    const path = this.state.get().path;
    if (path === undefined) return;
    const text = this.sent;
    this.patch({ checking: true });
    const outdated = (): boolean => seq !== this.checkSeq || this.state.get().path !== path;
    try {
      const problems = await this.look(path);
      if (!outdated()) this.patch({ problems, checked: text, checking: false, checkError: undefined });
    } catch (e) {
      if (!outdated()) this.patch({ checking: false, checkError: messageOf(e) });
    }
  }

  // -- the project changed ---------------------------------------------------------------------------

  /** The project announced a change: if it changed the open text (an undo, a redo), show what the project has now. */
  private follow(): void {
    const s = this.state.get();
    if (s.path === undefined) return;
    const stored = this.stored(s.path);
    if (stored === undefined) {
      if (!this.writing) this.drop();
      return;
    }
    const around = this.around(s.path);
    const others = around.length !== this.held.length || around.some((part, i) => part !== this.held[i]);
    this.held = around;
    // Somebody has declared a variable, or changed a script that this one uses: that may have been all that was wrong with the text, or all that was right.
    if (others && !this.writing && stored === this.committed) {
      if (s.refused) void this.commit();
      else if (!s.dirty) void this.check();
    }
    // Our own write, or text the person typed that has not been sent yet: that is the newer one.
    if (this.writing || s.dirty || stored === this.committed) return;
    this.committed = stored;
    const text = this.shown(stored);
    this.sent = text;
    if (text === s.text) return;
    this.state.set({ ...EMPTY, path: s.path, text, checking: true, epoch: s.epoch + 1 });
    void this.check();
  }

  dispose(): void {
    this.clearTimer();
    this.unsubscribe();
    this.checkSeq++;
  }
}
