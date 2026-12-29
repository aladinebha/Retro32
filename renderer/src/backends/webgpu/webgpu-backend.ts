/// <reference types="@webgpu/types" />
import { SPRITE_RECT_STRIDE, SPRITE_VERTEX_STRIDE } from '../../renderer-2d/sprite-batch.ts';
import { BILLBOARD_VERTEX_STRIDE, type BillboardBatch } from '../../renderer-3d/billboard-batch.ts';
import type { Kind, Run } from '../../renderer-3d/runs.ts';
import { BONE_FLOATS, DRAW_UNIFORM_STRIDE, FRAME_UNIFORM_SIZE } from '../../renderer-3d/uniforms.ts';
import compositeSrc from '../../shaders/wgsl/composite.wgsl';
import finishSrc from '../../shaders/wgsl/finish.wgsl';
import scene3dSrc from '../../shaders/wgsl/scene3d.wgsl';
import spriteSrc from '../../shaders/wgsl/sprite.wgsl';
import {
  type Backend,
  type BackendEvents,
  FINISH_UNIFORM_SIZE,
  type FinishPassInput,
  type Laid,
  LIGHT_VERTEX_STRIDE,
  type LightsPassInput,
  type NdcRect,
  type Picture,
  rgbaToFloats,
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

/**
 * What a pipeline for meshes does: the picture that the sun takes; what is nearest in each pixel; the colours of that; a picture upside down, which
 * finds out for itself what is nearest; and what is seen through.
 */
type Job = 'sun' | 'first' | 'colour' | 'mirrored' | 'glass' | 'light';

interface MeshJob {
  job: Job;
  /** In a pixel. */
  samples: number;
  bent: boolean;
  /** Both sides of its triangles are seen. */
  twoSides?: boolean;
  /** For `sun`, `first` and `colour`: whether something of it is cut out. */
  holes?: boolean;
  /** For `first`: the pass goes on with the colours. */
  inside?: boolean;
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

const invalid = (wrong: string): Error => new Error(`WebGPU validation error during the frame: ${wrong}`);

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
  /** What was wrong with a picture that nobody has been told of yet. */
  private wrong: string | undefined;
  /** For meshes, by what they do (see `pipeline`), and those that are being made for later. */
  private meshPipelines = new Map<string, GPURenderPipeline>();
  private describeMesh: (it: MeshJob) => GPURenderPipelineDescriptor;
  private warmed = new Set<string>();
  /** For billboards, by the samples in a pixel: laid over what is there, and added to it. */
  private boardPipelines = new Map<number, GPURenderPipeline[]>();
  private makeBoardPipelines: (samples: number) => GPURenderPipeline[];
  private bones: GrowableBuffer;
  private lightsPipeline: GPURenderPipeline;
  private brightPipeline: GPURenderPipeline;
  private blurPipeline: GPURenderPipeline;
  private finishPipeline: GPURenderPipeline;
  /** On a picture or on the canvas, and how it is laid there. */
  private compositePipelines = new Map<string, GPURenderPipeline>();
  private makeComposite: (on: 'picture' | 'canvas', laid: Laid) => GPURenderPipeline;
  private linearClamp: GPUSampler;
  private linearRepeat: GPUSampler;
  private filteredClamp: GPUSampler;
  private filteredRepeat: GPUSampler;
  private shadowSampler: GPUSampler;
  private shadowMap: GPUTexture | undefined;
  /** A picture of how far away nothing is, for shaders that have to be given one: with one sample in a pixel, and with several. */
  private noShadow: GPUTexture;
  private noDepth: GPUTexture;
  private compositeLayout: GPUBindGroupLayout;
  private sourceLayout: GPUBindGroupLayout;
  /** With one sample in a pixel, and with several: a shader reads how far away everything is from another kind of texture then. */
  private frameLayouts: { one: GPUBindGroupLayout; many: GPUBindGroupLayout };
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
  /** Those of the scene, and those of its two mirrored pictures. */
  private frameUniforms: GPUBuffer[];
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
    this.linearRepeat = device.createSampler({ magFilter: 'linear', minFilter: 'linear', addressModeU: 'repeat', addressModeV: 'repeat' });
    const filtered = { magFilter: 'linear', minFilter: 'linear', mipmapFilter: 'linear', maxAnisotropy: ASLANT_SAMPLES } as const;
    this.filteredClamp = device.createSampler({ ...filtered, addressModeU: 'clamp-to-edge', addressModeV: 'clamp-to-edge' });
    this.filteredRepeat = device.createSampler({ ...filtered, addressModeU: 'repeat', addressModeV: 'repeat' });
    this.shadowSampler = device.createSampler({ magFilter: 'linear', minFilter: 'linear', compare: 'less-equal' });

    const spriteModule = device.createShaderModule({ code: spriteSrc, label: 'sprite.wgsl' });
    const sceneModule = device.createShaderModule({ code: scene3dSrc, label: 'scene3d.wgsl' });
    const manyModule = device.createShaderModule({
      code: scene3dSrc.replace('farTex: texture_depth_2d', 'farTex: texture_depth_multisampled_2d'),
      label: 'scene3d-many.wgsl',
    });
    const compositeModule = device.createShaderModule({ code: compositeSrc, label: 'composite.wgsl' });
    const finishModule = device.createShaderModule({ code: finishSrc, label: 'finish.wgsl' });
    this.modules = [spriteModule, sceneModule, manyModule, compositeModule, finishModule];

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

    const frameLayout = (multisampled: boolean) =>
      device.createBindGroupLayout({
        entries: [
          { binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } },
          { binding: 1, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'depth' } },
          { binding: 2, visibility: GPUShaderStage.FRAGMENT, sampler: { type: 'comparison' } },
          { binding: 3, visibility: GPUShaderStage.FRAGMENT, texture: {} },
          { binding: 4, visibility: GPUShaderStage.FRAGMENT, texture: {} },
          { binding: 5, visibility: GPUShaderStage.FRAGMENT, sampler: {} },
          { binding: 6, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'depth', multisampled } },
        ],
      });
    this.frameLayouts = { one: frameLayout(false), many: frameLayout(true) };
    const drawLayout = device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: GPUShaderStage.VERTEX, buffer: { type: 'read-only-storage' } },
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
        { binding: 3, visibility: GPUShaderStage.FRAGMENT, texture: {} },
        { binding: 4, visibility: GPUShaderStage.FRAGMENT, sampler: {} },
      ],
    });
    this.drawLayout = drawLayout;
    const { one, many } = this.frameLayouts;
    const inScene = (...more: GPUBindGroupLayout[]) => [one, many].map((frame) => device.createPipelineLayout({ bindGroupLayouts: [frame, ...more] }));
    const [meshLayout, boardLayout] = [inScene(this.meshTexLayout, drawLayout), inScene(texLayout)];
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
    this.describeMesh = ({ job, samples, bent, twoSides = false, holes = false, inside = false }) => {
      const module = samples > 1 ? manyModule : sceneModule;
      const depthOnly = job === 'sun' || job === 'first';
      const corner = job === 'sun' ? (bent ? 'bentSeen' : 'seen') : job === 'first' ? (bent ? 'bentFirst' : 'first') : bent ? 'bentVs' : 'vs';
      let fragment: GPUFragmentState | undefined;
      if (depthOnly) {
        const entryPoint = !holes ? 'nothing' : job === 'sun' ? 'cut' : 'cutFirst';
        if (holes || inside) fragment = { module, entryPoint, targets: inside ? [{ format: COLOR_FORMAT, writeMask: 0 }] : [] };
      } else if (job === 'glass' || job === 'light') {
        fragment = { module, entryPoint: 'throughFs', targets: [{ format: COLOR_FORMAT, blend: job === 'glass' ? alpha : additive }] };
      } else fragment = { module, entryPoint: job === 'mirrored' ? 'mirroredFs' : holes ? 'cutFs' : 'fs', targets: [{ format: COLOR_FORMAT }] };
      const finds = depthOnly || job === 'mirrored';
      return {
        label: `scene3d-${job}-${samples}${bent ? '-bent' : ''}`,
        layout: meshLayout[samples > 1 ? 1 : 0]!,
        vertex: { module, entryPoint: corner, buffers: bent ? bentBuffers : meshBuffers },
        ...(fragment && { fragment }),
        primitive: { topology: 'triangle-list', cullMode: twoSides ? 'none' : 'back', frontFace: 'ccw' },
        depthStencil: { format: DEPTH_FORMAT, depthWriteEnabled: finds, depthCompare: finds ? 'less' : 'less-equal' },
        multisample: { count: samples },
      };
    };
    this.makeBoardPipelines = (samples) =>
      [alpha, additive].map((blend) => {
        const module = samples > 1 ? manyModule : sceneModule;
        return device.createRenderPipeline({
          label: `billboard-${samples}`,
          layout: boardLayout[samples > 1 ? 1 : 0]!,
          vertex: {
            module,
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
          fragment: { module, entryPoint: 'boardFs', targets: [{ format: COLOR_FORMAT, blend }] },
          primitive: { topology: 'triangle-list' },
          depthStencil: { format: DEPTH_FORMAT, depthWriteEnabled: false, depthCompare: 'less' },
          multisample: { count: samples },
        });
      });
    // Made now, so that a browser that cannot is noticed while there still is another way to draw.
    this.boards(1);
    this.pipeline({ job: 'colour', samples: 1, bent: false });
    this.pipeline({ job: 'sun', samples: 1, bent: false, twoSides: true });

    this.compositeLayout = device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: GPUShaderStage.VERTEX, buffer: { type: 'uniform' } },
        { binding: 1, visibility: GPUShaderStage.FRAGMENT, texture: {} },
        { binding: 2, visibility: GPUShaderStage.FRAGMENT, sampler: {} },
      ],
    });
    const compositeLayout = device.createPipelineLayout({ bindGroupLayouts: [this.compositeLayout] });
    const over: GPUBlendComponent = { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' };
    const light: GPUBlendState = { color: { srcFactor: 'dst', dstFactor: 'zero' }, alpha: { srcFactor: 'zero', dstFactor: 'one' } };
    this.makeComposite = (on, laid) =>
      device.createRenderPipeline({
        label: `composite-${laid}`,
        layout: compositeLayout,
        vertex: { module: compositeModule, entryPoint: 'vs' },
        fragment: {
          module: compositeModule,
          entryPoint: laid === 'evened' || laid === 'enlarged' ? laid : 'fs',
          targets: [
            {
              format: on === 'picture' ? COLOR_FORMAT : format,
              // What is enlarged is a whole picture, and nothing is under it.
              ...(laid === 'enlarged' ? {} : { blend: laid === 'light' ? light : { color: over, alpha: over } }),
            },
          ],
        },
        primitive: { topology: 'triangle-strip' },
      });
    // Those that every game needs are ready before the first picture.
    for (const on of ['picture', 'canvas'] as const) for (const laid of ['over', 'light'] as const) this.compositePipeline(on, laid);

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
    const none = { size: [1, 1], format: DEPTH_FORMAT, usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT };
    this.noShadow = device.createTexture(none);
    this.noDepth = device.createTexture({ ...none, sampleCount: SAMPLES });

    this.spriteUniforms = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.spriteUniformGroup = device.createBindGroup({ layout: spriteLayout0, entries: [{ binding: 0, resource: { buffer: this.spriteUniforms } }] });
    this.spriteTexLayout = spriteLayout1;
    this.drawUniforms = new GrowableBuffer(device, GPUBufferUsage.STORAGE, 'draw-uniforms');
    this.bones = new GrowableBuffer(device, GPUBufferUsage.STORAGE, 'bones');
    this.compositeUniforms = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.spriteVertices = new GrowableBuffer(device, GPUBufferUsage.VERTEX, 'sprite-vertices');
    this.spriteIndices = new GrowableBuffer(device, GPUBufferUsage.INDEX, 'sprite-indices');

    const whiteTex = device.createTexture({ size: [1, 1], format: COLOR_FORMAT, usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
    device.queue.writeTexture({ texture: whiteTex }, new Uint8Array([255, 255, 255, 255]), { bytesPerRow: 4 }, [1, 1]);
    this.white = { texture: whiteTex, repeat: false, sceneGroups: new Map(), boardGroups: [] };
    // It is made of zeros.
    this.black = device.createTexture({ size: [1, 1], format: COLOR_FORMAT, usage: GPUTextureUsage.TEXTURE_BINDING });
    this.frameUniforms = [0, 1, 2].map(() => device.createBuffer({ size: FRAME_UNIFORM_SIZE, usage: uniform }));
  }

  private spriteTexLayout: GPUBindGroupLayout;
  private boardTexLayout: GPUBindGroupLayout;
  private meshTexLayout: GPUBindGroupLayout;
  private drawLayout: GPUBindGroupLayout;

  /**
   * The numbers of a 3D pass, the picture that the sun has taken, those that a wet ground shows, and how far away everything is. `samples` are those of a
   * pixel in the pass, also where nobody asks how far away anything is.
   */
  private frameWith(
    samples: number,
    more: { numbers?: number; shadows?: GPUTexture; here?: Target; beyond?: Target | undefined; far?: GPUTexture } = {},
  ): GPUBindGroup {
    const far = more.far ?? (samples > 1 ? this.noDepth : this.noShadow);
    return this.device.createBindGroup({
      layout: this.frameLayouts[samples > 1 ? 'many' : 'one'],
      entries: [
        { binding: 0, resource: { buffer: this.frameUniforms[more.numbers ?? 0]! } },
        { binding: 1, resource: (more.shadows ?? this.noShadow).createView() },
        { binding: 2, resource: this.shadowSampler },
        { binding: 3, resource: more.here?.view ?? this.black.createView() },
        { binding: 4, resource: more.beyond?.view ?? this.black.createView() },
        { binding: 5, resource: this.linearClamp },
        { binding: 6, resource: far.createView() },
      ],
    });
  }

  private static nameOf(it: MeshJob): string {
    return `${it.job}${it.samples}${it.bent ? 'b' : ''}${it.twoSides ? '2' : ''}${it.holes ? 'h' : ''}${it.inside ? 'i' : ''}`;
  }

  private pipeline(it: MeshJob): GPURenderPipeline {
    const name = WebGpuBackend.nameOf(it);
    let made = this.meshPipelines.get(name);
    if (!made) {
      made = this.device.createRenderPipeline(this.describeMesh(it));
      this.meshPipelines.set(name, made);
    }
    return made;
  }

  private boards(samples: number): GPURenderPipeline[] {
    let made = this.boardPipelines.get(samples);
    if (!made) {
      made = this.makeBoardPipelines(samples);
      this.boardPipelines.set(samples, made);
    }
    return made;
  }

  /**
   * Has the pipelines ready that such a scene may need later: a thing that is seen through, or bends, comes in the middle of a game, and it must not wait
   * for its shader then. They are made beside the game, one after the other; one that is needed earlier is made at once.
   */
  private async warm(samples: number, inside: boolean): Promise<void> {
    if (this.warmed.has(`${samples}${inside}`)) return;
    this.warmed.add(`${samples}${inside}`);
    const both = [false, true];
    const wanted: MeshJob[] = both.flatMap((bent) => [
      ...both.flatMap((twoSides) => (['glass', 'light'] as const).map((job) => ({ job, samples, bent, twoSides }))),
      ...both.flatMap((holes) => [
        ...both.flatMap((twoSides) => [
          { job: 'first' as const, samples, bent, twoSides, holes, inside },
          { job: 'colour' as const, samples, bent, twoSides, holes },
        ]),
        { job: 'sun' as const, samples: 1, bent, twoSides: true, holes },
      ]),
    ]);
    for (const it of wanted) {
      const name = WebGpuBackend.nameOf(it);
      if (this.meshPipelines.has(name)) continue;
      // Whoever needs one that cannot be made tries again, and that error is told.
      const made = await this.device.createRenderPipelineAsync(this.describeMesh(it)).catch(() => undefined);
      if (this.destroyed || this.lostReason) return;
      if (made && !this.meshPipelines.has(name)) this.meshPipelines.set(name, made);
    }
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
    const read = role === 'many' || role === 'scene' ? TEXTURE_BINDING : 0;
    const color = device.createTexture({ size: [w, h], format: COLOR_FORMAT, sampleCount, usage });
    const deep = role === 'many' || role === 'scene' || role === 'mirror' || role === 'beyond';
    const depth = deep ? device.createTexture({ size: [w, h], format: DEPTH_FORMAT, sampleCount, usage: RENDER_ATTACHMENT | read }) : undefined;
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

  private compositePipeline(on: 'picture' | 'canvas', laid: Laid): GPURenderPipeline {
    const name = `${on}-${laid}`;
    let made = this.compositePipelines.get(name);
    if (!made) {
      made = this.makeComposite(on, laid);
      this.compositePipelines.set(name, made);
    }
    return made;
  }

  /** Lays a target on the picture of the frame, or on the canvas when the frame has none. */
  private composite(encoder: GPUCommandEncoder, target: Target, rect: NdcRect, laid: Laid = 'over'): void {
    const { picture } = this;
    if (picture) {
      const to = this.target(this.side, picture.width, picture.height);
      const smooth = laid === 'evened' || (picture.smooth && target.color.height !== to.color.height);
      this.lay(encoder, target, to.view, this.compositePipeline('picture', laid), [-1, -1, 1, 1], smooth);
    } else this.lay(encoder, target, this.canvasView(), this.compositePipeline('canvas', laid), rect, laid === 'evened');
  }

  goOn(on: Picture | undefined): void {
    const picture = this.picture;
    const { side, outputCleared } = this;
    this.picture = on;
    this.side = 'picture';
    this.outputCleared = false;
    if (!picture || !outputCleared) return;
    const encoder = this.device.createCommandEncoder({ label: 'go-on' });
    const from = this.target(side, picture.width, picture.height);
    const to = on ? this.target('picture', on.width, on.height).view : this.canvasView();
    this.show(encoder, from, picture, to, on);
    this.device.queue.submit([encoder.finish()]);
  }

  /** Shows a picture on another one, or on the canvas. */
  private show(encoder: GPUCommandEncoder, from: Target, picture: Picture, to: GPUTextureView, on: Picture | undefined): void {
    const pipeline = this.compositePipeline(on ? 'picture' : 'canvas', picture.enlarged ? 'enlarged' : 'over');
    this.lay(encoder, from, to, pipeline, on ? [-1, -1, 1, 1] : picture.rect, picture.smooth);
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
    const q = this.device.queue;
    q.writeBuffer(this.frameUniforms[0]!, 0, input.frameUniforms);
    this.giveDraws(input);
    const encoder = this.device.createCommandEncoder({ label: 'scene3d' });
    let shadows = this.noShadow;
    if (input.shadowSize > 0) {
      shadows = this.shadows(input.shadowSize);
      this.drawDepth(encoder, shadows, input, 'sun', 1);
    }
    const clearValue = this.clearValue(input.clear);
    const seen: { here?: Target; beyond?: Target | undefined } = {};
    if (input.mirrored) {
      const { width, height, here, beyond } = input.mirrored;
      const mirrored = (role: 'mirror' | 'beyond', which: number, numbers: Float32Array<ArrayBuffer>): Target => {
        const to = this.target(role, width, height);
        q.writeBuffer(this.frameUniforms[which]!, 0, numbers);
        const upsideDown = encoder.beginRenderPass({
          colorAttachments: [{ view: to.view, loadOp: 'clear', clearValue, storeOp: 'store' }],
          depthStencilAttachment: { view: to.depth!.createView(), depthLoadOp: 'clear', depthClearValue: 1, depthStoreOp: 'discard' },
        });
        upsideDown.setBindGroup(0, this.frameWith(1, { numbers: which, shadows }));
        // Both sides: seen from below, the far side of a thing closes the gap where it stands on the ground.
        this.drawRuns(upsideDown, input, input.runs[role], ({ bent }) => ({ job: 'mirrored', samples: 1, bent, twoSides: true }));
        this.drawThrough(upsideDown, input, role, 1);
        if (input.billboards && role === 'mirror') this.drawBillboards(upsideDown, input.billboards, input, 1);
        upsideDown.end();
        return to;
      };
      seen.here = mirrored('mirror', 1, here);
      seen.beyond = beyond && mirrored('beyond', 2, beyond);
    }
    const depth = (many ?? target).depth!;
    // Where the colours need to know how far away everything is, that is a pass of its own; else a card that draws in tiles is quicker with one.
    const inside = !input.contact;
    if (!inside) this.drawDepth(encoder, depth, input, 'first', samples);
    const pass = encoder.beginRenderPass({
      colorAttachments: [
        many
          ? { view: many.view, resolveTarget: target.view, loadOp: 'clear', clearValue, storeOp: 'discard' }
          : { view: target.view, loadOp: 'clear', clearValue, storeOp: 'store' },
      ],
      depthStencilAttachment: inside
        ? { view: depth.createView(), depthLoadOp: 'clear', depthClearValue: 1, depthStoreOp: 'discard' }
        : { view: depth.createView(), depthReadOnly: true },
    });
    pass.setBindGroup(0, this.frameWith(samples, { shadows, ...seen, ...(!inside && { far: depth }) }));
    if (inside) this.drawFirst(pass, input, samples, true);
    this.drawRuns(pass, input, input.runs.here, ({ bent, doubleSided, holes }) => ({ job: 'colour', samples, bent, twoSides: doubleSided, holes }));
    this.drawThrough(pass, input, 'here', samples);
    if (input.billboards) this.drawBillboards(pass, input.billboards, input, samples);
    pass.end();
    this.composite(encoder, target, input.rect, input.evened ? 'evened' : 'over');
    q.submit([encoder.finish()]);
    void this.warm(samples, inside);
  }

  /** The numbers of all things, and the bones that they bend with. */
  private giveDraws(input: ScenePassInput): void {
    const q = this.device.queue;
    const bytes = input.drawCount * DRAW_UNIFORM_STRIDE;
    const db = this.drawUniforms.ensure(Math.max(DRAW_UNIFORM_STRIDE, bytes));
    if (bytes > 0) q.writeBuffer(db, 0, input.drawUniforms.buffer, input.drawUniforms.byteOffset, bytes);
    const boneBytes = input.boneCount * BONE_FLOATS * 4;
    const bones = this.bones.ensure(boneBytes);
    if (boneBytes > 0) q.writeBuffer(bones, 0, input.bones.buffer, input.bones.byteOffset, boneBytes);
    if (this.drawGroupBuffers[0] === db && this.drawGroupBuffers[1] === bones) return;
    this.drawGroup = this.device.createBindGroup({
      layout: this.drawLayout,
      entries: [
        { binding: 0, resource: { buffer: db } },
        { binding: 1, resource: { buffer: bones } },
      ],
    });
    this.drawGroupBuffers = [db, bones];
  }

  private shadows(size: number): GPUTexture {
    if (this.shadowMap?.width === size) return this.shadowMap;
    this.shadowMap?.destroy();
    this.shadowMap = this.device.createTexture({
      size: [size, size],
      format: DEPTH_FORMAT,
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
    });
    return this.shadowMap;
  }

  /** Only how far away everything is: from the sun, or from the camera. */
  private drawDepth(encoder: GPUCommandEncoder, to: GPUTexture, input: ScenePassInput, part: 'sun' | 'first', samples: number): void {
    const pass = encoder.beginRenderPass({
      colorAttachments: [],
      depthStencilAttachment: { view: to.createView(), depthLoadOp: 'clear', depthClearValue: 1, depthStoreOp: 'store' },
    });
    pass.setBindGroup(0, this.frameWith(samples));
    if (part === 'first') this.drawFirst(pass, input, samples, false);
    else this.drawRuns(pass, input, input.runs.sun, ({ bent, holes }) => ({ job: 'sun', samples, bent, twoSides: true, holes }));
    pass.end();
  }

  private drawFirst(pass: GPURenderPassEncoder, input: ScenePassInput, samples: number, inside: boolean): void {
    this.drawRuns(pass, input, input.runs.first, ({ bent, doubleSided, holes }) => ({ job: 'first', samples, bent, twoSides: doubleSided, holes, inside }));
  }

  /** What is seen through, over all that is solid, the farthest first. */
  private drawThrough(pass: GPURenderPassEncoder, input: ScenePassInput, part: 'here' | 'mirror' | 'beyond', samples: number): void {
    this.drawRuns(pass, input, input.runs.through[part], (d) => ({ job: d.clear!, samples, bent: d.bent, twoSides: d.doubleSided }));
  }

  /** One order for each run; and what a run has in common with the one before it is not told again. */
  private drawRuns(pass: GPURenderPassEncoder, input: ScenePassInput, runs: readonly Run[], jobFor: (d: Kind) => MeshJob): void {
    if (runs.length === 0) return;
    pass.setBindGroup(2, this.drawGroup!);
    let last: { pipeline?: GPURenderPipeline; group?: GPUBindGroup; mesh?: GpuMesh } = {};
    for (const { kind, at, count } of runs) {
      const mesh = this.meshes.get(kind.meshHandle);
      if (!mesh) continue;
      const pipeline = this.pipeline(jobFor(kind));
      const group = this.pictures(kind, input.smooth);
      if (pipeline !== last.pipeline) pass.setPipeline(pipeline);
      if (group !== last.group) pass.setBindGroup(1, group);
      if (mesh !== last.mesh) {
        pass.setVertexBuffer(0, mesh.vertices);
        if (mesh.skin) pass.setVertexBuffer(1, mesh.skin);
        pass.setIndexBuffer(mesh.indices, mesh.indexFormat);
      }
      last = { pipeline, group, mesh };
      pass.drawIndexed(mesh.indexCount, count, 0, 0, at);
    }
  }

  /** The texture of a thing, with what shines in it and what is laid over it. */
  private pictures(d: Kind, smooth: boolean): GPUBindGroup {
    const tex = (d.textureHandle && this.textures.get(d.textureHandle)) || this.white;
    const filtered = smooth && tex !== this.white;
    const shines = d.glowHandle ? this.textures.get(d.glowHandle) : undefined;
    const fine = d.detailHandle ? this.textures.get(d.detailHandle) : undefined;
    // One number for the three, as this is asked for each run in each picture: there are never two million textures.
    const which = ((shines ? d.glowHandle : 0) * 0x200000 + (fine ? d.detailHandle : 0)) * 2 + (filtered ? 1 : 0);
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
          { binding: 3, resource: (fine?.texture ?? this.black).createView() },
          { binding: 4, resource: this.filteredRepeat },
        ],
      });
      tex.sceneGroups.set(which, group);
    }
    return group;
  }

  private drawBillboards(pass: GPURenderPassEncoder, boards: BillboardBatch, input: ScenePassInput, samples: number): void {
    const pipelines = this.boards(samples);
    const bytes = boards.vertexCount * BILLBOARD_VERTEX_STRIDE;
    const vb = this.loose.ensure(bytes);
    this.device.queue.writeBuffer(vb, 0, boards.vertices.buffer, 0, bytes);
    pass.setVertexBuffer(0, vb);
    const samplers = [this.nearestClamp, this.linearClamp, this.nearestRepeat, this.linearRepeat];
    for (const b of boards.batches) {
      const which = (input.smooth ? 1 : 0) + (b.repeat ? 2 : 0);
      const tex = b.atlasId === 0 ? this.white : this.textures.get(input.textureFor(b.atlasId));
      if (!tex) continue;
      tex.boardGroups[which] ??= this.device.createBindGroup({
        layout: this.boardTexLayout,
        entries: [
          { binding: 0, resource: tex.texture.createView() },
          { binding: 1, resource: samplers[which]! },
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
    const before = this.wrong;
    this.wrong = undefined;
    const encoder = this.device.createCommandEncoder({ label: 'end-frame' });
    const { picture } = this;
    if (picture && this.outputCleared) {
      const from = this.target(this.side, picture.width, picture.height);
      this.outputCleared = false;
      this.show(encoder, from, picture, this.canvasView(), undefined);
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
    const asked = this.device.popErrorScope().then((error) => error?.message);
    if (!readback) {
      // Another process answers whether all was well, a few milliseconds later. Nobody waits for that: it is told with the next picture.
      asked.then(
        (wrong) => {
          this.wrong ??= wrong;
        },
        // The device is gone, and `lostReason` says so.
        () => undefined,
      );
      if (before !== undefined) throw invalid(before);
      return undefined;
    }
    const wrong = before ?? (await asked);
    if (wrong !== undefined) {
      readback.destroy();
      throw invalid(wrong);
    }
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
