/**
 * retro32 frame renderer: validates a frame packet, then draws its passes in
 * order with the active backend. The renderer never talks to the engine core
 * directly; it only sees packet bytes and resources created through it.
 */
import {
  Draw3DFlags,
  newDraw3D,
  PASS_KIND_NAMES,
  type PacketLimits,
  PassFlags,
  PassKind,
  readDraw3D,
  readScene3DHeader,
  validatePacket,
} from '@retro32/protocol';
import { WebGl2Backend } from './backends/webgl2/webgl2-backend.ts';
import { WebGpuBackend } from './backends/webgpu/webgpu-backend.ts';
import { SpriteBatcher } from './renderer-2d/sprite-batch.ts';
import { DRAW_UNIFORM_STRIDE, FRAME_UNIFORM_SIZE, packDrawUniforms, packFrameUniforms } from './renderer-3d/uniforms.ts';
import type { Backend, BackendEvents, BackendName, NdcRect, ScenePassDraw } from './shared/backend.ts';
import { type PresentLayout, presentLayout } from './shared/layout.ts';
import {
  type AtlasDesc,
  gridFrameRect,
  type ImageData8,
  type MeshData,
  ResourceError,
  type ResourceKind,
  ResourceTable,
  type TextureDesc,
  validateGrid,
  validateImage,
  validateMesh,
} from './shared/resources.ts';

export type BackendPreference = 'auto' | BackendName;

export interface RendererOptions {
  backend?: BackendPreference;
  /** Receives every warning and GPU error; they are also kept in `diagnostics.warnings`. */
  onWarning?: (message: string) => void;
  /**
   * The browser has taken the graphics away (another program needed them, their driver was started again, a phone wanted its memory back).
   * Whatever was made with this renderer is gone, and it draws nothing any more: make another one, on another canvas (see `GameScreen`).
   */
  onLost?: (reason: string) => void;
  /** Packet budgets; see `DEFAULT_LIMITS` in `@retro32/protocol`. */
  limits?: Partial<PacketLimits>;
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

/** `lost`: nothing is wrong with the frame, but there are no graphics to draw it with any more (see `RendererOptions.onLost`). */
export type RenderResult = { ok: true; stats: FrameStats; pixels?: ImageData8 } | { ok: false; error: string; lost?: true };

export class Renderer {
  private resources = new ResourceTable();
  private limits: Partial<PacketLimits>;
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
  private shown: PresentLayout | undefined;
  /** Whether the picture is as large as the canvas allows, instead of as large as whole pixels allow: the project's `render2d.scaling`. A host sets it. */
  fit = false;

  private constructor(
    backend: Backend,
    diagnostics: Diagnostics,
    canvas: HTMLCanvasElement | OffscreenCanvas,
    onWarning: (m: string) => void,
    limits: Partial<PacketLimits>,
  ) {
    this.backend = backend;
    this.diagnostics = diagnostics;
    this.canvas = canvas;
    this.onWarning = onWarning;
    this.limits = limits;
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
    const events: BackendEvents = {
      onError: warn,
      onLost: (reason) => {
        warn(reason);
        opts.onLost?.(reason);
      },
    };
    let backend: Backend | undefined;
    let fallbackReason: string | undefined;
    if (requested !== 'webgl2') {
      try {
        backend = await WebGpuBackend.create(canvas, events);
      } catch (e) {
        fallbackReason = e instanceof Error ? e.message : String(e);
        if (requested === 'webgpu') throw new Error(`WebGPU was requested but failed: ${fallbackReason}`);
        warn(`WebGPU unavailable (${fallbackReason}); falling back to WebGL2`);
      }
    }
    if (!backend) backend = WebGl2Backend.create(canvas, events);
    const diag: Diagnostics = { requested, backend: backend.name, notes: backend.notes, warnings };
    if (fallbackReason !== undefined) diag.fallbackReason = fallbackReason;
    return new Renderer(backend, diag, canvas, warn, opts.limits ?? {});
  }

  /** Why this renderer draws nothing any more, once the browser has said that it took the graphics away. */
  get lost(): string | undefined {
    return this.backend.lostReason;
  }

  /** Whether the graphics are gone, asked after something has failed: then the browser may not have said it yet. */
  isLost(): Promise<boolean> {
    return this.backend.isLost();
  }

