/// <reference types="@webgpu/types" />
import { SPRITE_RECT_STRIDE, SPRITE_VERTEX_STRIDE } from '../../renderer-2d/sprite-batch.ts';
import { BILLBOARD_VERTEX_STRIDE, type BillboardBatch } from '../../renderer-3d/billboard-batch.ts';
import { BONE_FLOATS, DRAW_UNIFORM_SIZE, DRAW_UNIFORM_STRIDE, FRAME_UNIFORM_SIZE } from '../../renderer-3d/uniforms.ts';
import compositeSrc from '../../shaders/wgsl/composite.wgsl';
import finishSrc from '../../shaders/wgsl/finish.wgsl';
import scene3dSrc from '../../shaders/wgsl/scene3d.wgsl';
import spriteSrc from '../../shaders/wgsl/sprite.wgsl';
import {
  type Backend,
  type BackendEvents,
  drawnIn,
  FINISH_UNIFORM_SIZE,
  type FinishPassInput,
  type Laid,
  LIGHT_VERTEX_STRIDE,
  type LightsPassInput,
  type NdcRect,
  type Part3D,
  type Picture,
  rgbaToFloats,
  type ScenePassDraw,
  type ScenePassInput,
  type SpritePassInput,
} from '../../shared/backend.ts';
import type { CardWish } from '../../shared/card.ts';
import { ASLANT_SAMPLES, smallerOnes } from '../../shared/mipmaps.ts';
import { type ImageData8, MESH_VERTEX_STRIDE, type MeshData, SKIN_VERTEX_STRIDE } from '../../shared/resources.ts';

interface GpuTexture {
  texture: GPUTexture;
  repeat: boolean;
  spriteGroup?: GPUBindGroup;
  /** In the 3D pass: hard, and filtered, each with what shines by itself. */
  sceneGroups: Map<number, GPUBindGroup>;
  boardGroups: (GPUBindGroup | undefined)[];
}

interface GpuMesh {
  vertices: GPUBuffer;
  indices: GPUBuffer;
  /** For one that bends: which bones its corners hang from. */
  skin: GPUBuffer | undefined;
  indexFormat: GPUIndexFormat;
  indexCount: number;
}

interface Target {
  view: GPUTextureView;
  color: GPUTexture;
  depth: GPUTexture | undefined;
  /** To be read by the next step: hard, and filtered. Nothing for one with several samples in a pixel. */
  groups: { composite: GPUBindGroup[]; finish: GPUBindGroup } | undefined;
  /** The frame in which it was used last. */
  used: number;
}

/** What a target is for. Two passes that are drawn one after the other share one; a picture that is read while another is written does not. */
type Role = 'pass' | 'scene' | 'many' | 'mirror' | 'beyond' | 'picture' | 'other' | 'glow' | 'blur';

const MAX_CACHED_TARGETS = 4;

/** How long a browser may take to answer whether it has WebGPU. Some never answer, and WebGL2 is there instead. */
const ANSWER_MS = 5000;
const LATE_NEWS_MS = 100;

function answered<T>(asked: Promise<T>): Promise<T> {
  return new Promise((ok, fail) => {
    const late = setTimeout(() => fail(new Error(`the browser gave no answer about WebGPU in ${ANSWER_MS / 1000} seconds`)), ANSWER_MS);
    asked.then(ok, fail).finally(() => clearTimeout(late));
  });
}

const COLOR_FORMAT: GPUTextureFormat = 'rgba8unorm';
const SAMPLES = 4;
const DEPTH_FORMAT: GPUTextureFormat = 'depth24plus';

class GrowableBuffer {
  buffer: GPUBuffer | undefined;
  private device: GPUDevice;
  private usage: GPUBufferUsageFlags;
  private label: string;
  constructor(device: GPUDevice, usage: GPUBufferUsageFlags, label: string) {
    this.device = device;
    this.usage = usage;
    this.label = label;
  }
  ensure(bytes: number): GPUBuffer {
    if (!this.buffer || this.buffer.size < bytes) {
      this.buffer?.destroy();
      const size = Math.max(1024, 2 ** Math.ceil(Math.log2(bytes)));
      this.buffer = this.device.createBuffer({ size, usage: this.usage | GPUBufferUsage.COPY_DST, label: this.label });
    }
    return this.buffer;
  }
}

export class WebGpuBackend implements Backend {
  readonly name = 'webgpu' as const;
  readonly notes: string[] = [];
  private textures = new Map<number, GpuTexture>();
  private meshes = new Map<number, GpuMesh>();
  private targets = new Map<string, Target>();
  private white: GpuTexture;
  /** What shines where nothing does, and what a ground shows that does not mirror. */
  private black: GPUTexture;
  private nearestClamp: GPUSampler;
  private nearestRepeat: GPUSampler;
  private spritePipelines: GPURenderPipeline[];
  private smoothPipelines: GPURenderPipeline[];
  /** With one sample in a pixel and with several: closed things, things with two sides, billboards over and added. */
  private scenePipelines: Map<number, GPURenderPipeline[]> = new Map();
  private makeScenePipelines: (samples: number) => GPURenderPipeline[];
  private shadowPipeline: GPURenderPipeline;
  /** For meshes that bend, made when there is one: with so many samples, closed things and things with two sides; and for the sun. */
  private bentPipelines: Map<number, GPURenderPipeline[]> = new Map();
  private makeBentPipelines: (samples: number) => GPURenderPipeline[];
  private bentShadow: GPURenderPipeline | undefined;
  private makeShadowPipeline: (bent: boolean) => GPURenderPipeline;
  private bones: GrowableBuffer;
  private lightsPipeline: GPURenderPipeline;
  private brightPipeline: GPURenderPipeline;
  private blurPipeline: GPURenderPipeline;
  private finishPipeline: GPURenderPipeline;
  /** On a picture or on the canvas, over it or as light. */
  private compositePipelines: Record<'picture' | 'canvas', Record<Laid, GPURenderPipeline>>;
  private linearClamp: GPUSampler;
  private filteredClamp: GPUSampler;
  private filteredRepeat: GPUSampler;
  private shadowSampler: GPUSampler;
  private shadowMap: { texture: GPUTexture; group: GPUBindGroup } | undefined;
  private noShadow: GPUTexture;
  private farMap: GPUTexture | undefined;
  private compositeLayout: GPUBindGroupLayout;
  private sourceLayout: GPUBindGroupLayout;
  private frameLayout: GPUBindGroupLayout;
  private finishLayout: GPUBindGroupLayout;
  private stepGroups: { buffer: GPUBuffer; group: GPUBindGroup }[];
  private finishUniforms: GPUBuffer;
  private lightsUniforms: GPUBuffer;
  private lightsGroup: GPUBindGroup;
  private rects: GrowableBuffer;
  private loose: GrowableBuffer;
  private picture: Picture | undefined;
  /** Which of the two targets of a frame has the picture so far. */
  private side: 'picture' | 'other' = 'picture';
  private frame = 0;
  private spriteUniforms: GPUBuffer;
  private spriteUniformGroup: GPUBindGroup;
  /** Those of the scene, those of its two mirrored pictures, and those of the picture of how far away everything is. */
  private frameUniforms: GPUBuffer[];
  private frameGroup: GPUBindGroup;
  private drawUniforms: GrowableBuffer;
  private drawGroup: GPUBindGroup | undefined;
  private drawGroupBuffers: (GPUBuffer | undefined)[] = [];
  private compositeUniforms: GPUBuffer;
  private spriteVertices: GrowableBuffer;
  private spriteIndices: GrowableBuffer;
  private outputTexture: GPUTexture | undefined;
  private outputCleared = false;
  private outW = 0;
  private outH = 0;

