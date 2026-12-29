/**
 * Wrapper for the core's `r32_game_*` and `r32_s_*` WebAssembly exports (ABI
 * version 7). The core owns all game state; the host writes the project JSON
 * once, then calls `step` once per fixed step and `packet` once per displayed
 * frame. Scripted games step in two halves (`stepBegin`, `stepEnd`) with the
 * script calls (`scriptCall`, `scriptGet`, `scriptSet`, `scriptMath`) between.
 */

import { MAX_RECORD_BYTES } from '@retro32/protocol/limits';
import { DEVICES, POINTER, type StepInput } from './input.ts';

export { DEVICES };

export const EXPECTED_ABI = 7;

/** A step's input as the core takes it. */
export type InputNumbers = [buttons: number, moveX: number, moveY: number, lookX: number, lookY: number, pointerX: number, pointerY: number, pointer: number];

export function inputNumbers(i: StepInput): InputNumbers {
  const [x, y, state] = i.pointer ?? [0, 0, POINTER.gone];
  return [i.buttons | 0, i.move[0], i.move[1], i.look[0], i.look[1], x, y, state];
}

/** A step's input on its way to the Worker: what the core takes, and what the player used (its place in `DEVICES`), which only scripts ask for. */
export type SentNumbers = [...InputNumbers, device: number];

export const sentNumbers = (i: StepInput): SentNumbers => [...inputNumbers(i), Math.max(0, DEVICES.indexOf(i.device ?? 'keyboard'))];

interface GameExports {
  memory: WebAssembly.Memory;
  r32_abi_version(): number;
  r32_packet_version(): number;
  r32_alloc(len: number): number;
  r32_game_load(len: number): number;
  r32_game_record_put(len: number): number;
  r32_game_begin(goOn: number): number;
  r32_game_record(): number;
  r32_game_record_ptr(): number;
  r32_game_step(...input: InputNumbers): number;
  r32_game_packet(alpha: number): number;
  r32_game_packet_for(x: number, y: number, zoom: number, width: number, height: number, snap: number): number;
  r32_game_set_near(near: number): void;
  r32_game_left_out(): number;
  r32_game_packet_ptr(): number;
  r32_game_hash(): bigint;
  r32_game_tick(): number;
  r32_game_step_hz(): number;
  r32_game_max_steps(): number;
  r32_game_status(): number;
  r32_game_status_ptr(): number;
  r32_error_ptr(): number;
  r32_error_len(): number;
  r32_game_step_begin(...input: InputNumbers): number;
  r32_game_step_end(): number;
  r32_game_show_cinematic(index: number, seconds: number): number;
  r32_game_world_hash(): bigint;
  r32_s_in_ptr(): number;
  r32_s_in_cap(): number;
  r32_s_call(len: number): number;
  r32_s_out_ptr(): number;
  r32_s_alive(entity: number): number;
  r32_s_get(entity: number, prop: number): number;
  r32_s_set(entity: number, prop: number, value: number): number;
  r32_s_tile(entity: number, column: number, row: number): number;
  r32_s_set_tile(entity: number, column: number, row: number, tile: number): number;
  r32_s_math(op: number, a: number, b: number): number;
  r32_game_sounds(): number;
  r32_game_sounds_ptr(): number;
}

const REQUIRED: readonly (keyof GameExports)[] = [
  'memory',
  'r32_abi_version',
  'r32_packet_version',
  'r32_alloc',
  'r32_game_load',
  'r32_game_record_put',
  'r32_game_begin',
  'r32_game_record',
  'r32_game_record_ptr',
  'r32_game_step',
  'r32_game_packet',
  'r32_game_packet_for',
  'r32_game_set_near',
  'r32_game_left_out',
  'r32_game_packet_ptr',
  'r32_game_hash',
  'r32_game_tick',
  'r32_game_step_hz',
  'r32_game_max_steps',
  'r32_game_status',
  'r32_game_status_ptr',
  'r32_error_ptr',
  'r32_error_len',
  'r32_game_step_begin',
  'r32_game_step_end',
  'r32_game_show_cinematic',
  'r32_game_world_hash',
  'r32_s_in_ptr',
  'r32_s_in_cap',
  'r32_s_call',
  'r32_s_out_ptr',
  'r32_s_alive',
  'r32_s_get',
  'r32_s_set',
  'r32_s_tile',
  'r32_s_set_tile',
  'r32_s_math',
  'r32_game_sounds',
  'r32_game_sounds_ptr',
];

/** Operation numbers of `scriptMath` (see the core's `script` module). */
export const MATH_OPS = { sin: 0, cos: 1, tan: 2, atan2: 3, sqrt: 4, rngFloat: 10, rngU32: 11, rngBelow: 12, rngStir: 13 } as const;

/** Result of `scriptSet`: 0 on success, otherwise one of these codes. */
export const SET_ERRORS: Readonly<Record<number, string>> = {
  [-1]: 'no such entity',
  [-2]: 'the entity does not have that component',
  [-3]: 'the property is read-only',
  [-4]: 'the value is out of range or not finite',
  [-5]: 'unknown property',
  [-6]: 'no game is loaded',
  [-7]: 'the cell is too far away from cell 0, 0 (a tile map reaches 16384 cells to each side)',
  [-8]: 'too many different parts of tile maps were changed (4096 squares of 16 by 16 cells, and 1024 squares in one map)',
};

