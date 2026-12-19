/**
 * Reference encoder for frame packets, used by tests and tools to build
 * packets from plain objects. It mirrors the Rust writer byte for byte (the
 * tests check this against the shared vectors) but deliberately does NOT
 * validate, so tests can also produce invalid packets. Engine code should use
 * the Rust writer.
 */
import {
  DRAW_3D_RECORD_SIZE,
  type Draw3D,
  HEADER_SIZE,
  MAGIC,
  PASS_DESC_SIZE,
  type PassKind,
  SCENE_3D_HEADER_SIZE,
  type Scene3DHeader,
  SPRITE_RECORD_SIZE,
  SPRITES_2D_HEADER_SIZE,
  type Sprite2D,
  type Sprites2DHeader,
  VERSION_MAJOR,
  VERSION_MINOR,
} from './frame-packet.ts';

export interface PassDescInput {
  kind: PassKind;
  flags?: number;
  target?: number;
  viewport?: [number, number, number, number];
  clearRgba?: number;
}

export type PassInput =
  | { desc: PassDescInput; sprites: { header: Omit<Sprites2DHeader, 'count'>; records: readonly Sprite2D[] } }
  | { desc: PassDescInput; scene: { header: Omit<Scene3DHeader, 'count'>; draws: readonly Draw3D[] } };

export interface PacketInput {
  frame?: number;
  flags?: number;
  resourceGeneration?: number;
  passes: readonly PassInput[];
}

function payloadSize(p: PassInput): number {
  return 'sprites' in p
    ? SPRITES_2D_HEADER_SIZE + p.sprites.records.length * SPRITE_RECORD_SIZE
    : SCENE_3D_HEADER_SIZE + p.scene.draws.length * DRAW_3D_RECORD_SIZE;
}

export function encodePacket(input: PacketInput): Uint8Array<ArrayBuffer> {
  const table = HEADER_SIZE + input.passes.length * PASS_DESC_SIZE;
  const total = table + input.passes.reduce((n, p) => n + payloadSize(p), 0);
  const bytes = new Uint8Array(new ArrayBuffer(total));
  const v = new DataView(bytes.buffer);
  v.setUint32(0, MAGIC, true);
  v.setUint16(4, VERSION_MAJOR, true);
  v.setUint16(6, VERSION_MINOR, true);
  v.setUint32(8, input.frame ?? 0, true);
  v.setUint32(12, input.flags ?? 0, true);
  v.setUint32(16, input.passes.length, true);
  v.setUint32(20, input.resourceGeneration ?? 0, true);
  v.setUint32(24, total, true);
  v.setUint16(28, HEADER_SIZE, true);
  v.setUint16(30, PASS_DESC_SIZE, true);
  let offset = table;
  input.passes.forEach((p, i) => {
    const d = HEADER_SIZE + i * PASS_DESC_SIZE;
    const size = payloadSize(p);
    v.setUint16(d, p.desc.kind, true);
    v.setUint16(d + 2, p.desc.flags ?? 0, true);
    v.setUint32(d + 4, p.desc.target ?? 0, true);
    (p.desc.viewport ?? [0, 0, 0, 0]).forEach((x, k) => {
      v.setUint16(d + 8 + k * 2, x, true);
    });
    v.setUint32(d + 16, p.desc.clearRgba ?? 0, true);
    v.setUint32(d + 24, offset, true);
    v.setUint32(d + 28, size, true);
    if ('sprites' in p) writeSprites(v, offset, p.sprites.header, p.sprites.records);
    else writeScene(v, offset, p.scene.header, p.scene.draws);
    offset += size;
  });
  return bytes;
}

function writeSprites(v: DataView, o: number, h: Omit<Sprites2DHeader, 'count'>, records: readonly Sprite2D[]): void {
  v.setUint16(o, h.virtualWidth, true);
  v.setUint16(o + 2, h.virtualHeight, true);
  v.setUint16(o + 4, h.displayAspect[0], true);
  v.setUint16(o + 6, h.displayAspect[1], true);
  v.setFloat32(o + 8, h.cameraX, true);
  v.setFloat32(o + 12, h.cameraY, true);
  v.setFloat32(o + 16, h.zoom, true);
  v.setFloat32(o + 20, h.rotation, true);
  v.setUint32(o + 24, records.length, true);
  v.setUint32(o + 28, h.flags, true);
  records.forEach((s, i) => {
    const r = o + SPRITES_2D_HEADER_SIZE + i * SPRITE_RECORD_SIZE;
    v.setUint32(r, s.atlasId, true);
    v.setUint16(r + 4, s.srcX, true);
    v.setUint16(r + 6, s.srcY, true);
    v.setUint16(r + 8, s.srcW, true);
    v.setUint16(r + 10, s.srcH, true);
    v.setFloat32(r + 12, s.x, true);
    v.setFloat32(r + 16, s.y, true);
    v.setFloat32(r + 20, s.scaleX, true);
    v.setFloat32(r + 24, s.scaleY, true);
    v.setFloat32(r + 28, s.rotation, true);
    v.setFloat32(r + 32, s.pivotX, true);
    v.setFloat32(r + 36, s.pivotY, true);
    v.setUint32(r + 40, s.tint >>> 0, true);
    v.setUint16(r + 44, s.layer, true);
    v.setUint16(r + 46, s.order, true);
    v.setUint32(r + 48, s.flags, true);
  });
}

function writeScene(v: DataView, o: number, h: Omit<Scene3DHeader, 'count'>, draws: readonly Draw3D[]): void {
  h.view.forEach((x, k) => {
    v.setFloat32(o + k * 4, x, true);
  });
  h.projection.forEach((x, k) => {
    v.setFloat32(o + 64 + k * 4, x, true);
  });
  v.setUint16(o + 128, h.internalWidth, true);
  v.setUint16(o + 130, h.internalHeight, true);
  v.setUint16(o + 132, h.displayAspect[0], true);
  v.setUint16(o + 134, h.displayAspect[1], true);
  v.setUint32(o + 136, h.fogColor >>> 0, true);
  v.setFloat32(o + 140, h.fogNear, true);
  v.setFloat32(o + 144, h.fogFar, true);
  v.setUint32(o + 148, h.ambient >>> 0, true);
  h.lightDir.forEach((x, k) => {
    v.setFloat32(o + 152 + k * 4, x, true);
  });
  v.setUint32(o + 164, h.lightColor >>> 0, true);
  v.setFloat32(o + 168, h.snapPrecision, true);
  v.setFloat32(o + 172, h.affine, true);
  v.setUint8(o + 176, h.colorBits);
  v.setUint8(o + 177, h.dither);
  v.setFloat32(o + 180, h.ditherStrength, true);
  v.setUint32(o + 184, draws.length, true);
  v.setUint32(o + 188, h.flags, true);
  draws.forEach((d, i) => {
    const r = o + SCENE_3D_HEADER_SIZE + i * DRAW_3D_RECORD_SIZE;
    v.setUint32(r, d.meshId, true);
    v.setUint32(r + 4, d.textureId, true);
    d.model.forEach((x, k) => {
      v.setFloat32(r + 8 + k * 4, x, true);
    });
    v.setUint32(r + 72, d.tint >>> 0, true);
    v.setUint32(r + 76, d.flags, true);
  });
}

export const rgba = (r: number, g: number, b: number, a: number): number => (r | (g << 8) | (b << 16) | (a << 24)) >>> 0;

export const IDENTITY = (): Float32Array => new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
