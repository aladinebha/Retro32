/**
 * The script that is open in the code editor: the text the person is typing, and how it gets into the project.
 *
 * Typing is not a command per key. The text is sent to the command layer as one `script.write` a moment after the
 * person pauses (and at once when something needs the project to be up to date: Play, undo, leaving), so the project's
 * history has one step per burst of typing, and the compiler's problems come back with each write. The text on the
 * screen is the editor's until it is sent; when the project changes under the buffer (an undo of a script change), the
 * buffer takes the project's text, and `epoch` tells the editor to show it.
 */
import type { JsonObject } from '@retro32/commands';
import type { EditorHost } from './host.ts';
import { normalizeText, type Problem, problemsOf } from './script-model.ts';
import { Store } from './store.ts';

export interface BufferState {
  /** The script that is open, or `undefined`. */
  path: string | undefined;
  /** What the editor shows (line ends as `\n`). */
  text: string;
  /** The text is not in the project yet. */
  dirty: boolean;
  /** A `script.write` is under way. */
  saving: boolean;
  /** Why the last write failed, in a sentence. */
  error: string | undefined;
  /** The compiler's problems with `checked`, by position. */
  problems: readonly Problem[];
  /** The text the problems are about; they only fit the editor while it shows exactly this text. */
  checked: string | undefined;
  /** The compiler is looking at the script. */
  checking: boolean;
  /** Why the compiler could not look, in a sentence. */
  checkError: string | undefined;
  /** Counts the times `text` was replaced from outside the editor (a script was opened, an undo changed it): the editor shows `text` again. */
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
  checked: undefined,
  checking: false,
  checkError: undefined,
  epoch: 0,
  at: undefined,
};

const messageOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));

export class ScriptBuffer {
  readonly state = new Store<BufferState>(EMPTY);
  private readonly host: EditorHost;
  private readonly debounceMs: number;
  /** The file's text as the project has it (with its own line ends), as far as this buffer knows. */
  private committed = '';
  private writing = false;
  private chain: Promise<void> = Promise.resolve();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private checkSeq = 0;
  private nonce = 0;
  private readonly unsubscribe: () => void;

  constructor(host: EditorHost, options: BufferOptions = {}) {
    this.host = host;
    this.debounceMs = options.debounceMs ?? 600;
    this.unsubscribe = host.state.subscribe(() => this.follow());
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
   * Opens a script (and brings `at`, a line and a column, to the person's attention). What was open is sent first; if that
   * cannot be sent, nothing changes and this says no. No also when the project has no such script.
   */
  async open(path: string, at?: { line: number; column: number }): Promise<boolean> {
    const cur = this.state.get();
    if (cur.path === path) {
      if (at) this.patch({ at: { ...at, nonce: ++this.nonce } });
      return true;
    }
    if (cur.path !== undefined && !(await this.settle())) return false;
    const file = this.host.files.get(path);
    if (file === undefined) return false;
    this.committed = file;
    const prev = this.state.get();
    this.state.set({
      ...EMPTY,
      path,
      text: normalizeText(file),
      checking: true,
      epoch: prev.epoch + 1,
      at: at ? { ...at, nonce: ++this.nonce } : undefined,
    });
    void this.check();
    return true;
  }

  /** Sends what is typed and closes the script. Says no, and keeps the script open, if what is typed cannot be sent. */
  async close(): Promise<boolean> {
    if (this.state.get().path === undefined) return true;
    if (!(await this.settle())) return false;
    this.checkSeq++;
    this.state.set({ ...EMPTY, epoch: this.state.get().epoch + 1 });
    return true;
  }

  /** The script is gone from the project (deleted, or its creation undone): nothing is left to send. */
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
    const dirty = text !== normalizeText(this.committed);
    // The problems stay where they are: the editor moves them along with the text, and they are replaced when the next check is done.
    this.patch({ text, dirty, ...(dirty ? {} : { error: undefined }) });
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
      if (s.error !== undefined) return false;
    }
    return !this.state.get().dirty;
  }

  private commit(): Promise<void> {
    this.clearTimer();
    this.chain = this.chain.then(() => this.write());
    return this.chain;
  }

  private async write(): Promise<void> {
    const s = this.state.get();
    const path = s.path;
    if (path === undefined || !s.dirty) return;
    const text = s.text;
    this.writing = true;
    this.patch({ saving: true, error: undefined });
    let ok = false;
    try {
      const r = await this.host.call('script.write', { path, source: text });
      ok = true;
      this.committed = text;
      this.checkSeq++;
      const now = this.state.get();
      if (now.path === path) {
        this.patch({
          problems: problemsOf((r.diagnostics ?? []) as unknown as { file: string; code: string; line: number; column: number; message: string }[], path),
          checked: text,
          checking: false,
          checkError: undefined,
        });
      }
    } catch (e) {
      this.patch({ error: messageOf(e) });
    } finally {
      this.writing = false;
      const now = this.state.get();
      const dirty = now.path !== undefined && now.text !== normalizeText(this.committed);
      this.patch({ saving: false, dirty });
      // The person kept typing while the text was on its way.
      if (ok && dirty) this.schedule();
    }
  }

  // -- looking at the script -------------------------------------------------------------------------

  /** Asks the compiler about the script as the project has it. */
  private async check(): Promise<void> {
    const seq = ++this.checkSeq;
    const path = this.state.get().path;
    if (path === undefined) return;
    const text = normalizeText(this.committed);
    this.patch({ checking: true });
    try {
      const r = (await this.host.call('script.validate', { path })) as JsonObject;
      if (seq !== this.checkSeq || this.state.get().path !== path) return;
      this.patch({
        problems: problemsOf((r.diagnostics ?? []) as unknown as { file: string; code: string; line: number; column: number; message: string }[], path),
        checked: text,
        checking: false,
        checkError: undefined,
      });
    } catch (e) {
      if (seq !== this.checkSeq || this.state.get().path !== path) return;
      this.patch({ checking: false, checkError: messageOf(e) });
    }
  }

  // -- the project changed ---------------------------------------------------------------------------

  /** The project announced a change: if it changed the open script (an undo, a redo), show what the project has now. */
  private follow(): void {
    const s = this.state.get();
    if (s.path === undefined) return;
    const file = this.host.files.get(s.path);
    if (file === undefined) {
      if (!this.writing) this.drop();
      return;
    }
    // Our own write, or text the person typed that has not been sent yet: that is the newer one.
    if (this.writing || s.dirty || file === this.committed) return;
    this.committed = file;
    const text = normalizeText(file);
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
