/**
 * A WebGL context that draws nothing: it keeps what Effekseer wants drawn. Effekseer's runtime for the web always draws by itself, into a canvas of its own;
 * so it believes that this is one. It writes the corners of its quads as places in the world, with a colour and a place in the picture, and that is all the
 * renderer needs. Effects that need more than that (light, distortion, materials) come out as if they had only their picture.
 */
import { EFFECT_CORNER_SIZE, EffectFlags, SpriteFlags } from '@retro32/protocol';

/** Quads in one picture, at most; the packet has room for as many (`DEFAULT_LIMITS`). */
export const MAX_QUADS = 12_000;
const WORDS = EFFECT_CORNER_SIZE / 4;

const GL = {
  ONE: 1,
  TEXTURE_WRAP_S: 0x2802,
  REPEAT: 0x2901,
  UNSIGNED_SHORT: 0x1403,
  TEXTURE0: 0x84c0,
  ARRAY_BUFFER: 0x8892,
  FRAMEBUFFER_COMPLETE: 0x8cd5,
} as const;
/** Questions with a text for an answer: maker, renderer, version, version of the shaders. */
const TEXTS = new Set([0x1f00, 0x1f01, 0x1f02, 0x8b8c]);
/** Questions about what is bound: nothing is. */
const BOUND = new Set([0x8069, 0x8894, 0x8895, 0x8b8d, 0x8ca6, 0x85b5]);
/** Questions about a program: how many uniforms and attributes it has. They are asked for by name instead. */
const NONE = new Set([0x8b86, 0x8b89, 0x8b84, 0x8a36]);

export interface PaperDraw {
  picture: number;
  flags: number;
  first: number;
  quads: number;
}

interface Kept {
  bytes: Uint8Array;
}
interface Picture {
  picture: number;
  repeat: boolean;
}

export class Paper {
  draws: PaperDraw[] = [];
  quads = 0;
  /** What Effekseer is given. */
  readonly context: object;
  private readonly out = new Float32Array(new ArrayBuffer(MAX_QUADS * 4 * EFFECT_CORNER_SIZE));
  private readonly bits = new Uint32Array(this.out.buffer);
  private buffer: Kept | undefined;
  /** Where the corners are read from, and how far they are apart. */
  private corner: { from: Kept | undefined; stride: number; at: number } = { from: undefined, stride: 0, at: 0 };
  private unit = 0;
  private readonly units: (Picture | null)[] = [];
  private additive = false;

