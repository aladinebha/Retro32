/**
 * retro32 frame packet reader and validator, format version 2.x.
 * The specification is `protocol/frame-packet.md`; the Rust writer is
 * `core/crates/frame-packet`.
 *
 * `validatePacket` checks every count, offset, length and enumerated value
 * before anything is handed to a renderer. Record accessors (`readSprite`,
 * `readDraw3D`) fill caller-owned objects so the per-frame path does not
 * allocate per record.
 */

export const MAGIC = 0x46323352; // "R32F" little-endian
export const VERSION_MAJOR = 5;
export const VERSION_MINOR = 1;
export const HEADER_SIZE = 32;
export const PASS_DESC_SIZE = 32;
export const SPRITES_2D_HEADER_SIZE = 32;
export const SPRITE_RECORD_SIZE = 56;
export const SCENE_3D_HEADER_SIZE = 232;
export const DRAW_3D_RECORD_SIZE = 92;
export const LIGHT_3D_RECORD_SIZE = 48;
export const BILLBOARD_RECORD_SIZE = 48;
export const BONE_RECORD_SIZE = 48;
export const TRAIL_EDGE_RECORD_SIZE = 40;
export const LIGHTS_2D_HEADER_SIZE = 32;
export const LIGHT_2D_RECORD_SIZE = 24;
export const FINISH_HEADER_SIZE = 48;
/** Header, one draw and one corner of `PASS_3D_EFFECTS`. */
export const EFFECTS_3D_HEADER_SIZE = 16;
export const EFFECT_DRAW_RECORD_SIZE = 16;
export const EFFECT_CORNER_SIZE = 24;
export const MAX_PASSES = 64;
export const MAX_TARGET_DIMENSION = 4096;
/** Lights of one 3D pass besides the sun: a shader has a fixed number of places for them. */
export const MAX_LIGHTS_3D = 16;
export const MAX_LIGHTS_2D = 256;
export const MAX_PALETTE = 32;
export const MAX_SHADOW_SIZE = 4096;

export const PassKind = {
  Sprites2D: 1,
  Tilemap2D: 2,
  Lights2D: 3,
  Finish: 4,
  Scene3D: 16,
  Effects3D: 17,
  UiOverlay: 32,
  Debug: 48,
} as const;
export type PassKind = (typeof PassKind)[keyof typeof PassKind];

export const PASS_KIND_NAMES: Record<number, string> = {
  1: 'PASS_2D_SPRITES',
  2: 'PASS_2D_TILEMAP',
  3: 'PASS_2D_LIGHTS',
  4: 'PASS_FINISH',
  16: 'PASS_3D_SCENE',
  17: 'PASS_3D_EFFECTS',
  32: 'PASS_UI_OVERLAY',
  48: 'PASS_DEBUG',
};

/** `Window`: the pass is drawn as large as it is shown, not as large as its header says. `Smooth`: pictures are filtered when they are drawn larger or smaller. */
export const PassFlags = { ClearColor: 1, ClearDepth: 2, Window: 4, Smooth: 8 } as const;
const PASS_FLAGS_KNOWN = 0b1111;
export const SpritesFlags = { PixelSnap: 1 } as const;
const SPRITES_FLAGS_KNOWN = 0b1;
export const SpriteFlags = {
  FlipX: 1,
  FlipY: 2,
  BlendShift: 4,
  BlendMask: 0xf0,
  BlendAlpha: 0,
  BlendAdditive: 1,
} as const;
const SPRITE_FLAGS_KNOWN = 0b11 | 0xf0;
/** `Repeat`: the picture goes on beyond its edges. How it is laid on is where a sprite has it. */
export const EffectFlags = { Repeat: 1 } as const;
export const Scene3DFlags = { Fog: 1, Lighting: 2, PixelLight: 4, Antialias: 8, SoftShadow: 16 } as const;
const SCENE3D_FLAGS_KNOWN = 0b11111;
/**
 * Above bit 8 the flags of a draw say how many times the texture is repeated in a metre (16 binary places; see `drawRepeat`), or for a mesh that is
 * `Bent` by bones which one is its first (see `drawBone`).
 * `OtherSide`: it is only seen in a `Window`, which mirrors the other side and not what is around it. `Clear`: the fog does not reach it.
 * `Glass`: it is laid over what is behind it. `Light`: it is added to that. Both together, `Edged`: it is solid, and has a light along its edge.
 */
export const Draw3DFlags = {
  Unlit: 1,
  DoubleSided: 2,
  Bent: 4,
  OtherSide: 8,
  Window: 16,
  Clear: 32,
  Glass: 64,
  Light: 128,
  Edged: 192,
  RepeatShift: 8,
} as const;

/** What a thing is made of: `solid` is the only one that the wind moves, and the only one without a light along its edge. */
export type Substance = 'solid' | 'edged' | 'glass' | 'light';

export function substanceOf(flags: number): Substance {
  const bits = flags & Draw3DFlags.Edged;
  if (bits === Draw3DFlags.Edged) return 'edged';
  if (bits === Draw3DFlags.Glass) return 'glass';
  return bits === Draw3DFlags.Light ? 'light' : 'solid';
}

/** How many times the texture of a draw is repeated in a metre; 0 when the mesh says how it is laid on. */
export const drawRepeat = (flags: number): number => (flags & Draw3DFlags.Bent ? 0 : (flags >>> Draw3DFlags.RepeatShift) / 65536);

/** The number of the first bone of a draw in its pass; nothing for a mesh that does not bend. */
export const drawBone = (flags: number): number | undefined => (flags & Draw3DFlags.Bent ? flags >>> Draw3DFlags.RepeatShift : undefined);

/** `Begins`: the first edge of a ribbon. `Additive`: it is added to what is behind it. */
export const TrailFlags = { Begins: 1, Additive: 2 } as const;
const TRAIL_FLAGS_KNOWN = 0b11;

/** How a picture is given the colours of a palette: from the first one for black to the last one for white, or the one that is most like it. */
export const PaletteMode = { Brightness: 1, Nearest: 2 } as const;

export type ResourceKind = 'atlas' | 'mesh' | 'texture';

