/**
 * Wrapper for the core's `r32_game_*` WebAssembly exports (ABI version 2).
 * The core owns all game state; the host writes the project JSON once, then
 * calls `step` once per fixed step and `packet` once per displayed frame.
 */
import type { StepInput } from './input.ts';

export const EXPECTED_ABI = 2;

interface GameExports {
  memory: WebAssembly.Memory;
  r32_abi_version(): number;
  r32_packet_version(): number;
  r32_alloc(len: number): number;
  r32_game_load(len: number): number;
  r32_game_step(buttons: number, moveX: number, moveY: number, lookX: number, lookY: number): number;
  r32_game_packet(alpha: number): number;
  r32_game_packet_ptr(): number;
  r32_game_hash(): bigint;
  r32_game_tick(): number;
  r32_game_step_hz(): number;
  r32_game_max_steps(): number;
  r32_game_status(): number;
  r32_game_status_ptr(): number;
  r32_error_ptr(): number;
  r32_error_len(): number;
}

const REQUIRED: readonly (keyof GameExports)[] = [
  'memory',
  'r32_abi_version',
  'r32_packet_version',
  'r32_alloc',
  'r32_game_load',
  'r32_game_step',
  'r32_game_packet',
  'r32_game_packet_ptr',
  'r32_game_hash',
  'r32_game_tick',
  'r32_game_step_hz',
  'r32_game_max_steps',
  'r32_game_status',
  'r32_game_status_ptr',
  'r32_error_ptr',
  'r32_error_len',
];

/** Formats the core's 64-bit state hash like the replay files: 16 lowercase hex digits. */
export function formatHash(h: bigint): string {
  return BigInt.asUintN(64, h).toString(16).padStart(16, '0');
}

export class GameCore {
  private x: GameExports;
  private decoder = new TextDecoder();
  /** 4-byte aligned copy of the latest packet, reused between frames. */
  private scratch = new Uint8Array(new ArrayBuffer(4096));
  private loaded = false;

  private constructor(exports: GameExports) {
    this.x = exports;
  }

  static fromInstance(instance: WebAssembly.Instance): GameCore {
    const exp = instance.exports as Record<string, unknown>;
    const missing = REQUIRED.filter((k) => !(k in exp));
    if (missing.length > 0) throw new Error(`core module lacks ${missing.join(', ')}; is it older than ABI ${EXPECTED_ABI}?`);
    const core = new GameCore(exp as unknown as GameExports);
    const abi = core.x.r32_abi_version();
    if (abi !== EXPECTED_ABI) throw new Error(`core ABI ${abi} does not match expected ${EXPECTED_ABI}`);
    return core;
  }

  static async fromBytes(bytes: BufferSource): Promise<GameCore> {
    const { instance } = await WebAssembly.instantiate(bytes, {});
    return GameCore.fromInstance(instance);
  }

  static async fromUrl(url: string): Promise<GameCore> {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`failed to fetch ${url}: ${res.status}`);
    const { instance } = await WebAssembly.instantiateStreaming(res, {});
    return GameCore.fromInstance(instance);
  }

  get abiVersion(): number {
    return this.x.r32_abi_version();
  }

  get packetVersion(): string {
    const v = this.x.r32_packet_version();
    return `${v >>> 16}.${v & 0xffff}`;
  }

  /** Loads a project (JSON text) and starts its entry scene. Throws with the core's message on rejection. */
  load(projectJson: string): void {
    this.loaded = false;
    const bytes = new TextEncoder().encode(projectJson);
    const ptr = this.x.r32_alloc(bytes.length);
    if (ptr === 0) throw new Error(`project is too large (${bytes.length} bytes)`);
    new Uint8Array(this.x.memory.buffer, ptr, bytes.length).set(bytes);
    if (this.x.r32_game_load(bytes.length) !== 0) throw new Error(`core rejected the project: ${this.lastError()}`);
    this.loaded = true;
  }

  get isLoaded(): boolean {
    return this.loaded;
  }

  step(input: StepInput): void {
    const r = this.x.r32_game_step(input.buttons | 0, input.move[0], input.move[1], input.look[0], input.look[1]);
    if (r !== 0) throw new Error('step failed: no game is loaded');
  }

  /**
   * Builds the frame packet `alpha` (0..1) of the way from the previous step
   * to the current one. Returns a copy that stays valid until the next call.
   */
  packet(alpha: number): Uint8Array {
    const len = this.x.r32_game_packet(alpha);
    if (len === 0) throw new Error(`packet failed: ${this.lastError()}`);
    const ptr = this.x.r32_game_packet_ptr();
    if (this.scratch.byteLength < len) this.scratch = new Uint8Array(new ArrayBuffer(len * 2));
    const out = this.scratch.subarray(0, len);
    out.set(new Uint8Array(this.x.memory.buffer, ptr, len));
    return out;
  }

  /** State hash after the latest step (16 hex digits). */
  hash(): string {
    return formatHash(this.x.r32_game_hash());
  }

  get tick(): number {
    return this.x.r32_game_tick();
  }

  get stepHz(): number {
    return this.x.r32_game_step_hz();
  }

  get maxStepsPerFrame(): number {
    return this.x.r32_game_max_steps();
  }

  /** The game's status object (what its rules report: score, win state, ...). */
  status(): Record<string, unknown> {
    const len = this.x.r32_game_status();
    const ptr = this.x.r32_game_status_ptr();
    return JSON.parse(this.decoder.decode(new Uint8Array(this.x.memory.buffer, ptr, len))) as Record<string, unknown>;
  }

  private lastError(): string {
    const len = this.x.r32_error_len();
    if (len === 0) return 'unknown error';
    return this.decoder.decode(new Uint8Array(this.x.memory.buffer, this.x.r32_error_ptr(), len));
  }
}
