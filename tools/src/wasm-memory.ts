/**
 * Reads the memory limits out of a WebAssembly module without instantiating it,
 * so the build can check that the core's memory is capped (the linker flag in
 * `core/.cargo/config.toml` is easy to lose; a module without a maximum can
 * grow until the browser stops it).
 */

export interface MemoryLimits {
  /** Pages of 64 KiB the memory starts with. */
  initial: number;
  /** Pages it may grow to, or `undefined` when the module sets no maximum. */
  maximum: number | undefined;
  shared: boolean;
  memory64: boolean;
}

/** Unsigned LEB128 at `pos.i`; advances `pos.i`. Precise up to 2^53, which is far beyond any limit this reads. */
function leb(bytes: Uint8Array, pos: { i: number }): number {
  let value = 0;
  for (let shift = 0; shift < 70; shift += 7) {
    const b = bytes[pos.i++];
    if (b === undefined) throw new Error('truncated WebAssembly module');
    value += (b & 0x7f) * 2 ** shift;
    if ((b & 0x80) === 0) return value;
  }
  throw new Error('malformed LEB128 number in WebAssembly module');
}

/** The memories a module defines (its memory section), in order. Imported memories are not listed; the build refuses every import. */
export function memoryLimits(wasm: Uint8Array): MemoryLimits[] {
  if (wasm.length < 8 || wasm[0] !== 0 || wasm[1] !== 0x61 || wasm[2] !== 0x73 || wasm[3] !== 0x6d) throw new Error('not a WebAssembly module');
  const out: MemoryLimits[] = [];
  const pos = { i: 8 };
  while (pos.i < wasm.length) {
    const id = wasm[pos.i++] as number;
    const size = leb(wasm, pos);
    const end = pos.i + size;
    if (end > wasm.length) throw new Error('truncated WebAssembly section');
    if (id === 5) {
      const count = leb(wasm, pos);
      for (let k = 0; k < count; k++) {
        const flags = leb(wasm, pos);
        const initial = leb(wasm, pos);
        const maximum = (flags & 1) !== 0 ? leb(wasm, pos) : undefined;
        out.push({ initial, maximum, shared: (flags & 2) !== 0, memory64: (flags & 4) !== 0 });
      }
    }
    pos.i = end;
  }
  return out;
}
