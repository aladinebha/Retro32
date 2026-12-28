/**
 * Playing the project that is open in the editor.
 *
 * What happens when the person presses Play: the project's scripts are compiled in the page (a Worker, ADR 0014); the
 * game page is put in a frame on the runtime origin; the project and the compiled scripts are handed to it with
 * `putGame` and it stores them where its service worker serves them (ADR 0013); then `load` plays them like any other
 * game. Each step waits for the game page's answer, and a step that is not answered in time, or answered with a failure,
 * ends the attempt with a sentence the person can act on. The editor's project is never changed by playing.
 *
 * The frame is the least trusted part of the page. It can only reach the editor through `postMessage`, and every message
 * goes through `Inbox` (source and origin are checked by the frame's holder before that), so what a hostile game page
 * can do to the editor is fill the console with text, which is shown as text.
 *
 * The session keeps no DOM: the frame, the clock and the compiler are handed in, so the tests run the whole flow in
 * Node with a game page that is a few lines of code.
 */
import { artFilesOf, artProblems, type Files, type RObject, soundFilesOf, soundProblems } from '@retro32/commands';
import { type SavedPlace, savedPlace } from '@retro32/runtime/saves';
import { LIMITS } from '@retro32/scripting/limits';
import type { CompileResult, ScriptSource } from '@retro32/scripting/script-check';
import type { FromRuntime, ToRuntime } from '@retro32/scripting/shell-messages';
import {
  addLines,
  addLogs,
  type ConsoleState,
  clearConsole,
  compileLine,
  editGameId,
  emptyConsole,
  HEARTBEAT_MS,
  Inbox,
  LOAD_MS,
  type NewLine,
  placeText,
  recordLines,
  runtimeHead,
  runtimeLine,
  scriptSources,
  takesMouse,
} from './play-model.ts';
import { Store } from './store.ts';

export type Phase = 'idle' | 'compiling' | 'starting' | 'running' | 'error';

export type RuntimeStats = Extract<FromRuntime, { type: 'stats' }>['stats'];

export interface PlayState {
  phase: Phase;
  paused: boolean;
  /** The speed the person chose (the game runs at this multiple of real time). */
  speed: number;
  /** How loud the person wants to hear the game, 0 to 1. The game does not know it. */
  volume: number;
  /** The game's name, once it has loaded. */
  name: string | undefined;
  /** What the keys and the gamepad do in this game, once it has loaded. */
  controls: string;
  /** What the game page says about the renderer it chose, once it has said it. */
  renderer: string;
  /** The latest statistics the game page sent. */
  stats: RuntimeStats | undefined;
  /** The project's revision when the game was handed over: the screen says so when the project has moved on. */
  revision: number | undefined;
  /** Why nothing is running, in a sentence (phase `error`). */
  problem: string | undefined;
  /** The project's game has kept something when it was played here: a saved game, or variables that stay in a new one. */
  keeps: boolean;
  /** Where the saved game goes on, when there is one. */
  saved: SavedPlace | undefined;
}

export const IDLE: PlayState = {
  phase: 'idle',
  paused: false,
  speed: 1,
  volume: 1,
  name: undefined,
  controls: '',
  renderer: '',
  stats: undefined,
  revision: undefined,
  problem: undefined,
  keeps: false,
  saved: undefined,
};

/** Where the game's frame is: one runtime page at a time, on another origin than the editor's. */
export interface FramePort {
  /** Finds out where the game page is and checks that it may be used. Rejects with the reason, in a sentence. */
  prepare(): Promise<void>;
  /**
   * Puts a new game page in the frame, replacing the one there. What it sends goes to `receive`. `mouse`: the game takes the mouse for itself after a
   * click, so its page may ask the browser for it; no other game's page may.
   */
  mount(mouse: boolean): void;
  unmount(): void;
  post(message: ToRuntime): void;
  /** Gives the keyboard to the game. */
  focus(): void;
  /** Set by the session: the place a message from the frame is handed to. The message has not been checked yet. */
  receive: ((data: unknown) => void) | undefined;
}

export interface Timers {
  now(): number;
  after(ms: number, run: () => void): () => void;
  every(ms: number, run: () => void): () => void;
  /** Whether the editor's page is on screen; a hidden page's game does not report, and that is not a fault. */
  visible(): boolean;
}