/**
 * Renderer budgets, checked before any allocation or GPU work. They sit below
 * the format limits (`MAX_PASSES`, `MAX_TARGET_DIMENSION`) and bound the
 * memory and work one packet can cause.
 */
export interface PacketLimits {
  maxPacketBytes: number;
  maxPasses: number;
  maxSpritesPerPass: number;
  maxDrawsPerPass: number;
  maxBillboardsPerPass: number;
  maxBonesPerPass: number;
  /** Pictures with four corners in one pass of effects. */
  maxEffectQuadsPerPass: number;
  /** Largest width or height of a pass target. */
  maxTargetDimension: number;
  /** Largest width x height of one pass target. */
  maxTargetPixels: number;
  /** Sum of width x height over all passes of one packet. */
  maxTargetPixelsPerPacket: number;
}

/**
 * The most pixels the picture of a game may have (a 4K screen has 3840 x 2160). The project's rules allow no larger one, in the engine's
 * loader and in `project-validate.ts`, and the renderer draws every one they allow: a game that opens can be drawn.
 */
export const MAX_PICTURE_PIXELS = 4096 * 2160;

/** The passes that a game is made of at most and that are as large as the picture: the 3D scene, the 2D world, its lights, and what stands on the screen (texts, dialogues, bars). */
export const PASSES_OF_A_GAME = 4;

export const DEFAULT_LIMITS: Readonly<PacketLimits> = {
  maxPacketBytes: 8 * 1024 * 1024,
  maxPasses: 16,
  maxSpritesPerPass: 65536,
  maxDrawsPerPass: 4096,
  maxBillboardsPerPass: 16384,
  maxBonesPerPass: 16384,
  maxEffectQuadsPerPass: 16384,
  maxTargetDimension: 4096,
  maxTargetPixels: MAX_PICTURE_PIXELS,
  maxTargetPixelsPerPacket: PASSES_OF_A_GAME * MAX_PICTURE_PIXELS,
};

export interface ValidateOptions {
  /** Return false for resource IDs that do not exist; the packet is rejected. */
  hasResource?: (kind: ResourceKind, id: number) => boolean;
  /** Atlas dimensions; when given, sprite source rectangles must lie inside the atlas. */
  atlasSize?: (id: number) => { width: number; height: number } | undefined;
  /** With how many bones a mesh bends; 0 for one that does not. When given, a draw that bends must have that many. */
  meshBones?: (id: number) => number;
  /** Budgets; defaults to `DEFAULT_LIMITS`. */
  limits?: Partial<PacketLimits>;
}

export interface PassView {
  index: number;
  kind: PassKind;
  flags: number;
  target: number;
  viewport: [number, number, number, number];
  clearRgba: number;
  offset: number;
  length: number;
}

export interface PacketView {
  readonly bytes: Uint8Array;
  readonly view: DataView;
  versionMajor: number;
  versionMinor: number;
  frame: number;
  flags: number;
  resourceGeneration: number;
  passes: PassView[];
}

export type ValidateResult = { ok: true; packet: PacketView } | { ok: false; error: string };

class PacketError extends Error {}

function fail(msg: string): never {
  throw new PacketError(msg);
}

function finite(v: number, what: string): void {
  if (!Number.isFinite(v)) fail(`${what} is not finite`);
}

const KNOWN_KINDS = new Set<number>(Object.values(PassKind));

export function validatePacket(input: Uint8Array | ArrayBuffer, opts: ValidateOptions = {}): ValidateResult {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  try {
    return { ok: true, packet: validateInner(bytes, opts) };
  } catch (e) {
    if (e instanceof PacketError) return { ok: false, error: e.message };
    throw e;
  }
}

interface Ctx {
  opts: ValidateOptions;
  limits: PacketLimits;
  targetPixels: number;
}

function validateInner(bytes: Uint8Array, opts: ValidateOptions): PacketView {
  const limits: PacketLimits = { ...DEFAULT_LIMITS, ...opts.limits };
  const ctx: Ctx = { opts, limits, targetPixels: 0 };
  const len = bytes.byteLength;
  if (len > limits.maxPacketBytes) fail(`packet of ${len} bytes exceeds the ${limits.maxPacketBytes}-byte budget`);
  if (len < HEADER_SIZE) fail(`packet too short: ${len} bytes`);
  if (len % 4 !== 0) fail(`packet length ${len} is not a multiple of 4`);
  if (bytes.byteOffset % 4 !== 0) fail('packet buffer is not 4-byte aligned');
  const view = new DataView(bytes.buffer, bytes.byteOffset, len);
  if (view.getUint32(0, true) !== MAGIC) fail('bad magic');
  const versionMajor = view.getUint16(4, true);
  const versionMinor = view.getUint16(6, true);
  if (versionMajor !== VERSION_MAJOR) fail(`unsupported major version ${versionMajor}`);
  const frame = view.getUint32(8, true);
  const flags = view.getUint32(12, true);
  if (flags !== 0) fail(`unknown packet flags 0x${flags.toString(16)}`);
  const passCount = view.getUint32(16, true);
  const resourceGeneration = view.getUint32(20, true);
  const total = view.getUint32(24, true);
  if (total !== len) fail(`total_length ${total} != buffer length ${len}`);
  if (view.getUint16(28, true) !== HEADER_SIZE) fail('unexpected header_size');
  if (view.getUint16(30, true) !== PASS_DESC_SIZE) fail('unexpected pass_desc_size');
  if (passCount > MAX_PASSES) fail(`pass_count ${passCount} exceeds ${MAX_PASSES}`);
  if (passCount > limits.maxPasses) fail(`pass_count ${passCount} exceeds the budget of ${limits.maxPasses}`);
  const tableEnd = HEADER_SIZE + passCount * PASS_DESC_SIZE;
  if (tableEnd > len) fail('pass table exceeds packet');

  const passes: PassView[] = [];
  let cursor = tableEnd;
  for (let i = 0; i < passCount; i++) {
    const d = HEADER_SIZE + i * PASS_DESC_SIZE;
    const kind = view.getUint16(d, true);
    if (!KNOWN_KINDS.has(kind)) fail(`pass ${i}: unknown kind ${kind}`);
    const pflags = view.getUint16(d + 2, true);
    if (pflags & ~PASS_FLAGS_KNOWN) fail(`pass ${i}: unknown flags`);
    const target = view.getUint32(d + 4, true);
    if (target !== 0) fail(`pass ${i}: target ${target} is reserved`);
    const viewport: [number, number, number, number] = [
      view.getUint16(d + 8, true),
      view.getUint16(d + 10, true),
      view.getUint16(d + 12, true),
      view.getUint16(d + 14, true),
    ];
    if (viewport.some((v) => v !== 0)) fail(`pass ${i}: viewport must be zero (full output)`);
    const clearRgba = view.getUint32(d + 16, true);
    if (view.getUint32(d + 20, true) !== 0) fail(`pass ${i}: reserved field is not zero`);
    const offset = view.getUint32(d + 24, true);
    const length = view.getUint32(d + 28, true);
    if (offset % 4 !== 0 || length % 4 !== 0) fail(`pass ${i}: payload is not 4-byte aligned`);
    if (offset < cursor) fail(`pass ${i}: payload overlaps the table or a previous payload`);
    if (offset > cursor) fail(`pass ${i}: gap of ${offset - cursor} bytes before the payload`);
    if (length > len - offset) fail(`pass ${i}: payload exceeds packet`);
    cursor = offset + length;
    const p: PassView = { index: i, kind: kind as PassKind, flags: pflags, target, viewport, clearRgba, offset, length };
    if (kind === PassKind.Sprites2D) validateSprites(view, p, ctx);
    else if (kind === PassKind.Scene3D) validateScene3D(view, p, ctx);
    else if (kind === PassKind.Effects3D) validateEffects3D(view, p, ctx);
    else if (kind === PassKind.Lights2D) validateLights2D(view, p, ctx);
    else if (kind === PassKind.Finish) validateFinish(view, p);
    passes.push(p);
  }
  if (cursor !== len) fail('trailing bytes after the last payload');
  return { bytes, view, versionMajor, versionMinor, frame, flags, resourceGeneration, passes };
}

