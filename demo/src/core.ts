import { EXPECTED_ABI } from '@retro32/runtime';

/** Loads the Rust/WASM core and wraps its narrow C ABI. */

interface CoreExports {
  memory: WebAssembly.Memory;
  r32_abi_version(): number;
  r32_packet_version(): number;
  r32_set_atlas_grid(atlas: number, ox: number, oy: number, cw: number, ch: number, columns: number, frames: number): number;
  r32_set_style_3d(snap: number, affine: number, colorBits: number, dither: number, ditherStrength: number): number;
  r32_set_scene_3d(fog: number, lighting: number, width: number, height: number): number;
  r32_demo_frame(mode: number, frame: number): number;
  r32_packet_ptr(): number;
}

export const DemoMode = { TwoD: 0, ThreeD: 1, Hybrid: 2 } as const;

export class Core {
  private x: CoreExports;
  /** 4-byte aligned scratch copy of the latest packet. */
  private scratch = new Uint8Array(new ArrayBuffer(4096));

  private constructor(exports: CoreExports) {
    this.x = exports;
  }

  static async load(url: string): Promise<Core> {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`failed to fetch ${url}: ${res.status}`);
    const { instance } = await WebAssembly.instantiateStreaming(res, {});
    const core = new Core(instance.exports as unknown as CoreExports);
    const abi = core.x.r32_abi_version();
    if (abi !== EXPECTED_ABI) throw new Error(`core ABI ${abi} does not match expected ${EXPECTED_ABI}`);
    return core;
  }

  get packetVersion(): string {
    const v = this.x.r32_packet_version();
    return `${v >>> 16}.${v & 0xffff}`;
  }

  setAtlasGrid(atlas: number, ox: number, oy: number, cw: number, ch: number, columns: number, frames: number): void {
    if (this.x.r32_set_atlas_grid(atlas, ox, oy, cw, ch, columns, frames) !== 0) throw new Error(`core rejected atlas grid ${atlas}`);
  }

  setStyle3D(snap: number, affine: number, colorBits: number, dither: boolean, ditherStrength: number): void {
    if (this.x.r32_set_style_3d(snap, affine, colorBits, dither ? 1 : 0, ditherStrength) !== 0) throw new Error('core rejected the 3D style');
  }

  setScene3D(fog: boolean, lighting: boolean, width: number, height: number): void {
    if (this.x.r32_set_scene_3d(fog ? 1 : 0, lighting ? 1 : 0, width, height) !== 0) throw new Error('core rejected the 3D scene settings');
  }

  /** Returns a copy of the packet for `frame`; the copy is reused between calls. */
  frame(mode: number, frame: number): Uint8Array {
    const len = this.x.r32_demo_frame(mode, frame);
    if (len === 0) throw new Error(`core failed to build frame ${frame} (mode ${mode})`);
    const ptr = this.x.r32_packet_ptr();
    if (this.scratch.byteLength < len) this.scratch = new Uint8Array(new ArrayBuffer(len * 2));
    const out = this.scratch.subarray(0, len);
    out.set(new Uint8Array(this.x.memory.buffer, ptr, len));
    return out;
  }
}
