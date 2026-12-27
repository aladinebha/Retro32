import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { dumpPacket } from './dump.ts';
import { encodePacket, IDENTITY, type PacketInput, type PassInput, rgba, type SceneHeaderInput } from './encode.ts';
import {
  type Billboard,
  DRAW_3D_RECORD_SIZE,
  type Draw3D,
  Draw3DFlags,
  drawBone,
  drawRepeat,
  type Finish,
  type Light2D,
  type Light3D,
  newBillboard,
  newDraw3D,
  newSprite2D,
  PassKind,
  readBillboard,
  readBones,
  readDraw3D,
  readFinish,
  readLight2D,
  readLight3D,
  readLights2DHeader,
  readScene3DHeader,
  readSprite,
  readSprites2DHeader,
  readTrailEdge,
  SCENE_3D_HEADER_SIZE,
  type Sprite2D,
  SpriteFlags,
  type Sprites2DHeader,
  type TrailEdge,
  TrailFlags,
  type ValidateOptions,
  validatePacket,
} from './frame-packet.ts';

/** Loads a shared vector into a fresh, 4-byte aligned buffer. */
function vector(name: string): Uint8Array<ArrayBuffer> {
  const file = readFileSync(new URL(`../test-vectors/${name}.bin`, import.meta.url));
  const out = new Uint8Array(new ArrayBuffer(file.byteLength));
  out.set(file);
  return out;
}

function mustValidate(bytes: Uint8Array, opts?: ValidateOptions) {
  const r = validatePacket(bytes, opts);
  if (!r.ok) assert.fail(r.error);
  return r.packet;
}

function expectReject(bytes: Uint8Array, pattern: RegExp, opts?: ValidateOptions) {
  const r = validatePacket(bytes, opts);
  assert.equal(r.ok, false, `packet should be rejected (${pattern})`);
  if (!r.ok) assert.match(r.error, pattern);
}

// ---------------------------------------------------------------------------
// The same inputs as core/crates/frame-packet/src/tests.rs.

const spritesHeader: Omit<Sprites2DHeader, 'count'> = {
  virtualWidth: 320,
  virtualHeight: 224,
  displayAspect: [4, 3],
  cameraX: 160,
  cameraY: 112,
  zoom: 1,
  rotation: 0,
  flags: 1,
};
const sprite = (over: Partial<Sprite2D>): Sprite2D => ({ ...newSprite2D(), ...over });
const spriteA = sprite({ atlasId: 7, srcW: 16, srcH: 16, x: 10.5, y: 20.25, pivotX: 8, pivotY: 16, layer: 1, order: 2, tint: rgba(255, 255, 255, 255) });
const spriteB = sprite({
  atlasId: 7,
  srcX: 16,
  srcW: 16,
  srcH: 16,
  x: -4,
  y: 300,
  scaleX: 2,
  scaleY: -1,
  rotation: 0.5,
  tint: rgba(255, 128, 0, 200),
  flags: SpriteFlags.FlipX | (SpriteFlags.BlendAdditive << SpriteFlags.BlendShift),
});
const model = IDENTITY();
model.set([1, 2, -3], 12);
const sceneHeader: SceneHeaderInput = {
  view: IDENTITY(),
  projection: IDENTITY(),
  internalWidth: 320,
  internalHeight: 240,
  displayAspect: [4, 3],
  fogColor: rgba(40, 30, 60, 255),
  fogNear: 4,
  fogFar: 20,
  ambient: rgba(64, 64, 64, 255),
  lightDir: [0, -1, 0],
  lightColor: rgba(255, 240, 220, 255),
  snapPrecision: 1,
  affine: 0.75,
  colorBits: 5,
  dither: 1,
  ditherStrength: 1,
  flags: 3,
};
const draw: Draw3D = { meshId: 3, textureId: 9, model, tint: rgba(255, 255, 255, 255), flags: 0, glowId: 0, glow: 0, skin: 0 };
const spritesPass = (records: Sprite2D[] = [spriteA, spriteB], clear = true, header = spritesHeader): PassInput => ({
  desc: clear ? { kind: PassKind.Sprites2D, flags: 1, clearRgba: rgba(0, 0, 0, 255) } : { kind: PassKind.Sprites2D },
  sprites: { header, records },
});
const scenePass = (draws: Draw3D[] = [draw], header = sceneHeader): PassInput => ({
  desc: { kind: PassKind.Scene3D, flags: 3, clearRgba: rgba(40, 30, 60, 255) },
  scene: { header, draws },
});

