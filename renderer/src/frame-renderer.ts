/**
 * retro32 frame renderer: validates a frame packet, then draws its passes in
 * order with the active backend. The renderer never talks to the engine core
 * directly; it only sees packet bytes and resources created through it.
 */
import { Draw3DFlags, newDraw3D, PASS_KIND_NAMES, PassFlags, PassKind, readDraw3D, readScene3DHeader, validatePacket } from '@retro32/protocol';
import { WebGl2Backend } from './backends/webgl2/webgl2-backend.ts';
import { WebGpuBackend } from './backends/webgpu/webgpu-backend.ts';
import { SpriteBatcher } from './renderer-2d/sprite-batch.ts';
import { DRAW_UNIFORM_STRIDE, FRAME_UNIFORM_SIZE, packDrawUniforms, packFrameUniforms } from './renderer-3d/uniforms.ts';
import type { Backend, BackendName, NdcRect, ScenePassDraw } from './shared/backend.ts';
import { presentLayout } from './shared/layout.ts';
import {
  type AtlasDesc,
  gridFrameRect,
  type ImageData8,
  type MeshData,
  ResourceError,
  ResourceTable,
  type TextureDesc,
  validateGrid,
  validateImage,
  validateMesh,
} from './shared/resources.ts';

export type BackendPreference = 'auto' | BackendName;

export interface RendererOptions {
  backend?: BackendPreference;
  onWarning?: (message: string) => void;
}

export interface Diagnostics {
  requested: BackendPreference;
  backend: BackendName;
  /** Why WebGPU was not used, when it was requested or auto-detected. */
  fallbackReason?: string;
  notes: string[];
  warnings: string[];
}

export interface FrameStats {
  passes: number;
  skippedPasses: number;
  sprites: number;
  spriteBatches: number;
  spritesCulled: number;
  draws3d: number;
  cpuMs: number;
}

export type RenderResult = { ok: true; stats: FrameStats; pixels?: ImageData8 } | { ok: false; error: string };

export class Renderer {
  readonly resources = new ResourceTable();
  private atlasGrids = new Map<number, AtlasDesc['grid']>();
  private batcher = new SpriteBatcher();
  private frameUniforms = new Float32Array(FRAME_UNIFORM_SIZE / 4);
  private drawUniforms = new Float32Array(0);
  private draw = newDraw3D();
  private sceneDraws: ScenePassDraw[] = [];
  private warnedKinds = new Set<number>();

  readonly backend: Backend;
  readonly diagnostics: Diagnostics;
  private canvas: HTMLCanvasElement | OffscreenCanvas;
  private onWarning: (m: string) => void;

  private constructor(backend: Backend, diagnostics: Diagnostics, canvas: HTMLCanvasElement | OffscreenCanvas, onWarning: (m: string) => void) {
    this.backend = backend;
    this.diagnostics = diagnostics;
    this.canvas = canvas;
    this.onWarning = onWarning;
  }

  /**
   * Detects WebGPU, tries to initialise it and falls back to WebGL2. Every
   * degradation is reported through `onWarning` and `diagnostics.warnings`.
   */
  static async create(canvas: HTMLCanvasElement | OffscreenCanvas, opts: RendererOptions = {}): Promise<Renderer> {
    const requested = opts.backend ?? 'auto';
    const warnings: string[] = [];
    const warn = (m: string) => {
      warnings.push(m);
      (opts.onWarning ?? ((x: string) => console.warn(`retro32: ${x}`)))(m);
    };
    let backend: Backend | undefined;
    let fallbackReason: string | undefined;
    if (requested !== 'webgl2') {
      try {
        backend = await WebGpuBackend.create(canvas);
      } catch (e) {
        fallbackReason = e instanceof Error ? e.message : String(e);
        if (requested === 'webgpu') throw new Error(`WebGPU was requested but failed: ${fallbackReason}`);
        warn(`WebGPU unavailable (${fallbackReason}); falling back to WebGL2`);
      }
    }
    if (!backend) backend = WebGl2Backend.create(canvas);
    const diag: Diagnostics = { requested, backend: backend.name, notes: backend.notes, warnings };
    if (fallbackReason !== undefined) diag.fallbackReason = fallbackReason;
    return new Renderer(backend, diag, canvas, warn);
  }

  // -- Resources -------------------------------------------------------------

  createAtlas(id: number, desc: AtlasDesc): void {
    validateImage(desc.image);
    if (desc.grid) validateGrid(desc.grid, desc.image);
    const entry = this.resources.create('atlas', id, desc.image.width, desc.image.height);
    this.backend.createTexture(entry.handle, desc.image, false);
    this.atlasGrids.set(id, desc.grid);
  }

  destroyAtlas(id: number): void {
    const entry = this.resources.destroy('atlas', id);
    this.backend.destroyTexture(entry.handle);
    this.atlasGrids.delete(id);
  }

