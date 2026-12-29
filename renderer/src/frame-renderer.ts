/**
 * retro32 frame renderer: validates a frame packet, then draws its passes in
 * order with the active backend. The renderer never talks to the engine core
 * directly; it only sees packet bytes and resources created through it.
 */
import {
  type Draw3D,
  Draw3DFlags,
  drawBone,
  MAX_TARGET_DIMENSION,
  newDraw3D,
  PASS_KIND_NAMES,
  type PacketLimits,
  type PacketView,
  PassFlags,
  PassKind,
  type PassView,
  readBones,
  readDraw3D,
  readEffects3D,
  readFinish,
  readLight2D,
  readLight3D,
  readLights2DHeader,
  readScene3DHeader,
  Scene3DFlags,
  type Scene3DHeader,
  substanceOf,
  unpackRgba,
  validatePacket,
} from '@retro32/protocol';
import { WebGl2Backend } from './backends/webgl2/webgl2-backend.ts';
import { WebGpuBackend } from './backends/webgpu/webgpu-backend.ts';
import { SpriteBatcher } from './renderer-2d/sprite-batch.ts';
import { BillboardBatcher } from './renderer-3d/billboard-batch.ts';
import { aroundBones, type Ball, ballOf, mayBeSeen, placed, reachOfBones, type Sides, sidesOf } from './renderer-3d/cull.ts';
import { arrange, type Thing } from './renderer-3d/runs.ts';
import {
  BONE_FLOATS,
  castsShadows,
  DRAW_UNIFORM_STRIDE,
  FRAME_UNIFORM_SIZE,
  lampsAt,
  mirroredView,
  packBones,
  packDrawUniforms,
  packFrameUniforms,
  packMirrored,
  packWet,
  SHADOW_MATRIX,
} from './renderer-3d/uniforms.ts';
import { type Backend, type BackendEvents, type BackendName, FINISH_UNIFORM_SIZE, type Mirrored, type NdcRect, type Picture } from './shared/backend.ts';
import { type CardWish, mayAsk } from './shared/card.ts';
import { type PresentLayout, presentLayout } from './shared/layout.ts';
import {
  type AtlasDesc,
  type DetailDesc,
  gridFrameRect,
  type ImageData8,
  MESH_VERTEX_STRIDE,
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
  /** Which graphics card, on a computer that has two. A browser may do as it likes; on Windows it is not asked, because there Windows decides. */
  card?: CardWish | undefined;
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
  /** With how many orders the camera's picture of them is drawn: those that are alike need one. */
  orders3d: number;
  /** Those of `draws3d` that the camera cannot see. They may still throw a shadow into the picture, or be seen in a wet ground. */
  culled3d: number;
  billboards: number;
  /** In 2D and in 3D; the sun is not one of them. */
  lights: number;
  cpuMs: number;
}

/** `lost`: nothing is wrong with the frame, but there are no graphics to draw it with any more (see `RendererOptions.onLost`). */
/** `missing`: the packet names a resource that is not here. Nothing was drawn; it can be drawn when the resource is. */
export type RenderResult =
  | { ok: true; stats: FrameStats; pixels?: ImageData8 }
  | { ok: false; error: string; lost?: true; missing?: { kind: ResourceKind; id: number } };

/** The part of the effects that a host may leave out on a device that is too slow for them; what a game does stays the same. */
export interface Quality {
  /** Lines of a picture that is drawn at the size of the window, at most. A larger window shows it enlarged. */
  maxLines: number;
  shadows: boolean;
  glow: boolean;
  antialias: boolean;
  /** Lines of the picture that a wet ground shows, at most. 0: it shows none and is only darker, and the scene is not drawn a second time for it. */
  mirrorLines: number;
  /** How often the sun is looked for between here and there, for its rays between shadows where a scene has light in its air; 0 leaves them out. */
  rays: number;
  /** Darker corners, and shade where things touch, on surfaces that have depth. */
  contact: boolean;
  /** Steps of the ray that looks whether something stands between a place and a lamp; 0 lets lamps shine through everything. Needs `contact`. */
  lampRays: number;
  /** How many times finer the picture is that the sun takes. */
  finer: number;
  /** Lamps that shine at once, at most. */
  lamps: number;
  /** The fine pictures that are laid over textures, for whoever comes close. */
  detail: boolean;
  /** Fine things are drawn only from so many times as far as the game says, 0.1 to 1. The core does this, not the renderer: the host has to tell it. */
  near: number;
}