function checkDims(ctx: Ctx, w: number, h: number, what: string): void {
  if (w === 0 || h === 0 || w > MAX_TARGET_DIMENSION || h > MAX_TARGET_DIMENSION) fail(`${what} ${w}x${h} out of range`);
  if (w > ctx.limits.maxTargetDimension || h > ctx.limits.maxTargetDimension) fail(`${what} ${w}x${h} exceeds the budget of ${ctx.limits.maxTargetDimension}`);
  if (w * h > ctx.limits.maxTargetPixels) fail(`${what} ${w}x${h} exceeds the budget of ${ctx.limits.maxTargetPixels} pixels`);
  ctx.targetPixels += w * h;
  if (ctx.targetPixels > ctx.limits.maxTargetPixelsPerPacket)
    fail(`${what}: pass targets exceed the budget of ${ctx.limits.maxTargetPixelsPerPacket} pixels per packet`);
}

function checkAspect(num: number, den: number, what: string): void {
  if ((num === 0) !== (den === 0)) fail(`${what} display aspect ${num}:${den} is invalid`);
}

function validateSprites(v: DataView, p: PassView, ctx: Ctx): void {
  const opts = ctx.opts;
  const o = p.offset;
  const where = `pass ${p.index} (sprites)`;
  if (p.length < SPRITES_2D_HEADER_SIZE) fail(`${where}: payload too short`);
  checkDims(ctx, v.getUint16(o, true), v.getUint16(o + 2, true), `${where}: virtual resolution`);
  checkAspect(v.getUint16(o + 4, true), v.getUint16(o + 6, true), where);
  for (let k = 8; k < 24; k += 4) finite(v.getFloat32(o + k, true), `${where}: camera`);
  if (!(v.getFloat32(o + 16, true) > 0)) fail(`${where}: zoom must be > 0`);
  const count = v.getUint32(o + 24, true);
  if (v.getUint32(o + 28, true) & ~SPRITES_FLAGS_KNOWN) fail(`${where}: unknown flags`);
  if (p.length !== SPRITES_2D_HEADER_SIZE + count * SPRITE_RECORD_SIZE) fail(`${where}: length does not match sprite_count ${count}`);
  if (count > ctx.limits.maxSpritesPerPass) fail(`${where}: ${count} sprites exceed the budget of ${ctx.limits.maxSpritesPerPass}`);
  for (let i = 0; i < count; i++) {
    const r = o + SPRITES_2D_HEADER_SIZE + i * SPRITE_RECORD_SIZE;
    checkSource(v, r, opts, `${where}: sprite ${i}`);
    for (let k = 12; k < 40; k += 4) finite(v.getFloat32(r + k, true), `${where}: sprite ${i} field @${k}`);
    const flags = v.getUint32(r + 48, true);
    if (flags & ~SPRITE_FLAGS_KNOWN) fail(`${where}: sprite ${i} unknown flags`);
    const blend = (flags & SpriteFlags.BlendMask) >>> SpriteFlags.BlendShift;
    if (blend > SpriteFlags.BlendAdditive) fail(`${where}: sprite ${i} unknown blend mode ${blend}`);
    if (v.getUint16(r + 52, true) !== 0) fail(`${where}: sprite ${i} effect ids are reserved`);
    if (v.getUint16(r + 54, true) !== 0) fail(`${where}: sprite ${i} reserved field is not zero`);
  }
}