const clearHeader = { ...sceneHeader, flags: 0b11111, shadowStrength: 0.75, shadowDistance: 30, shadowSize: 1024 };
const lamp: Light3D = { position: [1, 2.5, -4], range: 6, direction: [0, -1, 0], cone: 0.5, color: rgba(255, 200, 120, 255), intensity: 1.5 };
const flame: Billboard = {
  atlasId: 7,
  srcX: 0,
  srcY: 0,
  srcW: 16,
  srcH: 16,
  x: 1,
  y: 2,
  z: -4,
  width: 0.5,
  height: 0.25,
  rotation: 0.5,
  tint: rgba(255, 255, 255, 128),
  flags: SpriteFlags.BlendAdditive << SpriteFlags.BlendShift,
};
const { flags: _flags, ...night } = { ...spritesHeader, ambient: rgba(40, 40, 80, 255) };
const lantern: Light2D = { x: 100, y: 50.5, radius: 64, color: rgba(255, 220, 160, 255), intensity: 1.25 };
const finish: Finish = {
  glow: 0.5,
  glowThreshold: 0.75,
  glowSize: 0.125,
  grain: 0.25,
  vignette: 0.5,
  fade: 0.125,
  fadeColor: rgba(1, 2, 3, 255),
  seed: 42,
  paletteDither: 1,
  paletteMode: 1,
  bars: 0.25,
  palette: [rgba(15, 56, 15, 255), rgba(48, 98, 48, 255), rgba(139, 172, 15, 255), rgba(155, 188, 15, 255)],
};
const wet = { height: 0.25, strength: 160 / 255, puddles: 100 / 255, streaks: 128 / 255, ripples: 50 / 255 };
const ground = rgba(48, 40, 32, 255);
const pane: Draw3D = { ...draw, flags: Draw3DFlags.Window | Draw3DFlags.Clear, glowId: 9, glow: 1.5, skin: rgba(128, 64, 32, 255) };
const trail: TrailEdge[] = [0, 0.5, 1].map((x) => ({
  from: [x, 0.5, -4],
  to: [x, 1.5, -4],
  colorFrom: rgba(160, 200, 255, 0),
  colorTo: rgba(160, 200, 255, 200),
  flags: TrailFlags.Additive | (x === 0 ? TrailFlags.Begins : 0),
}));
const atmosphere: PassInput[] = [
  {
    desc: { kind: PassKind.Scene3D, flags: 0b1111, clearRgba: rgba(40, 30, 60, 255) },
    scene: { header: { ...clearHeader, wet, ground, haze: 0.5 }, draws: [pane], lights: [lamp], billboards: [flame], trails: trail },
  },
  spritesPass(undefined, false),
  { desc: { kind: PassKind.Lights2D }, lights: { header: night, records: [lantern] } },
  { desc: { kind: PassKind.Finish }, finish },
];
const bent: Draw3D[] = [draw, { ...draw, model: IDENTITY(), flags: Draw3DFlags.DoubleSided | Draw3DFlags.Bent | (1 << Draw3DFlags.RepeatShift) }];
const places = [
  [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0],
  [0, -1, 0, 0.5, 1, 0, 0, 1.25, 0, 0, 1, -4],
];
const bonesPass: PassInput = { desc: { kind: PassKind.Scene3D }, scene: { header: sceneHeader, draws: bent, bones: places } };
const packet = (passes: PassInput[], over: Partial<PacketInput> = {}) => encodePacket({ frame: 42, resourceGeneration: 1, passes, ...over });

test('TypeScript encoder reproduces the Rust vectors byte for byte', () => {
  assert.deepEqual(encodePacket({ frame: 0, resourceGeneration: 1, passes: [] }), vector('empty'));
  assert.deepEqual(packet([spritesPass()]), vector('sprites-2d'));
  assert.deepEqual(packet([scenePass()]), vector('scene-3d'));
  assert.deepEqual(packet([scenePass(), spritesPass(undefined, false)]), vector('hybrid'));
  assert.deepEqual(packet(atmosphere), vector('atmosphere'));
  assert.deepEqual(packet([bonesPass]), vector('bones'));
});

