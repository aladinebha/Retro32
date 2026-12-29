import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  Draw3DFlags,
  encodePacket,
  newDraw3D,
  newSprite2D,
  PassKind,
  readDraw3D,
  readScene3DHeader,
  type Sprite2D,
  SpriteFlags,
  validatePacket,
} from '@retro32/protocol';
import { SpriteBatcher } from './renderer-2d/sprite-batch.ts';
import { cube, plane } from './renderer-3d/primitives.ts';
import { DRAW_UNIFORM_STRIDE, FRAME_UNIFORM_SIZE, packDetail, packDrawUniforms, packFrameUniforms } from './renderer-3d/uniforms.ts';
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

test('presentLayout: a picture that fits exactly is shown that large, whatever its shape', () => {
  for (let vw = 97; vw < 700; vw += 3)
    for (let vh = 101; vh < 700; vh += 7)
      for (const k of [1, 2, 3]) {
        const l = presentLayout(vw * k, vh * k, vw, vh, [0, 0]);
        assert.deepEqual([l.x, l.y, l.width, l.height, l.scale], [0, 0, vw * k, vh * k, k], `${vw}x${vh}, ${k} times`);
      }
});

test('presentLayout: a picture that shall fit uses all the room there is, in one direction, and keeps its shape', () => {
  const phone = presentLayout(780, 1300, 320, 180, [0, 0], true);
  assert.deepEqual([phone.width, phone.height, phone.x, phone.integer], [780, 439, 0, false]);
  assert.equal(presentLayout(780, 1300, 320, 180, [0, 0]).width, 640, 'whole pixels leave a border');
  const wide = presentLayout(1920, 1000, 320, 224, [4, 3], true);
  assert.deepEqual([wide.height, wide.width, wide.y], [1000, 1333, 0]);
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

test('ResourceTable.letGo frees a resource that will come back under its ID', () => {
  const t = new ResourceTable();
  const { handle } = t.create('atlas', 1, 16, 16);
  assert.equal(t.letGo('atlas', 1).handle, handle);
  assert.equal(t.has('atlas', 1), false);
  assert.throws(() => t.letGo('atlas', 1), /does not exist/);
  assert.ok(t.create('atlas', 1, 16, 16).handle > handle);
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

/** Builds a validated single sprite pass from plain records (camera centred on a 320x224 view). */
function spritePacket(records: Partial<Sprite2D>[], header: { cameraX?: number; cameraY?: number; zoom?: number; rotation?: number; flags?: number } = {}) {
  const bytes = encodePacket({
    passes: [
      {
        desc: { kind: PassKind.Sprites2D },
        sprites: {
          header: { virtualWidth: 320, virtualHeight: 224, displayAspect: [4, 3], cameraX: 160, cameraY: 112, zoom: 1, rotation: 0, flags: 1, ...header },
          records: records.map((r) => ({ ...newSprite2D(), atlasId: 1, srcW: 16, srcH: 16, x: 100, y: 100, ...r })),
        },
      },
    ],
  });
  const r = validatePacket(bytes);
  if (!r.ok) throw new Error(r.error);
  return r.packet;
}

const atlases = (id: number) => (id === 1 || id === 2 ? { width: 64, height: 32 } : undefined);

/** Quad corners as [x, y, u, v] for quad `q`. */
function quad(out: ReturnType<SpriteBatcher['build']>, q: number): number[][] {
  return [0, 1, 2, 3].map((c) => Array.from(out.vertices.subarray((q * 4 + c) * 5, (q * 4 + c) * 5 + 4)));
}

test('sprite batcher: sorts by layer, then order, then packet index', () => {
  const pkt = spritePacket([
    { layer: 2, order: 0, x: 10 },
    { layer: 1, order: 5, x: 20 },
    { layer: 1, order: 5, x: 30 },
    { layer: 1, order: 1, x: 40 },
    { layer: 0, order: 9, x: 50 },
  ]);
  const out = new SpriteBatcher().build(pkt, pkt.passes[0]!, atlases);
  assert.deepEqual(
    [0, 1, 2, 3, 4].map((q) => quad(out, q)[0]![0]),
    [50, 40, 20, 30, 10],
  );
});

test('sprite batcher: merges only adjacent sprites with the same atlas and blend mode', () => {
  const add = SpriteFlags.BlendAdditive << SpriteFlags.BlendShift;
  const pkt = spritePacket([
    { order: 0, atlasId: 1 },
    { order: 1, atlasId: 1 },
    { order: 2, atlasId: 2 },
    { order: 3, atlasId: 1 },
    { order: 4, atlasId: 1, flags: add },
    { order: 5, atlasId: 1, flags: add },
  ]);
  const out = new SpriteBatcher().build(pkt, pkt.passes[0]!, atlases);
  assert.deepEqual(out.batches, [
    { atlasId: 1, blend: 0, firstIndex: 0, indexCount: 12 },
    { atlasId: 2, blend: 0, firstIndex: 12, indexCount: 6 },
    { atlasId: 1, blend: 0, firstIndex: 18, indexCount: 6 },
    { atlasId: 1, blend: 1, firstIndex: 24, indexCount: 12 },
  ]);
  assert.deepEqual(Array.from(out.indices.subarray(0, 12)), [0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7]);
});

test('sprite batcher: pivot, source rect and tint', () => {
  const pkt = spritePacket([{ srcX: 16, srcY: 16, pivotX: 4, pivotY: 16, tint: 0x80402010 }]);
  const out = new SpriteBatcher().build(pkt, pkt.passes[0]!, atlases);
  assert.deepEqual(quad(out, 0), [
    [96, 84, 0.25, 0.5],
    [112, 84, 0.5, 0.5],
    [112, 100, 0.5, 1],
    [96, 100, 0.25, 1],
  ]);
  assert.equal(out.vertexWords[4], 0x80402010);
});

test('sprite batcher: FLIP_X and FLIP_Y mirror about the pivot', () => {
  const pkt = spritePacket([
    { pivotX: 4, pivotY: 16, flags: SpriteFlags.FlipX },
    { pivotX: 4, pivotY: 16, flags: SpriteFlags.FlipY },
  ]);
  const out = new SpriteBatcher().build(pkt, pkt.passes[0]!, atlases);
  // X: local [-4, 12] mirrored to [4, -12] around x = 100; UVs keep their order.
  assert.deepEqual(quad(out, 0), [
    [104, 84, 0, 0],
    [88, 84, 0.25, 0],
    [88, 100, 0.25, 0.5],
    [104, 100, 0, 0.5],
  ]);
  // Y: local [-16, 0] mirrored to [16, 0] around y = 100.
  assert.deepEqual(
    quad(out, 1).map((c) => c[1]),
    [116, 116, 100, 100],
  );
});

test('sprite batcher: rotation, camera, zoom and pixel snapping', () => {
  // Quarter turn: local (16, 0) maps to (0, 16).
  let pkt = spritePacket([{ rotation: Math.PI / 2 }]);
  let out = new SpriteBatcher().build(pkt, pkt.passes[0]!, atlases);
  const c1 = quad(out, 0)[1]!;
  assert.ok(Math.abs(c1[0]! - 100) < 1e-4 && Math.abs(c1[1]! - 116) < 1e-4, String(c1));
  // Camera at (110, 100) with zoom 2: world (100, 100) -> (160 - 20, 112 + 0).
  pkt = spritePacket([{ x: 100.3, y: 100.6 }], { cameraX: 110, cameraY: 100, zoom: 2, flags: 0 });
  out = new SpriteBatcher().build(pkt, pkt.passes[0]!, atlases);
  const c0 = quad(out, 0)[0]!;
  assert.ok(Math.abs(c0[0]! - 140.6) < 1e-4 && Math.abs(c0[1]! - 113.2) < 1e-4, `unsnapped ${c0}`);
  assert.ok(Math.abs(quad(out, 0)[2]![0]! - 172.6) < 1e-4, 'zoom scales the quad');
  pkt = spritePacket([{ x: 100.3, y: 100.6 }], { cameraX: 110, cameraY: 100, zoom: 2, flags: 1 });
  out = new SpriteBatcher().build(pkt, pkt.passes[0]!, atlases);
  assert.deepEqual(quad(out, 0)[0]!.slice(0, 2), [141, 113], 'anchor snapped to whole pixels');
});

test('sprite batcher: culls off-screen, empty and zero-scale sprites', () => {
  const pkt = spritePacket([{ x: -100 }, { x: 500 }, { y: 400 }, { srcW: 0 }, { scaleX: 0 }, { x: -12 }, { atlasId: 9 }]);
  const out = new SpriteBatcher().build(pkt, pkt.passes[0]!, atlases);
  assert.equal(out.culled, 6, 'only the sprite overlapping the left edge survives');
  assert.equal(out.vertexCount, 4);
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
  assert.deepEqual(frame.subarray(288, 291), frame.subarray(40, 43), 'the shade is the same from above and from below');
  packFrameUniforms({ ...h, ground: 0xff8000ff }, frame);
  assert.deepEqual([frame[288], frame[289]], [1, 0]);
  assert.deepEqual(Array.from(frame.subarray(44, 47)), [-0, 1, -0], 'light vector points towards the light');
  assert.deepEqual(Array.from(frame.subarray(52, 60)), [1, 0.75, 5, 1, 1, 320, 240, 0]);
  const draws = new Float32Array(DRAW_UNIFORM_STRIDE / 4);
  packDrawUniforms(readDraw3D(pkt, pass, 0, newDraw3D()), draws);
  assert.deepEqual(Array.from(draws.subarray(12, 16)), [1, 2, -3, 1]);
  assert.deepEqual(Array.from(draws.subarray(32, 36)), [1, 1, 1, 1]);
  assert.deepEqual(Array.from(draws.subarray(36, 40)), [0, 0, 0, 0]);
  // Not lit, and a texture that covers four metres: a quarter of it in each.
  packDrawUniforms({ ...readDraw3D(pkt, pass, 0, newDraw3D()), flags: 1 | (16384 << 8) }, draws);
  assert.deepEqual(Array.from(draws.subarray(36, 40)), [1, 0.25, 0, 0]);
  // A sky: not lit, and no fog in front of it.
  packDrawUniforms({ ...readDraw3D(pkt, pass, 0, newDraw3D()), flags: Draw3DFlags.Unlit | Draw3DFlags.Clear }, draws);
  assert.equal(draws[36], 5);
  // The lamps that reach it, and a fine picture that covers two metres, half of which is seen; and none of either.
  const words = new Uint32Array(draws.buffer, 44 * 4, 4);
  packDrawUniforms(readDraw3D(pkt, pass, 0, newDraw3D()), draws, 0, 0, [2, 0x31, 0], { texture: 7, size: 2, strength: 0.5 });
  assert.deepEqual(Array.from(words), [2, 0x31, 0, 2048 * 256 + 128]);
  packDrawUniforms(readDraw3D(pkt, pass, 0, newDraw3D()), draws);
  assert.deepEqual(Array.from(words), [0, 0, 0, 0]);
});

test('how a fine picture is laid on fits in one number, however small or large it is', () => {
  const read = (n: number) => [n >>> 8, n & 255];
  assert.deepEqual(read(packDetail({ texture: 1, size: 0.01, strength: 1 })), [409600, 255]);
  assert.deepEqual(read(packDetail({ texture: 1, size: 1000, strength: 0 })), [4, 0]);
  // What a project may not say is no reason for a picture that is wrong everywhere.
  assert.deepEqual(read(packDetail({ texture: 1, size: 1e9, strength: 3 })), [1, 255]);
  assert.deepEqual(read(packDetail({ texture: 1, size: 1e-9, strength: -1 })), [0xffffff, 0]);
  assert.equal(packDetail(undefined), 0);
});
