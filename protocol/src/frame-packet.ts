/**
 * retro32 frame packet reader and validator, format version 1.x.
 * The specification is `protocol/frame-packet.md`; the Rust writer is
 * `core/crates/frame-packet`.
 *
 * `validatePacket` checks every count, offset, length and enumerated value
 * before anything is handed to a renderer. Record accessors (`readSprite`,
 * `readDraw3D`) fill caller-owned objects so the per-frame path does not
 * allocate per record.
 */

export const MAGIC = 0x46323352; // "R32F" little-endian
export const VERSION_MAJOR = 1;
export const VERSION_MINOR = 0;
export const HEADER_SIZE = 32;
export const PASS_DESC_SIZE = 32;
export const SPRITES_2D_HEADER_SIZE = 32;
export const SPRITE_RECORD_SIZE = 56;
export const SCENE_3D_HEADER_SIZE = 192;
export const DRAW_3D_RECORD_SIZE = 80;
export const MAX_PASSES = 64;
export const MAX_TARGET_DIMENSION = 4096;

export const PassKind = {
  Sprites2D: 1,
  Tilemap2D: 2,
  Effects2D: 3,
  Scene3D: 16,
  UiOverlay: 32,
  Debug: 48,
} as const;
export type PassKind = (typeof PassKind)[keyof typeof PassKind];

export const PASS_KIND_NAMES: Record<number, string> = {
  1: 'PASS_2D_SPRITES',
  2: 'PASS_2D_TILEMAP',
  3: 'PASS_2D_EFFECTS',
  16: 'PASS_3D_SCENE',
  32: 'PASS_UI_OVERLAY',
  48: 'PASS_DEBUG',
};

export const PassFlags = { ClearColor: 1, ClearDepth: 2 } as const;
const PASS_FLAGS_KNOWN = 0b11;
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
export const Scene3DFlags = { Fog: 1, Lighting: 2 } as const;
const SCENE3D_FLAGS_KNOWN = 0b11;
/** Above bit 8 the flags of a draw say how many times the texture is repeated in a metre (16 binary places); see `drawRepeat`. */
export const Draw3DFlags = { Unlit: 1, DoubleSided: 2, RepeatShift: 8 } as const;
const DRAW3D_FLAGS_KNOWN = 0b11 | (-1 << Draw3DFlags.RepeatShift);

/** How many times the texture of a draw is repeated in a metre; 0 when the mesh says how it is laid on. */
export const drawRepeat = (flags: number): number => (flags >>> Draw3DFlags.RepeatShift) / 65536;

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

/** The passes a game is made of at most: the 3D scene, the 2D world and what stands on the screen (texts, dialogues, bars), each as large as the picture. */
export const PASSES_OF_A_GAME = 3;

export const DEFAULT_LIMITS: Readonly<PacketLimits> = {
  maxPacketBytes: 8 * 1024 * 1024,
  maxPasses: 16,
  maxSpritesPerPass: 65536,
  maxDrawsPerPass: 4096,
  maxTargetDimension: 4096,
  maxTargetPixels: MAX_PICTURE_PIXELS,
  maxTargetPixelsPerPacket: PASSES_OF_A_GAME * MAX_PICTURE_PIXELS,
};