test('empty vector', () => {
  const p = mustValidate(vector('empty'));
  assert.equal(p.versionMajor, 5);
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
  assert.deepEqual({ ...h }, { ...spritesHeader, count: 2 });
  assert.deepEqual(readSprite(p, pass, 0, newSprite2D()), spriteA);
  assert.deepEqual(readSprite(p, pass, 1, newSprite2D()), spriteB);
});

test('scene-3d vector decodes to the Rust inputs', () => {
  const p = mustValidate(vector('scene-3d'));
  const pass = p.passes[0]!;
  assert.equal(pass.kind, PassKind.Scene3D);
  assert.equal(pass.flags, 3);
  assert.deepEqual(readScene3DHeader(p, pass), {
    ...sceneHeader,
    count: 1,
    lightCount: 0,
    billboardCount: 0,
    boneCount: 0,
    trailCount: 0,
    wet: { height: 0, strength: 0, puddles: 0, streaks: 0, ripples: 0 },
    ground: sceneHeader.ambient,
    haze: 0,
    shadowStrength: 0,
    shadowDistance: 0,
    shadowSize: 0,
  });
  assert.deepEqual(readDraw3D(p, pass, 0, newDraw3D()), draw);
});

test('atmosphere vector decodes to the Rust inputs', () => {
  const p = mustValidate(vector('atmosphere'));
  const [scene, , lights, end] = p.passes;
  assert.ok(scene && lights && end);
  assert.equal(scene.flags, 0b1111);
  assert.deepEqual(readScene3DHeader(p, scene), {
    ...clearHeader,
    wet,
    ground,
    haze: 0.5,
    count: 1,
    lightCount: 1,
    billboardCount: 1,
    boneCount: 0,
    trailCount: 3,
  });
  assert.deepEqual(readDraw3D(p, scene, 0, newDraw3D()), pane);
  assert.deepEqual(
    [0, 1, 2].map((i) => readTrailEdge(p, scene, i)),
    trail,
  );
  const read = readLight3D(p, scene, 0);
  assert.deepEqual(read, lamp);
  assert.deepEqual(readBillboard(p, scene, 0, newBillboard()), flame);
  assert.deepEqual(readLights2DHeader(p, lights), { ...night, count: 1 });
  assert.deepEqual(readLight2D(p, lights, 0), lantern);
  assert.deepEqual(readFinish(p, end), finish);
});