  // -- Resources -------------------------------------------------------------

  hasResource(kind: ResourceKind, id: number): boolean {
    return this.resources.has(kind, id);
  }

  get resourceCount(): number {
    return this.resources.size;
  }

  /** Number of cached low-resolution pass targets held by the backend. */
  get cachedTargets(): number {
    return this.backend.cachedTargets;
  }

  createAtlas(id: number, desc: AtlasDesc): void {
    validateImage(desc.image);
    if (desc.grid) validateGrid(desc.grid, desc.image);
    const entry = this.resources.prepare('atlas', id, desc.image.width, desc.image.height);
    this.backend.createTexture(entry.handle, desc.image, false);
    this.resources.commit(entry);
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
    const entry = this.resources.prepare('texture', id, desc.image.width, desc.image.height);
    this.backend.createTexture(entry.handle, desc.image, desc.repeat);
    this.resources.commit(entry);
  }

  destroyTexture(id: number): void {
    this.backend.destroyTexture(this.resources.destroy('texture', id).handle);
  }

  createMesh(id: number, mesh: MeshData): void {
    validateMesh(mesh);
    const entry = this.resources.prepare('mesh', id, 0, 0);
    this.backend.createMesh(entry.handle, mesh);
    this.resources.commit(entry);
  }

  destroyMesh(id: number): void {
    this.backend.destroyMesh(this.resources.destroy('mesh', id).handle);
  }

  /** Frees every resource and forgets all IDs, so they may be used again. */
  resetSession(): void {
    for (const e of this.resources.entries()) {
      if (e.kind === 'mesh') this.backend.destroyMesh(e.handle);
      else this.backend.destroyTexture(e.handle);
    }
    this.atlasGrids.clear();
    this.fit = false;
    this.resources.resetSession();
  }

  // -- Frames ----------------------------------------------------------------

  /** Where the last picture is on the canvas, in canvas pixels: what a host needs to know which of its pixels a mouse or a finger is on. */
  get picture(): Readonly<PresentLayout> | undefined {
    return this.shown;
  }

  private ndcRect(outW: number, outH: number, vw: number, vh: number, aspect: readonly [number, number]): NdcRect {
    const l = presentLayout(outW, outH, vw, vh, aspect, this.fit);
    this.shown = l;
    return [(l.x / outW) * 2 - 1, 1 - ((l.y + l.height) / outH) * 2, ((l.x + l.width) / outW) * 2 - 1, 1 - (l.y / outH) * 2];
  }

  async render(packet: Uint8Array, opts: { capture?: boolean } = {}): Promise<RenderResult> {
    const t0 = performance.now();
    if (this.backend.lostReason) return { ok: false, error: this.backend.lostReason, lost: true };
    const res = this.resources;
    const checked = validatePacket(packet, {
      hasResource: (kind, id) => res.has(kind, id),
      atlasSize: (id) => res.get('atlas', id),
      limits: this.limits,
    });
    if (!checked.ok) return { ok: false, error: checked.error };
    const pkt = checked.packet;
    const outW = this.canvas.width;
    const outH = this.canvas.height;
    const stats: FrameStats = { passes: 0, skippedPasses: 0, sprites: 0, spriteBatches: 0, spritesCulled: 0, draws3d: 0, cpuMs: 0 };
    // The first pass defines the presentation rectangle so hybrid passes line up.
    let presentation: { vw: number; vh: number; aspect: readonly [number, number] } | undefined;
    let failure: unknown;
    this.backend.beginFrame(outW, outH);
    try {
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
    } catch (e) {
      failure = e;
    }
    stats.cpuMs = performance.now() - t0;
    let pixels: ImageData8 | undefined;
    try {
      // Always end the frame so backend state (e.g. WebGPU error scopes) stays balanced.
      pixels = await this.backend.endFrame(opts.capture === true && failure === undefined);
    } catch (e) {
      failure ??= e;
    }
    if (failure !== undefined) {
      const error = failure instanceof Error ? failure.message : String(failure);
      if (await this.isLost()) return { ok: false, error, lost: true };
      this.onWarning(`frame ${pkt.frame} failed: ${error}`);
      return { ok: false, error };
    }
    return pixels ? { ok: true, stats, pixels } : { ok: true, stats };
  }

  destroy(): void {
    this.backend.destroy();
  }
}