export interface ValidateOptions {
  /** Return false for resource IDs that do not exist; the packet is rejected. */
  hasResource?: (kind: ResourceKind, id: number) => boolean;
  /** Atlas dimensions; when given, sprite source rectangles must lie inside the atlas. */
  atlasSize?: (id: number) => { width: number; height: number } | undefined;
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
    if (target !== 0) fail(`pass ${i}: target ${target} is reserved in 1.x`);
    const viewport: [number, number, number, number] = [
      view.getUint16(d + 8, true),
      view.getUint16(d + 10, true),
      view.getUint16(d + 12, true),
      view.getUint16(d + 14, true),
    ];
    if (viewport.some((v) => v !== 0)) fail(`pass ${i}: viewport must be zero (full output) in 1.x`);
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
    const atlas = v.getUint32(r, true);
    if (opts.hasResource && !opts.hasResource('atlas', atlas)) fail(`${where}: sprite ${i} references missing atlas ${atlas}`);
    const size = opts.atlasSize?.(atlas);
    if (size) {
      const sx = v.getUint16(r + 4, true);
      const sy = v.getUint16(r + 6, true);
      const sw = v.getUint16(r + 8, true);
      const sh = v.getUint16(r + 10, true);
      if (sx + sw > size.width || sy + sh > size.height) fail(`${where}: sprite ${i} source rect exceeds atlas ${atlas} (${size.width}x${size.height})`);
    }
    for (let k = 12; k < 40; k += 4) finite(v.getFloat32(r + k, true), `${where}: sprite ${i} field @${k}`);
    const flags = v.getUint32(r + 48, true);
    if (flags & ~SPRITE_FLAGS_KNOWN) fail(`${where}: sprite ${i} unknown flags`);
    const blend = (flags & SpriteFlags.BlendMask) >>> SpriteFlags.BlendShift;
    if (blend > SpriteFlags.BlendAdditive) fail(`${where}: sprite ${i} unknown blend mode ${blend}`);
    if (v.getUint16(r + 52, true) !== 0) fail(`${where}: sprite ${i} effect ids are reserved in 1.x`);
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
  if (v.getUint16(o + 178, true) !== 0) fail(`${where}: reserved field is not zero`);
  const count = v.getUint32(o + 184, true);
  if (v.getUint32(o + 188, true) & ~SCENE3D_FLAGS_KNOWN) fail(`${where}: unknown flags`);
  if (p.length !== SCENE_3D_HEADER_SIZE + count * DRAW_3D_RECORD_SIZE) fail(`${where}: length does not match draw_count ${count}`);
  if (count > ctx.limits.maxDrawsPerPass) fail(`${where}: ${count} draws exceed the budget of ${ctx.limits.maxDrawsPerPass}`);
  for (let i = 0; i < count; i++) {
    const r = o + SCENE_3D_HEADER_SIZE + i * DRAW_3D_RECORD_SIZE;
    const mesh = v.getUint32(r, true);
    const tex = v.getUint32(r + 4, true);
    if (mesh === 0) fail(`${where}: draw ${i} has mesh id 0`);
    if (opts.hasResource && !opts.hasResource('mesh', mesh)) fail(`${where}: draw ${i} references missing mesh ${mesh}`);
    if (tex !== 0 && opts.hasResource && !opts.hasResource('texture', tex)) fail(`${where}: draw ${i} references missing texture ${tex}`);
    for (let k = 8; k < 72; k += 4) finite(v.getFloat32(r + k, true), `${where}: draw ${i} model matrix`);
    if (v.getUint32(r + 76, true) & ~DRAW3D_FLAGS_KNOWN) fail(`${where}: draw ${i} unknown flags`);
  }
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
  };
}

export interface Draw3D {
  meshId: number;
  textureId: number;
  model: Float32Array;
  tint: number;
  flags: number;
}

export function newDraw3D(): Draw3D {
  return { meshId: 0, textureId: 0, model: new Float32Array(16), tint: 0xffffffff, flags: 0 };
}

export function readDraw3D(pkt: PacketView, pass: PassView, index: number, out: Draw3D): Draw3D {
  const v = pkt.view;
  const r = pass.offset + SCENE_3D_HEADER_SIZE + index * DRAW_3D_RECORD_SIZE;
  out.meshId = v.getUint32(r, true);
  out.textureId = v.getUint32(r + 4, true);
  readMat4(v, r + 8, out.model);
  out.tint = v.getUint32(r + 72, true);
  out.flags = v.getUint32(r + 76, true);
  return out;
}

/** Splits an RGBA8 value (bytes r,g,b,a in memory) into 0..1 floats. */
export function unpackRgba(c: number): [number, number, number, number] {
  return [(c & 0xff) / 255, ((c >>> 8) & 0xff) / 255, ((c >>> 16) & 0xff) / 255, ((c >>> 24) & 0xff) / 255];
}