test('bones vector decodes to the Rust inputs', () => {
  const p = mustValidate(vector('bones'));
  const [pass] = p.passes;
  assert.ok(pass);
  assert.equal(readScene3DHeader(p, pass).boneCount, 2);
  assert.deepEqual([...readBones(p, pass)], places.flat());
  const d = readDraw3D(p, pass, 1, newDraw3D());
  assert.deepEqual(d, bent[1]);
  assert.deepEqual([drawBone(d.flags), drawRepeat(d.flags), drawBone(draw.flags)], [1, 0, undefined]);
  assert.match(dumpPacket(vector('bones')), /bone 1: \[0 -1 0 0\.5000 /);
});

test('a draw does not shine with a picture that is not there', () => {
  expectReject(vector('atmosphere'), /draw 0 references missing texture 9/, { hasResource: (kind, id) => kind !== 'texture' || id !== 9 });
});

test('a mesh bends only with as many bones as it has', () => {
  assert.equal(validatePacket(vector('bones'), { meshBones: () => 1 }).ok, true);
  expectReject(vector('bones'), /draw 1 needs bones 1 to 2 of 2/, { meshBones: () => 2 });
  expectReject(vector('bones'), /draw 1 bends mesh 3, which has no bones/, { meshBones: () => 0 });
  expectReject(vector('bones'), /2 bones exceed the budget of 1/, { limits: { maxBonesPerPass: 1 } });
});

test('hybrid vector keeps pass order', () => {
  const p = mustValidate(vector('hybrid'));
  assert.deepEqual(
    p.passes.map((x) => x.kind),
    [PassKind.Scene3D, PassKind.Sprites2D],
  );
});

test('newer minor versions are accepted', () => {
  const b = vector('hybrid');
  new DataView(b.buffer).setUint16(6, 3, true);
  assert.equal(mustValidate(b).versionMinor, 3);
});

test('resource references and atlas bounds are checked when resolvers are given', () => {
  expectReject(vector('hybrid'), /missing texture 9/, { hasResource: (kind, id) => !(kind === 'texture' && id === 9) });
  expectReject(vector('hybrid'), /missing mesh 3/, { hasResource: (kind) => kind !== 'mesh' });
  expectReject(vector('hybrid'), /missing atlas 7/, { hasResource: (kind) => kind !== 'atlas' });
  assert.equal(validatePacket(vector('hybrid'), { hasResource: () => true }).ok, true);
  assert.equal(validatePacket(vector('sprites-2d'), { atlasSize: () => ({ width: 32, height: 16 }) }).ok, true);
  expectReject(vector('sprites-2d'), /source rect exceeds atlas 7 \(31x16\)/, { atlasSize: () => ({ width: 31, height: 16 }) });
  expectReject(vector('sprites-2d'), /source rect exceeds atlas/, { atlasSize: () => ({ width: 32, height: 15 }) });
});

test('budgets reject oversized packets before any work', () => {
  const many = Array.from({ length: 20 }, () => spritesPass([], false));
  expectReject(packet(many), /exceeds the budget of 16/);
  assert.equal(validatePacket(packet(many), { limits: { maxPasses: 20, maxTargetPixelsPerPacket: 2e6 } }).ok, true);
  expectReject(packet([spritesPass()]), /2 sprites exceed the budget of 1/, { limits: { maxSpritesPerPass: 1 } });
  expectReject(packet([scenePass([draw, draw])]), /2 draws exceed the budget of 1/, { limits: { maxDrawsPerPass: 1 } });
  expectReject(packet([scenePass([draw], { ...sceneHeader, internalWidth: 3000, internalHeight: 100 })]), /exceeds the budget of 2048/, {
    limits: { maxTargetDimension: 2048 },
  });
  expectReject(packet([scenePass([draw], { ...sceneHeader, internalWidth: 4096, internalHeight: 2161 })]), /exceeds the budget of 8847360 pixels/);
  const big = { ...sceneHeader, internalWidth: 4096, internalHeight: 2160 };
  const four = Array.from({ length: 4 }, () => scenePass([draw], big));
  assert.equal(validatePacket(packet(four)).ok, true);
  expectReject(packet([...four, spritesPass()]), /pixels per packet/);
  expectReject(packet([spritesPass()]), /208-byte budget|exceeds the 100-byte budget/, { limits: { maxPacketBytes: 100 } });
});

/** Byte offsets inside the hybrid vector. */
const H = (() => {
  const b = vector('hybrid');
  const v = new DataView(b.buffer);
  return { scene: v.getUint32(32 + 24, true), sprites: v.getUint32(64 + 24, true), length: b.length };
})();

type Mutation = [name: string, mutate: (v: DataView, b: Uint8Array) => Uint8Array | undefined, expected: RegExp];

const mutations: Mutation[] = [
  ['bad magic', (v) => void v.setUint32(0, 0x12345678, true), /bad magic/],
  ['unsupported major', (v) => void v.setUint16(4, 1, true), /major version/],
  ['packet flags', (v) => void v.setUint32(12, 1, true), /packet flags/],
  ['total_length mismatch', (v) => void v.setUint32(24, H.length + 4, true), /total_length/],
  ['header_size', (v) => void v.setUint16(28, 36, true), /header_size/],
  ['pass_desc_size', (v) => void v.setUint16(30, 40, true), /pass_desc_size/],
  ['pass_count above the format limit', (v) => void v.setUint32(16, 1000, true), /pass_count 1000 exceeds 64/],
  ['unknown pass kind', (v) => void v.setUint16(32, 99, true), /unknown kind 99/],
  ['unknown pass flags', (v) => void v.setUint16(32 + 2, 16, true), /unknown flags/],
  ['non-zero target', (v) => void v.setUint32(32 + 4, 1, true), /target 1 is reserved/],
  ['non-zero viewport', (v) => void v.setUint16(32 + 12, 5, true), /viewport/],
  ['non-zero pass reserved', (v) => void v.setUint32(32 + 20, 1, true), /reserved field/],
  ['misaligned payload offset', (v) => void v.setUint32(32 + 24, H.scene + 2, true), /aligned/],
  ['payload offset into the table', (v) => void v.setUint32(32 + 24, 32, true), /overlaps the table/],
  ['payload offset far past the end', (v) => void v.setUint32(32 + 24, 0xfffffff0, true), /gap|exceeds packet/],
  ['payload length overflowing offset + length', (v) => void v.setUint32(32 + 28, 0xfffffffc, true), /exceeds packet/],
  ['gap between payloads', (v) => void v.setUint32(64 + 24, H.sprites + 4, true), /gap of 4 bytes|exceeds packet/],
  ['overlapping payloads', (v) => void v.setUint32(64 + 24, H.sprites - 8, true), /overlaps/],
  [
    'trailing bytes',
    (_v, b) => {
      const out = new Uint8Array(new ArrayBuffer(b.length + 8));
      out.set(b);
      new DataView(out.buffer).setUint32(24, out.length, true);
      return out;
    },
    /trailing bytes/,
  ],
  ['sprites payload too short', (v) => void v.setUint32(64 + 28, 16, true), /payload too short|trailing/],
  ['zero virtual width', (v) => void v.setUint16(H.sprites, 0, true), /virtual resolution 0x224/],
  ['half-zero display aspect', (v) => void v.setUint16(H.sprites + 6, 0, true), /display aspect 4:0/],
  ['NaN camera', (v) => void v.setFloat32(H.sprites + 8, Number.NaN, true), /camera is not finite/],
  ['zero zoom', (v) => void v.setFloat32(H.sprites + 16, 0, true), /zoom must be > 0/],
  ['unknown sprites flags', (v) => void v.setUint32(H.sprites + 28, 2, true), /unknown flags/],
  ['sprite_count mismatch', (v) => void v.setUint32(H.sprites + 24, 3, true), /sprite_count 3/],
  ['NaN sprite position', (v) => void v.setFloat32(H.sprites + 32 + 12, Number.NaN, true), /not finite/],
  ['infinite sprite pivot', (v) => void v.setFloat32(H.sprites + 32 + 36, Number.POSITIVE_INFINITY, true), /not finite/],
  ['unknown sprite flags', (v) => void v.setUint32(H.sprites + 32 + 48, 1 << 9, true), /sprite 0 unknown flags/],
  ['unknown blend mode', (v) => void v.setUint32(H.sprites + 32 + 48, 2 << 4, true), /blend mode 2/],
  ['reserved effect id', (v) => void v.setUint16(H.sprites + 32 + 52, 1, true), /effect ids are reserved/],
  ['sprite reserved field', (v) => void v.setUint16(H.sprites + 32 + 54, 1, true), /sprite 0 reserved/],
  ['NaN view matrix', (v) => void v.setFloat32(H.scene + 4, Number.NaN, true), /matrix is not finite/],
  ['zero internal height', (v) => void v.setUint16(H.scene + 130, 0, true), /internal resolution 320x0/],
  ['scene display aspect', (v) => void v.setUint16(H.scene + 132, 0, true), /display aspect 0:3/],
  ['NaN fog', (v) => void v.setFloat32(H.scene + 140, Number.NaN, true), /field @140 is not finite/],
  ['negative snap', (v) => void v.setFloat32(H.scene + 168, -1, true), /snap precision/],
  ['affine above 1', (v) => void v.setFloat32(H.scene + 172, 1.5, true), /affine/],
  ['colour bits above 8', (v) => void v.setUint8(H.scene + 176, 9), /color_bits/],
  ['unknown dither mode', (v) => void v.setUint8(H.scene + 177, 2), /dither mode/],
  ['scene reserved field', (v) => void v.setUint16(H.scene + 178, 1, true), /reserved field/],
  ['unknown scene flags', (v) => void v.setUint32(H.scene + 188, 32, true), /unknown flags/],
  ['draw_count mismatch', (v) => void v.setUint32(H.scene + 184, 2, true), /draw_count 2/],
  ['mesh id 0', (v) => void v.setUint32(H.scene + SCENE_3D_HEADER_SIZE, 0, true), /mesh id 0/],
  ['NaN model matrix', (v) => void v.setFloat32(H.scene + SCENE_3D_HEADER_SIZE + 8 + 20, Number.NaN, true), /model matrix/],
  ['a draw that bends without bones', (v) => void v.setUint32(H.scene + SCENE_3D_HEADER_SIZE + 76, 4, true), /draw 0 needs bones 0 to 0 of 0/],
  ['bone_count mismatch', (v) => void v.setUint32(H.scene + 212, 1, true), /bone_count 1/],
  ['unknown draw flags, bit 7', (v) => void v.setUint32(H.scene + SCENE_3D_HEADER_SIZE + 76, 1 << 7, true), /draw 0 unknown flags/],
  ['unknown draw flags', (v) => void v.setUint32(H.scene + SCENE_3D_HEADER_SIZE + 76, 64, true), /draw 0 unknown flags/],
  ['a draw that shines less than nothing', (v) => void v.setFloat32(H.scene + SCENE_3D_HEADER_SIZE + 84, -1, true), /draw 0 glow/],
];

/** The same for what format 2 brought, inside the atmosphere vector. */
const A = (() => {
  const v = new DataView(vector('atmosphere').buffer);
  const at = (i: number): number => v.getUint32(32 + i * 32 + 24, true);
  return {
    scene: at(0),
    light: at(0) + SCENE_3D_HEADER_SIZE + DRAW_3D_RECORD_SIZE,
    board: at(0) + SCENE_3D_HEADER_SIZE + DRAW_3D_RECORD_SIZE + 48,
    trail: at(0) + SCENE_3D_HEADER_SIZE + DRAW_3D_RECORD_SIZE + 96,
    lights: at(2),
    finish: at(3),
  };
})();

const atmosphereMutations: Mutation[] = [
  ['haze above 1', (v) => void v.setFloat32(A.scene + 228, 1.5, true), /haze/],
  ['shadow strength above 1', (v) => void v.setFloat32(A.scene + 200, 1.5, true), /shadow strength/],
  ['shadows that reach nowhere', (v) => void v.setFloat32(A.scene + 204, 0, true), /shadow distance/],
  ['a shadow picture that is too large', (v) => void v.setUint16(A.scene + 208, 5000, true), /shadow size/],
  ['wet ground nowhere', (v) => void v.setFloat32(A.scene + 216, Number.NaN, true), /wet ground/],
  ['trail_count mismatch', (v) => void v.setUint16(A.scene + 210, 2, true), /trail_count 2/],
  ['a ribbon without a beginning', (v) => void v.setUint32(A.trail + 32, 2, true), /does not begin/],
  ['trail flags', (v) => void v.setUint32(A.trail + 40 + 32, 4, true), /trail edge 1 unknown flags/],
  ['trail reserved field', (v) => void v.setUint32(A.trail + 36, 1, true), /trail edge 0 reserved/],
  ['NaN trail', (v) => void v.setFloat32(A.trail + 80 + 20, Number.NaN, true), /trail edge 2/],
  ['too many lights', (v) => void v.setUint32(A.scene + 192, 17, true), /17 lights exceed 16/],
  ['light_count mismatch', (v) => void v.setUint32(A.scene + 192, 2, true), /light_count 2/],
  ['billboard_count mismatch', (v) => void v.setUint32(A.scene + 196, 0, true), /billboard_count 0/],
  ['light without a range', (v) => void v.setFloat32(A.light + 12, 0, true), /range/],
  ['light with an impossible cone', (v) => void v.setFloat32(A.light + 28, 2, true), /cone/],
  ['light of negative strength', (v) => void v.setFloat32(A.light + 36, -1, true), /intensity/],
  ['light reserved field', (v) => void v.setUint32(A.light + 44, 1, true), /light 0 reserved/],
  ['NaN billboard', (v) => void v.setFloat32(A.board + 24, Number.NaN, true), /billboard 0 field/],
  ['billboard flags', (v) => void v.setUint32(A.board + 40, 1, true), /billboard 0 unknown flags/],
  ['billboard blend mode', (v) => void v.setUint32(A.board + 40, 0x20, true), /billboard 0 unknown blend/],
  ['2D light without a radius', (v) => void v.setFloat32(A.lights + 32 + 8, 0, true), /radius/],
  ['2D light zoom', (v) => void v.setFloat32(A.lights + 16, 0, true), /zoom/],
  ['2D light count', (v) => void v.setUint32(A.lights + 28, 300, true), /300 lights exceed/],
  ['flags of a finish', (v) => void v.setUint16(32 + 3 * 32 + 2, 1, true), /finish\): unknown flags/],
  ['glow above 4', (v) => void v.setFloat32(A.finish, 5, true), /glow/],
  ['NaN grain', (v) => void v.setFloat32(A.finish + 12, Number.NaN, true), /grain/],
  ['fade above 1', (v) => void v.setFloat32(A.finish + 20, 1.5, true), /fade/],
  ['palette mode', (v) => void v.setUint8(A.finish + 36, 0), /palette mode 0/],
  ['palette of one colour', (v) => void v.setUint8(A.finish + 37, 1), /palette of 1/],
  ['palette count mismatch', (v) => void v.setUint8(A.finish + 37, 5), /does not match 5 colours/],
];