/** `low` is for a computer whose graphics are a part of its processor, `light` for phones, `full` for most computers, and `top` for one with a graphics card of its own. */
export const QUALITY = {
  low: {
    maxLines: 600,
    shadows: true,
    glow: true,
    antialias: false,
    mirrorLines: 0,
    rays: 0,
    contact: false,
    lampRays: 0,
    finer: 1,
    lamps: 6,
    detail: false,
    near: 0.4,
  },
  light: {
    maxLines: 1080,
    shadows: true,
    glow: true,
    antialias: true,
    mirrorLines: 360,
    rays: 0,
    contact: false,
    lampRays: 0,
    finer: 1,
    lamps: 8,
    detail: true,
    near: 1,
  },
  full: {
    maxLines: 1440,
    shadows: true,
    glow: true,
    antialias: true,
    mirrorLines: 540,
    rays: 8,
    contact: true,
    lampRays: 10,
    finer: 1,
    lamps: 16,
    detail: true,
    near: 1,
  },
  top: {
    maxLines: 2160,
    shadows: true,
    glow: true,
    antialias: true,
    mirrorLines: 1080,
    rays: 16,
    contact: true,
    lampRays: 18,
    finer: 2,
    lamps: 16,
    detail: true,
    near: 1,
  },
} as const satisfies Record<string, Quality>;
/** Lines of what is seen through a window to another place where a wet ground shows nothing: the window has to show something. */
const FEWEST_MIRRORED = 180;
/** The largest picture that the sun takes, in pixels on a side. */
const LARGEST_SHADOW = 4096;

/** Whether one of the bytes from `first` on, `step` apart, says that something is not quite solid. */
function hasHoles(bytes: Uint8Array, first: number, step: number): boolean {
  for (let i = first; i < bytes.length; i += step) if (bytes[i]! < 255) return true;
  return false;
}

/** Two triangles that make a square around a light. */
const CORNERS = [
  [-1, -1],
  [1, -1],
  [1, 1],
  [-1, -1],
  [1, 1],
  [-1, 1],
] as const;

/** Where a pass says how large it is (width, height, and the shape in which it is shown); nothing for one that has no size of its own. */
function sizeAt(pass: PassView): number | undefined {
  if (pass.kind === PassKind.Scene3D) return pass.offset + 128;
  return pass.kind === PassKind.Sprites2D || pass.kind === PassKind.Lights2D ? pass.offset : undefined;
}

interface Size {
  width: number;
  height: number;
}

/** A matrix that changes nothing. */
const ONE = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

export class Renderer {
  private resources = new ResourceTable();
  private limits: Partial<PacketLimits>;
  private atlasGrids = new Map<number, AtlasDesc['grid']>();
  private batcher = new SpriteBatcher();
  private frameUniforms = new Float32Array(FRAME_UNIFORM_SIZE / 4);
  private mirrorUniforms = [new Float32Array(FRAME_UNIFORM_SIZE / 4), new Float32Array(FRAME_UNIFORM_SIZE / 4)] as const;
  private drawUniforms = new Float32Array(0);
  private draw = newDraw3D();
  /** For each mesh that bends what takes its corners to its bones, and the bones of one pass as the shaders take them. */
  private rests = new Map<number, Float32Array>();
  /** Around each mesh, or how far it reaches from each of its bones: what is certainly out of the picture is not drawn. */
  private balls = new Map<number, Ball>();
  private reaches = new Map<number, Float32Array>();
  /** Meshes and textures that have something clear in them: only those have to be asked for it before anything is drawn. */
  private holes: Record<'mesh' | 'texture', Set<number>> = { mesh: new Set(), texture: new Set() };
  /** The fine pictures that are laid over textures, by the ID of the texture. */
  private details = new Map<number, DetailDesc>();
  private bones = new Float32Array(0);
  private boards = new BillboardBatcher();
  private finishUniforms = new Float32Array(FINISH_UNIFORM_SIZE / 4);
  private things: Thing[] = [];
  /** The numbers of the things as they come; `drawUniforms` has them in the order in which they are drawn. */
  private packed = new Float32Array(0);
  private warnedKinds = new Set<number>();

