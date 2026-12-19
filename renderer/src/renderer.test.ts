import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { newDraw3D, readDraw3D, readScene3DHeader, validatePacket } from '@retro32/protocol';
import { SPRITE_VERTEX_STRIDE, SpriteBatcher } from './renderer-2d/sprite-batch.ts';
import { cube, plane } from './renderer-3d/primitives.ts';
import { DRAW_UNIFORM_STRIDE, FRAME_UNIFORM_SIZE, packDrawUniforms, packFrameUniforms } from './renderer-3d/uniforms.ts';
import { presentLayout } from './shared/layout.ts';
import { normalMatrix } from './shared/math.ts';
import { gridFrameRect, ResourceError, ResourceTable, validateGrid, validateMesh } from './shared/resources.ts';

function packet(name: string) {
  const file = readFileSync(new URL(`../../protocol/test-vectors/${name}.bin`, import.meta.url));
  const bytes = new Uint8Array(new ArrayBuffer(file.byteLength));
  bytes.set(file);
  const r = validatePacket(bytes);
  if (!r.ok) throw new Error(r.error);
  return r.packet;
}

test('presentLayout: 320x224 at 4:3 uses integer vertical scaling', () => {
  const l = presentLayout(1280, 960, 320, 224, [4, 3]);
  assert.equal(l.scale, 4);
  assert.equal(l.integer, true);
  assert.equal(l.height, 896);
  assert.equal(l.width, Math.round(896 * (4 / 3)));
  assert.equal(l.y, 32);
});

test('presentLayout: square pixels and pillarboxing', () => {
  const l = presentLayout(1920, 1080, 320, 240, [0, 0]);
  assert.deepEqual([l.scale, l.width, l.height, l.x, l.y], [4, 1280, 960, 320, 60]);
});

test('presentLayout: fractional fallback when the output is smaller than one frame', () => {
  const l = presentLayout(160, 120, 320, 240, [4, 3]);
  assert.equal(l.integer, false);
  assert.equal(l.width, 160);
  assert.equal(l.height, 120);
});

test('ResourceTable never reuses IDs within a session', () => {
  const t = new ResourceTable();
  const a = t.create('atlas', 1, 16, 16);
  const m = t.create('mesh', 1, 0, 0);
  assert.notEqual(a.handle, m.handle, 'kinds have separate ID spaces but unique handles');
  assert.throws(() => t.create('atlas', 1, 8, 8), ResourceError);
  t.destroy('atlas', 1);
  assert.equal(t.has('atlas', 1), false);
  assert.throws(() => t.create('atlas', 1, 8, 8), /may not be reused/);
  assert.throws(() => t.destroy('atlas', 1), /does not exist/);
  assert.throws(() => t.create('texture', 0, 1, 1), /must be an integer/);
  t.resetSession();
  assert.equal(t.create('atlas', 1, 8, 8).handle > m.handle, true);
});

test('ResourceTable.prepare does not register until commit', () => {
  const t = new ResourceTable();
  const pending = t.prepare('texture', 5, 4, 4);
  assert.equal(t.has('texture', 5), false, 'a failed upload would leave no trace');
  t.commit(pending);
  assert.equal(t.has('texture', 5), true);
  assert.throws(() => t.commit(pending), /twice/);
  assert.deepEqual(
    t.entries().map((e) => e.id),
    [5],
  );
});

test('atlas grids: frame lookup and validation', () => {
  const grid = { originX: 0, originY: 0, cellWidth: 32, cellHeight: 32, columns: 4, frames: 6 };
  assert.deepEqual(gridFrameRect(grid, 5), [32, 32, 32, 32]);
  assert.equal(gridFrameRect(grid, 6), undefined);
  const img = { width: 128, height: 64, data: new Uint8Array(128 * 64 * 4) };
  validateGrid(grid, img);
  assert.throws(() => validateGrid({ ...grid, frames: 9 }, img), /exceeds/);
});

