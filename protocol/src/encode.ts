/**
 * Reference encoder for frame packets, used by tests and tools to build
 * packets from plain objects. It mirrors the Rust writer byte for byte (the
 * tests check this against the shared vectors) but deliberately does NOT
 * validate, so tests can also produce invalid packets. Engine code should use
 * the Rust writer.
 */
import {
  BILLBOARD_RECORD_SIZE,
  type Billboard,
  BONE_RECORD_SIZE,
  DRAW_3D_RECORD_SIZE,
  type Draw3D,
  FINISH_HEADER_SIZE,
  type Finish,
  HEADER_SIZE,
  LIGHT_2D_RECORD_SIZE,
  LIGHT_3D_RECORD_SIZE,
  LIGHTS_2D_HEADER_SIZE,
  type Light2D,
  type Light3D,
  type Lights2DHeader,
  MAGIC,
  PASS_DESC_SIZE,
  type PassKind,
  SCENE_3D_HEADER_SIZE,
  type Scene3DHeader,
  SPRITE_RECORD_SIZE,
  SPRITES_2D_HEADER_SIZE,
  type Sprite2D,
  type Sprites2DHeader,
  TRAIL_EDGE_RECORD_SIZE,
  type TrailEdge,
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
  | { desc: PassDescInput; scene: SceneInput }
  | { desc: PassDescInput; lights: { header: Omit<Lights2DHeader, 'count'>; records: readonly Light2D[] } }
  | { desc: PassDescInput; finish: Finish };

/** What a 3D pass counts itself, and what most of them do without. */
type Counted = 'count' | 'lightCount' | 'billboardCount' | 'boneCount' | 'trailCount';
type Extra = 'shadowStrength' | 'shadowDistance' | 'shadowSize' | 'wet' | 'ground' | 'haze';
export type SceneHeaderInput = Omit<Scene3DHeader, Counted | Extra> & Partial<Pick<Scene3DHeader, Extra>>;
export type DrawInput = Omit<Draw3D, 'glowId' | 'glow' | 'skin'> & Partial<Draw3D>;

export interface SceneInput {
  header: SceneHeaderInput;
  draws: readonly DrawInput[];
  lights?: readonly Light3D[];
  billboards?: readonly Billboard[];
  /** Twelve numbers for each: the upper three rows of its matrix. */
  bones?: readonly (readonly number[])[];
  trails?: readonly TrailEdge[];
}

export interface PacketInput {
  frame?: number;
  flags?: number;
  resourceGeneration?: number;
  passes: readonly PassInput[];
}

function payloadSize(p: PassInput): number {
  if ('sprites' in p) return SPRITES_2D_HEADER_SIZE + p.sprites.records.length * SPRITE_RECORD_SIZE;
  if ('lights' in p) return LIGHTS_2D_HEADER_SIZE + p.lights.records.length * LIGHT_2D_RECORD_SIZE;
  if ('finish' in p) return FINISH_HEADER_SIZE + p.finish.palette.length * 4;
  const { draws, lights = [], billboards = [], bones = [], trails = [] } = p.scene;
  return (
    SCENE_3D_HEADER_SIZE +
    draws.length * DRAW_3D_RECORD_SIZE +
    lights.length * LIGHT_3D_RECORD_SIZE +
    billboards.length * BILLBOARD_RECORD_SIZE +
    bones.length * BONE_RECORD_SIZE +
    trails.length * TRAIL_EDGE_RECORD_SIZE
  );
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
    else if ('lights' in p) writeLights(v, offset, p.lights.header, p.lights.records);
    else if ('finish' in p) writeFinish(v, offset, p.finish);
    else writeScene(v, offset, p.scene);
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

function writeLights(v: DataView, o: number, h: Omit<Lights2DHeader, 'count'>, records: readonly Light2D[]): void {
  v.setUint16(o, h.virtualWidth, true);
  v.setUint16(o + 2, h.virtualHeight, true);
  v.setUint16(o + 4, h.displayAspect[0], true);
  v.setUint16(o + 6, h.displayAspect[1], true);
  v.setFloat32(o + 8, h.cameraX, true);
  v.setFloat32(o + 12, h.cameraY, true);
  v.setFloat32(o + 16, h.zoom, true);
  v.setFloat32(o + 20, h.rotation, true);
  v.setUint32(o + 24, h.ambient >>> 0, true);
  v.setUint32(o + 28, records.length, true);
  records.forEach((l, i) => {
    const r = o + LIGHTS_2D_HEADER_SIZE + i * LIGHT_2D_RECORD_SIZE;
    v.setFloat32(r, l.x, true);
    v.setFloat32(r + 4, l.y, true);
    v.setFloat32(r + 8, l.radius, true);
    v.setUint32(r + 12, l.color >>> 0, true);
    v.setFloat32(r + 16, l.intensity, true);
  });
}

function writeFinish(v: DataView, o: number, h: Finish): void {
  [h.glow, h.glowThreshold, h.glowSize, h.grain, h.vignette, h.fade].forEach((x, k) => {
    v.setFloat32(o + k * 4, x, true);
  });
  v.setUint32(o + 24, h.fadeColor >>> 0, true);
  v.setUint32(o + 28, h.seed >>> 0, true);
  v.setFloat32(o + 32, h.paletteDither, true);
  v.setUint8(o + 36, h.paletteMode);
  v.setUint8(o + 37, h.palette.length);
  v.setFloat32(o + 40, h.bars, true);
  h.palette.forEach((c, i) => {
    v.setUint32(o + FINISH_HEADER_SIZE + i * 4, c >>> 0, true);
  });
}

function writeScene(v: DataView, o: number, { header: h, draws, lights = [], billboards = [], bones = [], trails = [] }: SceneInput): void {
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
  v.setUint32(o + 192, lights.length, true);
  v.setUint32(o + 196, billboards.length, true);
  v.setFloat32(o + 200, h.shadowStrength ?? 0, true);
  v.setFloat32(o + 204, h.shadowDistance ?? 0, true);
  v.setUint16(o + 208, h.shadowSize ?? 0, true);
  v.setUint16(o + 210, trails.length, true);
  v.setUint32(o + 212, bones.length, true);
  if (h.wet) {
    v.setFloat32(o + 216, h.wet.height, true);
    [h.wet.strength, h.wet.puddles, h.wet.streaks, h.wet.ripples].forEach((x, k) => {
      v.setUint8(o + 220 + k, Math.round(x * 255));
    });
  }
  v.setUint32(o + 224, (h.ground ?? h.ambient) >>> 0, true);
  v.setFloat32(o + 228, h.haze ?? 0, true);
  draws.forEach((d, i) => {
    const r = o + SCENE_3D_HEADER_SIZE + i * DRAW_3D_RECORD_SIZE;
    v.setUint32(r, d.meshId, true);
    v.setUint32(r + 4, d.textureId, true);
    d.model.forEach((x, k) => {
      v.setFloat32(r + 8 + k * 4, x, true);
    });
    v.setUint32(r + 72, d.tint >>> 0, true);
    v.setUint32(r + 76, d.flags, true);
    v.setUint32(r + 80, d.glowId ?? 0, true);
    v.setFloat32(r + 84, d.glow ?? 0, true);
    v.setUint32(r + 88, d.skin ?? 0, true);
  });
  const lightsAt = o + SCENE_3D_HEADER_SIZE + draws.length * DRAW_3D_RECORD_SIZE;
  lights.forEach((l, i) => {
    const r = lightsAt + i * LIGHT_3D_RECORD_SIZE;
    [...l.position, l.range, ...l.direction, l.cone].forEach((x, k) => {
      v.setFloat32(r + k * 4, x, true);
    });
    v.setUint32(r + 32, l.color >>> 0, true);
    v.setFloat32(r + 36, l.intensity, true);
  });
  const boardsAt = lightsAt + lights.length * LIGHT_3D_RECORD_SIZE;
  billboards.forEach((b, i) => {
    const r = boardsAt + i * BILLBOARD_RECORD_SIZE;
    v.setUint32(r, b.atlasId, true);
    [b.srcX, b.srcY, b.srcW, b.srcH].forEach((x, k) => {
      v.setUint16(r + 4 + k * 2, x, true);
    });
    [b.x, b.y, b.z, b.width, b.height, b.rotation].forEach((x, k) => {
      v.setFloat32(r + 12 + k * 4, x, true);
    });
    v.setUint32(r + 36, b.tint >>> 0, true);
    v.setUint32(r + 40, b.flags, true);
  });
  const bonesAt = boardsAt + billboards.length * BILLBOARD_RECORD_SIZE;
  bones.flat().forEach((x, k) => {
    v.setFloat32(bonesAt + k * 4, x, true);
  });
  const edgesAt = bonesAt + bones.length * BONE_RECORD_SIZE;
  trails.forEach((t, i) => {
    const r = edgesAt + i * TRAIL_EDGE_RECORD_SIZE;
    [...t.from, ...t.to].forEach((x, k) => {
      v.setFloat32(r + k * 4, x, true);
    });
    v.setUint32(r + 24, t.colorFrom >>> 0, true);
    v.setUint32(r + 28, t.colorTo >>> 0, true);
    v.setUint32(r + 32, t.flags, true);
  });
}

export const rgba = (r: number, g: number, b: number, a: number): number => (r | (g << 8) | (b << 16) | (a << 24)) >>> 0;

export const IDENTITY = (): Float32Array => new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