  constructor() {
    const known: Record<string, unknown> = {
      getContextAttributes: () => ({}),
      getParameter: (what: number) => (TEXTS.has(what) ? 'WebGL 2.0 paper' : BOUND.has(what) ? null : 0),
      getSupportedExtensions: () => [],
      getExtension: () => null,
      getShaderParameter: () => true,
      getProgramParameter: (_program: unknown, what: number) => (NONE.has(what) ? 0 : true),
      getShaderInfoLog: () => '',
      getProgramInfoLog: () => '',
      getError: () => 0,
      isEnabled: () => false,
      checkFramebufferStatus: () => GL.FRAMEBUFFER_COMPLETE,
      getShaderPrecisionFormat: () => ({ rangeMin: 127, rangeMax: 127, precision: 23 }),
      createShader: () => ({}),
      createProgram: () => ({ names: [] as string[] }),
      getAttribLocation: (program: { names: string[] }, name: string) => {
        const { names } = program;
        return names.includes(name) ? names.indexOf(name) : names.push(name) - 1;
      },
      getUniformLocation: () => ({}),
      createBuffer: () => ({ bytes: new Uint8Array(0) }),
      createTexture: () => ({ picture: 0, repeat: false }),
      createVertexArray: () => ({}),
      createFramebuffer: () => ({}),
      createRenderbuffer: () => ({}),
      createQuery: () => ({}),
      bindBuffer: (target: number, buffer: Kept | undefined) => {
        if (target === GL.ARRAY_BUFFER) this.buffer = buffer;
      },
      bufferData: (target: number, data: number | Uint8Array | null, _usage: number, from?: number, length?: number) => {
        if (target !== GL.ARRAY_BUFFER || !this.buffer) return;
        this.buffer.bytes = typeof data === 'number' || !data ? new Uint8Array(data ?? 0) : pieceOf(data, from, length).slice();
      },
      bufferSubData: (target: number, at: number, data: ArrayBufferView, from?: number, length?: number) => {
        if (target === GL.ARRAY_BUFFER) this.buffer?.bytes.set(pieceOf(data, from, length), at);
      },
      activeTexture: (unit: number) => {
        this.unit = unit - GL.TEXTURE0;
      },
      bindTexture: (_target: number, texture: Picture | null) => {
        this.units[this.unit] = texture;
      },
      texImage2D: (...all: unknown[]) => {
        const { picture } = (all[5] ?? {}) as Partial<Picture>;
        const bound = this.units[this.unit];
        if (bound && picture !== undefined) bound.picture = picture;
      },
      texParameteri: (_target: number, what: number, value: number) => {
        const bound = this.units[this.unit];
        if (bound && what === GL.TEXTURE_WRAP_S) bound.repeat = value === GL.REPEAT;
      },
      blendFuncSeparate: (_from: number, to: number) => {
        this.additive = to === GL.ONE;
      },
      vertexAttribPointer: (index: number, _size: number, _type: number, _normalized: boolean, stride: number, at: number) => {
        if (index === 0) this.corner = { from: this.buffer, stride, at };
      },
      drawElements: (_mode: number, count: number, type: number, at: number) => this.keep(Math.floor(at / (type === GL.UNSIGNED_SHORT ? 2 : 4) / 6), count / 6),
    };
    this.context = new Proxy(known, {
      // Whatever else it calls does nothing; a constant is only compared with what the answers above are.
      get: (all, name) => (typeof name !== 'string' ? undefined : name in all ? all[name] : /^[A-Z0-9_]+$/.test(name) ? CONSTANTS[name] : nothing),
    });
  }

  clear(): void {
    this.draws = [];
    this.quads = 0;
  }

  /** The corners of everything that was kept: x, y, z, u, v and rgba8. */
  corners(): Uint8Array {
    return new Uint8Array(this.out.buffer, 0, this.quads * 4 * EFFECT_CORNER_SIZE);
  }

  private keep(first: number, wanted: number): void {
    const { from, stride, at } = this.corner;
    const count = Math.min(wanted, MAX_QUADS - this.quads);
    if (!from || stride < EFFECT_CORNER_SIZE || count <= 0) return;
    const start = at + first * 4 * stride;
    if (start + count * 4 * stride > from.bytes.byteLength) return;
    const view = new DataView(from.bytes.buffer, from.bytes.byteOffset, from.bytes.byteLength);
    let to = this.quads * 4 * WORDS;
    for (let i = 0; i < count * 4; i++, to += WORDS) {
      const c = start + i * stride;
      for (let k = 0; k < 3; k++) this.out[to + k] = view.getFloat32(c + k * 4, true);
      this.out[to + 3] = view.getFloat32(c + 16, true);
      this.out[to + 4] = view.getFloat32(c + 20, true);
      this.bits[to + 5] = view.getUint32(c + 12, true);
    }
    const { picture, repeat } = this.units[0] ?? { picture: 0, repeat: false };
    const blend = this.additive ? SpriteFlags.BlendAdditive : SpriteFlags.BlendAlpha;
    const flags = (repeat ? EffectFlags.Repeat : 0) | (blend << SpriteFlags.BlendShift);
    const last = this.draws.at(-1);
    if (last && last.picture === picture && last.flags === flags) last.quads += count;
    else this.draws.push({ picture, flags, first: this.quads, quads: count });
    this.quads += count;
  }
}

/** The constants that its glue looks up on the context; everything else has its numbers written in. */
const CONSTANTS: Record<string, number> = {
  VERSION: 0x1f02,
  MAX_VERTEX_ATTRIBS: 0x8869,
  TEXTURE_2D: 0x0de1,
  TEXTURE_BINDING_2D: 0x8069,
  RGBA: 0x1908,
  UNSIGNED_BYTE: 0x1401,
};

const nothing = (): undefined => undefined;

function pieceOf(data: ArrayBufferView, from = 0, length?: number): Uint8Array {
  const all = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  return length === undefined ? all : all.subarray(from, from + length);
}
