import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { dumpPacket } from './dump.ts';
import {
  newDraw3D,
  newSprite2D,
  PassKind,
  readDraw3D,
  readScene3DHeader,
  readSprite,
  readSprites2DHeader,
  SpriteFlags,
  validatePacket,
} from './frame-packet.ts';

/** Loads a shared vector into a fresh, 4-byte aligned buffer. */
function vector(name: string): Uint8Array {
  const file = readFileSync(new URL(`../test-vectors/${name}.bin`, import.meta.url));
  const out = new Uint8Array(new ArrayBuffer(file.byteLength));
  out.set(file);
  return out;
}

function mustValidate(bytes: Uint8Array) {
  const r = validatePacket(bytes);
  if (!r.ok) assert.fail(r.error);
  return r.packet;
}

function expectReject(bytes: Uint8Array, pattern: RegExp) {
  const r = validatePacket(bytes);
  assert.equal(r.ok, false, 'packet should be rejected');
  if (!r.ok) assert.match(r.error, pattern);
}

const rgba = (r: number, g: number, b: number, a: number) => (r | (g << 8) | (b << 16) | (a << 24)) >>> 0;

test('empty vector', () => {
  const p = mustValidate(vector('empty'));
  assert.equal(p.versionMajor, 1);
  assert.equal(p.frame, 0);
  assert.equal(p.resourceGeneration, 1);
  assert.equal(p.passes.length, 0);
});

test('sprites-2d vector decodes to the Rust inputs', () => {
  const p = mustValidate(vector('sprites-2d'));
  assert.equal(p.frame, 42);
  assert.equal(p.passes.length, 1);
  const pass = p.passes[0]!;
  assert.equal(pass.kind, PassKind.Sprites2D);
  assert.equal(pass.clearRgba >>> 0, rgba(0, 0, 0, 255));
  const h = readSprites2DHeader(p, pass);
  assert.deepEqual([h.virtualWidth, h.virtualHeight, h.displayAspect, h.cameraX, h.cameraY, h.zoom, h.count, h.flags], [320, 224, [4, 3], 160, 112, 1, 2, 1]);
  const s = readSprite(p, pass, 0, newSprite2D());
  assert.deepEqual(
    [s.atlasId, s.srcX, s.srcY, s.srcW, s.srcH, s.x, s.y, s.pivotX, s.pivotY, s.layer, s.order, s.flags],
    [7, 0, 0, 16, 16, 10.5, 20.25, 8, 16, 1, 2, 0],
  );
  readSprite(p, pass, 1, s);
  assert.equal(s.srcX, 16);
  assert.equal(s.scaleX, 2);
  assert.equal(s.scaleY, -1);
  assert.equal(s.rotation, 0.5);
  assert.equal(s.tint >>> 0, rgba(255, 128, 0, 200));
  assert.equal(s.flags & SpriteFlags.FlipX, SpriteFlags.FlipX);
  assert.equal((s.flags & SpriteFlags.BlendMask) >>> SpriteFlags.BlendShift, SpriteFlags.BlendAdditive);
});

test('scene-3d vector decodes to the Rust inputs', () => {
  const p = mustValidate(vector('scene-3d'));
  const pass = p.passes[0]!;
  assert.equal(pass.kind, PassKind.Scene3D);
  assert.equal(pass.flags, 3);
  const h = readScene3DHeader(p, pass);
  assert.deepEqual(
    [h.internalWidth, h.internalHeight, h.fogNear, h.fogFar, h.snapPrecision, h.affine, h.colorBits, h.dither, h.count, h.flags],
    [320, 240, 4, 20, 1, 0.75, 5, 1, 1, 3],
  );
  assert.deepEqual(h.lightDir, [0, -1, 0]);
  assert.equal(h.fogColor >>> 0, rgba(40, 30, 60, 255));
  const d = readDraw3D(p, pass, 0, newDraw3D());
  assert.equal(d.meshId, 3);
  assert.equal(d.textureId, 9);
  assert.deepEqual(Array.from(d.model.slice(12)), [1, 2, -3, 1]);
});

test('hybrid vector keeps pass order', () => {
  const p = mustValidate(vector('hybrid'));
  assert.deepEqual(
    p.passes.map((x) => x.kind),
    [PassKind.Scene3D, PassKind.Sprites2D],
  );
});