  /** Source rectangle of grid frame `index` in atlas `id`. */
  atlasFrame(id: number, index: number): [number, number, number, number] {
    const grid = this.atlasGrids.get(id);
    if (!grid) throw new ResourceError(`atlas ${id} has no grid`);
    const r = gridFrameRect(grid, index);
    if (!r) throw new ResourceError(`atlas ${id} has no frame ${index}`);
    return r;
  }

  createTexture(id: number, desc: TextureDesc): void {
    validateImage(desc.image);
    const entry = this.resources.create('texture', id, desc.image.width, desc.image.height);
    this.backend.createTexture(entry.handle, desc.image, desc.repeat);
  }

  destroyTexture(id: number): void {
    this.backend.destroyTexture(this.resources.destroy('texture', id).handle);
  }

  createMesh(id: number, mesh: MeshData): void {
    validateMesh(mesh);
    const entry = this.resources.create('mesh', id, 0, 0);
    this.backend.createMesh(entry.handle, mesh);
  }

  destroyMesh(id: number): void {
    this.backend.destroyMesh(this.resources.destroy('mesh', id).handle);
  }

  // -- Frames ----------------------------------------------------------------

  private ndcRect(outW: number, outH: number, vw: number, vh: number, aspect: readonly [number, number]): NdcRect {
    const l = presentLayout(outW, outH, vw, vh, aspect);
    return [(l.x / outW) * 2 - 1, 1 - ((l.y + l.height) / outH) * 2, ((l.x + l.width) / outW) * 2 - 1, 1 - (l.y / outH) * 2];
  }

  async render(packet: Uint8Array, opts: { capture?: boolean } = {}): Promise<RenderResult> {
    const t0 = performance.now();
    const res = this.resources;
    const checked = validatePacket(packet, { hasResource: (kind, id) => res.has(kind, id) });
    if (!checked.ok) return { ok: false, error: checked.error };
    const pkt = checked.packet;
    const outW = this.canvas.width;
    const outH = this.canvas.height;
    const stats: FrameStats = { passes: 0, skippedPasses: 0, sprites: 0, spriteBatches: 0, spritesCulled: 0, draws3d: 0, cpuMs: 0 };
    // The first pass defines the presentation rectangle so hybrid passes line up.
    let presentation: { vw: number; vh: number; aspect: readonly [number, number] } | undefined;
    this.backend.beginFrame(outW, outH);
    for (const pass of pkt.passes) {
      const clear = pass.flags & PassFlags.ClearColor ? pass.clearRgba : undefined;
      if (pass.kind === PassKind.Sprites2D) {
        const batch = this.batcher.build(pkt, pass, (id) => res.get('atlas', id));
        const h = batch.header;
        presentation ??= { vw: h.virtualWidth, vh: h.virtualHeight, aspect: h.displayAspect };
        this.backend.spritePass({
          batch,
          clear,
          textureFor: (id) => res.get('atlas', id)?.handle ?? 0,
          rect: this.ndcRect(outW, outH, presentation.vw, presentation.vh, presentation.aspect),
        });
        stats.sprites += h.count;
        stats.spriteBatches += batch.batches.length;
        stats.spritesCulled += batch.culled;
        stats.passes++;
      } else if (pass.kind === PassKind.Scene3D) {
        const h = readScene3DHeader(pkt, pass);
        presentation ??= { vw: h.internalWidth, vh: h.internalHeight, aspect: h.displayAspect };
        packFrameUniforms(h, this.frameUniforms);
        const floatsPerDraw = DRAW_UNIFORM_STRIDE / 4;
        if (this.drawUniforms.length < h.count * floatsPerDraw) this.drawUniforms = new Float32Array(Math.max(16, h.count) * floatsPerDraw);
        this.sceneDraws.length = 0;
        for (let i = 0; i < h.count; i++) {
          readDraw3D(pkt, pass, i, this.draw);
          packDrawUniforms(this.draw, this.drawUniforms, i * floatsPerDraw);
          this.sceneDraws.push({
            meshHandle: res.get('mesh', this.draw.meshId)?.handle ?? 0,
            textureHandle: this.draw.textureId ? (res.get('texture', this.draw.textureId)?.handle ?? 0) : 0,
            doubleSided: (this.draw.flags & Draw3DFlags.DoubleSided) !== 0,
          });
        }
        this.backend.scenePass({
          width: h.internalWidth,
          height: h.internalHeight,
          clear,
          frameUniforms: this.frameUniforms,
          drawUniforms: this.drawUniforms,
          draws: this.sceneDraws,
          rect: this.ndcRect(outW, outH, presentation.vw, presentation.vh, presentation.aspect),
        });
        stats.draws3d += h.count;
        stats.passes++;
      } else {
        stats.skippedPasses++;
        if (!this.warnedKinds.has(pass.kind)) {
          this.warnedKinds.add(pass.kind);
          this.onWarning(`${PASS_KIND_NAMES[pass.kind]} is not implemented yet; pass skipped`);
        }
      }
    }
    stats.cpuMs = performance.now() - t0;
    const pixels = await this.backend.endFrame(opts.capture === true);
    return pixels ? { ok: true, stats, pixels } : { ok: true, stats };
  }

  destroy(): void {
    this.backend.destroy();
  }
}