/** And what 2.2 brought, inside the bones vector: its header, two draws, two bones. */
const BONES = 32 + 32;
const bonesMutations: Mutation[] = [
  ['bone_count mismatch', (v) => void v.setUint32(BONES + 212, 1, true), /bone_count 1/],
  [
    'a first bone that is not there',
    (v) => void v.setUint32(BONES + SCENE_3D_HEADER_SIZE + DRAW_3D_RECORD_SIZE + 76, 4 | (2 << 8), true),
    /draw 1 needs bones 2 to 2 of 2/,
  ],
  ['NaN bone', (v) => void v.setFloat32(BONES + 224 + 176 + 48, Number.NaN, true), /bone is not finite/],
];

const beyond: Mutation = ['pass table beyond the packet', (v) => void v.setUint32(16, 16, true), /pass table exceeds packet/];
const cases = [
  ['sprites-2d', ...beyond] as const,
  ...mutations.map((m) => ['hybrid', ...m] as const),
  ...atmosphereMutations.map((m) => ['atmosphere', ...m] as const),
  ...bonesMutations.map((m) => ['bones', ...m] as const),
];
for (const [file, name, mutate, expected] of cases) {
  test(`rejects: ${name}`, () => {
    const b = vector(file);
    const out = mutate(new DataView(b.buffer), b) ?? b;
    expectReject(out, expected);
  });
}

