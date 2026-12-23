/**
 * Pictures of assets for the asset browser. Every asset of this version comes from a built-in source, which the engine makes
 * in code (`BUILTIN_SOURCES`, the same generators the renderer is given), so the page can draw the real pixels and the real
 * triangles of what a project uses, without the renderer or WebGL: pictures are copied to a 2D canvas (whole-number
 * scales when enlarging, so pixel art stays sharp), meshes are shaded flat and drawn back to front.
 *
 * The pure parts (which part of an image a thumbnail shows, how big, the triangles of a mesh on the screen) are tested
 * without a browser; the drawing functions need a canvas.
 */
import { type ImageData8, MESH_VERTEX_STRIDE, type MeshData } from '@retro32/renderer/resources';
import { BUILTIN_SOURCES, frameCount, frameRect, type Rect4, type Sheet } from '@retro32/runtime';
import type { AssetView } from './project-view.ts';

const images = new Map<string, ImageData8 | null>();
const meshes = new Map<string, MeshData | null>();

/** The pixels of a built-in picture, made once; undefined for a source that is not a picture. */
export function imageOfSource(source: string): ImageData8 | undefined {
  const known = images.get(source);
  if (known !== undefined) return known ?? undefined;
  const b = BUILTIN_SOURCES.get(source);
  const made = b?.type === 'image' ? b.create() : null;
  images.set(source, made);
  return made ?? undefined;
}

/** The triangles of a built-in mesh, made once; undefined for a source that is not a mesh. */
export function meshOfSource(source: string): MeshData | undefined {
  const known = meshes.get(source);
  if (known !== undefined) return known ?? undefined;
  const b = BUILTIN_SOURCES.get(source);
  const made = b?.type === 'mesh' ? b.create() : null;
  meshes.set(source, made);
  return made ?? undefined;
}

export interface Crop {
  x: number;
  y: number;
  w: number;
  h: number;
}

export const cropOf = ([x, y, w, h]: Rect4): Crop => ({ x, y, w, h });

/** The part of its picture an asset's thumbnail shows: the first frame of a sprite sheet (when it lies inside the picture), otherwise all of it. */
export function thumbCrop(kind: AssetView['kind'], sheet: Sheet | undefined, image: { width: number; height: number }): Crop {
  if (kind === 'atlas' && sheet && frameCount(sheet) > 0) {
    const r = cropOf(frameRect(sheet, 0));
    if (r.w > 0 && r.h > 0 && r.x + r.w <= image.width && r.y + r.h <= image.height) return r;
  }
  return { x: 0, y: 0, w: image.width, h: image.height };
}

/** How many device pixels one picture pixel becomes in a box: a whole number when enlarging (sharp pixels), a fraction when shrinking. */
export function fitScale(w: number, h: number, boxW: number, boxH: number): number {
  const s = Math.min(boxW / Math.max(1, w), boxH / Math.max(1, h));
  return s >= 1 ? Math.floor(s) : Math.max(s, 0.01);
}

// -- meshes on the screen ------------------------------------------------------------------------------

export interface PreviewTriangle {
  /** The three corners on the preview, x and y in 0..size. */
  points: readonly [number, number, number, number, number, number];
  /** Larger is nearer. */
  depth: number;
  /** The colour to fill with, 0..255. */
  rgb: readonly [number, number, number];
}

const WORDS = MESH_VERTEX_STRIDE / 4;
/** What white vertices are drawn as: a light slate, so shading shows. */
const TINT = [196, 208, 232] as const;
/** The way the light comes from (towards it), in view space; and the way the mesh is turned: yaw, then pitch. */
const LIGHT = normalize3([0.45, 0.8, 0.55]);
const YAW = 0.62;
const PITCH = 0.5;

function normalize3(v: readonly [number, number, number]): readonly [number, number, number] {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
}

/**
 * The triangles of a mesh as seen from above and to the side, fitted into a square of `size`, nearest last: flat shaded from the stored normals,
 * back faces left out. A mesh with no triangles gives none.
 */
