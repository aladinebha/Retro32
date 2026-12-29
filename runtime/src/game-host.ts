/**
 * Browser game loop: a fixed-step clock drives the simulation (through a
 * `SimulationPort`: the core and the game scripts, in a Worker), and the
 * renderer draws one interpolated packet per displayed frame. Input is
 * sampled once per step; gamepads are polled once per frame.
 */
import type { FrameStats, RenderResult } from '@retro32/renderer';
import { FixedStepClock } from './clock.ts';
import type { InputMapper, StepInput } from './input.ts';
import type { SimulationPort } from './sim-port.ts';

export interface FrameInfo {
  /** Steps run this frame (0 while paused, up to the project's `maxStepsPerFrame`). */
  steps: number;
  alpha: number;
  tick: number;
  packetBytes: number;
  /** Renderer statistics, or undefined when nothing was redrawn (paused, no change). */
  stats: FrameStats | undefined;
  /** CPU time of this frame's steps and of building the packet, in ms. */
  stepMs: number;
  packetMs: number;
}

/** What shows the game: a `GameScreen` does, and a `Renderer`. */
export interface Shows {
  render(packet: Uint8Array): Promise<RenderResult>;
  /** The game is in this scene now. It is told before the first picture of it. */
  enter?(scene: string): void;
}

/** What plays the sounds of the game (a `SoundPlayer` does). */
export interface Loudspeaker {
  /** Takes what is heard now, whenever it has changed (`readHeard` reads it). */
  hear(list: readonly number[]): void;
  /** The game is in this scene now. */
  enter?(scene: string): void;
  /** Stands still with the game. */
  setPaused(paused: boolean): void;
}

export interface GameHostOptions {
  sound?: Loudspeaker | undefined;
  /** Button action that toggles pause; `null` leaves every action to the game. Default "pause". */
  pauseAction?: string | null;
  onFrame?: (info: FrameInfo) => void;
  onPauseChange?: (paused: boolean) => void;
  /** What is to be kept when the game ends has changed: its saved game and its best scores, as one text. */
  onRecord?: ((record: string) => void) | undefined;
  /** The game is over, and the player wants the one that follows. Whoever returns true has taken over: the new game that began is not drawn. */
  onFinished?: (() => boolean) | undefined;
  /** The loop stops after an error and reports it here. */
  onError?: (error: Error) => void;
}

/** Keys that press a button of the page when it has the focus. */
const PRESSING = ['Space', 'Enter', 'NumpadEnter'];

/** Routes key events to the mapper, ignoring text fields, buttons of the page that are pressed, and shortcuts with modifiers. Returns a detach function. */
export function attachKeyboard(input: InputMapper, target: Window = window): () => void {
  const typing = (e: KeyboardEvent) => {
    const t = e.target as HTMLElement | null;
    if (t === null) return false;
    if (t.tagName === 'BUTTON' || t.tagName === 'SUMMARY') return PRESSING.includes(e.code);
    return t.tagName === 'INPUT' || t.tagName === 'SELECT' || t.tagName === 'TEXTAREA' || t.isContentEditable === true;
  };
  const down = (e: KeyboardEvent) => {
    // A Mac reports no key-up while the command key is down, so a key that is held now would stay held for ever.
    if (e.metaKey) input.releaseKeys();
    if (typing(e) || e.ctrlKey || e.metaKey || e.altKey) return;
    if (input.keyDown(e.code)) e.preventDefault();
  };
  // Key-up always counts, so a key can never stick after focus moved.
  const up = (e: KeyboardEvent) => {
    if (input.keyUp(e.code) && !typing(e)) e.preventDefault();
  };
  target.addEventListener('keydown', down);
  target.addEventListener('keyup', up);
  return () => {
    target.removeEventListener('keydown', down);
    target.removeEventListener('keyup', up);
  };
}

export class GameHost {
  readonly clock: FixedStepClock;
  readonly port: SimulationPort;
  readonly screen: Shows;
  readonly input: InputMapper;
  private opts: GameHostOptions;
  private running = false;
  /** Bumped by start() and stop(), so a frame still in flight when the loop restarts ends its own loop. */
  private generation = 0;
  /** Settles when the last frame the loop started has finished, so frames never overlap. */
  private settled: Promise<void> = Promise.resolve();
  private raf = 0;
  private dirty = true;
  private held = false;
  private detach: (() => void)[] = [];

  constructor(port: SimulationPort, screen: Shows, input: InputMapper, opts: GameHostOptions = {}) {
    this.port = port;
    this.screen = screen;
    this.input = input;
    this.opts = opts;
    this.clock = new FixedStepClock({ stepHz: port.stepHz, maxStepsPerFrame: port.maxStepsPerFrame });
    const pause = opts.pauseAction === undefined ? 'pause' : opts.pauseAction;
    input.onPress = pause
      ? (action) => {
          if (action === pause) this.setPaused(!this.clock.paused);
        }
      : undefined;
  }

