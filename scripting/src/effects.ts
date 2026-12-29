/**
 * Effects made with Effekseer: hits, sparks, smoke, magic. Effekseer works out where every spark is; it runs here, in the script Worker, and is given a
 * drawing context that draws nothing and notes down what should be drawn (`effects-paper.ts`). That goes into the packet of the frame, and the renderer
 * draws it with everything else, in WebGPU as in WebGL2. Effects are only to be seen: nothing in a game can meet them, and they are not in its hash.
 */
import { EFFECT_DRAW_RECORD_SIZE, EFFECTS_3D_HEADER_SIZE, HEADER_SIZE, PASS_DESC_SIZE, PassKind } from '@retro32/protocol';
import { bytesOfBase64 } from '@retro32/runtime';
import { MAX_QUADS, Paper } from './effects-paper.ts';
import { ScriptApiError } from './errors.ts';

/** As much of an effect that was read as its runtime is asked for. */
interface Native {
  HEAPU8: Uint8Array;
  HEAPF32: Float32Array;
  GL: { registerContext(gl: unknown, attributes: object): number; makeContextCurrent(context: number): void };
  _loadImage(path: string): unknown;
  _loadBinary(path: string): unknown;
  _isPowerOfTwo(image: unknown): boolean;
  _malloc(bytes: number): number;
  _free(at: number): void;
  [call: `_Effekseer${string}`]: (...numbers: number[]) => number;
}

/** What `effekseer.js` has in it. */
export interface EffekseerModule {
  default(options: object): Promise<Native>;
  wasm: string;
}

/** An effect as the project has it. */
interface EffectAsset {
  id: string;
  /** The file that Effekseer writes (.efk), in base64. */
  file: string;
  /** The pictures that it names, and the handles of the project's pictures that take their place. */
  pictures: Map<string, number>;
}

/** Sparks that are there at once, at most. */
const MAX_SPARKS = 6000;
/** Effects that play at once, at most: the oldest makes room. */
const MAX_PLAYING = 128;

export interface Playing {
  handle: number;
}

interface ProjectAsset {
  id: string;
  kind: string;
  effect?: { file: string; pictures?: Record<string, string> };
}

/** Read before the lockdown, like everything here that happens once. */
function bytesOf(text: string): Uint8Array {
  const bytes = bytesOfBase64(text);
  if (!bytes) throw new Error('an effect is not in base64');
  return bytes;
}

function effectsOf(project: string): EffectAsset[] {
  const assets = (JSON.parse(project) as { assets?: ProjectAsset[] }).assets ?? [];
  const handles = new Map(assets.map((a, i) => [a.id, i + 1]));
  return assets.flatMap(({ id, effect }) =>
    effect ? [{ id, file: effect.file, pictures: new Map(Object.entries(effect.pictures ?? {}).map(([name, of]) => [name, handles.get(of) ?? 0])) }] : [],
  );
}