  /** When the last picture was drawn. */
  private drawn = 0;

  readonly backend: Backend;
  readonly diagnostics: Diagnostics;
  private canvas: HTMLCanvasElement | OffscreenCanvas;
  private onWarning: (m: string) => void;
  private shown: PresentLayout | undefined;
  /** Whether the picture is as large as the canvas allows, instead of as large as whole pixels allow: the project's `render2d.scaling`. A host sets it. */
  fit = false;
  /** What this device is asked to draw. */
  quality: Quality = { ...QUALITY.full };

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
    const card = opts.card && mayAsk(navigator.userAgent) ? opts.card : undefined;
    let backend: Backend | undefined;
    let fallbackReason: string | undefined;
    if (requested !== 'webgl2') {
      try {
        backend = await WebGpuBackend.create(canvas, events, card);
      } catch (e) {
        fallbackReason = e instanceof Error ? e.message : String(e);
        if (requested === 'webgpu') throw new Error(`WebGPU was requested but failed: ${fallbackReason}`);
        warn(`WebGPU unavailable (${fallbackReason}); falling back to WebGL2`);
      }
    }
    if (!backend) backend = WebGl2Backend.create(canvas, events, card);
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

  /** Milliseconds from the last picture that had it to the last picture. */
  idle(kind: ResourceKind, id: number): number {
    return Math.max(0, this.drawn - (this.resources.get(kind, id)?.used ?? 0));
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
    this.backend.createTexture(entry.handle, desc.image, false, false);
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
    this.backend.createTexture(entry.handle, desc.image, desc.repeat, true);
    this.resources.commit(entry);
    if (hasHoles(desc.image.data, 3, 4)) this.holes.texture.add(id);
    if (desc.detail) this.details.set(id, desc.detail);
  }

  destroyTexture(id: number): void {
    this.backend.destroyTexture(this.resources.destroy('texture', id).handle);
    this.forgetTexture(id);
  }

  private forgetTexture(id: number): void {
    this.holes.texture.delete(id);
    this.details.delete(id);
  }

  createMesh(id: number, mesh: MeshData): void {
    validateMesh(mesh);
    const entry = this.resources.prepare('mesh', id, 0, 0);
    this.backend.createMesh(entry.handle, mesh);
    this.resources.commit(entry);
    if (mesh.skin) {
      this.rests.set(id, mesh.skin.rest.slice());
      this.reaches.set(id, reachOfBones(mesh.vertices, mesh.skin.bends, mesh.skin.rest));
    } else this.balls.set(id, ballOf(mesh.vertices));
    if (hasHoles(new Uint8Array(mesh.vertices.buffer, mesh.vertices.byteOffset, mesh.vertices.byteLength), MESH_VERTEX_STRIDE - 1, MESH_VERTEX_STRIDE))
      this.holes.mesh.add(id);
  }

  destroyMesh(id: number): void {
    this.backend.destroyMesh(this.resources.destroy('mesh', id).handle);
    this.forgetMesh(id);
  }

  private forgetMesh(id: number): void {
    this.rests.delete(id);
    this.reaches.delete(id);
    this.balls.delete(id);
    this.holes.mesh.delete(id);
  }

  /** Frees a resource that is not needed now. The same one may be created again under its ID, and no other. */
  letGo(kind: ResourceKind, id: number): void {
    const { handle } = this.resources.letGo(kind, id);
    if (kind === 'mesh') {
      this.backend.destroyMesh(handle);
      this.forgetMesh(id);
      return;
    }
    this.backend.destroyTexture(handle);
    if (kind === 'atlas') this.atlasGrids.delete(id);
    else this.forgetTexture(id);
  }