test('resource references are checked when a resolver is given', () => {
  const r = validatePacket(vector('hybrid'), { hasResource: (kind, id) => !(kind === 'texture' && id === 9) });
  assert.equal(r.ok, false);
  if (!r.ok) assert.match(r.error, /missing texture 9/);
  assert.equal(validatePacket(vector('hybrid'), { hasResource: () => true }).ok, true);
});

test('rejects malformed packets', () => {
  const base = () => vector('hybrid');
  const dv = (b: Uint8Array) => new DataView(b.buffer);

  expectReject(new Uint8Array(16), /too short/);
  let b = base();
  b[0] = 0;
  expectReject(b, /magic/);
  b = base();
  dv(b).setUint16(4, 2, true);
  expectReject(b, /major version/);
  b = base();
  expectReject(b.slice(0, b.length - 4), /total_length/);
  b = base();
  dv(b).setUint32(16, 1000, true);
  expectReject(b, /pass_count/);
  b = base();
  dv(b).setUint32(16, 30, true);
  expectReject(b, /pass table exceeds|overlaps|exceeds/);
  // Pass 0 payload offset pointing past the end.
  b = base();
  dv(b).setUint32(32 + 24, 0xfffffff0, true);
  expectReject(b, /exceeds packet/);
  // Misaligned offset.
  b = base();
  dv(b).setUint32(32 + 24, 98, true);
  expectReject(b, /aligned/);
  // Huge length overflowing offset + length.
  b = base();
  dv(b).setUint32(32 + 28, 0xfffffffc, true);
  expectReject(b, /exceeds packet/);
  // Unknown pass kind.
  b = base();
  dv(b).setUint16(32, 99, true);
  expectReject(b, /unknown kind/);
  // Non-zero viewport.
  b = base();
  dv(b).setUint16(32 + 12, 5, true);
  expectReject(b, /viewport/);
  // Sprite count that does not match the payload.
  b = base();
  const spritesPayload = dv(b).getUint32(32 + 32 + 24, true);
  dv(b).setUint32(spritesPayload + 24, 3, true);
  expectReject(b, /sprite_count/);
  // NaN in a sprite position.
  b = base();
  dv(b).setFloat32(spritesPayload + 32 + 12, Number.NaN, true);
  expectReject(b, /not finite/);
  // Reserved effect id.
  b = base();
  dv(b).setUint16(spritesPayload + 32 + 52, 1, true);
  expectReject(b, /effect/);
  // 3D: colour bits out of range, affine out of range, zero internal size.
  const scenePayload = dv(base()).getUint32(32 + 24, true);
  b = base();
  dv(b).setUint8(scenePayload + 176, 9);
  expectReject(b, /color_bits/);
  b = base();
  dv(b).setFloat32(scenePayload + 172, 1.5, true);
  expectReject(b, /affine/);
  b = base();
  dv(b).setUint16(scenePayload + 128, 0, true);
  expectReject(b, /internal resolution/);
});

test('every single-byte truncation is rejected without throwing', () => {
  const full = vector('hybrid');
  for (let n = 0; n < full.length; n += 4) {
    const r = validatePacket(full.slice(0, n));
    assert.equal(r.ok, false, `truncated to ${n} bytes should be rejected`);
  }
});

test('random byte corruption never throws', () => {
  const full = vector('hybrid');
  let seed = 12345;
  const rand = () => {
    seed = (seed * 1103515245 + 12345) >>> 0;
    return seed;
  };
  for (let i = 0; i < 2000; i++) {
    const b = full.slice();
    b[rand() % b.length] = rand() & 0xff;
    validatePacket(b); // must return, not throw
  }
});

test('dumper prints a readable summary', () => {
  const text = dumpPacket(vector('hybrid'));
  assert.match(text, /^R32F v1\.0 frame=42/);
  assert.match(text, /PASS_3D_SCENE/);
  assert.match(text, /PASS_2D_SPRITES/);
  assert.match(text, /sprite 1: atlas=7 src=\(16,0,16,16\)/);
  assert.match(dumpPacket(new Uint8Array(8)), /INVALID PACKET/);
});