export const browserTimers: Timers = {
  now: () => performance.now(),
  after: (ms, run) => {
    const t = setTimeout(run, ms);
    return () => clearTimeout(t);
  },
  every: (ms, run) => {
    const t = setInterval(run, ms);
    return () => clearInterval(t);
  },
  visible: () => document.visibilityState === 'visible',
};

export interface PlayDeps {
  /** The open project as it is now. */
  /** With `trial` the game begins from that record, in the middle: it is not the person's saved game, which stays as it is. */
  read(): { project: RObject; files: Files; revision: number; trial?: { record: string; note: string } | undefined };
  compiler: { compile(sources: readonly ScriptSource[]): Promise<CompileResult> };
  port: FramePort;
  timers?: Timers;
  /** Called first in every start: whatever is being typed must be in the project before the game is made from it. */
  before?: () => Promise<void>;
}

/** An attempt that ended in a way the person can be told about. `logged`: the console already has the details. */
class PlayFailure extends Error {
  override name = 'PlayFailure';
  readonly logged: boolean;
  constructor(message: string, logged = false) {
    super(message);
    this.logged = logged;
  }
}

interface Waiter {
  type: FromRuntime['type'];
  resolve(m: FromRuntime): void;
  reject(e: Error): void;
  cancel(): void;
}

type Of<T extends FromRuntime['type']> = Extract<FromRuntime, { type: T }>;

const sentence = (text: string): string => text.split('\n')[0] ?? text;

export class PlaySession {
  readonly state = new Store<PlayState>(IDLE);
  readonly console = new Store<ConsoleState>(emptyConsole());
  private readonly deps: PlayDeps;
  private readonly timers: Timers;
  private readonly inbox: Inbox;
  private readonly waiters = new Set<Waiter>();
  private generation = 0;
  /** A frame is in the page. */
  private mounted = false;
  /** That frame may ask for the mouse. */
  private mayTakeMouse = false;
  /** …and it has said it is up. */
  private up = false;
  /** The running game stopped reporting (a hung or crashed frame): only a new frame helps. */
  private silent = false;
  /** The person was told the game is silent (so, if it speaks again, told that it is back). */
  private silentNote = false;
  private expectReports = false;
  private lastHeard = 0;
  private cancelBeat: (() => void) | undefined;
  private disposed = false;
  /** The game that was handed over last, as the game page knows it. */
  private game = '';
  /** What that game kept, for the next time that it is played. It lasts as long as the project is open. */
  private kept: string | undefined;
  /** What was kept has been dropped, and the game that kept it may still run for a moment: what it saves now is not kept. */
  private forgotten = false;
  /** The game was begun in the middle to try something: what it saves is not what the person has reached. */
  private trying = false;

  constructor(deps: PlayDeps) {
    this.deps = deps;
    this.timers = deps.timers ?? browserTimers;
    this.inbox = new Inbox(() => this.timers.now(), {
      message: (m) => this.onMessage(m),
      refused: (reason, count) => this.line({ level: 'warn', text: `The game page sent a message that was refused (${count}): ${reason}` }),
      cutOff: (reason) => this.onCutOff(reason),
    });
    deps.port.receive = (data) => this.inbox.accept(data);
  }

  // -- What the person can ask for -----------------------------------------------------------------------------------