  /** Frees every resource and forgets all IDs, so they may be used again. */
  resetSession(): void {
    for (const e of this.resources.entries()) {
      if (e.kind === 'mesh') this.backend.destroyMesh(e.handle);
      else this.backend.destroyTexture(e.handle);
    }
    this.atlasGrids.clear();
    this.rests.clear();
    this.reaches.clear();
    this.balls.clear();
    this.holes = { mesh: new Set(), texture: new Set() };
    this.details.clear();
    this.fit = false;
    this.resources.resetSession();
  }

  // -- Frames ----------------------------------------------------------------

  /** Where the last picture is on the canvas, in canvas pixels: what a host needs to know which of its pixels a mouse or a finger is on. */
  get picture(): Readonly<PresentLayout> | undefined {
    return this.shown;
  }

  /**
   * Where the picture is on the canvas and how large what is drawn in it is. The first pass that has a size says which shape the picture has,
   * so that the passes of a hybrid game line up. A pass that is drawn at the size of the window makes the picture as large as it can be.
   */
  private plan(pkt: PacketView, outW: number, outH: number): { rect: NdcRect; window: Size; picture: Picture | undefined } {
    let first: PassView | undefined;
    let largest: Size = { width: 0, height: 0 };
    let asWindow = false;
    let finished = false;
    for (const pass of pkt.passes) {
      if (pass.kind === PassKind.Finish) finished = true;
      const at = sizeAt(pass);
      if (at === undefined) continue;
      first ??= pass;
      if (pass.flags & PassFlags.Window) asWindow = true;
      const size = { width: pkt.view.getUint16(at, true), height: pkt.view.getUint16(at + 2, true) };
      if (size.width * size.height > largest.width * largest.height) largest = size;
    }
    const at = first && sizeAt(first);
    if (at === undefined) return { rect: [-1, -1, 1, 1], window: { width: outW, height: outH }, picture: undefined };
    const [vw, vh, num, den] = [0, 2, 4, 6].map((k) => pkt.view.getUint16(at + k, true)) as [number, number, number, number];
    const l = presentLayout(outW, outH, vw, vh, [num, den], this.fit || asWindow);
    this.shown = l;
    const rect: NdcRect = [(l.x / outW) * 2 - 1, 1 - ((l.y + l.height) / outH) * 2, ((l.x + l.width) / outW) * 2 - 1, 1 - (l.y / outH) * 2];
    const less = Math.min(1, this.quality.maxLines / Math.max(1, l.height), MAX_TARGET_DIMENSION / Math.max(1, l.width));
    const window = { width: Math.max(1, Math.round(l.width * less)), height: Math.max(1, Math.round(l.height * less)) };
    // A picture that is enlarged by less than a pixel for each is filtered; one of hard pixels never is.
    const picture = finished || (asWindow && less < 1) ? { ...(asWindow ? window : largest), rect, smooth: asWindow } : undefined;
    return { rect, window, picture };
  }

