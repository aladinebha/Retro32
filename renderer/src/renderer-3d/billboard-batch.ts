/**
 * Pictures that look at the camera, as corners in the world for both backends. The core writes them from the
 * farthest to the nearest; neighbours with the same sheet and the same way to be laid on are drawn at once.
 * After them come the ribbons that things leave behind, which have colours but no sheet (`atlasId` 0).
 *
 * Vertex layout (24 bytes): x, y, z in metres, u, v, rgba8 colour.
 */
import {
  type EffectDraw,
  newBillboard,
  type PacketView,
  type PassView,
  readBillboard,
  readTrailEdge,
  type Scene3DHeader,
  SpriteFlags,
  type TrailEdge,
  TrailFlags,
} from '@retro32/protocol';
import type { AtlasSizeLookup, SpriteBatch } from '../renderer-2d/sprite-batch.ts';

/** What effects are made of (`readEffects3D`). */
export interface Effects {
  draws: readonly EffectDraw[];
  corners: Float32Array;
  words: Uint32Array;
}

export const BILLBOARD_VERTEX_STRIDE = 24;
const WORDS = BILLBOARD_VERTEX_STRIDE / 4;
/** Two triangles for each, in the order of the corners. */
const TURN = [0, 1, 2, 0, 2, 3];
/** The corners of an effect's quad come row by row. */
const EFFECT_TURN = [0, 1, 2, 3, 2, 1];

export interface BoardDraw extends SpriteBatch {
  repeat?: boolean;
}

export interface BillboardBatch {
  vertices: Float32Array<ArrayBuffer>;
  /** Six for each picture; there are no indices. */
  vertexCount: number;
  batches: BoardDraw[];
}

export class BillboardBatcher {
  private vertices = new Float32Array(0);
  private words = new Uint32Array(0);
  private one = newBillboard();

  build(pkt: PacketView, pass: PassView, header: Scene3DHeader, atlasSize: AtlasSizeLookup, smooth: boolean, effects?: Effects): BillboardBatch | undefined {
    const n = header.billboardCount;
    const room = n + header.trailCount + (effects ? effects.corners.length / WORDS / 4 : 0);
    if (room === 0) return undefined;
    if (this.vertices.length < room * 6 * WORDS) {
      const buffer = new ArrayBuffer(Math.max(64, room) * 6 * BILLBOARD_VERTEX_STRIDE);
      this.vertices = new Float32Array(buffer);
      this.words = new Uint32Array(buffer);
    }
    const v = this.vertices;
    const m = header.view;
    // The rows of the view matrix: where right and up are for the camera.
    const rx = m[0]!;
    const ry = m[4]!;
    const rz = m[8]!;
    const ux = m[1]!;
    const uy = m[5]!;
    const uz = m[9]!;
    const batches: BoardDraw[] = [];
    let at = 0;
    const drawn = (atlasId: number, blend: number): void => {
      const last = batches.at(-1);
      if (last && last.atlasId === atlasId && last.blend === blend) last.indexCount += 6;
      else batches.push({ atlasId, blend, firstIndex: at / WORDS - 6, indexCount: 6 });
    };
    for (let i = 0; i < n; i++) {
      const b = readBillboard(pkt, pass, i, this.one);
      const size = atlasSize(b.atlasId);
      if (!size || b.srcW === 0 || b.srcH === 0 || b.width === 0 || b.height === 0) continue;
      const cos = Math.cos(b.rotation);
      const sin = Math.sin(b.rotation);
      // Filtered, half a pixel at each edge stays out, so that nothing of the neighbours on the sheet shines in.
      const inset = smooth ? 0.5 : 0;
      const u0 = (b.srcX + inset) / size.width;
      const u1 = (b.srcX + b.srcW - inset) / size.width;
      const v0 = (b.srcY + inset) / size.height;
      const v1 = (b.srcY + b.srcH - inset) / size.height;
      for (const corner of TURN) {
        const right = corner === 1 || corner === 2;
        const low = corner >= 2;
        const x = (right ? 0.5 : -0.5) * b.width;
        const y = (low ? -0.5 : 0.5) * b.height;
        const across = x * cos - y * sin;
        const up = x * sin + y * cos;
        v[at] = b.x + rx * across + ux * up;
        v[at + 1] = b.y + ry * across + uy * up;
        v[at + 2] = b.z + rz * across + uz * up;
        v[at + 3] = right ? u1 : u0;
        v[at + 4] = low ? v1 : v0;
        this.words[at + 5] = b.tint >>> 0;
        at += WORDS;
      }
      drawn(b.atlasId, b.flags >>> SpriteFlags.BlendShift);
    }
    let before: TrailEdge | undefined;
    for (let i = 0; i < header.trailCount; i++) {
      const edge = readTrailEdge(pkt, pass, i);
      if (before && !(edge.flags & TrailFlags.Begins)) {
        const corners = [
          [before.from, before.colorFrom],
          [before.to, before.colorTo],
          [edge.to, edge.colorTo],
          [edge.from, edge.colorFrom],
        ] as const;
        for (const corner of TURN) {
          const [place, color] = corners[corner]!;
          v.set(place, at);
          v[at + 3] = 0.5;
          v[at + 4] = 0.5;
          this.words[at + 5] = color >>> 0;
          at += WORDS;
        }
        drawn(0, edge.flags & TrailFlags.Additive ? SpriteFlags.BlendAdditive : 0);
      }
      before = edge;
    }
    let corner = 0;
    for (const { atlasId, blend, repeat, quads } of effects?.draws ?? []) {
      const { corners, words } = effects as Effects;
      batches.push({ atlasId, blend, firstIndex: at / WORDS, indexCount: quads * 6, repeat });
      for (let i = 0; i < quads; i++, corner += 4)
        for (const turn of EFFECT_TURN) {
          const from = (corner + turn) * WORDS;
          for (let k = 0; k < 5; k++) v[at + k] = corners[from + k] as number;
          this.words[at + 5] = words[from + 5] as number;
          at += WORDS;
        }
    }
    return batches.length > 0 ? { vertices: v, vertexCount: at / WORDS, batches } : undefined;
  }
}