export function projectMesh(mesh: MeshData, size: number): PreviewTriangle[] {
  const count = Math.floor(mesh.vertices.length / WORDS);
  if (count === 0) return [];
  const colours = new Uint32Array(mesh.vertices.buffer, mesh.vertices.byteOffset, count * WORDS);
  const cy = Math.cos(YAW);
  const sy = Math.sin(YAW);
  const cp = Math.cos(PITCH);
  const sp = Math.sin(PITCH);
  // yaw about y, then pitch about x: the view space has x right, y up, z towards the viewer
  const turn = (x: number, y: number, z: number): [number, number, number] => {
    const x1 = x * cy + z * sy;
    const z1 = -x * sy + z * cy;
    return [x1, y * cp - z1 * sp, y * sp + z1 * cp];
  };
  const view: [number, number, number][] = [];
  const normals: [number, number, number][] = [];
  const lo: [number, number, number] = [Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY];
  const hi: [number, number, number] = [Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY];
  for (let i = 0; i < count; i++) {
    const o = i * WORDS;
    const p = turn(mesh.vertices[o] as number, mesh.vertices[o + 1] as number, mesh.vertices[o + 2] as number);
    view.push(p);
    normals.push(turn(mesh.vertices[o + 3] as number, mesh.vertices[o + 4] as number, mesh.vertices[o + 5] as number));
    for (let k = 0; k < 3; k++) {
      lo[k] = Math.min(lo[k] as number, p[k] as number);
      hi[k] = Math.max(hi[k] as number, p[k] as number);
    }
  }
  const cx = (lo[0] + hi[0]) / 2;
  const cyv = (lo[1] + hi[1]) / 2;
  const reach = Math.max(hi[0] - lo[0], hi[1] - lo[1], 1e-6);
  const scale = (size * 0.86) / reach;
  const out: PreviewTriangle[] = [];
  for (let t = 0; t + 2 < mesh.indices.length; t += 3) {
    const ia = mesh.indices[t] as number;
    const ib = mesh.indices[t + 1] as number;
    const ic = mesh.indices[t + 2] as number;
    const a = view[ia];
    const b = view[ib];
    const c = view[ic];
    const na = normals[ia];
    const nb = normals[ib];
    const nc = normals[ic];
    if (!a || !b || !c || !na || !nb || !nc) continue;
    const n = normalize3([na[0] + nb[0] + nc[0], na[1] + nb[1] + nc[1], na[2] + nb[2] + nc[2]]);
    if (n[2] <= 0.02) continue; // turned away from the viewer
    const lit = Math.max(0, n[0] * LIGHT[0] + n[1] * LIGHT[1] + n[2] * LIGHT[2]);
    const shade = 0.32 + 0.68 * lit;
    const word = [colours[ia * WORDS + 8] as number, colours[ib * WORDS + 8] as number, colours[ic * WORDS + 8] as number];
    const channel = (shift: number): number =>
      (((word[0] as number) >>> shift) & 255) + (((word[1] as number) >>> shift) & 255) + (((word[2] as number) >>> shift) & 255);
    const base = [channel(0) / 3, channel(8) / 3, channel(16) / 3];
    const px = (p: readonly [number, number, number]): number => size / 2 + (p[0] - cx) * scale;
    const py = (p: readonly [number, number, number]): number => size / 2 - (p[1] - cyv) * scale;
    out.push({
      points: [px(a), py(a), px(b), py(b), px(c), py(c)],
      depth: (a[2] + b[2] + c[2]) / 3,
      rgb: [
        Math.round(((base[0] as number) / 255) * TINT[0] * shade),
        Math.round(((base[1] as number) / 255) * TINT[1] * shade),
        Math.round(((base[2] as number) / 255) * TINT[2] * shade),
      ],
    });
  }
  return out.sort((p, q) => p.depth - q.depth);
}

// -- drawing -------------------------------------------------------------------------------------------

const sources = new WeakMap<ImageData8, HTMLCanvasElement>();

/** The picture on a canvas of its own, to copy from. */
export function surfaceOf(image: ImageData8): HTMLCanvasElement {
  const known = sources.get(image);
  if (known) return known;
  const canvas = document.createElement('canvas');
  canvas.width = image.width;
  canvas.height = image.height;
  const ctx = canvas.getContext('2d');
  ctx?.putImageData(new ImageData(new Uint8ClampedArray(image.data.buffer, image.data.byteOffset, image.data.byteLength), image.width, image.height), 0, 0);
  sources.set(image, canvas);
  return canvas;
}

export interface Box {
  w: number;
  h: number;
}

const ratioOf = (): number => Math.max(1, Math.min(4, globalThis.devicePixelRatio || 1));

function size(canvas: HTMLCanvasElement, w: number, h: number, dpr: number): CanvasRenderingContext2D | undefined {
  canvas.width = Math.max(1, Math.round(w));
  canvas.height = Math.max(1, Math.round(h));
  canvas.style.width = `${canvas.width / dpr}px`;
  canvas.style.height = `${canvas.height / dpr}px`;
  return canvas.getContext('2d') ?? undefined;
}

