/**
 * The simulation as the game loop sees it: something that runs fixed steps
 * and returns a packet to draw. The loop never touches the core directly,
 * because in the browser the core runs in a Worker next to the game scripts
 * and every call crosses a message boundary.
 */
import type { GameCore } from './engine.ts';
import type { StepInput } from './input.ts';
import { splitSounds } from './sound-list.ts';

export interface PortFrame {
  /** The tick after the last step of this frame. */
  tick: number;
  /** The packet to draw, if one was asked for. */
  packet: Uint8Array | undefined;
  /** The scene that the game is in, if it came there in this frame. */
  scene?: string | undefined;
  /** What is heard now (`readHeard` reads it), if that has changed. */
  heard?: number[] | undefined;
  /** What is to be kept when the game ends, if that has changed: a text for `GameCore.readRecord`. */
  record?: string | undefined;
  /** The game is over, and the player wants the one that follows. */
  finished?: boolean | undefined;
  /** How fast the next steps should come: 0.2 is a fifth of the speed. Left out, as fast as the game is made. */
  pace?: number | undefined;
  /** CPU time of the steps (including the scripts) and of building the packet, in ms. */
  stepMs: number;
  packetMs: number;
}

export interface SimulationPort {
  readonly stepHz: number;
  readonly maxStepsPerFrame: number;
  /** Runs one step per input, then builds a packet for interpolation factor `alpha` unless it is `undefined`. */
  advance(inputs: readonly StepInput[], alpha: number | undefined): Promise<PortFrame>;
}

/** A port over a core in this thread, for tools and tests (and games without scripts). */
export class LocalPort implements SimulationPort {
  readonly core: GameCore;
  constructor(core: GameCore) {
    this.core = core;
  }
  get stepHz(): number {
    return this.core.stepHz;
  }
  get maxStepsPerFrame(): number {
    return this.core.maxStepsPerFrame;
  }
  advance(inputs: readonly StepInput[], alpha: number | undefined): Promise<PortFrame> {
    const t0 = performance.now();
    for (const input of inputs) this.core.step(input);
    const t1 = performance.now();
    const packet = alpha === undefined ? undefined : this.core.packet(alpha);
    const sounds = this.core.sounds();
    return Promise.resolve({
      tick: this.core.tick,
      packet,
      heard: sounds && splitSounds(sounds).heard,
      record: this.core.takeRecord(),
      stepMs: t1 - t0,
      packetMs: performance.now() - t1,
    });
  }
}