test('meshes validate and primitives are well formed', () => {
  const c = cube();
  validateMesh(c);
  assert.equal(c.indices.length, 36);
  assert.equal(c.vertices.length, 24 * 9);
  const p = plane(4, 2);
  validateMesh(p);
  assert.equal(p.indices.length, 4 * 4 * 6);
  assert.throws(() => validateMesh({ vertices: c.vertices, indices: new Uint16Array([0, 1, 999]) }), /out of range/);
  // Colour words stay exact (0xffffffff would be a NaN pattern as a float).
  assert.equal(new Uint32Array(c.vertices.buffer)[8], 0xffffffff);
});

test('sprite batcher: ordering, flipping, snapping, batching', () => {
  const pkt = packet('sprites-2d');
  const pass = pkt.passes[0]!;
  const batcher = new SpriteBatcher();
  const out = batcher.build(pkt, pass, (id) => (id === 7 ? { width: 64, height: 32 } : undefined));
  // Sprite 1 (layer 0) sorts before sprite 0 (layer 1). Sprite 1 at y=300 lies
  // outside the 224-high view and is culled, leaving one quad.
  assert.equal(out.culled, 1);
  assert.equal(out.vertexCount, 4);
  assert.equal(out.indexCount, 6);
  assert.equal(out.batches.length, 1);
  assert.deepEqual(out.batches[0], { atlasId: 7, blend: 0, firstIndex: 0, indexCount: 6 });
  const v = out.vertices;
  // Camera centred at (160,112) on a 320x224 view, so world == screen. The
  // anchor (10.5, 20.25) snaps to (11, 20), minus pivot (8, 16).
  assert.deepEqual(Array.from(v.subarray(0, 4)), [3, 4, 0, 0]);
  assert.deepEqual(Array.from(v.subarray(10, 14)), [19, 20, 16 / 64, 16 / 32]);
  assert.equal(out.vertexWords[4], 0xffffffff);
  assert.equal(SPRITE_VERTEX_STRIDE, 20);
});

test('sprite batcher: missing atlases are culled, not drawn', () => {
  const pkt = packet('sprites-2d');
  const out = new SpriteBatcher().build(pkt, pkt.passes[0]!, () => undefined);
  assert.equal(out.vertexCount, 0);
  assert.equal(out.culled, 2);
});

test('normal matrix is the inverse transpose of the upper 3x3', () => {
  const m = new Float32Array([2, 0, 0, 0, 0, 4, 0, 0, 0, 0, 1, 0, 5, 6, 7, 1]);
  const out = new Float32Array(16);
  normalMatrix(m, out);
  assert.deepEqual(Array.from(out), [0.5, 0, 0, 0, 0, 0.25, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  // Rotation about Y: inverse transpose equals the rotation itself.
  const c = Math.cos(0.7);
  const s = Math.sin(0.7);
  const r = new Float32Array([c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, 0, 0, 0, 1]);
  normalMatrix(r, out);
  for (let i = 0; i < 16; i++) assert.ok(Math.abs(out[i]! - r[i]!) < 1e-6);
});

test('3D uniform packing matches the documented block layout', () => {
  const pkt = packet('scene-3d');
  const pass = pkt.passes[0]!;
  const h = readScene3DHeader(pkt, pass);
  const frame = new Float32Array(FRAME_UNIFORM_SIZE / 4);
  packFrameUniforms(h, frame);
  assert.deepEqual(Array.from(frame.subarray(36, 38)), [4, 20]);
  assert.equal(frame[35], 1, 'fog enabled');
  assert.equal(frame[43], 1, 'lighting enabled');
  assert.deepEqual(Array.from(frame.subarray(44, 47)), [-0, 1, -0], 'light vector points towards the light');
  assert.deepEqual(Array.from(frame.subarray(52, 60)), [1, 0.75, 5, 1, 1, 320, 240, 0]);
  const draws = new Float32Array(DRAW_UNIFORM_STRIDE / 4);
  packDrawUniforms(readDraw3D(pkt, pass, 0, newDraw3D()), draws);
  assert.deepEqual(Array.from(draws.subarray(12, 16)), [1, 2, -3, 1]);
  assert.deepEqual(Array.from(draws.subarray(32, 36)), [1, 1, 1, 1]);
});