  /**
   * Creates the device and every pipeline inside error scopes, and only then
   * takes the canvas context. Any failure throws before the canvas is
   * touched, so the caller can still fall back to WebGL2 on the same canvas.
   */
  static async create(canvas: HTMLCanvasElement | OffscreenCanvas, events: BackendEvents, card?: CardWish): Promise<WebGpuBackend> {
    if (typeof navigator === 'undefined' || !navigator.gpu) throw new Error('WebGPU is not available in this browser');
    const adapter = await answered(navigator.gpu.requestAdapter(card ? { powerPreference: card } : undefined));
    if (!adapter) throw new Error('no WebGPU adapter');
    const device = await answered(adapter.requestDevice());
    const format = navigator.gpu.getPreferredCanvasFormat();
    device.pushErrorScope('out-of-memory');
    device.pushErrorScope('internal');
    device.pushErrorScope('validation');
    let backend: WebGpuBackend;
    try {
      backend = new WebGpuBackend(device, format, events);
    } catch (e) {
      device.destroy();
      throw e;
    }
    const scoped = [await device.popErrorScope(), await device.popErrorScope(), await device.popErrorScope()].filter((e) => e !== null);
    const compile: string[] = [];
    for (const m of backend.modules) {
      const info = await m.getCompilationInfo();
      for (const msg of info.messages) if (msg.type === 'error') compile.push(`${m.label}:${msg.lineNum}:${msg.linePos} ${msg.message}`);
    }
    if (scoped.length > 0 || compile.length > 0) {
      device.destroy();
      throw new Error(`WebGPU pipeline setup failed: ${[...compile, ...scoped.map((e) => e.message)].join('; ')}`);
    }
    const ctx = canvas.getContext('webgpu') as GPUCanvasContext | null;
    if (!ctx) {
      device.destroy();
      throw new Error('could not create a WebGPU canvas context');
    }
    ctx.configure({ device, format, alphaMode: 'opaque', usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC });
    backend.ctx = ctx;
    const info = adapter.info;
    backend.notes.push(`adapter: ${info?.vendor || 'unknown'} ${info?.architecture || ''} ${info?.description || ''}`.trim());
    if (info?.isFallbackAdapter) backend.notes.push('WebGPU is running on a software fallback adapter');
    // Only from here on: a device that did not get this far is given up by its error, and the page goes on with WebGL2.
    device.lost.then(({ reason, message }) => {
      if (backend.destroyed) return;
      backend.lostReason = `WebGPU device lost (${reason}: ${message})`;
      events.onLost(backend.lostReason);
    });
    return backend;
  }

  lostReason: string | undefined;
  private destroyed = false;
  private modules: GPUShaderModule[] = [];
  private device: GPUDevice;
  private ctx: GPUCanvasContext | undefined;
  private format: GPUTextureFormat;