  /** Returns how many things are not in the picture of the camera, and with how many orders the others are drawn. */
  private drawScene(pkt: PacketView, pass: PassView, h: Scene3DHeader, size: Size, rect: NdcRect): { culled: number; orders: number } {
    const res = this.resources;
    const smooth = (pass.flags & PassFlags.Smooth) !== 0;
    const lights = Array.from({ length: Math.min(h.lightCount, this.quality.lamps) }, (_, i) => readLight3D(pkt, pass, i));
    if (this.quality.mirrorLines === 0) h.wet.strength = 0;
    h.shadowSize = this.quality.shadows ? Math.max(h.shadowSize, Math.min(h.shadowSize * this.quality.finer, LARGEST_SHADOW)) : 0;
    packFrameUniforms(h, this.frameUniforms, size.width, size.height, lights, this.quality.rays);
    const sunny = castsShadows(h);
    const sides = {
      here: sidesOf(h.projection, h.view),
      sun: sunny ? sidesOf(ONE, this.frameUniforms.subarray(SHADOW_MATRIX, SHADOW_MATRIX + 16)) : undefined,
      mirror: sidesOf(h.projection, mirroredView(h.view, h.wet.height)),
    };
    let culled = 0;
    const floatsPerDraw = DRAW_UNIFORM_STRIDE / 4;
    if (this.packed.length < h.count * floatsPerDraw) {
      this.packed = new Float32Array(Math.max(16, h.count) * floatsPerDraw);
      this.drawUniforms = new Float32Array(this.packed.length);
    }
    this.things.length = 0;
    let windows = false;
    let others = false;
    let deep = false;
    const bones = readBones(pkt, pass);
    let boneCount = 0;
    for (let i = 0; i < h.count; i++) {
      readDraw3D(pkt, pass, i, this.draw);
      const first = drawBone(this.draw.flags);
      const rest = first === undefined ? undefined : this.rests.get(this.draw.meshId);
      const ball = this.around(this.draw, bones, first);
      // One that is not here yet is not waited for: the texture is only less fine until then.
      const detail = this.quality.detail ? this.details.get(this.draw.textureId) : undefined;
      const over = detail && res.get('texture', detail.texture);
      if (over) over.used = this.drawn;
      packDrawUniforms(this.draw, this.packed, i * floatsPerDraw, boneCount, lampsAt(ball, lights), over && detail);
      if (first !== undefined && rest) {
        const needed = boneCount + rest.length / 16;
        if (this.bones.length < needed * BONE_FLOATS) {
          const more = new Float32Array(Math.max(64, needed * 2) * BONE_FLOATS);
          more.set(this.bones);
          this.bones = more;
        }
        packBones(bones, first, rest, this.bones, boneCount * BONE_FLOATS);
        boneCount = needed;
      }
      const beyond = (this.draw.flags & Draw3DFlags.OtherSide) !== 0;
      if (beyond) others = true;
      else if (this.draw.skin & 255) deep = true;
      if (this.draw.flags & Draw3DFlags.Window) windows = true;
      const seenBy = (it: Sides | undefined): boolean => !ball || !it || mayBeSeen(it, ball);
      const seen = { here: seenBy(sides.here), sun: seenBy(sides.sun), mirror: seenBy(sides.mirror) };
      if (!beyond && !seen.here) culled++;
      const made = substanceOf(this.draw.flags);
      const clear = made === 'glass' || made === 'light' ? made : undefined;
      const [x, y, z, radius] = ball ?? [this.draw.model[12]!, this.draw.model[13]!, this.draw.model[14]!, 0];
      const far = -(h.view[2]! * x + h.view[6]! * y + h.view[10]! * z + h.view[14]!);
      const holes = this.holes.mesh.has(this.draw.meshId) || this.holes.texture.has(this.draw.textureId) || this.draw.tint >>> 24 < 128;
      this.things.push({
        meshHandle: res.get('mesh', this.draw.meshId)?.handle ?? 0,
        textureHandle: this.draw.textureId ? (res.get('texture', this.draw.textureId)?.handle ?? 0) : 0,
        bent: rest !== undefined,
        doubleSided: (this.draw.flags & Draw3DFlags.DoubleSided) !== 0,
        casts: (this.draw.flags & Draw3DFlags.Unlit) === 0 && !clear,
        clear,
        holes,
        glowHandle: this.draw.glowId ? (res.get('texture', this.draw.glowId)?.handle ?? 0) : 0,
        detailHandle: over?.handle ?? 0,
        beyond,
        seen,
        far,
        near: far - radius,
      });
    }
    packWet(this.frameUniforms, (pkt.frame % 216_000) / 60, windows && others);
    const contact = this.quality.contact && deep && (h.flags & Scene3DFlags.PixelLight) !== 0 && (h.flags & Scene3DFlags.Lighting) !== 0;
    this.frameUniforms[47] = contact ? 1 + this.quality.lampRays : 0;
    const mirrored = h.wet.strength > 0 || windows;
    const { order, runs } = arrange(this.things, { mirrored, beyond: windows && others });
    order.forEach((i, at) => {
      this.drawUniforms.set(this.packed.subarray(i * floatsPerDraw, (i + 1) * floatsPerDraw), at * floatsPerDraw);
    });
    const effects = pkt.passes.find((it) => it.kind === PassKind.Effects3D);
    this.backend.scenePass({
      ...size,
      clear: pass.flags & PassFlags.ClearColor ? pass.clearRgba : undefined,
      frameUniforms: this.frameUniforms,
      drawUniforms: this.drawUniforms,
      drawCount: order.length,
      runs,
      bones: this.bones,
      boneCount,
      billboards: this.boards.build(pkt, pass, h, (id) => res.get('atlas', id), smooth, effects && readEffects3D(pkt, effects)),
      textureFor: (id) => res.get('atlas', id)?.handle ?? 0,
      smooth,
      antialias: this.quality.antialias && (h.flags & Scene3DFlags.Antialias) !== 0,
      shadowSize: sunny ? h.shadowSize : 0,
      contact,
      mirrored: mirrored ? this.mirrored(h.wet.height, size, windows && others) : undefined,
      rect,
    });
    return { culled, orders: runs.here.length + runs.through.here.length };
  }