function validateScene3D(v: DataView, p: PassView, ctx: Ctx): void {
  const opts = ctx.opts;
  const o = p.offset;
  const where = `pass ${p.index} (scene3d)`;
  if (p.length < SCENE_3D_HEADER_SIZE) fail(`${where}: payload too short`);
  for (let k = 0; k < 128; k += 4) finite(v.getFloat32(o + k, true), `${where}: matrix`);
  checkDims(ctx, v.getUint16(o + 128, true), v.getUint16(o + 130, true), `${where}: internal resolution`);
  checkAspect(v.getUint16(o + 132, true), v.getUint16(o + 134, true), where);
  for (const k of [140, 144, 152, 156, 160, 168, 172, 180]) finite(v.getFloat32(o + k, true), `${where}: field @${k}`);
  if (v.getFloat32(o + 168, true) < 0) fail(`${where}: snap precision must be >= 0`);
  const affine = v.getFloat32(o + 172, true);
  if (affine < 0 || affine > 1) fail(`${where}: affine must be within [0, 1]`);
  if (v.getUint8(o + 176) > 8) fail(`${where}: color_bits > 8`);
  if (v.getUint8(o + 177) > 1) fail(`${where}: unknown dither mode`);
  finite(v.getFloat32(o + 216, true), `${where}: wet ground`);
  if (v.getUint16(o + 178, true) !== 0) fail(`${where}: reserved field is not zero`);
  if (!(v.getFloat32(o + 228, true) >= 0 && v.getFloat32(o + 228, true) <= 1)) fail(`${where}: haze must be within [0, 1]`);
  const count = v.getUint32(o + 184, true);
  if (v.getUint32(o + 188, true) & ~SCENE3D_FLAGS_KNOWN) fail(`${where}: unknown flags`);
  const lights = v.getUint32(o + 192, true);
  const boards = v.getUint32(o + 196, true);
  const strength = v.getFloat32(o + 200, true);
  const distance = v.getFloat32(o + 204, true);
  finite(strength, `${where}: shadow strength`);
  finite(distance, `${where}: shadow distance`);
  if (strength < 0 || strength > 1) fail(`${where}: shadow strength must be within [0, 1]`);
  const shadow = v.getUint16(o + 208, true);
  if (shadow > MAX_SHADOW_SIZE) fail(`${where}: shadow size ${shadow} exceeds ${MAX_SHADOW_SIZE}`);
  if (shadow > 0 && !(distance > 0)) fail(`${where}: shadow distance must be > 0`);
  const bones = v.getUint32(o + 212, true);
  const edges = v.getUint16(o + 210, true);
  if (lights > MAX_LIGHTS_3D) fail(`${where}: ${lights} lights exceed ${MAX_LIGHTS_3D}`);
  const lightsAt = o + SCENE_3D_HEADER_SIZE + count * DRAW_3D_RECORD_SIZE;
  const boardsAt = lightsAt + lights * LIGHT_3D_RECORD_SIZE;
  const bonesAt = boardsAt + boards * BILLBOARD_RECORD_SIZE;
  const edgesAt = bonesAt + bones * BONE_RECORD_SIZE;
  if (p.length !== edgesAt - o + edges * TRAIL_EDGE_RECORD_SIZE)
    fail(`${where}: length does not match draw_count ${count}, light_count ${lights}, billboard_count ${boards}, bone_count ${bones}, trail_count ${edges}`);
  if (bones > ctx.limits.maxBonesPerPass) fail(`${where}: ${bones} bones exceed the budget of ${ctx.limits.maxBonesPerPass}`);
  if (boards > ctx.limits.maxBillboardsPerPass) fail(`${where}: ${boards} billboards exceed the budget of ${ctx.limits.maxBillboardsPerPass}`);
  if (count > ctx.limits.maxDrawsPerPass) fail(`${where}: ${count} draws exceed the budget of ${ctx.limits.maxDrawsPerPass}`);
  for (let i = 0; i < count; i++) {
    const r = o + SCENE_3D_HEADER_SIZE + i * DRAW_3D_RECORD_SIZE;
    const mesh = v.getUint32(r, true);
    const tex = v.getUint32(r + 4, true);
    if (mesh === 0) fail(`${where}: draw ${i} has mesh id 0`);
    if (opts.hasResource && !opts.hasResource('mesh', mesh)) fail(`${where}: draw ${i} references missing mesh ${mesh}`);
    if (tex !== 0 && opts.hasResource && !opts.hasResource('texture', tex)) fail(`${where}: draw ${i} references missing texture ${tex}`);
    for (let k = 8; k < 72; k += 4) finite(v.getFloat32(r + k, true), `${where}: draw ${i} model matrix`);
    const flags = v.getUint32(r + 76, true);
    const glow = v.getUint32(r + 80, true);
    if (glow !== 0 && opts.hasResource && !opts.hasResource('texture', glow)) fail(`${where}: draw ${i} references missing texture ${glow}`);
    if (!(v.getFloat32(r + 84, true) >= 0)) fail(`${where}: draw ${i} glow must be >= 0`);
    finite(v.getFloat32(r + 84, true), `${where}: draw ${i} glow`);
    const first = drawBone(flags);
    if (first === undefined) continue;
    const needed = opts.meshBones?.(mesh) ?? 1;
    if (needed === 0) fail(`${where}: draw ${i} bends mesh ${mesh}, which has no bones`);
    if (first + needed > bones) fail(`${where}: draw ${i} needs bones ${first} to ${first + needed - 1} of ${bones}`);
  }
  for (let k = bonesAt; k < bonesAt + bones * BONE_RECORD_SIZE; k += 4) finite(v.getFloat32(k, true), `${where}: bone`);
  for (let i = 0; i < edges; i++) {
    const r = edgesAt + i * TRAIL_EDGE_RECORD_SIZE;
    for (let k = 0; k < 24; k += 4) finite(v.getFloat32(r + k, true), `${where}: trail edge ${i}`);
    const flags = v.getUint32(r + 32, true);
    if (flags & ~TRAIL_FLAGS_KNOWN) fail(`${where}: trail edge ${i} unknown flags`);
    if (i === 0 && !(flags & TrailFlags.Begins)) fail(`${where}: the first trail edge does not begin a ribbon`);
    if (v.getUint32(r + 36, true) !== 0) fail(`${where}: trail edge ${i} reserved field is not zero`);
  }
  for (let i = 0; i < lights; i++) {
    const r = lightsAt + i * LIGHT_3D_RECORD_SIZE;
    for (const k of [0, 4, 8, 12, 16, 20, 24, 28, 36]) finite(v.getFloat32(r + k, true), `${where}: light ${i} field @${k}`);
    if (!(v.getFloat32(r + 12, true) > 0)) fail(`${where}: light ${i} range must be > 0`);
    if (Math.abs(v.getFloat32(r + 28, true)) > 1) fail(`${where}: light ${i} cone must be within [-1, 1]`);
    if (v.getFloat32(r + 36, true) < 0) fail(`${where}: light ${i} intensity must be >= 0`);
    if (v.getUint32(r + 40, true) || v.getUint32(r + 44, true)) fail(`${where}: light ${i} reserved field is not zero`);
  }
  for (let i = 0; i < boards; i++) {
    const r = boardsAt + i * BILLBOARD_RECORD_SIZE;
    checkSource(v, r, opts, `${where}: billboard ${i}`);
    for (let k = 12; k < 36; k += 4) finite(v.getFloat32(r + k, true), `${where}: billboard ${i} field @${k}`);
    const flags = v.getUint32(r + 40, true);
    if (flags & ~SpriteFlags.BlendMask) fail(`${where}: billboard ${i} unknown flags`);
    if (flags >>> SpriteFlags.BlendShift > SpriteFlags.BlendAdditive) fail(`${where}: billboard ${i} unknown blend mode`);
    if (v.getUint32(r + 44, true) !== 0) fail(`${where}: billboard ${i} reserved field is not zero`);
  }
}

