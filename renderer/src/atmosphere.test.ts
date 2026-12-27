/** What a renderer works out for shadows, lamps, small pictures in the air, and textures that are seen from far away. The pictures themselves are in `golden`. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  type Billboard,
  encodePacket,
  newBillboard,
  type PacketView,
  PassKind,
  type PassView,
  readScene3DHeader,
  Scene3DFlags,
  type Scene3DHeader,
  type TrailEdge,
  validatePacket,
} from '@retro32/protocol';
import { BILLBOARD_VERTEX_STRIDE, BillboardBatcher } from './renderer-3d/billboard-batch.ts';
import { castsShadows, FRAME_UNIFORM_SIZE, packFrameUniforms, packMirrored, packWet } from './renderer-3d/uniforms.ts';
import { smallerOnes } from './shared/mipmaps.ts';

const near = (a: number | undefined, b: number, eps = 1e-4): void => assert.ok(Math.abs((a ?? Number.NaN) - b) <= eps, `${a} is not within ${eps} of ${b}`);

/** A camera at (0, 0, 10) that looks along -z, and the sun straight down. */
const VIEW = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, -10, 1]);

function headerOf(change: Partial<Scene3DHeader>): Scene3DHeader {
  const file = readFileSync(new URL('../../protocol/test-vectors/scene-3d.bin', import.meta.url));
  const checked = validatePacket(new Uint8Array(file));
  if (!checked.ok) throw new Error(checked.error);
  return { ...readScene3DHeader(checked.packet, checked.packet.passes[0] as PassView), view: VIEW, lightDir: [0, -1, 0], ...change };
}
const uniforms = (h: Scene3DHeader, ...more: [number?, number?, Parameters<typeof packFrameUniforms>[4]?]): Float32Array => {
  const out = new Float32Array(FRAME_UNIFORM_SIZE / 4);
  packFrameUniforms(h, out, ...more);
  return out;
};

test('shadows: the sun takes a picture of a ball in front of the camera, with what stands above it nearer to it', () => {
  const h = headerOf({ shadowStrength: 0.75, shadowDistance: 20, shadowSize: 1000, flags: Scene3DFlags.Lighting | Scene3DFlags.SoftShadow });
  assert.equal(castsShadows(h), true);
  const u = uniforms(h);
  assert.deepEqual([u[60], u[61], u[62]], [1, 0.75, 1]);
  const m = u.subarray(68, 84);
  const seen = (x: number, y: number, z: number): number[] => [0, 1, 2].map((k) => m[k]! * x + m[k + 4]! * y + m[k + 8]! * z + m[k + 12]!);
  // Half of the 20 metres in front of the eye is the middle of its picture, to a pixel, which is 24 mm.
  const [x, y, z] = seen(0, 0, 0) as [number, number, number];
  near(x, 0, 0.002);
  near(y, 0, 0.002);
  assert.ok(z > 0 && z < 1);
  assert.ok(seen(0, 5, 0)[2]! < z, 'what is nearer to the sun is less deep');
  assert.ok(seen(0, 90, 0)[2]! > 0, 'a tower far above still throws a shadow');
  // The ball has a radius of 12 metres.
  near(Math.hypot(seen(12, 0, 0)[0]! - x, seen(12, 0, 0)[1]! - y), 1, 0.01);
  // A camera that moves a little keeps the pixels of the shadow where they are.
  const moved = uniforms({ ...h, view: new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -0.003, 0, -10, 1]) }).subarray(68, 84);
  for (const k of [12, 13]) near((moved[k]! - m[k]!) * 500, Math.round((moved[k]! - m[k]!) * 500), 1e-2);
});

test('shadows: none without a size, without strength, or without light', () => {
  const on = { shadowStrength: 0.75, shadowDistance: 20, shadowSize: 1024, flags: Scene3DFlags.Lighting };
  for (const change of [{ shadowSize: 0 }, { shadowStrength: 0 }, { flags: 0 }]) {
    const h = headerOf({ ...on, ...change });
    assert.equal(castsShadows(h), false);
    assert.ok(
      uniforms(h)
        .subarray(60, 84)
        .every((n) => n === 0),
    );
  }
});

