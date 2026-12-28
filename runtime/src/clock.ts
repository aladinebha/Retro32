/**
 * Fixed-step clock. The simulation advances in whole steps of 1/stepHz
 * seconds; the display runs at whatever rate the browser gives. Each frame
 * the host asks how many steps to run and how far (alpha, 0..1) the display
 * is between the last two steps, for render-only interpolation.
 *
 * - `paused`: no steps run; `stepOnce()` advances exactly one step.
 * - `timeScale`: slow motion or fast forward (applied to real time).
 * - Overload cap: at most `maxStepsPerFrame` steps per frame; time beyond
 *   that is dropped (counted in `droppedMs`) so a slow device slows the game
 *   down instead of spiralling into ever longer frames.
 */
export interface ClockOptions {
  stepHz: number;
  maxStepsPerFrame: number;
}

export interface Advance {
  steps: number;
  alpha: number;
}

/** Tolerance for floating-point error in accumulated frame times, in ms. */
const EPSILON_MS = 1e-6;

export class FixedStepClock {
  readonly stepMs: number;
  readonly maxStepsPerFrame: number;
  paused = false;
  timeScale = 1;
  /** Slow motion that the game itself has asked for; it comes on top of `timeScale`. */
  pace = 1;
  /** Simulated time thrown away because a frame needed more than the cap. */
  droppedMs = 0;
  private accumulator = 0;
  private last: number | undefined;
  private pendingSingle = 0;

  constructor(options: ClockOptions) {
    if (!(options.stepHz > 0)) throw new RangeError(`stepHz must be positive, got ${options.stepHz}`);
    if (!(options.maxStepsPerFrame >= 1)) throw new RangeError(`maxStepsPerFrame must be at least 1, got ${options.maxStepsPerFrame}`);
    this.stepMs = 1000 / options.stepHz;
    this.maxStepsPerFrame = Math.floor(options.maxStepsPerFrame);
  }

  /** Call once per displayed frame with a monotonic timestamp in ms. */
  advance(nowMs: number): Advance {
    const prev = this.last;
    this.last = nowMs;
    if (prev === undefined) return { steps: 0, alpha: 1 };
    if (this.paused) {
      const steps = this.pendingSingle;
      this.pendingSingle = 0;
      return { steps, alpha: 1 };
    }
    const elapsed = Math.max(0, nowMs - prev) * Math.max(0, this.timeScale * this.pace);
    this.accumulator += elapsed;
    // The epsilon keeps rounding error from losing a step when a frame lasts exactly n steps.
    let steps = Math.floor((this.accumulator + EPSILON_MS) / this.stepMs);
    this.accumulator = Math.max(0, this.accumulator - steps * this.stepMs);
    if (steps > this.maxStepsPerFrame) {
      this.droppedMs += (steps - this.maxStepsPerFrame) * this.stepMs;
      steps = this.maxStepsPerFrame;
    }
    return { steps, alpha: Math.min(1, this.accumulator / this.stepMs) };
  }

  /** While paused, runs exactly one step on the next `advance`. */
  stepOnce(): void {
    if (this.paused) this.pendingSingle++;
  }

  /** Forgets the last timestamp, e.g. after the page was hidden. */
  resetTiming(): void {
    this.last = undefined;
    this.accumulator = 0;
  }
}
