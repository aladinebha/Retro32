import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { memoryLimits } from './wasm-memory.ts';

const header = [0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00];
/** A module whose only content is a memory section. */
const withMemory = (...body: number[]): Uint8Array => new Uint8Array([...header, 5, body.length, ...body]);

test('memory limits are read from the memory section', () => {
  assert.deepEqual(memoryLimits(withMemory(1, 0x01, 17, 0x80, 0x10)), [{ initial: 17, maximum: 2048, shared: false, memory64: false }]);
  assert.deepEqual(memoryLimits(withMemory(1, 0x00, 1)), [{ initial: 1, maximum: undefined, shared: false, memory64: false }], 'no maximum');
  assert.deepEqual(memoryLimits(withMemory(1, 0x03, 2, 4)), [{ initial: 2, maximum: 4, shared: true, memory64: false }], 'shared');
  assert.deepEqual(memoryLimits(withMemory(1, 0x05, 2, 4)), [{ initial: 2, maximum: 4, shared: false, memory64: true }], 'memory64');
  assert.deepEqual(memoryLimits(new Uint8Array(header)), [], 'no memory section');
  // Sections before it are skipped by their size: a type section with one empty function type.
  assert.equal(memoryLimits(new Uint8Array([...header, 1, 4, 1, 0x60, 0, 0, 5, 4, 1, 1, 2, 3]))[0]?.maximum, 3);
});

test('a module that is not whole is refused', () => {
  assert.throws(() => memoryLimits(new Uint8Array([1, 2, 3])), /not a WebAssembly module/);
  assert.throws(() => memoryLimits(new Uint8Array([...header, 5, 9, 1])), /truncated/);
  assert.throws(() => memoryLimits(new Uint8Array([...header, 5])), /truncated/);
  assert.throws(() => memoryLimits(new Uint8Array([...header, 5, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80])), /malformed|truncated/);
});

test('the shipped core caps its memory at 256 MiB (4096 pages)', { skip: !existsSync(new URL('../../dist/wasm/retro32_ffi.wasm', import.meta.url)) }, () => {
  const m = memoryLimits(readFileSync(new URL('../../dist/wasm/retro32_ffi.wasm', import.meta.url)));
  assert.equal(m.length, 1, 'one memory');
  assert.equal(m[0]?.maximum, 4096);
  assert.equal(m[0]?.shared, false);
  assert.equal(m[0]?.memory64, false);
});