  /** The ball in which a thing is, in the world; nothing when that is not known. */
  private around(d: Draw3D, bones: Float32Array, first: number | undefined): Ball | undefined {
    const reach = first === undefined ? undefined : this.reaches.get(d.meshId);
    if (reach) return aroundBones(bones, first!, reach);
    const ball = this.balls.get(d.meshId);
    if (!ball) return undefined;
    const at = placed(ball, d.model);
    // The wind moves the top of a tree out of it.
    const sway = substanceOf(d.flags) === 'solid' ? d.skin >>> 24 : 0;
    return sway ? [at[0], at[1], at[2], at[3] + (0.5 * sway) / 255] : at;
  }

  /** The pictures that a wet ground shows: half as fine as the one that they are in, and not smaller than one of an old console. */
  private mirrored(height: number, size: Size, beyond: boolean): Mirrored {
    const lines = Math.min(size.height, Math.max(size.height / 2, 270), this.quality.mirrorLines || FEWEST_MIRRORED);
    const own = { width: Math.max(1, Math.round((size.width * lines) / size.height)), height: Math.max(1, Math.round(lines)) };
    const [here, there] = this.mirrorUniforms;
    packMirrored(this.frameUniforms, here, height, own, false);
    if (beyond) packMirrored(this.frameUniforms, there, height, own, true);
    return { ...own, here, beyond: beyond ? there : undefined };
  }

  private drawLights(pkt: PacketView, pass: PassView, size: Size, rect: NdcRect): number {
    const h = readLights2DHeader(pkt, pass);
    const vertices = new Float32Array(h.count * 6 * 7);
    const cos = Math.cos(-h.rotation);
    const sin = Math.sin(-h.rotation);
    let at = 0;
    for (let i = 0; i < h.count; i++) {
      const l = readLight2D(pkt, pass, i);
      const dx = (l.x - h.cameraX) * h.zoom;
      const dy = (l.y - h.cameraY) * h.zoom;
      const x = dx * cos - dy * sin + h.virtualWidth / 2;
      const y = dx * sin + dy * cos + h.virtualHeight / 2;
      const radius = l.radius * h.zoom;
      const [r, g, b] = unpackRgba(l.color);
      for (const [cx, cy] of CORNERS) {
        vertices.set([x + cx * radius, y + cy * radius, cx, cy, r * l.intensity, g * l.intensity, b * l.intensity], at);
        at += 7;
      }
    }
    const { virtualWidth, virtualHeight, ambient } = h;
    this.backend.lightsPass({ ...size, virtualWidth, virtualHeight, ambient, vertices, vertexCount: h.count * 6, rect });
    return h.count;
  }

  private drawFinish(pkt: PacketView, pass: PassView, { width, height, smooth }: Picture): void {
    const f = readFinish(pkt, pass);
    const glows = this.quality.glow && f.glow > 0;
    const u = this.finishUniforms.fill(0);
    u.set([glows ? f.glow : 0, f.vignette, f.grain, f.fade]);
    u.set([f.palette.length, f.paletteMode, f.paletteDither, f.seed & 0xffff], 4);
    u.set(unpackRgba(f.fadeColor), 8);
    // A picture of hard pixels has grain as large as they are; a fine one, as large as on a picture of 360 lines.
    u.set([width, height, smooth ? Math.max(1, Math.round(height / 360)) : 1, f.bars], 12);
    f.palette.forEach((c, i) => {
      u.set(unpackRgba(c), 16 + i * 4);
    });
    let glow: { width: number; height: number; stride: number; threshold: number } | undefined;
    if (glows) {
      // The wider the glow, the smaller the picture it is made in: it costs the same, and nobody sees the difference.
      const lines = Math.max(1, Math.min(Math.ceil(height / 2), 270, Math.ceil(8 / Math.max(0.01, f.glowSize))));
      glow = { width: Math.max(1, Math.round((width * lines) / height)), height: lines, stride: (f.glowSize * lines) / 8, threshold: f.glowThreshold };
    }
    this.backend.finishPass({ uniforms: u, glow });
  }