/** What every spark is multiplied by, as Effekseer takes it: 255 leaves it as it is. */
export function channels(color: unknown): number[] {
  if (color === undefined) return [255, 255, 255, 255];
  if (typeof color !== 'string' || !/^#([0-9a-f]{6}|[0-9a-f]{8})$/i.test(color))
    throw new ScriptApiError('the color of an effect is written as "#rrggbb" or "#rrggbbaa"');
  return [1, 3, 5, 7].map((at) => (at < color.length ? Number.parseInt(color.slice(at, at + 2), 16) : 255));
}

export class Effects {
  private readonly native: Native;
  private readonly paper: Paper;
  private readonly context: number;
  /** Where numbers are put that go over: a matrix. */
  private readonly room: number;
  private readonly known = new Map<string, number>();
  private playing: Playing[] = [];
  private count = 0;
  private readonly pace: number;

  private constructor(native: Native, paper: Paper, stepHz: number) {
    this.native = native;
    this.paper = paper;
    this.pace = 60 / stepHz;
    native.GL.makeContextCurrent(native.GL.registerContext(paper.context, { majorVersion: 2, minorVersion: 0, enableExtensionsByDefault: false }));
    this.room = native._malloc(64);
    this.context = this.call('Init', MAX_SPARKS, MAX_QUADS, 0);
  }

  static async start(module: EffekseerModule, project: string, stepHz: number): Promise<Effects> {
    const paper = new Paper();
    const native = await module.default({
      wasmBinary: bytesOf(module.wasm),
      print: () => undefined,
      printErr: () => undefined,
      __akashic__: { gl: paper.context, ext_timer: null },
    });
    const effects = new Effects(native, paper, stepHz);
    for (const asset of effectsOf(project)) effects.read(asset);
    return effects;
  }

  /** The names of the pictures that a file asks for, in the order in which it asks. */
  static async picturesOf(module: EffekseerModule, file: string): Promise<string[]> {
    const effects = await Effects.start(module, '{}', 60);
    const names = new Set<string>();
    const any = { get: (path: string) => names.add(path).size } as unknown as Map<string, number>;
    effects.read({ id: 'this', file, pictures: any });
    return [...names];
  }

  private call(name: string, ...numbers: number[]): number {
    const f = this.native[`_Effekseer${name}`];
    if (!f) throw new Error(`Effekseer has no ${name}`);
    return f(...numbers);
  }

  private read({ id, file, pictures }: EffectAsset): void {
    const { native } = this;
    const missing: string[] = [];
    native._isPowerOfTwo = () => false;
    native._loadImage = (path) => {
      const picture = pictures.get(path);
      if (picture === undefined) missing.push(path);
      return { picture: picture ?? 0 };
    };
    native._loadBinary = (path) => {
      throw new Error(`the effect "${id}" needs "${path}": models, sounds and materials of Effekseer are not played`);
    };
    const bytes = bytesOf(file);
    const at = native._malloc(bytes.length);
    native.HEAPU8.set(bytes, at);
    const effect = this.call('LoadEffect', this.context, at, bytes.length, 1);
    native._free(at);
    if (missing.length > 0) throw new Error(`the effect "${id}" has no picture for "${missing[0]}"`);
    if (effect === 0) throw new Error(`the effect "${id}" cannot be read: Effekseer 1.7 or older must have written it`);
    this.known.set(id, effect);
  }

  has(id: string): boolean {
    return this.known.has(id);
  }

  play(id: string, place: readonly number[], turn: readonly number[], size: number, color: readonly number[], speed: number): Playing {
    if (this.playing.length >= MAX_PLAYING) this.stop(this.playing[0] as Playing);
    const [x, y, z] = place as [number, number, number];
    const handle = this.call('PlayEffect', this.context, this.known.get(id) ?? 0, x, y, z);
    const it = { handle };
    this.playing.push(it);
    // The same game shows the same sparks, and no two hits the same ones.
    this.call('SetRandomSeed', this.context, handle, (++this.count * 7919) % 65_521);
    this.call('SetRotation', this.context, handle, ...turn);
    this.call('SetScale', this.context, handle, size, size, size);
    this.call('SetSpeed', this.context, handle, speed);
    this.call('SetAllColor', this.context, handle, ...color);
    return it;
  }

  exists({ handle }: Playing): boolean {
    return this.call('Exists', this.context, handle) !== 0;
  }

  move({ handle }: Playing, place: readonly number[], turn: readonly number[] | undefined): void {
    this.call('SetLocation', this.context, handle, ...place);
    if (turn) this.call('SetRotation', this.context, handle, ...turn);
  }

  /** Nothing new comes out of it; what is there goes on to its end. */
  end({ handle }: Playing): void {
    this.call('StopRoot', this.context, handle);
  }

  stop(it: Playing): void {
    this.call('StopEffect', this.context, it.handle);
    this.playing = this.playing.filter((one) => one !== it);
  }

  clear(): void {
    if (this.playing.length === 0) return;
    this.call('StopAllEffects', this.context);
    this.playing = [];
  }

  /** One step of the game. */
  step(): void {
    if (this.playing.length === 0) return;
    this.call('Update', this.context, this.pace);
    this.playing = this.playing.filter((it) => this.exists(it));
  }

  private matrix(name: string, from: DataView, at: number): void {
    const first = this.room / 4;
    for (let i = 0; i < 16; i++) this.native.HEAPF32[first + i] = from.getFloat32(at + i * 4, true);
    this.call(name, this.context, this.room);
  }

  /** The packet with what the effects look like for its camera behind it, or the packet itself when there is nothing to add. */
  addTo(packet: Uint8Array): Uint8Array {
    if (this.playing.length === 0) return packet;
    const from = new DataView(packet.buffer, packet.byteOffset, packet.byteLength);
    const passes = from.getUint32(16, true);
    let scene: number | undefined;
    for (let i = 0; i < passes && scene === undefined; i++) {
      const d = HEADER_SIZE + i * PASS_DESC_SIZE;
      if (from.getUint16(d, true) === PassKind.Scene3D) scene = from.getUint32(d + 24, true);
    }
    if (scene === undefined) return packet;
    this.matrix('SetCameraMatrix', from, scene);
    this.matrix('SetProjectionMatrix', from, scene + 64);
    this.paper.clear();
    this.call('Draw', this.context);
    const { draws, quads } = this.paper;
    if (quads === 0) return packet;
    const table = HEADER_SIZE + passes * PASS_DESC_SIZE;
    const corners = this.paper.corners();
    const length = EFFECTS_3D_HEADER_SIZE + draws.length * EFFECT_DRAW_RECORD_SIZE + corners.byteLength;
    const out = new Uint8Array(packet.byteLength + PASS_DESC_SIZE + length);
    out.set(packet.subarray(0, table));
    out.set(packet.subarray(table), table + PASS_DESC_SIZE);
    const to = new DataView(out.buffer);
    to.setUint32(16, passes + 1, true);
    to.setUint32(24, out.byteLength, true);
    // What the core wrote has moved down by the line that is new in the table.
    for (let i = 0; i < passes; i++) {
      const at = HEADER_SIZE + i * PASS_DESC_SIZE + 24;
      to.setUint32(at, to.getUint32(at, true) + PASS_DESC_SIZE, true);
    }
    let at = packet.byteLength + PASS_DESC_SIZE;
    to.setUint16(table, PassKind.Effects3D, true);
    to.setUint32(table + 24, at, true);
    to.setUint32(table + 28, length, true);
    to.setUint32(at, quads, true);
    to.setUint32(at + 4, draws.length, true);
    at += EFFECTS_3D_HEADER_SIZE;
    for (const draw of draws) {
      to.setUint32(at, draw.picture, true);
      to.setUint32(at + 4, draw.flags, true);
      to.setUint32(at + 8, draw.first, true);
      to.setUint32(at + 12, draw.quads, true);
      at += EFFECT_DRAW_RECORD_SIZE;
    }
    out.set(corners, at);
    return out;
  }
}