test('rejects buffers that are short, unaligned or not a multiple of 4', () => {
  expectReject(new Uint8Array(16), /too short/);
  expectReject(vector('hybrid').subarray(0, 34), /not a multiple of 4/);
  const shifted = new Uint8Array(new ArrayBuffer(H.length + 4), 4, H.length);
  const raw = vector('hybrid');
  shifted.set(raw);
  assert.equal(validatePacket(shifted).ok, true, 'aligned non-zero byteOffset is fine');
  const odd = new Uint8Array(new ArrayBuffer(H.length + 2), 2, H.length);
  odd.set(raw);
  expectReject(odd, /not 4-byte aligned/);
});

test('truncation with a patched total_length reaches the deeper checks', () => {
  const full = vector('hybrid');
  const reasons = new Set<string>();
  for (let n = 32; n < full.length; n += 4) {
    const b = new Uint8Array(new ArrayBuffer(n));
    b.set(full.subarray(0, n));
    const v = new DataView(b.buffer);
    v.setUint32(24, n, true);
    // When the cut lands inside the last payload, shrink that payload too.
    if (n > H.sprites) v.setUint32(64 + 28, n - H.sprites, true);
    const r = validatePacket(b);
    assert.equal(r.ok, false, `truncated to ${n} bytes should be rejected`);
    if (!r.ok) reasons.add(r.error.replace(/\d+/g, 'N'));
  }
  // The truncation is caught by several different checks, not only total_length.
  assert.ok(reasons.size >= 3, [...reasons].join(' | '));
});

test('random corruption never throws', () => {
  const full = vector('hybrid');
  let seed = 12345;
  const rand = () => {
    seed = (seed * 1103515245 + 12345) >>> 0;
    // The last digits of these numbers repeat after a few steps.
    return seed >>> 8;
  };
  let rejected = 0;
  for (let i = 0; i < 5000; i++) {
    const b = full.slice();
    const flips = 1 + (rand() % 4);
    for (let k = 0; k < flips; k++) b[rand() % b.length] = rand() & 0xff;
    if (!validatePacket(b).ok) rejected++;
  }
  // More than half of the bytes are positions, colours, surfaces and matrix entries, where most other values are as legal.
  assert.ok(rejected >= 1350, `only ${rejected} of 5000 corrupted packets were rejected`);
});

test('dumper prints a readable summary', () => {
  const text = dumpPacket(vector('hybrid'));
  assert.match(text, /^R32F v5\.0 frame=42/);
  assert.match(text, /PASS_3D_SCENE/);
  assert.match(text, /PASS_2D_SPRITES/);
  assert.match(text, /sprite 1: atlas=7 src=\(16,0,16,16\)/);
  assert.match(dumpPacket(new Uint8Array(8)), /INVALID PACKET/);
});