  /**
   * Plays the open project as it is now: Play, and Restart (a game that is running is replaced, so Restart plays the changes made since). It begins from the
   * start, with the variables that stay in a new game, or with `goOn` where it was saved.
   */
  async start({ goOn = false }: { goOn?: boolean } = {}): Promise<void> {
    if (this.disposed) return;
    const gen = ++this.generation;
    this.cancelWaiters(new PlayFailure('another attempt started'));
    this.beating();
    // The console shows this run and no other from the moment Play is pressed, not from when the typed text has been sent and checked (which can take seconds).
    this.console.set(clearConsole(this.console.get()));
    if (this.deps.before) {
      this.patch({ phase: 'compiling', problem: undefined });
      await this.deps.before().catch(() => undefined);
      if (gen !== this.generation || this.disposed) return;
    }
    const { project, files, revision, trial } = this.deps.read();
    const mouse = takesMouse(project);
    const reuse = this.up && !this.silent && this.mayTakeMouse === mouse;
    const afterSilence = this.mounted && this.silent;
    this.expectReports = false;
    this.trying = trial !== undefined;
    const record = trial?.record ?? this.kept;
    const goesOn = goOn || trial !== undefined;
    this.patch({ phase: 'compiling', problem: undefined, paused: false, stats: undefined, name: undefined, controls: '', revision });
    try {
      const { sources, problems } = scriptSources(project, files);
      if (problems.length > 0) {
        this.line(...problems.map((text): NewLine => ({ level: 'error', text })));
        throw new PlayFailure('The project lists a script it does not have. Nothing was started.', true);
      }
      const unseen = artProblems(project, files);
      if (unseen.length > 0) {
        this.line(...unseen.map((text): NewLine => ({ level: 'error', text })));
        throw new PlayFailure('A picture or a model of the project cannot be shown. Nothing was started.', true);
      }
      // A game without one of its sounds is still a game.
      this.line(...soundProblems(project, files).map((text): NewLine => ({ level: 'warn', text })));
      const compiled = sources.length > 0 ? await this.compile(sources) : { scripts: [], diagnostics: [] };
      if (gen !== this.generation) return;
      if (compiled.diagnostics.length > 0) {
        this.line(...compiled.diagnostics.map(compileLine));
        const n = compiled.diagnostics.length;
        throw new PlayFailure(
          `${n} problem${n === 1 ? '' : 's'} in the scripts, so nothing was started. Fix ${n === 1 ? 'it' : 'them'} and press Play again.`,
          true,
        );
      }
      const text = JSON.stringify(project);
      if (text.length > LIMITS.editProjectChars)
        throw new PlayFailure(`The project is too large to play from the editor (${text.length} characters; the limit is ${LIMITS.editProjectChars}).`);
      const game = editGameId(project.id);
      this.game = game;
      const held = (source: string) => {
        const data = files.get(source);
        return data instanceof Uint8Array ? [{ source, data }] : [];
      };
      const pictures = artFilesOf(project).flatMap(held);
      const sounds = soundFilesOf(project).flatMap(held);

      this.patch({ phase: 'starting' });
      if (!reuse) {
        this.dropFrame();
        // A frame that hung keeps its process for a moment; a new one right away could be put into it.
        if (afterSilence) await this.sleep(1000);
        if (gen !== this.generation) return;
        try {
          await this.deps.port.prepare();
        } catch (e) {
          throw new PlayFailure(`Playing is not available here: ${e instanceof Error ? e.message : String(e)}`);
        }
        if (gen !== this.generation) return;
        const hello = this.expect('ready');
        this.mountFrame(mouse);
        await hello;
      }
      if (gen !== this.generation) return;
      const handed = this.expect('gamePut');
      this.deps.port.post({
        type: 'putGame',
        game,
        project: text,
        scripts: compiled.scripts.map((s) => ({ id: s.id, code: s.code, ...(s.map ? { map: s.map } : {}) })),
        ...(pictures.length > 0 ? { pictures } : {}),
        ...(sounds.length > 0 ? { sounds } : {}),
      });
      const put = await handed;
      if (gen !== this.generation) return;
      if (!put.ok || put.game !== game) throw new PlayFailure(`The game page did not take the project: ${put.ok ? 'it named another game' : put.message}`);
      const loaded = this.expect('loaded');
      this.deps.port.post({ type: 'load', game, ...(record === undefined ? {} : { record, goOn: goesOn }) });
      const l = await loaded;
      if (gen !== this.generation) return;
      this.expectReports = true;
      this.lastHeard = this.timers.now();
      this.patch({ phase: 'running', name: l.name, controls: l.controls, paused: false });
      this.line(
        { level: 'system', text: `Started ${l.name}. ${l.controls}` },
        ...(trial ? [{ level: 'system' as const, text: trial.note }] : []),
        ...recordLines(l.record, goesOn),
      );
      const { speed, volume } = this.state.get();
      if (speed !== 1) this.deps.port.post({ type: 'speed', value: speed });
      if (volume !== 1) this.deps.port.post({ type: 'volume', value: volume });
      this.deps.port.focus();
    } catch (e) {
      if (gen !== this.generation) return;
      const failure = e instanceof PlayFailure ? e : new PlayFailure(`Playing failed: ${e instanceof Error ? e.message : String(e)}`);
      this.fail(failure.message, !failure.logged);
    }
  }