test('lamps: place, range, direction of length 1, cone, and colour times intensity; drawn larger, corners jump as far as before', () => {
  const h = headerOf({ snapPrecision: 1, internalWidth: 320, internalHeight: 240, flags: Scene3DFlags.Lighting | Scene3DFlags.PixelLight });
  const lamp = { position: [1, 2, 3], range: 8, color: 0xff0080ff, intensity: 2, direction: [0, -4, 0], cone: 0.5 } as const;
  const u = uniforms(h, 1280, 960, [lamp as never]);
  assert.deepEqual([...u.subarray(84, 92)], [1, 2, 3, 8, 0, -1, 0, 0.5]);
  near(u[92], 2);
  near(u[93], (2 * 128) / 255);
  assert.deepEqual([u[94], u[66]], [0, 1]);
  assert.deepEqual([u[52], u[57], u[58], u[59]], [4, 1280, 960, 1]);
});

function boardsOf(records: Partial<Billboard>[], trails: TrailEdge[] = []): { pkt: PacketView; pass: PassView; header: Scene3DHeader } {
  const { count: _, lightCount: __, billboardCount: ___, boneCount: ____, trailCount: _____, ...header } = headerOf({});
  const billboards = records.map((r) => ({ ...newBillboard(), atlasId: 1, srcX: 16, srcW: 16, srcH: 16, ...r }));
  const checked = validatePacket(encodePacket({ passes: [{ desc: { kind: PassKind.Scene3D }, scene: { header, draws: [], billboards, trails } }] }));
  if (!checked.ok) throw new Error(checked.error);
  const pass = checked.packet.passes[0] as PassView;
  return { pkt: checked.packet, pass, header: readScene3DHeader(checked.packet, pass) };
}
const sheet = (id: number) => (id < 3 ? { width: 64, height: 16 } : undefined);

test('billboards face the camera, are as large as they say, and turn', () => {
  const { pkt, pass, header } = boardsOf([{ x: 5, y: 1, z: -2, width: 2, height: 4 }]);
  // The camera looks along +x: right is +z for it.
  const turned = { ...header, view: new Float32Array([0, 0, -1, 0, 0, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0, 1]) };
  const made = new BillboardBatcher().build(pkt, pass, turned, sheet, false);
  assert.equal(made?.vertexCount, 6);
  const v = (i: number): number[] => [...(made?.vertices.subarray((i * BILLBOARD_VERTEX_STRIDE) / 4, (i * BILLBOARD_VERTEX_STRIDE) / 4 + 5) ?? [])];
  assert.deepEqual(v(0), [5, 3, -3, 0.25, 0], 'above on the left, where its picture on the sheet begins');
  assert.deepEqual(v(2), [5, -1, -1, 0.5, 1], 'below on the right');

  const quarter = boardsOf([{ width: 2, height: 4, rotation: Math.PI / 2 }]);
  const first = new BillboardBatcher().build(quarter.pkt, quarter.pass, quarter.header, sheet, false)?.vertices ?? [];
  near(first[0], -2);
  near(first[1], -1);
});

test('billboards of one sheet and one way to blend are one batch; the order stays; what cannot be seen is left out', () => {
  const add = 1 << 4;
  const { pkt, pass, header } = boardsOf([{}, {}, { flags: add }, { atlasId: 2, flags: add }, { width: 0 }, { srcW: 0 }, {}]);
  const made = new BillboardBatcher().build(pkt, pass, header, sheet, false);
  assert.deepEqual(
    made?.batches.map((b) => [b.atlasId, b.blend, b.firstIndex, b.indexCount]),
    [
      [1, 0, 0, 12],
      [1, 1, 12, 6],
      [2, 1, 18, 6],
      [1, 0, 24, 6],
    ],
  );
  const none = boardsOf([]);
  assert.equal(new BillboardBatcher().build(none.pkt, none.pass, none.header, sheet, false), undefined);
  // Filtered, half a pixel at the edges stays out of it.
  near(new BillboardBatcher().build(pkt, pass, header, sheet, true)?.vertices[3], 16.5 / 64);
});