function validateEffects3D(v: DataView, p: PassView, ctx: Ctx): void {
  const o = p.offset;
  const where = `pass ${p.index} (effects3d)`;
  if (p.flags !== 0) fail(`${where}: unknown flags`);
  if (p.length < EFFECTS_3D_HEADER_SIZE) fail(`${where}: payload too short`);
  const quads = v.getUint32(o, true);
  const draws = v.getUint32(o + 4, true);
  if (v.getUint32(o + 8, true) || v.getUint32(o + 12, true)) fail(`${where}: reserved field is not zero`);
  if (quads > ctx.limits.maxEffectQuadsPerPass) fail(`${where}: ${quads} quads exceed the budget of ${ctx.limits.maxEffectQuadsPerPass}`);
  if (draws > quads) fail(`${where}: ${draws} draws of ${quads} quads`);
  const corners = o + EFFECTS_3D_HEADER_SIZE + draws * EFFECT_DRAW_RECORD_SIZE;
  if (p.length !== corners - o + quads * 4 * EFFECT_CORNER_SIZE) fail(`${where}: length does not match quad_count ${quads}, draw_count ${draws}`);
  let next = 0;
  for (let i = 0; i < draws; i++) {
    const r = o + EFFECTS_3D_HEADER_SIZE + i * EFFECT_DRAW_RECORD_SIZE;
    const atlas = v.getUint32(r, true);
    const flags = v.getUint32(r + 4, true);
    const count = v.getUint32(r + 12, true);
    if (atlas !== 0 && ctx.opts.hasResource && !ctx.opts.hasResource('atlas', atlas)) fail(`${where}: draw ${i} references missing atlas ${atlas}`);
    if (flags & ~(EffectFlags.Repeat | SpriteFlags.BlendMask)) fail(`${where}: draw ${i} unknown flags`);
    if (flags >>> SpriteFlags.BlendShift > SpriteFlags.BlendAdditive) fail(`${where}: draw ${i} unknown blend mode`);
    if (v.getUint32(r + 8, true) !== next || count === 0) fail(`${where}: draw ${i} does not go on where the one before it ends`);
    next += count;
  }
  if (next !== quads) fail(`${where}: the draws have ${next} of ${quads} quads`);
  for (let r = corners; r < o + p.length; r += EFFECT_CORNER_SIZE) for (let k = 0; k < 20; k += 4) finite(v.getFloat32(r + k, true), `${where}: corner`);
}

/** The atlas that a record names in its first number, and the rectangle after it. */
function checkSource(v: DataView, r: number, opts: ValidateOptions, what: string): void {
  const atlas = v.getUint32(r, true);
  if (opts.hasResource && !opts.hasResource('atlas', atlas)) fail(`${what} references missing atlas ${atlas}`);
  const size = opts.atlasSize?.(atlas);
  if (!size) return;
  const right = v.getUint16(r + 4, true) + v.getUint16(r + 8, true);
  const bottom = v.getUint16(r + 6, true) + v.getUint16(r + 10, true);
  if (right > size.width || bottom > size.height) fail(`${what} source rect exceeds atlas ${atlas} (${size.width}x${size.height})`);
}

function validateLights2D(v: DataView, p: PassView, ctx: Ctx): void {
  const o = p.offset;
  const where = `pass ${p.index} (lights2d)`;
  if (p.length < LIGHTS_2D_HEADER_SIZE) fail(`${where}: payload too short`);
  checkDims(ctx, v.getUint16(o, true), v.getUint16(o + 2, true), `${where}: virtual resolution`);
  checkAspect(v.getUint16(o + 4, true), v.getUint16(o + 6, true), where);
  for (let k = 8; k < 24; k += 4) finite(v.getFloat32(o + k, true), `${where}: camera`);
  if (!(v.getFloat32(o + 16, true) > 0)) fail(`${where}: zoom must be > 0`);
  const count = v.getUint32(o + 28, true);
  if (count > MAX_LIGHTS_2D) fail(`${where}: ${count} lights exceed ${MAX_LIGHTS_2D}`);
  if (p.length !== LIGHTS_2D_HEADER_SIZE + count * LIGHT_2D_RECORD_SIZE) fail(`${where}: length does not match light_count ${count}`);
  for (let i = 0; i < count; i++) {
    const r = o + LIGHTS_2D_HEADER_SIZE + i * LIGHT_2D_RECORD_SIZE;
    for (const k of [0, 4, 8, 16]) finite(v.getFloat32(r + k, true), `${where}: light ${i} field @${k}`);
    if (!(v.getFloat32(r + 8, true) > 0)) fail(`${where}: light ${i} radius must be > 0`);
    if (v.getFloat32(r + 16, true) < 0) fail(`${where}: light ${i} intensity must be >= 0`);
    if (v.getUint32(r + 20, true) !== 0) fail(`${where}: light ${i} reserved field is not zero`);
  }
}

