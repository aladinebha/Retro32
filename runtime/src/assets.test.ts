import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { type AtlasDesc, MESH_VERTEX_STRIDE, type MeshData, type TextureDesc, validateGrid, validateImage, validateMesh } from '@retro32/renderer/resources';
import { bannerAtlas, checkerTexture, coinAtlas, crateTexture, FONT_CHARSET, fontAtlas, heroAtlas, tilesAtlas } from './art.ts';
import { BUILTIN_SOURCES, bindAssets, type ResourceSink } from './assets.ts';
import { discMesh, faceNormal, gemMesh } from './meshes.ts';
import type { ProjectFile } from './project.ts';

const root = new URL('../../', import.meta.url);
const project = (id: string) => JSON.parse(readFileSync(new URL(`examples/${id}/project.json`, root), 'utf8')) as ProjectFile;

/** Records what would be created, validating like the renderer does (without a GPU). */
class FakeSink implements ResourceSink {
  created: string[] = [];
  createAtlas(id: number, desc: AtlasDesc): void {
    validateImage(desc.image);
    if (desc.grid) validateGrid(desc.grid, desc.image);
    this.created.push(`atlas ${id} ${desc.image.width}x${desc.image.height}`);
  }
  createTexture(id: number, desc: TextureDesc): void {
    validateImage(desc.image);
    this.created.push(`texture ${id} ${desc.image.width}x${desc.image.height} repeat=${desc.repeat}`);
  }
  createMesh(id: number, mesh: MeshData): void {
    validateMesh(mesh);
    this.created.push(`mesh ${id} ${mesh.indices.length / 3} triangles`);
  }
}

test('both sample games bind every asset; handles are asset index + 1', () => {
  const coin = new FakeSink();
  bindAssets(coin, project('coin-run').assets);
  assert.deepEqual(coin.created, ['atlas 1 128x32', 'atlas 2 64x16', 'atlas 3 160x32', 'atlas 4 64x16', 'atlas 5 64x48', 'atlas 6 128x24', 'atlas 7 96x64']);
  const gem = new FakeSink();
  bindAssets(gem, project('gem-garden').assets);
  assert.deepEqual(gem.created, [
    'mesh 1 12 triangles',
    'mesh 2 512 triangles',
    'mesh 3 8 triangles',
    'mesh 4 16 triangles',
    'texture 5 32x32 repeat=false',
    'texture 6 16x16 repeat=true',
    'atlas 7 128x24',
    'atlas 8 96x64',
  ]);
});

test('binding errors name the asset', () => {
  const sink = new FakeSink();
  assert.throws(
    () => bindAssets(sink, [{ id: 'x', kind: 'atlas', source: 'builtin:nope', grid: { cell: [8, 8], columns: 1, frames: 1 } }]),
    /asset "x" \(builtin:nope\): unknown source/,
  );
  assert.throws(() => bindAssets(sink, [{ id: 'm', kind: 'mesh', source: 'builtin:hero' }]), /asset "m".*not a mesh/);
  assert.throws(() => bindAssets(sink, [{ id: 't', kind: 'texture', source: 'builtin:cube' }]), /asset "t".*is a mesh/);
  // A grid larger than the image is rejected by the renderer's validation.
  assert.throws(() => bindAssets(sink, [{ id: 'big', kind: 'atlas', source: 'builtin:coin', grid: { cell: [16, 16], columns: 8, frames: 8 } }]), /asset "big"/);
});

test('a fine texture is laid over another one by its number, also when it comes later in the list', () => {
  const laid: unknown[] = [];
  const sink = Object.assign(new FakeSink(), { createTexture: (id: number, desc: TextureDesc) => laid.push([id, desc.detail]) });
  const texture = (id: string, detail?: { texture: string; size: number; strength?: number }) => ({
    id,
    kind: 'texture' as const,
    source: 'builtin:checker',
    ...(detail && { detail }),
  });
  bindAssets(sink, [
    texture('wall', { texture: 'sand', size: 2, strength: 0.5 }),
    { id: 'cube', kind: 'mesh', source: 'builtin:cube' },
    texture('sand', { texture: 'wall', size: 3 }),
    texture('lost', { texture: 'nobody', size: 1 }),
    texture('plain'),
  ]);
  assert.deepEqual(laid, [
    [1, { texture: 3, size: 2, strength: 0.5 }],
    [3, { texture: 1, size: 3, strength: 1 }],
    [4, undefined],
    [5, undefined],
  ]);
});