/** What `scriptTile` gives when there is no tile to give (a cell without a tile is -1). */
export const TILE_NO_MAP = -2;
export const TILE_BAD_CELL = -4;

/** How a host that puts its own camera into the packet looks at the world (see `packetFor`). */
export interface Look {
  /** The world point in the middle of the picture. */
  x: number;
  y: number;
  /** Pixels for one world unit. */
  zoom: number;
  /** The size of the picture in pixels: whole numbers from 1 to 4096. */
  width: number;
  height: number;
  /** Sprites are put on whole pixels. */
  snap: boolean;
}

/** What the core says to what was kept of earlier games (`readRecord`). */
export interface RecordInfo {
  /** The saved game that can be gone on with. */
  saved: {
    scene: string /** The thing at which the player comes in, or nothing. */;
    point: string /** How long it was played, in fixed steps. */;
    steps: number;
  } | null;
  /** Why the saved game cannot be used: it is damaged, was made by a newer version, belongs to another game, or its place is not in the game any more. */
  problem: { id: 'damaged' | 'newer' | 'foreign' | 'gone'; message: string } | null;
  /** What was in it and is not in the game any more: the game goes on without that. */
  notes: string[];
}

/** Formats the core's 64-bit state hash like the replay files: 16 lowercase hex digits. */
export function formatHash(h: bigint): string {
  return BigInt.asUintN(64, h).toString(16).padStart(16, '0');
}