  /** Ends the game and takes its frame away. What the console shows stays. */
  stop(): void {
    if (this.disposed) return;
    this.generation++;
    this.cancelWaiters(new PlayFailure('stopped'));
    this.dropFrame();
    this.expectReports = false;
    this.patch({ phase: 'idle', problem: undefined, stats: undefined, paused: false, name: undefined, controls: '' });
  }

  togglePause(): void {
    if (this.state.get().phase !== 'running') return;
    this.deps.port.post({ type: 'pause', paused: !this.state.get().paused });
  }

  /** One step of the simulation (the game is paused first). */
  step(): void {
    if (this.state.get().phase !== 'running') return;
    this.deps.port.post({ type: 'step' });
  }

  setSpeed(value: number): void {
    if (!(value >= 0.1 && value <= 8)) return;
    this.patch({ speed: value });
    if (this.state.get().phase === 'running') this.deps.port.post({ type: 'speed', value });
  }

  /** How loud the game is heard here. It is remembered for the next game, and nothing in the project changes. */
  setVolume(value: number): void {
    if (!(value >= 0 && value <= 1)) return;
    this.patch({ volume: value });
    if (this.state.get().phase === 'running') this.deps.port.post({ type: 'volume', value });
  }

  /** Drops what the game has kept: played again, it begins as it does for somebody who has never seen it. */
  forget(): void {
    this.kept = undefined;
    this.forgotten = true;
    this.patch({ keeps: false, saved: undefined });
  }

  /** Gives the keyboard back to the game (after a button of the editor was pressed). */
  focusGame(): void {
    if (this.mounted && this.state.get().phase === 'running') this.deps.port.focus();
  }

  clearConsole(): void {
    this.console.set(clearConsole(this.console.get()));
  }

  /** Writes a line of the editor's own to the console. */
  note(text: string, level: 'system' | 'warn' | 'error' = 'system'): void {
    this.line({ level, text });
  }

  dispose(): void {
    if (this.disposed) return;
    this.stop();
    this.disposed = true;
    this.cancelBeat?.();
    this.cancelBeat = undefined;
    this.deps.port.receive = undefined;
  }

  // -- The steps ---------------------------------------------------------------------------------------------------