/** Draws a part of a picture as large as fits in `box` (CSS pixels). Returns false when nothing could be drawn. */
export function drawCrop(canvas: HTMLCanvasElement, image: ImageData8, crop: Crop, box: Box): boolean {
  const dpr = ratioOf();
  const scale = fitScale(crop.w, crop.h, box.w * dpr, box.h * dpr);
  const ctx = size(canvas, crop.w * scale, crop.h * scale, dpr);
  if (!ctx) return false;
  ctx.imageSmoothingEnabled = scale < 1;
  ctx.drawImage(surfaceOf(image), crop.x, crop.y, crop.w, crop.h, 0, 0, canvas.width, canvas.height);
  return true;
}

const GRID_LINE = 'rgba(79, 209, 197, 0.95)';

/** Draws a whole sprite sheet with its frames outlined and, when they are big enough, numbered. */
export function drawAtlas(canvas: HTMLCanvasElement, image: ImageData8, sheet: Sheet, box: Box): boolean {
  const dpr = ratioOf();
  const scale = fitScale(image.width, image.height, box.w * dpr, box.h * dpr);
  const ctx = size(canvas, image.width * scale, image.height * scale, dpr);
  if (!ctx) return false;
  ctx.imageSmoothingEnabled = scale < 1;
  ctx.drawImage(surfaceOf(image), 0, 0, canvas.width, canvas.height);
  const frames = frameCount(sheet);
  if (frames > 1024) return true;
  const ratio = canvas.width / image.width;
  ctx.strokeStyle = GRID_LINE;
  ctx.lineWidth = Math.max(1, Math.round(dpr));
  ctx.font = `${Math.round(11 * dpr)}px system-ui, sans-serif`;
  ctx.textBaseline = 'top';
  for (let i = 0; i < frames; i++) {
    const r = cropOf(frameRect(sheet, i));
    ctx.strokeRect(r.x * ratio + 0.5, r.y * ratio + 0.5, Math.max(1, r.w * ratio - 1), Math.max(1, r.h * ratio - 1));
    if (r.w * ratio >= 26 && r.h * ratio >= 22) {
      const text = String(i);
      ctx.fillStyle = 'rgba(8, 10, 20, 0.78)';
      ctx.fillRect(r.x * ratio + 1, r.y * ratio + 1, ctx.measureText(text).width + 6 * dpr, 14 * dpr);
      ctx.fillStyle = '#e6fffb';
      ctx.fillText(text, r.x * ratio + 4 * dpr, r.y * ratio + 2 * dpr);
    }
  }
  return true;
}

/** Draws a mesh in a square of `side` CSS pixels. */
export function drawMesh(canvas: HTMLCanvasElement, mesh: MeshData, side: number): boolean {
  const dpr = ratioOf();
  const px = Math.round(side * dpr);
  const ctx = size(canvas, px, px, dpr);
  if (!ctx) return false;
  ctx.clearRect(0, 0, px, px);
  ctx.lineJoin = 'round';
  ctx.lineWidth = Math.max(1, dpr * 0.75);
  for (const t of projectMesh(mesh, px)) {
    const fill = `rgb(${t.rgb[0]}, ${t.rgb[1]}, ${t.rgb[2]})`;
    ctx.beginPath();
    ctx.moveTo(t.points[0], t.points[1]);
    ctx.lineTo(t.points[2], t.points[3]);
    ctx.lineTo(t.points[4], t.points[5]);
    ctx.closePath();
    ctx.fillStyle = fill;
    // a line of the same colour around each triangle hides the seams between them
    ctx.strokeStyle = fill;
    ctx.fill();
    ctx.stroke();
  }
  return true;
}

/** A small picture of an asset (a thumbnail): the first frame of a sprite sheet, a texture, a mesh. False for assets with nothing to show (scripts). */
export function drawThumb(canvas: HTMLCanvasElement, asset: Pick<AssetView, 'kind' | 'source' | 'grid' | 'rects'>, side: number): boolean {
  if (asset.kind === 'mesh') {
    const mesh = meshOfSource(asset.source);
    return mesh ? drawMesh(canvas, mesh, side) : false;
  }
  const image = imageOfSource(asset.source);
  if (!image) return false;
  return drawCrop(canvas, image, thumbCrop(asset.kind, asset, image), { w: side, h: side });
}