function validateFinish(v: DataView, p: PassView): void {
  const o = p.offset;
  const where = `pass ${p.index} (finish)`;
  if (p.length < FINISH_HEADER_SIZE) fail(`${where}: payload too short`);
  if (p.flags !== 0) fail(`${where}: unknown flags`);
  const within = (k: number, most: number, what: string): void => {
    const x = v.getFloat32(o + k, true);
    finite(x, `${where}: ${what}`);
    if (x < 0 || x > most) fail(`${where}: ${what} must be within [0, ${most}]`);
  };
  within(0, 4, 'glow');
  within(4, 1, 'glow threshold');
  within(8, 0.25, 'glow size');
  within(12, 1, 'grain');
  within(16, 1, 'vignette');
  within(20, 1, 'fade');
  within(32, 4, 'palette dither');
  const mode = v.getUint8(o + 36);
  if (mode !== PaletteMode.Brightness && mode !== PaletteMode.Nearest) fail(`${where}: unknown palette mode ${mode}`);
  const colors = v.getUint8(o + 37);
  if (colors === 1 || colors > MAX_PALETTE) fail(`${where}: a palette of ${colors} colours`);
  within(40, 1, 'bars');
  if (v.getUint16(o + 38, true) || v.getUint32(o + 44, true)) fail(`${where}: reserved field is not zero`);
  if (p.length !== FINISH_HEADER_SIZE + colors * 4) fail(`${where}: length does not match ${colors} colours`);
}

// ---------------------------------------------------------------------------
// Typed accessors. Only call these on a packet returned by validatePacket.

export interface Sprites2DHeader {
  virtualWidth: number;
  virtualHeight: number;
  displayAspect: [number, number];
  cameraX: number;
  cameraY: number;
  zoom: number;
  rotation: number;
  count: number;
  flags: number;
}

export function readSprites2DHeader(pkt: PacketView, pass: PassView): Sprites2DHeader {
  const v = pkt.view;
  const o = pass.offset;
  return {
    virtualWidth: v.getUint16(o, true),
    virtualHeight: v.getUint16(o + 2, true),
    displayAspect: [v.getUint16(o + 4, true), v.getUint16(o + 6, true)],
    cameraX: v.getFloat32(o + 8, true),
    cameraY: v.getFloat32(o + 12, true),
    zoom: v.getFloat32(o + 16, true),
    rotation: v.getFloat32(o + 20, true),
    count: v.getUint32(o + 24, true),
    flags: v.getUint32(o + 28, true),
  };
}

export interface Sprite2D {
  atlasId: number;
  srcX: number;
  srcY: number;
  srcW: number;
  srcH: number;
  x: number;
  y: number;
  scaleX: number;
  scaleY: number;
  rotation: number;
  pivotX: number;
  pivotY: number;
  tint: number;
  layer: number;
  order: number;
  flags: number;
}

export function newSprite2D(): Sprite2D {
  return {
    atlasId: 0,
    srcX: 0,
    srcY: 0,
    srcW: 0,
    srcH: 0,
    x: 0,
    y: 0,
    scaleX: 1,
    scaleY: 1,
    rotation: 0,
    pivotX: 0,
    pivotY: 0,
    tint: 0xffffffff,
    layer: 0,
    order: 0,
    flags: 0,
  };
}

/** When a sprite is drawn: its layer and, within the layer, its order, as one number. */
export function readSpriteRank(pkt: PacketView, pass: PassView, index: number): number {
  const r = pass.offset + SPRITES_2D_HEADER_SIZE + index * SPRITE_RECORD_SIZE;
  return pkt.view.getUint16(r + 44, true) * 65536 + pkt.view.getUint16(r + 46, true);
}

export function readSprite(pkt: PacketView, pass: PassView, index: number, out: Sprite2D): Sprite2D {
  const v = pkt.view;
  const r = pass.offset + SPRITES_2D_HEADER_SIZE + index * SPRITE_RECORD_SIZE;
  out.atlasId = v.getUint32(r, true);
  out.srcX = v.getUint16(r + 4, true);
  out.srcY = v.getUint16(r + 6, true);
  out.srcW = v.getUint16(r + 8, true);
  out.srcH = v.getUint16(r + 10, true);
  out.x = v.getFloat32(r + 12, true);
  out.y = v.getFloat32(r + 16, true);
  out.scaleX = v.getFloat32(r + 20, true);
  out.scaleY = v.getFloat32(r + 24, true);
  out.rotation = v.getFloat32(r + 28, true);
  out.pivotX = v.getFloat32(r + 32, true);
  out.pivotY = v.getFloat32(r + 36, true);
  out.tint = v.getUint32(r + 40, true);
  out.layer = v.getUint16(r + 44, true);
  out.order = v.getUint16(r + 46, true);
  out.flags = v.getUint32(r + 48, true);
  return out;
}

export interface Scene3DHeader {
  view: Float32Array;
  projection: Float32Array;
  internalWidth: number;
  internalHeight: number;
  displayAspect: [number, number];
  fogColor: number;
  fogNear: number;
  fogFar: number;
  ambient: number;
  lightDir: [number, number, number];
  lightColor: number;
  snapPrecision: number;
  affine: number;
  colorBits: number;
  dither: number;
  ditherStrength: number;
  count: number;
  flags: number;
  lightCount: number;
  billboardCount: number;
  shadowStrength: number;
  shadowDistance: number;
  shadowSize: number;
  boneCount: number;
  trailCount: number;
  /** The wet ground: how high it lies, and four numbers from 0 to 1. A strength of 0 is a dry one. */
  wet: { height: number; strength: number; puddles: number; streaks: number; ripples: number };
  /** The light in the shade that comes from below; `ambient` is what comes from above. */
  ground: number;
  /** How much of the light the air itself shows, 0 to 1. */
  haze: number;
}

function readMat4(v: DataView, o: number, out: Float32Array): Float32Array {
  for (let i = 0; i < 16; i++) out[i] = v.getFloat32(o + i * 4, true);
  return out;
}