  private async compile(sources: readonly ScriptSource[]): Promise<CompileResult> {
    try {
      return await this.deps.compiler.compile(sources);
    } catch (e) {
      throw new PlayFailure(`The scripts could not be checked: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  private mountFrame(mouse: boolean): void {
    this.inbox.reset();
    this.deps.port.mount(mouse);
    this.mayTakeMouse = mouse;
    this.mounted = true;
    this.up = false;
    this.silent = false;
  }

  private dropFrame(): void {
    if (this.mounted) this.deps.port.unmount();
    this.inbox.close();
    this.mounted = false;
    this.up = false;
    this.silent = false;
    this.silentNote = false;
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((done) => {
      this.timers.after(ms, done);
    });
  }

  /** Waits for the next message of this type. Register before posting or mounting: the answer cannot arrive before the caller's code has run, but nothing may come between. */
  private expect<T extends FromRuntime['type']>(type: T): Promise<Of<T>> {
    const answer = new Promise<Of<T>>((resolve, reject) => {
      const waiter: Waiter = {
        type,
        resolve: (m) => resolve(m as Of<T>),
        reject,
        cancel: this.timers.after(LOAD_MS, () => {
          this.waiters.delete(waiter);
          reject(
            new PlayFailure(
              `The game page did not answer within ${LOAD_MS / 1000} seconds (waiting for "${type}"). It may have crashed or hung; the editor is not affected.`,
            ),
          );
        }),
      };
      this.waiters.add(waiter);
    });
    // Whoever awaits it handles a failure; one that is never awaited (the attempt ended first) must not be reported as unhandled.
    answer.catch(() => undefined);
    return answer;
  }

  private cancelWaiters(reason: Error): void {
    for (const w of [...this.waiters]) {
      w.cancel();
      this.waiters.delete(w);
      w.reject(reason);
    }
  }

  private settle(m: FromRuntime): void {
    for (const w of this.waiters) {
      if (w.type !== m.type) continue;
      w.cancel();
      this.waiters.delete(w);
      w.resolve(m);
      return;
    }
  }

  // -- What the game page says ---------------------------------------------------------------------------------------

  private onMessage(m: FromRuntime): void {
    this.lastHeard = this.timers.now();
    if (this.silent) {
      // It was only slow. What the person was told about silence is taken back.
      this.silent = false;
      if (this.state.get().phase === 'error' && this.silentNote) {
        this.silentNote = false;
        this.expectReports = true;
        this.patch({ phase: 'running', problem: undefined });
      }
    }
    switch (m.type) {
      case 'ready':
        this.up = true;
        this.patch({ renderer: m.diagnostics });
        this.settle(m);
        return;
      case 'loaded':
        this.forgotten = false;
        this.settle(m);
        return;
      case 'gamePut':
        this.settle(m);
        return;
      case 'stats':
        this.patch({ stats: m.stats, paused: m.stats.paused });
        return;
      case 'paused':
        this.patch({ paused: m.paused });
        return;
      case 'logs':
        this.console.set(addLogs(this.console.get(), m.logs, m.droppedLogs));
        return;
      case 'error': {
        this.line(runtimeLine(m.diagnostic));
        const running = this.state.get().phase === 'running';
        const detail = sentence(m.diagnostic.message);
        const problem = `${runtimeHead(m.diagnostic)}: ${detail}${/[.!?]$/.test(detail) ? '' : '.'} ${m.terminated ? 'The game was ended: press Restart.' : 'The game stopped: fix the script and press Restart.'}`;
        this.expectReports = false;
        if (running) this.patch({ phase: 'error', problem });
        this.cancelWaiters(new PlayFailure(problem, true));
        return;
      }
      case 'record':
        if (m.game === this.game) this.keep(m.record);
        else this.inbox.refuse('a saved game of another game');
        return;
      case 'dump':
      case 'reloaded':
        // Nothing here asks for these, so they are not an answer to anything.
        this.inbox.refuse(`an unrequested ${m.type}`);
        return;
    }
  }

  private keep(record: string): void {
    if (this.trying || this.forgotten) return;
    const saved = savedPlace(record);
    const before = this.state.get().saved;
    this.kept = record;
    // A record comes also when only a variable that is always kept has changed.
    if (saved && JSON.stringify(saved) !== JSON.stringify(before)) this.line({ level: 'system', text: `Saved ${placeText(saved)}.` });
    this.patch({ keeps: true, saved });
  }

  private onCutOff(reason: string): void {
    const problem = `The game page was removed: ${reason}.`;
    this.dropFrame();
    this.expectReports = false;
    this.line({ level: 'error', text: problem });
    this.cancelWaiters(new PlayFailure(problem, true));
    this.patch({ phase: 'error', problem, stats: undefined });
  }

  // -- Is the game still there -----------------------------------------------------------------------------------------

  private beating(): void {
    if (this.cancelBeat) return;
    this.cancelBeat = this.timers.every(1000, () => this.beat());
  }

  private beat(): void {
    const now = this.timers.now();
    // Time the page spent hidden does not count: a hidden page's game is not drawn, so it has nothing to report.
    if (!this.timers.visible()) {
      this.lastHeard = now;
      return;
    }
    if (!this.mounted || !this.expectReports || this.silent || this.state.get().phase !== 'running') return;
    if (now - this.lastHeard < HEARTBEAT_MS) return;
    this.silent = true;
    this.silentNote = true;
    this.expectReports = false;
    const problem = `The game has not reported for ${HEARTBEAT_MS / 1000} seconds: it may have crashed or hung (the editor is not affected). Press Restart to load it again.`;
    this.line({ level: 'error', text: problem });
    this.patch({ phase: 'error', problem });
  }

  // -- Bookkeeping -------------------------------------------------------------------------------------------------

  private fail(problem: string, log: boolean): void {
    if (log) this.line({ level: 'error', text: problem });
    this.expectReports = false;
    this.patch({ phase: 'error', problem });
  }

  private line(...lines: NewLine[]): void {
    this.console.set(addLines(this.console.get(), lines));
  }

  private patch(change: Partial<PlayState>): void {
    this.state.set({ ...this.state.get(), ...change });
  }
}
