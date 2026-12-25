/**
 * Pictures that look at the camera, as corners in the world for both backends. The core writes them from the
 * farthest to the nearest; neighbours with the same sheet and the same way to be laid on are drawn at once.
 *
 * Vertex layout (24 bytes): x, y, z in metres, u, v, rgba8 colour.
 */
import { newBillboard, type PacketView, type PassView, readBillboard, type Scene3DHeader, SpriteFlags } from '@retro32/protocol';
import type { AtlasSizeLookup, SpriteBatch } from '../renderer-2d/sprite-batch.ts';

export const BILLBOARD_VERTEX_STRIDE = 24;
const WORDS = BILLBOARD_VERTEX_STRIDE / 4;
/** Two triangles for each, in the order of the corners. */
const TURN = [0, 1, 2, 0, 2, 3];

export interface BillboardBatch {
  vertices: Float32Array<ArrayBuffer>;
  /** Six for each picture; there are no indices. */
  vertexCount: number;
  batches: SpriteBatch[];
}

export class BillboardBatcher {
  private vertices = new Float32Array(0);
  private words = new Uint32Array(0);
  private one = newBillboard();

  build(pkt: PacketView, pass: PassView, header: Scene3DHeader, atlasSize: AtlasSizeLookup, smooth: boolean): BillboardBatch | undefined {
    const n = header.billboardCount;
    if (n === 0) return undefined;
    if (this.vertices.length < n * 6 * WORDS) {
      const buffer = new ArrayBuffer(Math.max(64, n) * 6 * BILLBOARD_VERTEX_STRIDE);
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
    const batches: SpriteBatch[] = [];
    let at = 0;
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
      const first = at / WORDS;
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
      const blend = b.flags >>> SpriteFlags.BlendShift;
      const last = batches.at(-1);
      if (last && last.atlasId === b.atlasId && last.blend === blend) last.indexCount += 6;
      else batches.push({ atlasId: b.atlasId, blend, firstIndex: first, indexCount: 6 });
    }
    return batches.length > 0 ? { vertices: v, vertexCount: at / WORDS, batches } : undefined;
  }
}