export function readScene3DHeader(pkt: PacketView, pass: PassView): Scene3DHeader {
  const v = pkt.view;
  const o = pass.offset;
  return {
    view: readMat4(v, o, new Float32Array(16)),
    projection: readMat4(v, o + 64, new Float32Array(16)),
    internalWidth: v.getUint16(o + 128, true),
    internalHeight: v.getUint16(o + 130, true),
    displayAspect: [v.getUint16(o + 132, true), v.getUint16(o + 134, true)],
    fogColor: v.getUint32(o + 136, true),
    fogNear: v.getFloat32(o + 140, true),
    fogFar: v.getFloat32(o + 144, true),
    ambient: v.getUint32(o + 148, true),
    lightDir: [v.getFloat32(o + 152, true), v.getFloat32(o + 156, true), v.getFloat32(o + 160, true)],
    lightColor: v.getUint32(o + 164, true),
    snapPrecision: v.getFloat32(o + 168, true),
    affine: v.getFloat32(o + 172, true),
    colorBits: v.getUint8(o + 176),
    dither: v.getUint8(o + 177),
    ditherStrength: v.getFloat32(o + 180, true),
    count: v.getUint32(o + 184, true),
    flags: v.getUint32(o + 188, true),
    lightCount: v.getUint32(o + 192, true),
    billboardCount: v.getUint32(o + 196, true),
    shadowStrength: v.getFloat32(o + 200, true),
    shadowDistance: v.getFloat32(o + 204, true),
    shadowSize: v.getUint16(o + 208, true),
    boneCount: v.getUint32(o + 212, true),
    trailCount: v.getUint16(o + 210, true),
    wet: {
      height: v.getFloat32(o + 216, true),
      strength: v.getUint8(o + 220) / 255,
      puddles: v.getUint8(o + 221) / 255,
      streaks: v.getUint8(o + 222) / 255,
      ripples: v.getUint8(o + 223) / 255,
    },
    ground: v.getUint32(o + 224, true),
    haze: v.getFloat32(o + 228, true),
  };
}

export interface Draw3D {
  meshId: number;
  textureId: number;
  model: Float32Array;
  tint: number;
  flags: number;
  /** The texture that says what shines by itself; 0 = nothing does. */
  glowId: number;
  glow: number;
  /** Relief, gloss, metal, and sway or for all that is not `solid` how bright its edge is: 0 to 255 each, the first one in the lowest byte. */
  skin: number;
}

export function newDraw3D(): Draw3D {
  return { meshId: 0, textureId: 0, model: new Float32Array(16), tint: 0xffffffff, flags: 0, glowId: 0, glow: 0, skin: 0 };
}

export function readDraw3D(pkt: PacketView, pass: PassView, index: number, out: Draw3D): Draw3D {
  const v = pkt.view;
  const r = pass.offset + SCENE_3D_HEADER_SIZE + index * DRAW_3D_RECORD_SIZE;
  out.meshId = v.getUint32(r, true);
  out.textureId = v.getUint32(r + 4, true);
  readMat4(v, r + 8, out.model);
  out.tint = v.getUint32(r + 72, true);
  out.flags = v.getUint32(r + 76, true);
  out.glowId = v.getUint32(r + 80, true);
  out.glow = v.getFloat32(r + 84, true);
  out.skin = v.getUint32(r + 88, true);
  return out;
}

export interface Light3D {
  position: [number, number, number];
  /** Where its light ends, in metres. */
  range: number;
  direction: [number, number, number];
  /** Cosine of half the angle of its cone; -1 shines to all sides. */
  cone: number;
  color: number;
  intensity: number;
}

export function readLight3D(pkt: PacketView, pass: PassView, index: number): Light3D {
  const v = pkt.view;
  const r = pass.offset + SCENE_3D_HEADER_SIZE + v.getUint32(pass.offset + 184, true) * DRAW_3D_RECORD_SIZE + index * LIGHT_3D_RECORD_SIZE;
  const f = (k: number): number => v.getFloat32(r + k, true);
  return {
    position: [f(0), f(4), f(8)],
    range: f(12),
    direction: [f(16), f(20), f(24)],
    cone: f(28),
    color: v.getUint32(r + 32, true),
    intensity: f(36),
  };
}

/** A picture in a 3D scene that always looks at the camera. */
export interface Billboard {
  atlasId: number;
  srcX: number;
  srcY: number;
  srcW: number;
  srcH: number;
  x: number;
  y: number;
  z: number;
  /** Metres. */
  width: number;
  height: number;
  rotation: number;
  tint: number;
  flags: number;
}

export function newBillboard(): Billboard {
  return { atlasId: 0, srcX: 0, srcY: 0, srcW: 0, srcH: 0, x: 0, y: 0, z: 0, width: 1, height: 1, rotation: 0, tint: 0xffffffff, flags: 0 };
}

export function readBillboard(pkt: PacketView, pass: PassView, index: number, out: Billboard): Billboard {
  const v = pkt.view;
  const o = pass.offset;
  const first = o + SCENE_3D_HEADER_SIZE + v.getUint32(o + 184, true) * DRAW_3D_RECORD_SIZE + v.getUint32(o + 192, true) * LIGHT_3D_RECORD_SIZE;
  const r = first + index * BILLBOARD_RECORD_SIZE;
  out.atlasId = v.getUint32(r, true);
  out.srcX = v.getUint16(r + 4, true);
  out.srcY = v.getUint16(r + 6, true);
  out.srcW = v.getUint16(r + 8, true);
  out.srcH = v.getUint16(r + 10, true);
  out.x = v.getFloat32(r + 12, true);
  out.y = v.getFloat32(r + 16, true);
  out.z = v.getFloat32(r + 20, true);
  out.width = v.getFloat32(r + 24, true);
  out.height = v.getFloat32(r + 28, true);
  out.rotation = v.getFloat32(r + 32, true);
  out.tint = v.getUint32(r + 36, true);
  out.flags = v.getUint32(r + 40, true);
  return out;
}