  private constructor(device: GPUDevice, format: GPUTextureFormat, events: BackendEvents) {
    this.device = device;
    this.format = format;
    device.addEventListener('uncapturederror', (e) => {
      events.onError(`WebGPU error: ${(e as GPUUncapturedErrorEvent).error.message}`);
    });
    this.nearestClamp = device.createSampler({
      lodMaxClamp: 0,
      magFilter: 'nearest',
      minFilter: 'nearest',
      addressModeU: 'clamp-to-edge',
      addressModeV: 'clamp-to-edge',
    });
    this.nearestRepeat = device.createSampler({ lodMaxClamp: 0, magFilter: 'nearest', minFilter: 'nearest', addressModeU: 'repeat', addressModeV: 'repeat' });

    this.linearClamp = device.createSampler({ magFilter: 'linear', minFilter: 'linear', addressModeU: 'clamp-to-edge', addressModeV: 'clamp-to-edge' });
    const filtered = { magFilter: 'linear', minFilter: 'linear', mipmapFilter: 'linear', maxAnisotropy: ASLANT_SAMPLES } as const;
    this.filteredClamp = device.createSampler({ ...filtered, addressModeU: 'clamp-to-edge', addressModeV: 'clamp-to-edge' });
    this.filteredRepeat = device.createSampler({ ...filtered, addressModeU: 'repeat', addressModeV: 'repeat' });
    this.shadowSampler = device.createSampler({ magFilter: 'linear', minFilter: 'linear', compare: 'less-equal' });

    const spriteModule = device.createShaderModule({ code: spriteSrc, label: 'sprite.wgsl' });
    const sceneModule = device.createShaderModule({ code: scene3dSrc, label: 'scene3d.wgsl' });
    const compositeModule = device.createShaderModule({ code: compositeSrc, label: 'composite.wgsl' });
    const finishModule = device.createShaderModule({ code: finishSrc, label: 'finish.wgsl' });
    this.modules = [spriteModule, sceneModule, compositeModule, finishModule];

    const spriteVertex: GPUVertexState = {
      module: spriteModule,
      entryPoint: 'vs',
      buffers: [
        {
          arrayStride: SPRITE_VERTEX_STRIDE,
          attributes: [
            { shaderLocation: 0, offset: 0, format: 'float32x2' },
            { shaderLocation: 1, offset: 8, format: 'float32x2' },
            { shaderLocation: 2, offset: 16, format: 'unorm8x4' },
          ],
        },
      ],
    };
    const alpha: GPUBlendState = {
      color: { srcFactor: 'src-alpha', dstFactor: 'one-minus-src-alpha' },
      alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' },
    };
    const additive: GPUBlendState = {
      color: { srcFactor: 'src-alpha', dstFactor: 'one' },
      alpha: { srcFactor: 'zero', dstFactor: 'one' },
    };
    const spriteLayout0 = device.createBindGroupLayout({
      entries: [{ binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } }],
    });
    const spriteLayout1 = device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: GPUShaderStage.FRAGMENT, texture: {} },
        { binding: 1, visibility: GPUShaderStage.FRAGMENT, sampler: {} },
      ],
    });
    const spriteLayout = device.createPipelineLayout({ bindGroupLayouts: [spriteLayout0, spriteLayout1] });
    this.spritePipelines = [alpha, additive].map((blend, i) =>
      device.createRenderPipeline({
        label: `sprite-${i}`,
        layout: spriteLayout,
        vertex: spriteVertex,
        fragment: { module: spriteModule, entryPoint: 'fs', targets: [{ format: COLOR_FORMAT, blend }] },
        primitive: { topology: 'triangle-list' },
      }),
    );
    const rectBuffer: GPUVertexBufferLayout = { arrayStride: SPRITE_RECT_STRIDE, attributes: [{ shaderLocation: 3, offset: 0, format: 'uint16x4' }] };
    this.smoothPipelines = [alpha, additive].map((blend, i) =>
      device.createRenderPipeline({
        label: `sprite-smooth-${i}`,
        layout: spriteLayout,
        vertex: { module: spriteModule, entryPoint: 'smoothVs', buffers: [...(spriteVertex.buffers ?? []), rectBuffer] },
        fragment: { module: spriteModule, entryPoint: 'smoothFs', targets: [{ format: COLOR_FORMAT, blend }] },
        primitive: { topology: 'triangle-list' },
      }),
    );

    const frameLayout = device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } },
        { binding: 1, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'depth' } },
        { binding: 2, visibility: GPUShaderStage.FRAGMENT, sampler: { type: 'comparison' } },
        { binding: 3, visibility: GPUShaderStage.FRAGMENT, texture: {} },
        { binding: 4, visibility: GPUShaderStage.FRAGMENT, texture: {} },
        { binding: 5, visibility: GPUShaderStage.FRAGMENT, sampler: {} },
        { binding: 6, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'depth' } },
      ],
    });
    this.frameLayout = frameLayout;
    const drawLayout = device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: GPUShaderStage.VERTEX, buffer: { type: 'uniform', hasDynamicOffset: true } },
        { binding: 1, visibility: GPUShaderStage.VERTEX, buffer: { type: 'read-only-storage' } },
      ],
    });
    const texLayout = device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: GPUShaderStage.FRAGMENT, texture: {} },
        { binding: 1, visibility: GPUShaderStage.FRAGMENT, sampler: {} },
      ],
    });
    this.boardTexLayout = texLayout;
    this.meshTexLayout = device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: GPUShaderStage.FRAGMENT, texture: {} },
        { binding: 1, visibility: GPUShaderStage.FRAGMENT, sampler: {} },
        { binding: 2, visibility: GPUShaderStage.FRAGMENT, texture: {} },
      ],
    });
    this.drawLayout = drawLayout;
    const sceneLayout = device.createPipelineLayout({ bindGroupLayouts: [frameLayout, this.meshTexLayout, drawLayout] });
    const boardLayout = device.createPipelineLayout({ bindGroupLayouts: [frameLayout, texLayout] });
    const meshBuffers: GPUVertexBufferLayout[] = [
      {
        arrayStride: MESH_VERTEX_STRIDE,
        attributes: [
          { shaderLocation: 0, offset: 0, format: 'float32x3' },
          { shaderLocation: 1, offset: 12, format: 'float32x3' },
          { shaderLocation: 2, offset: 24, format: 'float32x2' },
          { shaderLocation: 3, offset: 32, format: 'unorm8x4' },
        ],
      },
    ];
    const bentBuffers: GPUVertexBufferLayout[] = [
      ...meshBuffers,
      {
        arrayStride: SKIN_VERTEX_STRIDE,
        attributes: [
          { shaderLocation: 4, offset: 0, format: 'uint8x4' },
          { shaderLocation: 5, offset: 4, format: 'unorm8x4' },
        ],
      },
    ];
    const mesh = (cullMode: GPUCullMode, count: number, bent: boolean) =>
      device.createRenderPipeline({
        label: `scene3d-${cullMode}-${count}${bent ? '-bent' : ''}`,
        layout: sceneLayout,
        vertex: { module: sceneModule, entryPoint: bent ? 'bentVs' : 'vs', buffers: bent ? bentBuffers : meshBuffers },
        fragment: { module: sceneModule, entryPoint: 'fs', targets: [{ format: COLOR_FORMAT }] },
        primitive: { topology: 'triangle-list', cullMode, frontFace: 'ccw' },
        depthStencil: { format: DEPTH_FORMAT, depthWriteEnabled: true, depthCompare: 'less' },
        multisample: { count },
      });
    this.makeBentPipelines = (count) => [mesh('back', count, true), mesh('none', count, true)];
    this.makeScenePipelines = (count) => {
      const board = (blend: GPUBlendState) =>
        device.createRenderPipeline({
          label: `billboard-${count}`,
          layout: boardLayout,
          vertex: {
            module: sceneModule,
            entryPoint: 'boardVs',
            buffers: [
              {
                arrayStride: BILLBOARD_VERTEX_STRIDE,
                attributes: [
                  { shaderLocation: 0, offset: 0, format: 'float32x3' },
                  { shaderLocation: 1, offset: 12, format: 'float32x2' },
                  { shaderLocation: 2, offset: 20, format: 'unorm8x4' },
                ],
              },
            ],
          },
          fragment: { module: sceneModule, entryPoint: 'boardFs', targets: [{ format: COLOR_FORMAT, blend }] },
          primitive: { topology: 'triangle-list' },
          depthStencil: { format: DEPTH_FORMAT, depthWriteEnabled: false, depthCompare: 'less' },
          multisample: { count },
        });
      return [mesh('back', count, false), mesh('none', count, false), board(alpha), board(additive)];
    };
    this.scenePipelines.set(1, this.makeScenePipelines(1));
    this.makeShadowPipeline = (bent) =>
      device.createRenderPipeline({
        label: bent ? 'shadow-bent' : 'shadow',
        layout: sceneLayout,
        vertex: { module: sceneModule, entryPoint: bent ? 'bentSeen' : 'seen', buffers: bent ? bentBuffers : meshBuffers },
        fragment: { module: sceneModule, entryPoint: 'cut', targets: [] },
        primitive: { topology: 'triangle-list' },
        depthStencil: { format: DEPTH_FORMAT, depthWriteEnabled: true, depthCompare: 'less' },
      });
    this.shadowPipeline = this.makeShadowPipeline(false);

    this.compositeLayout = device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: GPUShaderStage.VERTEX, buffer: { type: 'uniform' } },
        { binding: 1, visibility: GPUShaderStage.FRAGMENT, texture: {} },
        { binding: 2, visibility: GPUShaderStage.FRAGMENT, sampler: {} },
      ],
    });
    const compositeLayout = device.createPipelineLayout({ bindGroupLayouts: [this.compositeLayout] });
    const over: GPUBlendComponent = { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' };
    const composite = (to: GPUTextureFormat, laid: Laid) =>
      device.createRenderPipeline({
        label: `composite-${laid}`,
        layout: compositeLayout,
        vertex: { module: compositeModule, entryPoint: 'vs' },
        fragment: {
          module: compositeModule,
          entryPoint: 'fs',
          targets: [
            {
              format: to,
              blend:
                laid === 'over'
                  ? { color: over, alpha: over }
                  : { color: { srcFactor: 'dst', dstFactor: 'zero' }, alpha: { srcFactor: 'zero', dstFactor: 'one' } },
            },
          ],
        },
        primitive: { topology: 'triangle-strip' },
      });
    const both = (to: GPUTextureFormat) => ({ over: composite(to, 'over'), light: composite(to, 'light') });
    this.compositePipelines = { picture: both(COLOR_FORMAT), canvas: both(format) };

    // The steps that change a whole picture: what they read, and what they are told.
    this.sourceLayout = texLayout;
    const stepLayout = device.createBindGroupLayout({ entries: [{ binding: 0, visibility: GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } }] });
    this.finishLayout = device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } },
        { binding: 1, visibility: GPUShaderStage.FRAGMENT, texture: {} },
      ],
    });
    const whole = (entryPoint: string, second: GPUBindGroupLayout) =>
      device.createRenderPipeline({
        label: entryPoint,
        layout: device.createPipelineLayout({ bindGroupLayouts: [this.sourceLayout, second] }),
        vertex: { module: finishModule, entryPoint: 'corner' },
        fragment: { module: finishModule, entryPoint, targets: [{ format: COLOR_FORMAT }] },
        primitive: { topology: 'triangle-strip' },
      });
    this.brightPipeline = whole('bright', stepLayout);
    this.blurPipeline = whole('blur', stepLayout);
    this.finishPipeline = whole('finish', this.finishLayout);
    const uniform = GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST;
    this.stepGroups = [0, 1, 2].map(() => {
      const buffer = device.createBuffer({ size: 16, usage: uniform });
      return { buffer, group: device.createBindGroup({ layout: stepLayout, entries: [{ binding: 0, resource: { buffer } }] }) };
    });
    this.finishUniforms = device.createBuffer({ size: FINISH_UNIFORM_SIZE, usage: uniform });
    this.lightsUniforms = device.createBuffer({ size: 16, usage: uniform });
    this.lightsGroup = device.createBindGroup({ layout: spriteLayout0, entries: [{ binding: 0, resource: { buffer: this.lightsUniforms } }] });
    this.lightsPipeline = device.createRenderPipeline({
      label: 'lights2d',
      layout: device.createPipelineLayout({ bindGroupLayouts: [spriteLayout0] }),
      vertex: {
        module: finishModule,
        entryPoint: 'lightVs',
        buffers: [
          {
            arrayStride: LIGHT_VERTEX_STRIDE,
            attributes: [
              { shaderLocation: 0, offset: 0, format: 'float32x2' },
              { shaderLocation: 1, offset: 8, format: 'float32x2' },
              { shaderLocation: 2, offset: 16, format: 'float32x3' },
            ],
          },
        ],
      },
      fragment: {
        module: finishModule,
        entryPoint: 'lightFs',
        targets: [{ format: COLOR_FORMAT, blend: { color: { srcFactor: 'one', dstFactor: 'one' }, alpha: { srcFactor: 'one', dstFactor: 'one' } } }],
      },
      primitive: { topology: 'triangle-list' },
    });
    this.rects = new GrowableBuffer(device, GPUBufferUsage.VERTEX, 'sprite-rects');
    this.loose = new GrowableBuffer(device, GPUBufferUsage.VERTEX, 'billboards-and-lights');
    // A shader that asks for shadows must be given a picture of them, also when there are none.
    this.noShadow = device.createTexture({ size: [1, 1], format: DEPTH_FORMAT, usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT });

    this.spriteUniforms = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.spriteUniformGroup = device.createBindGroup({ layout: spriteLayout0, entries: [{ binding: 0, resource: { buffer: this.spriteUniforms } }] });
    this.spriteTexLayout = spriteLayout1;
    this.drawUniforms = new GrowableBuffer(device, GPUBufferUsage.UNIFORM, 'draw-uniforms');
    this.bones = new GrowableBuffer(device, GPUBufferUsage.STORAGE, 'bones');
    this.compositeUniforms = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.spriteVertices = new GrowableBuffer(device, GPUBufferUsage.VERTEX, 'sprite-vertices');
    this.spriteIndices = new GrowableBuffer(device, GPUBufferUsage.INDEX, 'sprite-indices');

    const whiteTex = device.createTexture({ size: [1, 1], format: COLOR_FORMAT, usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
    device.queue.writeTexture({ texture: whiteTex }, new Uint8Array([255, 255, 255, 255]), { bytesPerRow: 4 }, [1, 1]);
    this.white = { texture: whiteTex, repeat: false, sceneGroups: new Map(), boardGroups: [] };
    // It is made of zeros.
    this.black = device.createTexture({ size: [1, 1], format: COLOR_FORMAT, usage: GPUTextureUsage.TEXTURE_BINDING });
    this.frameUniforms = [0, 1, 2, 3].map(() => device.createBuffer({ size: FRAME_UNIFORM_SIZE, usage: uniform }));
    this.frameGroup = this.frameWith(this.noShadow);
  }

  private spriteTexLayout: GPUBindGroupLayout;
  private boardTexLayout: GPUBindGroupLayout;
  private meshTexLayout: GPUBindGroupLayout;
  private drawLayout: GPUBindGroupLayout;

  /** The numbers of a 3D pass, the picture that the sun has taken, and those that a wet ground shows. */
  private frameWith(shadows: GPUTexture, numbers = 0, here?: Target, beyond?: Target, far = this.noShadow): GPUBindGroup {
    return this.device.createBindGroup({
      layout: this.frameLayout,
      entries: [
        { binding: 0, resource: { buffer: this.frameUniforms[numbers]! } },
        { binding: 1, resource: shadows.createView() },
        { binding: 2, resource: this.shadowSampler },
        { binding: 3, resource: here?.view ?? this.black.createView() },
        { binding: 4, resource: beyond?.view ?? this.black.createView() },
        { binding: 5, resource: this.linearClamp },
        { binding: 6, resource: far.createView() },
      ],
    });
  }

  createTexture(handle: number, image: ImageData8, repeat: boolean, small: boolean): void {
    const levels = small ? [image, ...smallerOnes(image)] : [image];
    const texture = this.device.createTexture({
      size: [image.width, image.height],
      mipLevelCount: levels.length,
      format: COLOR_FORMAT,
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
    });
    levels.forEach((one, mipLevel) => {
      this.device.queue.writeTexture({ texture, mipLevel }, one.data, { bytesPerRow: one.width * 4 }, [one.width, one.height]);
    });
    this.textures.set(handle, { texture, repeat, sceneGroups: new Map(), boardGroups: [] });
  }

  destroyTexture(handle: number): void {
    this.textures.get(handle)?.texture.destroy();
    this.textures.delete(handle);
  }

  createMesh(handle: number, mesh: MeshData): void {
    const vertices = this.device.createBuffer({ size: mesh.vertices.byteLength, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
    this.device.queue.writeBuffer(vertices, 0, mesh.vertices);
    const isU16 = mesh.indices instanceof Uint16Array;
    const indexBytes = Math.ceil(mesh.indices.byteLength / 4) * 4;
    const indices = this.device.createBuffer({ size: indexBytes, usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST });
    const padded = new Uint8Array(indexBytes);
    padded.set(new Uint8Array(mesh.indices.buffer, mesh.indices.byteOffset, mesh.indices.byteLength));
    this.device.queue.writeBuffer(indices, 0, padded);
    let skin: GPUBuffer | undefined;
    if (mesh.skin) {
      skin = this.device.createBuffer({ size: mesh.skin.bends.byteLength, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
      this.device.queue.writeBuffer(skin, 0, mesh.skin.bends);
    }
    this.meshes.set(handle, { vertices, indices, skin, indexFormat: isU16 ? 'uint16' : 'uint32', indexCount: mesh.indices.length });
  }

  destroyMesh(handle: number): void {
    const m = this.meshes.get(handle);
    m?.vertices.destroy();
    m?.indices.destroy();
    m?.skin?.destroy();
    this.meshes.delete(handle);
  }

  /**
   * Targets are cached by what they are for and their size. Those that this frame has not used go when there are more than
   * `MAX_CACHED_TARGETS`, the one that was used longest ago first.
   */
  private target(role: Role, w: number, h: number): Target {
    const key = `${role}${w}x${h}`;
    let t = this.targets.get(key);
    if (t) {
      this.targets.delete(key);
      this.targets.set(key, t);
      t.used = this.frame;
      return t;
    }
    const { device } = this;
    const sampleCount = role === 'many' ? SAMPLES : 1;
    const { RENDER_ATTACHMENT, TEXTURE_BINDING } = GPUTextureUsage;
    const usage = role === 'many' ? RENDER_ATTACHMENT : RENDER_ATTACHMENT | TEXTURE_BINDING;
    const color = device.createTexture({ size: [w, h], format: COLOR_FORMAT, sampleCount, usage });
    const deep = role === 'many' || role === 'scene' || role === 'mirror' || role === 'beyond';
    const depth = deep ? device.createTexture({ size: [w, h], format: DEPTH_FORMAT, sampleCount, usage: RENDER_ATTACHMENT }) : undefined;
    const view = color.createView();
    const composite = (sampler: GPUSampler) =>
      device.createBindGroup({
        layout: this.compositeLayout,
        entries: [
          { binding: 0, resource: { buffer: this.compositeUniforms } },
          { binding: 1, resource: view },
          { binding: 2, resource: sampler },
        ],
      });
    const finish = () =>
      device.createBindGroup({
        layout: this.sourceLayout,
        entries: [
          { binding: 0, resource: view },
          { binding: 1, resource: this.linearClamp },
        ],
      });
    const groups = role === 'many' ? undefined : { composite: [composite(this.nearestClamp), composite(this.linearClamp)], finish: finish() };
    t = { view, color, depth, groups, used: this.frame };
    this.targets.set(key, t);
    for (const [oldKey, old] of this.targets) {
      if (this.targets.size <= MAX_CACHED_TARGETS) break;
      if (old.used === this.frame) continue;
      old.color.destroy();
      old.depth?.destroy();
      this.targets.delete(oldKey);
    }
    return t;
  }

  /** Number of cached pass targets (for tests and diagnostics). */
  get cachedTargets(): number {
    return this.targets.size;
  }

  beginFrame(width: number, height: number, picture: Picture | undefined): void {
    if (!this.ctx) throw new Error('WebGPU backend has no canvas context');
    this.outW = width;
    this.outH = height;
    this.outputTexture = this.ctx.getCurrentTexture();
    this.outputCleared = false;
    this.picture = picture;
    this.side = 'picture';
    this.frame++;
    this.device.pushErrorScope('validation');
  }

  /** Lays a target on the picture of the frame, or on the canvas when the frame has none. */
  private composite(encoder: GPUCommandEncoder, target: Target, rect: NdcRect, laid: Laid = 'over'): void {
    const { picture } = this;
    if (picture) {
      const to = this.target(this.side, picture.width, picture.height);
      const smooth = picture.smooth && target.color.height !== to.color.height;
      this.lay(encoder, target, to.view, this.compositePipelines.picture[laid], [-1, -1, 1, 1], smooth);
    } else this.lay(encoder, target, this.canvasView(), this.compositePipelines.canvas[laid], rect, false);
  }

  private canvasView(): GPUTextureView {
    if (!this.outputTexture) throw new Error('beginFrame was not called');
    return this.outputTexture.createView();
  }

  private lay(encoder: GPUCommandEncoder, from: Target, to: GPUTextureView, pipeline: GPURenderPipeline, rect: NdcRect, smooth: boolean): void {
    this.device.queue.writeBuffer(this.compositeUniforms, 0, new Float32Array(rect));
    const pass = encoder.beginRenderPass({
      colorAttachments: [{ view: to, loadOp: this.outputCleared ? 'load' : 'clear', clearValue: { r: 0, g: 0, b: 0, a: 1 }, storeOp: 'store' }],
    });
    this.outputCleared = true;
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, from.groups?.composite[smooth ? 1 : 0]);
    pass.draw(4);
    pass.end();
  }

  private clearValue(c: number | undefined): GPUColor {
    if (c === undefined) return { r: 0, g: 0, b: 0, a: 0 };
    const [r, g, b, a] = rgbaToFloats(c);
    // Targets hold premultiplied colour.
    return { r: r * a, g: g * a, b: b * a, a };
  }

  spritePass({ batch, width, height, filter, clear, textureFor, rect }: SpritePassInput): void {
    const { header } = batch;
    const target = this.target('pass', width, height);
    const q = this.device.queue;
    q.writeBuffer(this.spriteUniforms, 0, new Float32Array([header.virtualWidth, header.virtualHeight, filter === 'smooth' ? 1 : 0, 0]));
    const encoder = this.device.createCommandEncoder({ label: 'sprites' });
    const pass = encoder.beginRenderPass({
      colorAttachments: [{ view: target.view, loadOp: 'clear', clearValue: this.clearValue(clear), storeOp: 'store' }],
    });
    if (batch.indexCount > 0) {
      const vbytes = batch.vertexCount * SPRITE_VERTEX_STRIDE;
      const vb = this.spriteVertices.ensure(vbytes);
      const ib = this.spriteIndices.ensure(batch.indexCount * 4);
      q.writeBuffer(vb, 0, batch.vertices.buffer, 0, vbytes);
      q.writeBuffer(ib, 0, batch.indices.buffer, 0, batch.indexCount * 4);
      pass.setVertexBuffer(0, vb);
      pass.setIndexBuffer(ib, 'uint32');
      const pipelines = filter !== 'none' && batch.rects ? this.smoothPipelines : this.spritePipelines;
      if (filter !== 'none' && batch.rects) {
        const bytes = batch.vertexCount * SPRITE_RECT_STRIDE;
        const rb = this.rects.ensure(bytes);
        q.writeBuffer(rb, 0, batch.rects.buffer, 0, bytes);
        pass.setVertexBuffer(1, rb);
      }
      pass.setBindGroup(0, this.spriteUniformGroup);
      for (const b of batch.batches) {
        const tex = this.textures.get(textureFor(b.atlasId));
        if (!tex) continue;
        tex.spriteGroup ??= this.device.createBindGroup({
          layout: this.spriteTexLayout,
          entries: [
            { binding: 0, resource: tex.texture.createView() },
            { binding: 1, resource: this.nearestClamp },
          ],
        });
        pass.setPipeline(pipelines[b.blend] ?? pipelines[0]!);
        pass.setBindGroup(1, tex.spriteGroup);
        pass.drawIndexed(b.indexCount, 1, b.firstIndex);
      }
    }
    pass.end();
    this.composite(encoder, target, rect);
    q.submit([encoder.finish()]);
  }

  scenePass(input: ScenePassInput): void {
    const target = this.target('scene', input.width, input.height);
    const many = input.antialias ? this.target('many', input.width, input.height) : undefined;
    const samples = many ? SAMPLES : 1;
    let pipelines = this.scenePipelines.get(samples);
    if (!pipelines) {
      pipelines = this.makeScenePipelines(samples);
      this.scenePipelines.set(samples, pipelines);
    }
    const q = this.device.queue;
    q.writeBuffer(this.frameUniforms[0]!, 0, input.frameUniforms);
    const drawBytes = Math.max(DRAW_UNIFORM_STRIDE, input.draws.length * DRAW_UNIFORM_STRIDE);
    const db = this.drawUniforms.ensure(drawBytes);
    const boneBytes = input.boneCount * BONE_FLOATS * 4;
    const bones = this.bones.ensure(boneBytes);
    if (boneBytes > 0) q.writeBuffer(bones, 0, input.bones.buffer, input.bones.byteOffset, boneBytes);
    if (this.drawGroupBuffers[0] !== db || this.drawGroupBuffers[1] !== bones) {
      this.drawGroup = this.device.createBindGroup({
        layout: this.drawLayout,
        entries: [
          { binding: 0, resource: { buffer: db, size: DRAW_UNIFORM_SIZE } },
          { binding: 1, resource: { buffer: bones } },
        ],
      });
      this.drawGroupBuffers = [db, bones];
    }
    const bends = input.draws.some((d) => d.bent);
    if (bends && !this.bentPipelines.has(samples)) this.bentPipelines.set(samples, this.makeBentPipelines(samples));
    if (bends && input.mirrored && !this.bentPipelines.has(1)) this.bentPipelines.set(1, this.makeBentPipelines(1));
    const [bentClosed, bentTwoSided] = this.bentPipelines.get(samples) ?? [];
    if (input.draws.length > 0) q.writeBuffer(db, 0, input.drawUniforms.buffer, input.drawUniforms.byteOffset, input.draws.length * DRAW_UNIFORM_STRIDE);
    const encoder = this.device.createCommandEncoder({ label: 'scene3d' });
    let frameGroup = this.frameGroup;
    const drawDepth = (to: GPUTexture, numbers: GPUBindGroup, part: 'sun' | 'far'): void => {
      const pass = encoder.beginRenderPass({
        colorAttachments: [],
        depthStencilAttachment: { view: to.createView(), depthLoadOp: 'clear', depthClearValue: 1, depthStoreOp: 'store' },
      });
      pass.setBindGroup(0, numbers);
      if (bends) this.bentShadow ??= this.makeShadowPipeline(true);
      this.drawMeshes(pass, input, (d) => (d.bent && this.bentShadow ? this.bentShadow : this.shadowPipeline), part);
      pass.end();
    };
    if (input.shadowSize > 0) {
      const map = this.shadows(input.shadowSize);
      drawDepth(map.texture, this.frameGroup, 'sun');
      frameGroup = map.group;
    }
    const shadow = input.shadowSize > 0 ? this.shadows(input.shadowSize).texture : this.noShadow;
    let far = this.noShadow;
    if (input.far) {
      if (this.farMap?.width !== input.width || this.farMap.height !== input.height) {
        this.farMap?.destroy();
        this.farMap = this.device.createTexture({ size: [input.width, input.height], format: DEPTH_FORMAT, usage: this.noShadow.usage });
      }
      far = this.farMap;
      q.writeBuffer(this.frameUniforms[3]!, 0, input.far);
      drawDepth(far, this.frameWith(this.noShadow, 3), 'far');
      frameGroup = this.frameWith(shadow, 0, undefined, undefined, far);
    }
    const clearValue = this.clearValue(input.clear);
    if (input.mirrored) {
      const { width, height, here, beyond } = input.mirrored;
      const [, twoSides, ...onSide] = this.scenePipelines.get(1)!;
      const [, bentTwoSides] = this.bentPipelines.get(1) ?? [];
      const mirrored = (role: 'mirror' | 'beyond', which: number, numbers: Float32Array<ArrayBuffer>): Target => {
        const to = this.target(role, width, height);
        q.writeBuffer(this.frameUniforms[which]!, 0, numbers);
        const upsideDown = encoder.beginRenderPass({
          colorAttachments: [{ view: to.view, loadOp: 'clear', clearValue, storeOp: 'store' }],
          depthStencilAttachment: { view: to.depth!.createView(), depthLoadOp: 'clear', depthClearValue: 1, depthStoreOp: 'discard' },
        });
        upsideDown.setBindGroup(0, this.frameWith(shadow, which));
        // Both sides: seen from below, the far side of a thing closes the gap where it stands on the ground.
        const both = (d: ScenePassDraw): GPURenderPipeline => (d.bent && bentTwoSides) || twoSides!;
        this.drawMeshes(upsideDown, input, both, role);
        if (input.billboards && role === 'mirror') this.drawBillboards(upsideDown, input.billboards, input, onSide);
        upsideDown.end();
        return to;
      };
      frameGroup = this.frameWith(shadow, 0, mirrored('mirror', 1, here), beyond && mirrored('beyond', 2, beyond), far);
    }
    const pass = encoder.beginRenderPass({
      colorAttachments: [
        many
          ? { view: many.view, resolveTarget: target.view, loadOp: 'clear', clearValue, storeOp: 'discard' }
          : { view: target.view, loadOp: 'clear', clearValue, storeOp: 'store' },
      ],
      depthStencilAttachment: { view: (many ?? target).depth!.createView(), depthLoadOp: 'clear', depthClearValue: 1, depthStoreOp: 'discard' },
    });
    pass.setBindGroup(0, frameGroup);
    const [closed, twoSided, ...boards] = pipelines as [GPURenderPipeline, GPURenderPipeline, ...GPURenderPipeline[]];
    const pipelineFor = (d: ScenePassDraw): GPURenderPipeline => {
      if (d.bent && bentClosed && bentTwoSided) return d.doubleSided ? bentTwoSided : bentClosed;
      return d.doubleSided ? twoSided : closed;
    };
    this.drawMeshes(pass, input, pipelineFor, 'here');
    if (input.billboards) this.drawBillboards(pass, input.billboards, input, boards);
    pass.end();
    this.composite(encoder, target, input.rect);
    q.submit([encoder.finish()]);
  }

  private shadows(size: number): { texture: GPUTexture; group: GPUBindGroup } {
    if (this.shadowMap?.texture.width === size) return this.shadowMap;
    this.shadowMap?.texture.destroy();
    const texture = this.device.createTexture({
      size: [size, size],
      format: DEPTH_FORMAT,
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
    });
    this.shadowMap = { texture, group: this.frameWith(texture) };
    return this.shadowMap;
  }

  private drawMeshes(pass: GPURenderPassEncoder, input: ScenePassInput, pipelineFor: (d: ScenePassDraw) => GPURenderPipeline, part: Part3D): void {
    input.draws.forEach((d, i) => {
      const mesh = this.meshes.get(d.meshHandle);
      if (!mesh || !drawnIn(part, d)) return;
      const tex = (d.textureHandle && this.textures.get(d.textureHandle)) || this.white;
      const filtered = input.smooth && tex !== this.white;
      const shines = d.glowHandle ? this.textures.get(d.glowHandle) : undefined;
      const which = (shines ? d.glowHandle * 2 : 0) + (filtered ? 1 : 0);
      let group = tex.sceneGroups.get(which);
      if (!group) {
        group = this.device.createBindGroup({
          layout: this.meshTexLayout,
          entries: [
            { binding: 0, resource: tex.texture.createView() },
            {
              binding: 1,
              resource: filtered ? (tex.repeat ? this.filteredRepeat : this.filteredClamp) : tex.repeat ? this.nearestRepeat : this.nearestClamp,
            },
            { binding: 2, resource: (shines?.texture ?? this.black).createView() },
          ],
        });
        tex.sceneGroups.set(which, group);
      }
      pass.setPipeline(pipelineFor(d));
      pass.setBindGroup(1, group);
      pass.setBindGroup(2, this.drawGroup!, [i * DRAW_UNIFORM_STRIDE]);
      pass.setVertexBuffer(0, mesh.vertices);
      if (d.bent && mesh.skin) pass.setVertexBuffer(1, mesh.skin);
      pass.setIndexBuffer(mesh.indices, mesh.indexFormat);
      pass.drawIndexed(mesh.indexCount);
    });
  }

  private drawBillboards(pass: GPURenderPassEncoder, boards: BillboardBatch, input: ScenePassInput, pipelines: readonly GPURenderPipeline[]): void {
    const bytes = boards.vertexCount * BILLBOARD_VERTEX_STRIDE;
    const vb = this.loose.ensure(bytes);
    this.device.queue.writeBuffer(vb, 0, boards.vertices.buffer, 0, bytes);
    pass.setVertexBuffer(0, vb);
    const which = input.smooth ? 1 : 0;
    for (const b of boards.batches) {
      const tex = b.atlasId === 0 ? this.white : this.textures.get(input.textureFor(b.atlasId));
      if (!tex) continue;
      tex.boardGroups[which] ??= this.device.createBindGroup({
        layout: this.boardTexLayout,
        entries: [
          { binding: 0, resource: tex.texture.createView() },
          { binding: 1, resource: which ? this.linearClamp : this.nearestClamp },
        ],
      });
      pass.setPipeline(pipelines[b.blend] ?? pipelines[0]!);
      pass.setBindGroup(1, tex.boardGroups[which]);
      pass.draw(b.indexCount, 1, b.firstIndex);
    }
  }

  lightsPass(input: LightsPassInput): void {
    const target = this.target('pass', input.width, input.height);
    const q = this.device.queue;
    q.writeBuffer(this.lightsUniforms, 0, new Float32Array([input.virtualWidth, input.virtualHeight, 0, 0]));
    const encoder = this.device.createCommandEncoder({ label: 'lights2d' });
    const pass = encoder.beginRenderPass({
      colorAttachments: [{ view: target.view, loadOp: 'clear', clearValue: this.clearValue((input.ambient | 0xff000000) >>> 0), storeOp: 'store' }],
    });
    if (input.vertexCount > 0) {
      // Not the buffer of the billboards, which are drawn in the same frame.
      const bytes = input.vertexCount * LIGHT_VERTEX_STRIDE;
      const vb = this.spriteVertices.ensure(bytes);
      q.writeBuffer(vb, 0, input.vertices.buffer, 0, bytes);
      pass.setPipeline(this.lightsPipeline);
      pass.setBindGroup(0, this.lightsGroup);
      pass.setVertexBuffer(0, vb);
      pass.draw(input.vertexCount);
    }
    pass.end();
    this.composite(encoder, target, input.rect, 'light');
    q.submit([encoder.finish()]);
  }

  finishPass({ uniforms, glow }: FinishPassInput): void {
    const { picture, device } = this;
    if (!picture) throw new Error('a finish needs a picture');
    const q = device.queue;
    const encoder = device.createCommandEncoder({ label: 'finish' });
    const from = this.target(this.side, picture.width, picture.height);
    const step = (to: Target, pipeline: GPURenderPipeline, src: Target, group: GPUBindGroup): void => {
      const pass = encoder.beginRenderPass({
        colorAttachments: [{ view: to.view, loadOp: 'clear', clearValue: { r: 0, g: 0, b: 0, a: 1 }, storeOp: 'store' }],
      });
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, src.groups?.finish);
      pass.setBindGroup(1, group);
      pass.draw(4);
      pass.end();
    };
    if (!this.outputCleared) {
      const clearValue = { r: 0, g: 0, b: 0, a: 1 };
      encoder.beginRenderPass({ colorAttachments: [{ view: from.view, loadOp: 'clear', clearValue, storeOp: 'store' }] }).end();
      this.outputCleared = true;
    }
    let shining = from;
    if (glow) {
      const a = this.target('glow', glow.width, glow.height);
      const b = this.target('blur', glow.width, glow.height);
      const told = (i: number, x: number, y: number, z: number): GPUBindGroup => {
        const it = this.stepGroups[i]!;
        q.writeBuffer(it.buffer, 0, new Float32Array([x, y, z, 0]));
        return it.group;
      };
      step(a, this.brightPipeline, from, told(0, 1 / glow.width, 1 / glow.height, glow.threshold));
      step(b, this.blurPipeline, a, told(1, glow.stride / glow.width, 0, 0));
      step(a, this.blurPipeline, b, told(2, 0, glow.stride / glow.height, 0));
      shining = a;
    }
    this.side = this.side === 'picture' ? 'other' : 'picture';
    const to = this.target(this.side, picture.width, picture.height);
    q.writeBuffer(this.finishUniforms, 0, uniforms);
    const group = device.createBindGroup({
      layout: this.finishLayout,
      entries: [
        { binding: 0, resource: { buffer: this.finishUniforms } },
        { binding: 1, resource: shining.view },
      ],
    });
    step(to, this.finishPipeline, from, group);
    q.submit([encoder.finish()]);
  }

  async endFrame(capture: boolean): Promise<ImageData8 | undefined> {
    const out = this.outputTexture;
    if (!out) {
      await this.device.popErrorScope();
      return undefined;
    }
    const encoder = this.device.createCommandEncoder({ label: 'end-frame' });
    const { picture } = this;
    if (picture && this.outputCleared) {
      const from = this.target(this.side, picture.width, picture.height);
      this.outputCleared = false;
      this.lay(encoder, from, this.canvasView(), this.compositePipelines.canvas.over, picture.rect, picture.smooth);
    }
    if (!this.outputCleared) {
      encoder
        .beginRenderPass({ colorAttachments: [{ view: out.createView(), loadOp: 'clear', clearValue: { r: 0, g: 0, b: 0, a: 1 }, storeOp: 'store' }] })
        .end();
    }
    let readback: GPUBuffer | undefined;
    const w = this.outW;
    const h = this.outH;
    const bytesPerRow = Math.ceil((w * 4) / 256) * 256;
    if (capture) {
      readback = this.device.createBuffer({ size: bytesPerRow * h, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
      encoder.copyTextureToBuffer({ texture: out }, { buffer: readback, bytesPerRow }, [w, h]);
    }
    this.device.queue.submit([encoder.finish()]);
    this.outputTexture = undefined;
    const error = await this.device.popErrorScope();
    if (error) {
      readback?.destroy();
      throw new Error(`WebGPU validation error during the frame: ${error.message}`);
    }
    if (!readback) return undefined;
    await readback.mapAsync(GPUMapMode.READ);
    const src = new Uint8Array(readback.getMappedRange());
    const data = new Uint8Array(w * h * 4);
    const bgra = this.format === 'bgra8unorm';
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const s = y * bytesPerRow + x * 4;
        const d = (y * w + x) * 4;
        data[d] = src[s + (bgra ? 2 : 0)]!;
        data[d + 1] = src[s + 1]!;
        data[d + 2] = src[s + (bgra ? 0 : 2)]!;
        data[d + 3] = 255;
      }
    }
    readback.unmap();
    readback.destroy();
    return { width: w, height: h, data };
  }

  async isLost(): Promise<boolean> {
    // The device tells of its loss in a promise of its own, which may be a little later than the call that failed because of it.
    if (!this.lostReason) await new Promise((later) => setTimeout(later, LATE_NEWS_MS));
    return this.lostReason !== undefined;
  }

  destroy(): void {
    this.destroyed = true;
    this.device.destroy();
  }
}