test('every built-in source produces valid data', () => {
  for (const [name, src] of BUILTIN_SOURCES) {
    if (src.type === 'image') assert.doesNotThrow(() => validateImage(src.create()), name);
    else assert.doesNotThrow(() => validateMesh(src.create()), name);
  }
});

test('Phase 1 images are unchanged (their golden images depend on them)', () => {
  // FNV-1a over the RGBA bytes, recorded when the art moved from demo/ to runtime/.
  const fnv = (d: Uint8Array) => {
    let h = 0x811c9dc5;
    for (const b of d) h = Math.imul(h ^ b, 0x01000193) >>> 0;
    return h.toString(16).padStart(8, '0');
  };
  assert.deepEqual(
    [heroAtlas(), tilesAtlas(), crateTexture(), checkerTexture()].map((i) => fnv(i.data)),
    ['8bccc925', '0eb43799', 'd7830b31', 'a4c42ef5'],
  );
});

test('font has one opaque glyph per character except space', () => {
  const font = fontAtlas();
  assert.equal(FONT_CHARSET.length, 41);
  assert.equal(FONT_CHARSET.indexOf('/'), 10, 'game rules use frame 10 for the slash');
  [...FONT_CHARSET].forEach((ch, i) => {
    const cx = (i % 16) * 8;
    const cy = Math.floor(i / 16) * 8;
    let opaque = 0;
    for (let y = cy; y < cy + 8; y++) for (let x = cx; x < cx + 8; x++) if (font.data[(y * font.width + x) * 4 + 3]! > 0) opaque++;
    if (ch === ' ') assert.equal(opaque, 0);
    else assert.ok(opaque > 4, `glyph ${ch} has ${opaque} opaque pixels`);
  });
});

test('banner frames and coin frames are drawn inside their cells', () => {
  const alphaIn = (img: { width: number; data: Uint8Array }, x0: number, y0: number, w: number, h: number) => {
    let n = 0;
    for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) if (img.data[(y * img.width + x) * 4 + 3]! > 0) n++;
    return n;
  };
  const banner = bannerAtlas();
  for (let f = 0; f < 4; f++) assert.ok(alphaIn(banner, 0, f * 16, 96, 16) > 20, `banner frame ${f}`);
  const coin = coinAtlas();
  const widths = [0, 1, 2, 3].map((f) => alphaIn(coin, f * 16, 0, 16, 16));
  assert.ok(widths[0]! > widths[1]! && widths[1]! > widths[2]!, `coin frames narrow as it turns: ${widths}`);
});

function triangles(mesh: MeshData): { p: [number, number, number][]; n: [number, number, number] }[] {
  const words = MESH_VERTEX_STRIDE / 4;
  const out: { p: [number, number, number][]; n: [number, number, number] }[] = [];
  for (let t = 0; t < mesh.indices.length; t += 3) {
    const p: [number, number, number][] = [];
    let n: [number, number, number] = [0, 0, 0];
    for (let k = 0; k < 3; k++) {
      const o = mesh.indices[t + k]! * words;
      const v = mesh.vertices;
      p.push([v[o]!, v[o + 1]!, v[o + 2]!]);
      n = [v[o + 3]!, v[o + 4]!, v[o + 5]!];
    }
    out.push({ p, n });
  }
  return out;
}

test('gem faces wind counter-clockwise outwards and carry their face normal', () => {
  for (const t of triangles(gemMesh())) {
    const wound = faceNormal(t.p[0]!, t.p[1]!, t.p[2]!);
    const centroid = [0, 1, 2].map((k) => (t.p[0]![k]! + t.p[1]![k]! + t.p[2]![k]!) / 3);
    assert.ok(wound[0] * centroid[0]! + wound[1] * centroid[1]! + wound[2] * centroid[2]! > 0, 'outward');
    assert.ok(Math.abs(wound[0] - t.n[0]) + Math.abs(wound[1] - t.n[1]) + Math.abs(wound[2] - t.n[2]) < 1e-6, 'stored normal');
  }
});

test('disc faces up (+Y) so it is visible from above with back-face culling', () => {
  const tris = triangles(discMesh(16));
  assert.equal(tris.length, 16);
  for (const t of tris) {
    const n = faceNormal(t.p[0]!, t.p[1]!, t.p[2]!);
    assert.ok(n[1] > 0.999, `normal ${n}`);
  }
});
