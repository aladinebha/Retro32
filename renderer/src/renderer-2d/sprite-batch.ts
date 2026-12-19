/**
 * Backend-independent sprite batching. Turns a validated PASS_2D_SPRITES
 * payload into one interleaved vertex stream plus a list of draw batches.
 *
 * Ordering: sprites are drawn by (layer, order, packet index) ascending, so
 * equal keys keep packet order. Consecutive sprites that share an atlas and a
 * blend mode are merged into one batch; batching never reorders sprites.
 *
 * Vertex layout (20 bytes): x, y in virtual pixels (y down), u, v
 * normalised, rgba8 tint.
 */
import {
  newSprite2D,
  type PacketView,
  type PassView,
  readSprite,
  readSprites2DHeader,
  type Sprite2D,
  SpriteFlags,
  type Sprites2DHeader,
  SpritesFlags,
} from '@retro32/protocol';

export const SPRITE_VERTEX_STRIDE = 20;
const WORDS = SPRITE_VERTEX_STRIDE / 4;

export interface SpriteBatch {
  atlasId: number;
  blend: number;
  firstIndex: number;
  indexCount: number;
}

export interface SpriteBatchOutput {
  header: Sprites2DHeader;
  /** Valid range: [0, vertexCount * 5) words. Backed by a reused buffer. */
  vertices: Float32Array;
  vertexWords: Uint32Array;
  vertexCount: number;
  indices: Uint32Array;
  indexCount: number;
  batches: SpriteBatch[];
  culled: number;
}

export type AtlasSizeLookup = (atlasId: number) => { width: number; height: number } | undefined;

export class SpriteBatcher {
  private vertexBuf = new ArrayBuffer(0);
  private vertices = new Float32Array(0);
  private vertexWords = new Uint32Array(0);
  private indices = new Uint32Array(0);
  private keys = new Float64Array(0);
  private orderIdx = new Uint32Array(0);
  private sprite: Sprite2D = newSprite2D();
  private batches: SpriteBatch[] = [];

  private ensure(count: number): void {
    if (this.orderIdx.length >= count) return;
    const cap = Math.max(64, 1 << Math.ceil(Math.log2(count)));
    this.vertexBuf = new ArrayBuffer(cap * 4 * SPRITE_VERTEX_STRIDE);
    this.vertices = new Float32Array(this.vertexBuf);
    this.vertexWords = new Uint32Array(this.vertexBuf);
    this.indices = new Uint32Array(cap * 6);
    this.keys = new Float64Array(cap);
    this.orderIdx = new Uint32Array(cap);
  }

  build(pkt: PacketView, pass: PassView, atlasSize: AtlasSizeLookup): SpriteBatchOutput {
    const header = readSprites2DHeader(pkt, pass);
    const n = header.count;
    this.ensure(n);
    const keys = this.keys;
    const order = this.orderIdx;
    const s = this.sprite;
    for (let i = 0; i < n; i++) {
      readSprite(pkt, pass, i, s);
      // layer (16 bits) | order (16 bits) | index (20+ bits) fits exactly in a double.
      keys[i] = (s.layer * 65536 + s.order) * 0x100000000 + i;
      order[i] = i;
    }
    const sub = order.subarray(0, n);
    sub.sort((a, b) => keys[a]! - keys[b]!);

    const vw = header.virtualWidth;
    const vh = header.virtualHeight;
    const cos = Math.cos(-header.rotation);
    const sin = Math.sin(-header.rotation);
    const zoom = header.zoom;
    const snap = (header.flags & SpritesFlags.PixelSnap) !== 0;
    const v = this.vertices;
    const w = this.vertexWords;
    const idx = this.indices;
    const batches = this.batches;
    batches.length = 0;
    let vc = 0;
    let ic = 0;
    let culled = 0;
    let current: SpriteBatch | undefined;

    for (let k = 0; k < n; k++) {
      readSprite(pkt, pass, sub[k]!, s);
      const size = atlasSize(s.atlasId);
      if (!size || s.srcW === 0 || s.srcH === 0 || s.scaleX === 0 || s.scaleY === 0) {
        culled++;
        continue;
      }
      // Anchor position in view space.
      const dx = (s.x - header.cameraX) * zoom;
      const dy = (s.y - header.cameraY) * zoom;
      let ax = dx * cos - dy * sin + vw / 2;
      let ay = dx * sin + dy * cos + vh / 2;
      if (snap) {
        ax = Math.round(ax);
        ay = Math.round(ay);
      }
      const r = s.rotation - header.rotation;
      const rc = Math.cos(r);
      const rs = Math.sin(r);
      // Flipping mirrors the sprite about its pivot (same as negating the scale).
      const sx = s.scaleX * zoom * (s.flags & SpriteFlags.FlipX ? -1 : 1);
      const sy = s.scaleY * zoom * (s.flags & SpriteFlags.FlipY ? -1 : 1);
      const x0 = -s.pivotX;
      const y0 = -s.pivotY;
      const x1 = s.srcW - s.pivotX;
      const y1 = s.srcH - s.pivotY;
      const u0 = s.srcX / size.width;
      const u1 = (s.srcX + s.srcW) / size.width;
      const v0 = s.srcY / size.height;
      const v1 = (s.srcY + s.srcH) / size.height;

      // Coarse cull against the view using the sprite's bounding radius.
      const radius = Math.hypot(Math.max(Math.abs(x0), Math.abs(x1)) * Math.abs(sx), Math.max(Math.abs(y0), Math.abs(y1)) * Math.abs(sy));
      if (ax + radius < 0 || ay + radius < 0 || ax - radius > vw || ay - radius > vh) {
        culled++;
        continue;
      }

      const base = vc;
      const corners = [x0, y0, u0, v0, x1, y0, u1, v0, x1, y1, u1, v1, x0, y1, u0, v1] as const;
      for (let c = 0; c < 4; c++) {
        const lx = corners[c * 4]! * sx;
        const ly = corners[c * 4 + 1]! * sy;
        const o = vc * WORDS;
        v[o] = ax + lx * rc - ly * rs;
        v[o + 1] = ay + lx * rs + ly * rc;
        v[o + 2] = corners[c * 4 + 2]!;
        v[o + 3] = corners[c * 4 + 3]!;
        w[o + 4] = s.tint >>> 0;
        vc++;
      }
      idx[ic++] = base;
      idx[ic++] = base + 1;
      idx[ic++] = base + 2;
      idx[ic++] = base;
      idx[ic++] = base + 2;
      idx[ic++] = base + 3;

      const blend = (s.flags & SpriteFlags.BlendMask) >>> SpriteFlags.BlendShift;
      if (current && current.atlasId === s.atlasId && current.blend === blend) {
        current.indexCount += 6;
      } else {
        current = { atlasId: s.atlasId, blend, firstIndex: ic - 6, indexCount: 6 };
        batches.push(current);
      }
    }
    return { header, vertices: v, vertexWords: w, vertexCount: vc, indices: idx, indexCount: ic, batches, culled };
  }
}