/** Where the bones of a 3D pass are in the world: 12 numbers for each, the upper three rows of its matrix, row by row. */
export function readBones(pkt: PacketView, pass: PassView): Float32Array {
  const count = pkt.view.getUint32(pass.offset + 212, true);
  const trails = pkt.view.getUint16(pass.offset + 210, true) * TRAIL_EDGE_RECORD_SIZE;
  const at = pass.offset + pass.length - trails - count * BONE_RECORD_SIZE;
  // The packet begins at a multiple of four, and so does everything in it.
  return new Float32Array(pkt.bytes.buffer, pkt.bytes.byteOffset + at, count * (BONE_RECORD_SIZE / 4));
}

/** One edge of a ribbon that something leaves behind it; it goes on to the next one, unless that one begins another ribbon. */
export interface TrailEdge {
  from: [number, number, number];
  to: [number, number, number];
  colorFrom: number;
  colorTo: number;
  flags: number;
}

export function readTrailEdge(pkt: PacketView, pass: PassView, index: number): TrailEdge {
  const v = pkt.view;
  const r = pass.offset + pass.length - (v.getUint16(pass.offset + 210, true) - index) * TRAIL_EDGE_RECORD_SIZE;
  const f = (k: number): number => v.getFloat32(r + k, true);
  return {
    from: [f(0), f(4), f(8)],
    to: [f(12), f(16), f(20)],
    colorFrom: v.getUint32(r + 24, true),
    colorTo: v.getUint32(r + 28, true),
    flags: v.getUint32(r + 32, true),
  };
}

/** The lights of a 2D picture: what has been drawn so far is multiplied by them. The size and the camera are those of the sprites that are lit. */
export interface EffectDraw {
  /** 0 for one that has no picture. */
  atlasId: number;
  blend: number;
  repeat: boolean;
  /** Four corners each. */
  quads: number;
}

/** What a pass of effects draws, in its order, and its corners: x, y, z, u, v and rgba8, as numbers and as bits. */
export function readEffects3D(pkt: PacketView, pass: PassView): { draws: EffectDraw[]; corners: Float32Array; words: Uint32Array } {
  const v = pkt.view;
  const count = v.getUint32(pass.offset + 4, true);
  const draws = Array.from({ length: count }, (_, i) => {
    const r = pass.offset + EFFECTS_3D_HEADER_SIZE + i * EFFECT_DRAW_RECORD_SIZE;
    const flags = v.getUint32(r + 4, true);
    return {
      atlasId: v.getUint32(r, true),
      blend: flags >>> SpriteFlags.BlendShift,
      repeat: (flags & EffectFlags.Repeat) !== 0,
      quads: v.getUint32(r + 12, true),
    };
  });
  const at = v.byteOffset + pass.offset + EFFECTS_3D_HEADER_SIZE + count * EFFECT_DRAW_RECORD_SIZE;
  const length = (v.getUint32(pass.offset, true) * 4 * EFFECT_CORNER_SIZE) / 4;
  return { draws, corners: new Float32Array(v.buffer, at, length), words: new Uint32Array(v.buffer, at, length) };
}

export interface Lights2DHeader {
  virtualWidth: number;
  virtualHeight: number;
  displayAspect: [number, number];
  cameraX: number;
  cameraY: number;
  zoom: number;
  rotation: number;
  /** What is left of the picture where no light is. */
  ambient: number;
  count: number;
}

export function readLights2DHeader(pkt: PacketView, pass: PassView): Lights2DHeader {
  const v = pkt.view;
  const o = pass.offset;
  return {
    virtualWidth: v.getUint16(o, true),
    virtualHeight: v.getUint16(o + 2, true),
    displayAspect: [v.getUint16(o + 4, true), v.getUint16(o + 6, true)],
    cameraX: v.getFloat32(o + 8, true),
    cameraY: v.getFloat32(o + 12, true),
    zoom: v.getFloat32(o + 16, true),
    rotation: v.getFloat32(o + 20, true),
    ambient: v.getUint32(o + 24, true),
    count: v.getUint32(o + 28, true),
  };
}

export interface Light2D {
  x: number;
  y: number;
  radius: number;
  color: number;
  intensity: number;
}

export function readLight2D(pkt: PacketView, pass: PassView, index: number): Light2D {
  const v = pkt.view;
  const r = pass.offset + LIGHTS_2D_HEADER_SIZE + index * LIGHT_2D_RECORD_SIZE;
  return {
    x: v.getFloat32(r, true),
    y: v.getFloat32(r + 4, true),
    radius: v.getFloat32(r + 8, true),
    color: v.getUint32(r + 12, true),
    intensity: v.getFloat32(r + 16, true),
  };
}

/** What changes the whole picture so far. */
export interface Finish {
  glow: number;
  glowThreshold: number;
  /** How far the glow reaches, as a part of the height of the picture. */
  glowSize: number;
  grain: number;
  vignette: number;
  fade: number;
  fadeColor: number;
  seed: number;
  paletteDither: number;
  paletteMode: number;
  /** How much of the height the bars above and below take, both together. */
  bars: number;
  /** Empty, or 2 to 32 colours. */
  palette: number[];
}

export function readFinish(pkt: PacketView, pass: PassView): Finish {
  const v = pkt.view;
  const o = pass.offset;
  return {
    glow: v.getFloat32(o, true),
    glowThreshold: v.getFloat32(o + 4, true),
    glowSize: v.getFloat32(o + 8, true),
    grain: v.getFloat32(o + 12, true),
    vignette: v.getFloat32(o + 16, true),
    fade: v.getFloat32(o + 20, true),
    fadeColor: v.getUint32(o + 24, true),
    seed: v.getUint32(o + 28, true),
    paletteDither: v.getFloat32(o + 32, true),
    paletteMode: v.getUint8(o + 36),
    bars: v.getFloat32(o + 40, true),
    palette: Array.from({ length: v.getUint8(o + 37) }, (_, i) => v.getUint32(o + FINISH_HEADER_SIZE + i * 4, true)),
  };
}

/** Splits an RGBA8 value (bytes r,g,b,a in memory) into 0..1 floats. */
export function unpackRgba(c: number): [number, number, number, number] {
  return [(c & 0xff) / 255, ((c >>> 8) & 0xff) / 255, ((c >>> 16) & 0xff) / 255, ((c >>> 24) & 0xff) / 255];
}