  async render(packet: Uint8Array, opts: { capture?: boolean } = {}): Promise<RenderResult> {
    const t0 = performance.now();
    this.drawn = t0;
    if (this.backend.lostReason) return { ok: false, error: this.backend.lostReason, lost: true };
    const res = this.resources;
    let missing: { kind: ResourceKind; id: number } | undefined;
    const checked = validatePacket(packet, {
      hasResource: (kind, id) => {
        const entry = res.get(kind, id);
        if (entry) {
          entry.used = t0;
          return true;
        }
        missing = { kind, id };
        return false;
      },
      atlasSize: (id) => res.get('atlas', id),
      meshBones: (id) => (this.rests.get(id)?.length ?? 0) / 16,
      limits: this.limits,
    });
    if (!checked.ok) return { ok: false, error: checked.error, ...(missing ? { missing } : {}) };
    const pkt = checked.packet;
    const outW = this.canvas.width;
    const outH = this.canvas.height;
    const stats: FrameStats = {
      passes: 0,
      skippedPasses: 0,
      sprites: 0,
      spriteBatches: 0,
      spritesCulled: 0,
      draws3d: 0,
      orders3d: 0,
      culled3d: 0,
      billboards: 0,
      lights: 0,
      cpuMs: 0,
    };
    let failure: unknown;
    const { rect, window, picture } = this.plan(pkt, outW, outH);
    this.backend.beginFrame(outW, outH, picture);
    try {
      for (const pass of pkt.passes) {
        const asWindow = (pass.flags & PassFlags.Window) !== 0;
        const sizeOf = (width: number, height: number): Size => (asWindow ? window : { width, height });
        if (pass.kind === PassKind.Sprites2D) {
          const smooth = (pass.flags & PassFlags.Smooth) !== 0;
          const filter = smooth ? 'smooth' : asWindow ? 'sharp' : 'none';
          const batch = this.batcher.build(pkt, pass, (id) => res.get('atlas', id), filter !== 'none');
          const h = batch.header;
          this.backend.spritePass({
            batch,
            ...sizeOf(h.virtualWidth, h.virtualHeight),
            filter,
            clear: pass.flags & PassFlags.ClearColor ? pass.clearRgba : undefined,
            textureFor: (id) => res.get('atlas', id)?.handle ?? 0,
            rect,
          });
          stats.sprites += h.count;
          stats.spriteBatches += batch.batches.length;
          stats.spritesCulled += batch.culled;
          stats.passes++;
        } else if (pass.kind === PassKind.Scene3D) {
          const h = readScene3DHeader(pkt, pass);
          const { culled, orders } = this.drawScene(pkt, pass, h, sizeOf(h.internalWidth, h.internalHeight), rect);
          stats.culled3d += culled;
          stats.orders3d += orders;
          stats.draws3d += h.count;
          stats.billboards += h.billboardCount;
          stats.lights += h.lightCount;
          stats.passes++;
        } else if (pass.kind === PassKind.Effects3D) {
          // Drawn with the scene that they are in.
          stats.billboards += pkt.view.getUint32(pass.offset, true);
          stats.passes++;
        } else if (pass.kind === PassKind.Lights2D) {
          const at = pass.offset;
          stats.lights += this.drawLights(pkt, pass, sizeOf(pkt.view.getUint16(at, true), pkt.view.getUint16(at + 2, true)), rect);
          stats.passes++;
        } else if (pass.kind === PassKind.Finish) {
          if (picture) this.drawFinish(pkt, pass, picture);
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