test('trails: a square between each edge and the next, but not from one ribbon to another, after the billboards', () => {
  const edge = (x: number, flags: number): TrailEdge => ({ from: [x, 0, 0], to: [x, 1, 0], colorFrom: 0x11223344, colorTo: 0xffffffff, flags });
  const { pkt, pass, header } = boardsOf([{}], [edge(0, 3), edge(1, 2), edge(2, 2), edge(9, 1), edge(10, 0)]);
  const made = new BillboardBatcher().build(pkt, pass, header, sheet, false);
  assert.deepEqual(
    made?.batches.map((b) => [b.atlasId, b.blend, b.firstIndex, b.indexCount]),
    [
      [1, 0, 0, 6],
      [0, 1, 6, 12],
      [0, 0, 18, 6],
    ],
  );
  const words = BILLBOARD_VERTEX_STRIDE / 4;
  const place = (i: number): number[] => [...(made?.vertices.subarray(i * words, i * words + 3) ?? [])];
  assert.deepEqual(
    [place(6), place(7), place(8), place(11)],
    [
      [0, 0, 0],
      [0, 1, 0],
      [1, 1, 0],
      [1, 0, 0],
    ],
  );
  assert.deepEqual(place(18), [9, 0, 0]);
  assert.equal(new Uint32Array(made?.vertices.buffer ?? new ArrayBuffer(0))[6 * words + 5], 0x11223344);
});

test('wet ground: the scene is seen from below it, upside down, in another size, without hard corners', () => {
  const wet = { height: 0.5, strength: 0.75, puddles: 0.25, streaks: 0.5, ripples: 0 };
  const u = uniforms(headerOf({ wet, snapPrecision: 1, colorBits: 5, shadowStrength: 0.5, shadowDistance: 20, shadowSize: 512, flags: Scene3DFlags.Lighting }));
  packWet(u, 2, true);
  assert.deepEqual(
    [...u.subarray(180, 192)].map((x) => x + 0),
    [0.5, 0.75, 0.25, 0.5, 0, 0, 2, 1, 0, 0, 10, 0],
  );
  const m = new Float32Array(u.length);
  packMirrored(u, m, 0.5, { width: 160, height: 120 }, false);
  // What is 2 m above the ground, at 2.5, is seen where something 2 m below it would be, at -1.5.
  const seen = (v: Float32Array, y: number): number => (v[5] ?? 0) * y + (v[13] ?? 0);
  near(seen(m, 2.5), seen(u, -1.5));
  near(seen(m, 0.5), seen(u, 0.5));
  assert.deepEqual([m[52], m[54], m[57], m[58], m[185]], [0, 0, 160, 120, 1]);
  assert.deepEqual([...m.subarray(60, 180)], [...u.subarray(60, 180)], 'lamps and shadows stay where they are');
  packMirrored(u, m, 0.5, { width: 160, height: 120 }, true);
  assert.equal(m[60], 0, 'the other side does not stand in the shadows of this one');
});

test('smaller textures: down to one pixel, the middle of four, and a pixel that nobody sees does not colour the others', () => {
  const data = new Uint8Array(4 * 2 * 4);
  data.set([255, 0, 0, 255], 0);
  data.set([0, 0, 255, 255], 4);
  data.set([255, 0, 0, 255], 16);
  data.set([0, 0, 255, 255], 20);
  data.set([200, 100, 50, 255], 8); // the other three of its four are clear black
  const made = smallerOnes({ width: 4, height: 2, data });
  assert.deepEqual(
    made.map((m) => [m.width, m.height]),
    [
      [2, 1],
      [1, 1],
    ],
  );
  assert.deepEqual([...(made[0]?.data ?? [])], [128, 0, 128, 255, 200, 100, 50, 64]);
  assert.deepEqual(smallerOnes({ width: 1, height: 1, data: new Uint8Array(4) }), []);
});