export class GameCore {
  private x: GameExports;
  // Created with the core: scripts lock down the global scope later, and these must keep working.
  private decoder = new TextDecoder();
  private encoder = new TextEncoder();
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
    const bytes = this.encoder.encode(projectJson);
    const ptr = this.x.r32_alloc(bytes.length);
    if (ptr === 0) throw new Error(`project is too large (${bytes.length} bytes)`);
    new Uint8Array(this.x.memory.buffer, ptr, bytes.length).set(bytes);
    if (this.x.r32_game_load(bytes.length) !== 0) throw new Error(`core rejected the project: ${this.lastError()}`);
    this.loaded = true;
  }

  get isLoaded(): boolean {
    return this.loaded;
  }

  /** Hands in what a host has kept of earlier games (`takeRecord`), and tells what can be done with it. The running game does not change: see `begin`. */
  readRecord(text: string): RecordInfo {
    // A text that is too long is damaged: a part of it is enough for the core to see that.
    const bytes = this.encoder.encode(text.slice(0, MAX_RECORD_BYTES + 1));
    const ptr = this.x.r32_alloc(bytes.length);
    if (ptr === 0) throw new Error(`a saved game is too large (${bytes.length} bytes)`);
    new Uint8Array(this.x.memory.buffer, ptr, bytes.length).set(bytes);
    const len = this.x.r32_game_record_put(bytes.length);
    if (len === 0) throw new Error('a saved game was handed in, but no game is loaded');
    return JSON.parse(this.decoder.decode(new Uint8Array(this.x.memory.buffer, this.x.r32_game_status_ptr(), len))) as RecordInfo;
  }

  /** Begins the loaded game again: from the start, or with `goOn` where it was saved (`readRecord`). Says whether it goes on. */
  begin(goOn: boolean): boolean {
    const r = this.x.r32_game_begin(goOn ? 1 : 0);
    if (r < 0) throw new Error('begin failed: no game is loaded');
    return r === 1;
  }

  /**
   * What is to be kept when the game ends, if that has changed since the last call: the saved game and best scores. A game that wants to keep more
   * than there is room for gets a `RangeError`.
   */
  takeRecord(): string | undefined {
    const len = this.x.r32_game_record();
    if (len === 0) return undefined;
    if (len < 0) throw new RangeError(`the saved game would have ${-len} bytes, and at most ${MAX_RECORD_BYTES} are kept`);
    return this.decoder.decode(new Uint8Array(this.x.memory.buffer, this.x.r32_game_record_ptr(), len));
  }

  step(input: StepInput): void {
    const r = this.x.r32_game_step(...inputNumbers(input));
    if (r !== 0) throw new Error('step failed: no game is loaded');
  }

  /** First half of a step; gameplay code may now read events and change the world until `stepEnd`. */
  stepBegin(input: StepInput): void {
    const r = this.x.r32_game_step_begin(...inputNumbers(input));
    if (r !== 0) throw new Error('step failed: no game is loaded');
  }

  /** Second half of a step. Returns true when a scene was (re)loaded, so scripts must start again. */
  stepEnd(): boolean {
    const r = this.x.r32_game_step_end();
    if (r < 0) throw new Error('step failed: no game is loaded');
    return r === 1;
  }

  /** Runs a script request (JSON text) and returns the reply text. Error replies start with `{"e":`. */
  scriptCall(request: string): string {
    const bytes = this.encoder.encode(request);
    const cap = this.x.r32_s_in_cap();
    if (bytes.length > cap) throw new Error(`script request is larger than ${cap} bytes`);
    const ptr = this.x.r32_s_in_ptr();
    if (ptr === 0) throw new Error('script call failed: no game is loaded');
    new Uint8Array(this.x.memory.buffer, ptr, bytes.length).set(bytes);
    const len = this.x.r32_s_call(bytes.length);
    if (len < 0) throw new Error('script call failed: no game is loaded');
    return this.decoder.decode(new Uint8Array(this.x.memory.buffer, this.x.r32_s_out_ptr(), len));
  }

  /** Where the whole text of an entity is, seen from the entity: left, top, right and bottom in pixels. Undefined for an entity that has none. */
  textBox(entity: number): [number, number, number, number] | undefined {
    return (JSON.parse(this.scriptCall(JSON.stringify({ op: 'text', id: entity, box: true }))) as { box?: [number, number, number, number] }).box;
  }

  scriptAlive(entity: number): boolean {
    return this.x.r32_s_alive(entity) === 1;
  }

  /** Reads a component property; NaN when the entity, component or property is missing. */
  scriptGet(entity: number, prop: number): number {
    return this.x.r32_s_get(entity, prop);
  }

  /** Writes a component property. Returns 0 or a negative code (see `SET_ERRORS`). */
  scriptSet(entity: number, prop: number, value: number): number {
    return this.x.r32_s_set(entity, prop, value);
  }

  /** The tile in a cell of an entity's tile map: a frame number, -1 for none, `TILE_NO_MAP` or `TILE_BAD_CELL`. */
  scriptTile(entity: number, column: number, row: number): number {
    return this.x.r32_s_tile(entity, column, row);
  }

  /** Puts a tile into a cell (-1 takes it out). Returns 0 or a negative code (see `SET_ERRORS`). */
  scriptSetTile(entity: number, column: number, row: number, tile: number): number {
    return this.x.r32_s_set_tile(entity, column, row, tile);
  }

  /** Platform-independent math and seeded random draws (see `MATH_OPS`). */
  scriptMath(op: number, a = 0, b = 0): number {
    return this.x.r32_s_math(op, a, b);
  }

  /** Hash of the entities and components alone (16 hex digits), without game variables and rules. */
  worldHash(): string {
    return formatHash(this.x.r32_game_world_hash());
  }

  /** Shows a moment of a cinematic, in a new game: for whoever works on it. `index` is its place in the project. The next step goes on from there. */
  showCinematic(index: number, seconds: number): void {
    if (this.x.r32_game_show_cinematic(index, seconds) !== 0) throw new Error(`the project has no cinematic ${index}`);
  }

  /**
   * Builds the frame packet `alpha` (0..1) of the way from the previous step
   * to the current one. Returns a copy that stays valid until the next call.
   */
  packet(alpha: number): Uint8Array {
    return this.copyPacket(this.x.r32_game_packet(alpha));
  }

  /** Fine things are drawn only from `near` (0.1 to 1) times as far as the game says, in all packets from now on. It changes nothing in the game. */
  setNear(near: number): void {
    this.x.r32_game_set_near(near);
  }

  /**
   * Builds the frame packet for the current step with the tiles that `look` shows, for a host that puts its own camera
   * into the packet. Everything else in it is as in `packet(1)`, the game's camera too. Valid until the next call.
   */
  packetFor(look: Look): Uint8Array {
    return this.copyPacket(this.x.r32_game_packet_for(look.x, look.y, look.zoom, look.width, look.height, look.snap ? 1 : 0));
  }

  /** The last packet had to leave tiles out, because more were in view than a frame can hold. */
  get leftOut(): boolean {
    return this.x.r32_game_left_out() === 1;
  }

  private copyPacket(len: number): Uint8Array {
    if (len === 0) throw new Error(`packet failed: ${this.lastError()}`);
    const ptr = this.x.r32_game_packet_ptr();
    if (this.scratch.byteLength < len) this.scratch = new Uint8Array(new ArrayBuffer(len * 2));
    const out = this.scratch.subarray(0, len);
    out.set(new Uint8Array(this.x.memory.buffer, ptr, len));
    return out;
  }

  /**
   * What is heard now, in the numbers that `sound-list.ts` reads. A sound that begins is told once, so there is one reader.
   * Undefined in a game that has not used sound.
   */
  sounds(): Float64Array | undefined {
    const count = this.x.r32_game_sounds();
    return count === 0 ? undefined : new Float64Array(this.x.memory.buffer, this.x.r32_game_sounds_ptr(), count).slice();
  }

  /** State hash after the latest step (16 hex digits). */
  hash(): string {
    return formatHash(this.x.r32_game_hash());
  }

  get tick(): number {
    return this.x.r32_game_tick();
  }

  /** Size of the core's WebAssembly memory now (bytes); it grows in 64 KiB pages and never shrinks. */
  get memoryBytes(): number {
    return this.x.memory.buffer.byteLength;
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