  get paused(): boolean {
    return this.clock.paused;
  }

  setPaused(paused: boolean): void {
    if (this.clock.paused === paused) return;
    this.clock.paused = paused;
    // Presses around a pause (including the pause key itself) must not reach the game later.
    this.input.clearLatched();
    this.quiet();
    this.opts.onPauseChange?.(paused);
  }

  /**
   * The game waits while there is no picture of it: nothing shall happen to a player who sees nothing. It is not paused by the player, so it
   * goes on by itself with the step that comes next.
   */
  hold(held: boolean): void {
    if (this.held === held) return;
    this.held = held;
    this.input.clearLatched();
    this.clock.resetTiming();
    this.dirty = true;
    this.quiet();
  }

  /** Sounds stand still while the game does: paused, stopped, waiting for its picture, or on a page that nobody sees. */
  private quiet(): void {
    this.opts.sound?.setPaused(!this.running || this.clock.paused || this.held || document.visibilityState === 'hidden');
  }

  /** While paused, runs exactly one step on the next frame. */
  stepOnce(): void {
    this.clock.stepOnce();
  }

  /** Redraws on the next frame even when paused (e.g. after a canvas resize). */
  requestRedraw(): void {
    this.dirty = true;
  }

  /** Runs one displayed frame: steps as the clock allows, then renders. Exposed for tests. */
  async frame(now: number): Promise<FrameInfo> {
    this.input.poll();
    const { steps, alpha } = this.clock.advance(now);
    const inputs: StepInput[] = [];
    for (let i = 0; i < steps; i++) inputs.push(this.input.sample());
    const idle = steps === 0 && this.clock.paused && !this.dirty;
    const done = await this.port.advance(inputs, idle ? undefined : alpha);
    if (done.scene !== undefined) {
      this.screen.enter?.(done.scene);
      this.opts.sound?.enter?.(done.scene);
    }
    this.clock.pace = done.pace ?? 1;
    if (done.heard) this.opts.sound?.hear(done.heard);
    // Before the picture: what was saved stays saved when it cannot be drawn.
    if (done.record !== undefined) this.opts.onRecord?.(done.record);
    const info: FrameInfo = { steps, alpha, tick: done.tick, packetBytes: 0, stats: undefined, stepMs: done.stepMs, packetMs: done.packetMs };
    if (done.finished && this.opts.onFinished?.()) return info;
    if (!done.packet) return info;
    info.packetBytes = done.packet.byteLength;
    const res = await this.screen.render(done.packet);
    if (res.ok) {
      info.stats = res.stats;
      this.dirty = false;
    } else if (!res.lost) {
      throw new Error(`frame rejected: ${res.error}`);
    }
    return info;
  }

  /** Starts the requestAnimationFrame loop and the keyboard, focus and visibility listeners. */
  start(): void {
    if (this.running) return;
    this.running = true;
    const generation = ++this.generation;
    const current = () => this.running && this.generation === generation;
    this.clock.resetTiming();
    this.quiet();
    this.dirty = true;
    let latest = 0;
    let waits = false;
    const loop = async (now: number) => {
      if (!current()) return;
      // The next picture is asked for before this one is made: when one takes a little longer than the screen gives it, the next begins as soon as it is
      // done, and not at the beat of the screen after that, which would be half as many pictures.
      this.raf = requestAnimationFrame(loop);
      latest = now;
      if (waits) return;
      waits = true;
      // The picture before this one, or one of a stopped loop, may still be in the making.
      await this.settled;
      waits = false;
      if (!current() || this.held) return;
      const run = this.frame(latest);
      this.settled = run.then(
        () => undefined,
        () => undefined,
      );
      try {
        const info = await run;
        if (current()) this.opts.onFrame?.(info);
      } catch (e) {
        if (!current()) return;
        this.stop();
        this.opts.onError?.(e instanceof Error ? e : new Error(String(e)));
      }
    };
    this.raf = requestAnimationFrame(loop);
    // A hidden page gets no frames: forget the gap instead of fast-forwarding through it.
    const onVisibility = () => {
      this.input.releaseAll();
      this.clock.resetTiming();
      this.quiet();
    };
    const onBlur = () => this.input.releaseAll();
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('blur', onBlur);
    this.detach.push(
      attachKeyboard(this.input),
      () => document.removeEventListener('visibilitychange', onVisibility),
      () => window.removeEventListener('blur', onBlur),
    );
  }

  stop(): void {
    this.running = false;
    this.generation++;
    this.quiet();
    cancelAnimationFrame(this.raf);
    for (const d of this.detach.splice(0)) d();
    this.input.releaseAll();
  }
}
