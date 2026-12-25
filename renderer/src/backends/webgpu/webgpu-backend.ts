/// <reference types="@webgpu/types" />
import { SPRITE_VERTEX_STRIDE } from '../../renderer-2d/sprite-batch.ts';
import { DRAW_UNIFORM_STRIDE, FRAME_UNIFORM_SIZE } from '../../renderer-3d/uniforms.ts';
import compositeSrc from '../../shaders/wgsl/composite.wgsl';
import scene3dSrc from '../../shaders/wgsl/scene3d.wgsl';
import spriteSrc from '../../shaders/wgsl/sprite.wgsl';
import { type Backend, type BackendEvents, type NdcRect, rgbaToFloats, type ScenePassInput, type SpritePassInput } from '../../shared/backend.ts';
import { type ImageData8, MESH_VERTEX_STRIDE, type MeshData } from '../../shared/resources.ts';

interface GpuTexture {
  texture: GPUTexture;
  repeat: boolean;
  spriteGroup?: GPUBindGroup;
  sceneGroup?: GPUBindGroup;
}

interface GpuMesh {
  vertices: GPUBuffer;
  indices: GPUBuffer;
  indexFormat: GPUIndexFormat;
  indexCount: number;
}

interface Target {
  color: GPUTexture;
  depth: GPUTexture | undefined;
  compositeGroup: GPUBindGroup;
}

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
  private nearestClamp: GPUSampler;
  private nearestRepeat: GPUSampler;
  private spritePipelines: GPURenderPipeline[];
  private scenePipelines: { cull: GPURenderPipeline; noCull: GPURenderPipeline };
  private compositePipeline: GPURenderPipeline;
  private spriteUniforms: GPUBuffer;
  private spriteUniformGroup: GPUBindGroup;
  private frameUniforms: GPUBuffer;
  private frameGroup: GPUBindGroup;
  private drawUniforms: GrowableBuffer;
  private drawGroup: GPUBindGroup | undefined;
  private drawGroupBuffer: GPUBuffer | undefined;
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
  static async create(canvas: HTMLCanvasElement | OffscreenCanvas, events: BackendEvents): Promise<WebGpuBackend> {
    if (typeof navigator === 'undefined' || !navigator.gpu) throw new Error('WebGPU is not available in this browser');
    const adapter = await answered(navigator.gpu.requestAdapter());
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
    this.nearestClamp = device.createSampler({ magFilter: 'nearest', minFilter: 'nearest', addressModeU: 'clamp-to-edge', addressModeV: 'clamp-to-edge' });
    this.nearestRepeat = device.createSampler({ magFilter: 'nearest', minFilter: 'nearest', addressModeU: 'repeat', addressModeV: 'repeat' });

    const spriteModule = device.createShaderModule({ code: spriteSrc, label: 'sprite.wgsl' });
    const sceneModule = device.createShaderModule({ code: scene3dSrc, label: 'scene3d.wgsl' });
    const compositeModule = device.createShaderModule({ code: compositeSrc, label: 'composite.wgsl' });
    this.modules = [spriteModule, sceneModule, compositeModule];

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
      entries: [{ binding: 0, visibility: GPUShaderStage.VERTEX, buffer: { type: 'uniform' } }],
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

    const frameLayout = device.createBindGroupLayout({
      entries: [{ binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } }],
    });
    const drawLayout = device.createBindGroupLayout({
      entries: [{ binding: 0, visibility: GPUShaderStage.VERTEX, buffer: { type: 'uniform', hasDynamicOffset: true } }],
    });
    const texLayout = device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: GPUShaderStage.FRAGMENT, texture: {} },
        { binding: 1, visibility: GPUShaderStage.FRAGMENT, sampler: {} },
      ],
    });
    this.sceneTexLayout = texLayout;
    this.drawLayout = drawLayout;
    const sceneLayout = device.createPipelineLayout({ bindGroupLayouts: [frameLayout, drawLayout, texLayout] });
    const scenePipeline = (cullMode: GPUCullMode) =>
      device.createRenderPipeline({
        label: `scene3d-${cullMode}`,
        layout: sceneLayout,
        vertex: {
          module: sceneModule,
          entryPoint: 'vs',
          buffers: [
            {
              arrayStride: MESH_VERTEX_STRIDE,
              attributes: [
                { shaderLocation: 0, offset: 0, format: 'float32x3' },
                { shaderLocation: 1, offset: 12, format: 'float32x3' },
                { shaderLocation: 2, offset: 24, format: 'float32x2' },
                { shaderLocation: 3, offset: 32, format: 'unorm8x4' },
              ],
            },
          ],
        },
        fragment: { module: sceneModule, entryPoint: 'fs', targets: [{ format: COLOR_FORMAT }] },
        primitive: { topology: 'triangle-list', cullMode, frontFace: 'ccw' },
        depthStencil: { format: DEPTH_FORMAT, depthWriteEnabled: true, depthCompare: 'less' },
      });
    this.scenePipelines = { cull: scenePipeline('back'), noCull: scenePipeline('none') };

    this.compositePipeline = device.createRenderPipeline({
      label: 'composite',
      layout: 'auto',
      vertex: { module: compositeModule, entryPoint: 'vs' },
      fragment: {
        module: compositeModule,
        entryPoint: 'fs',
        targets: [
          { format, blend: { color: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' }, alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' } } },
        ],
      },
      primitive: { topology: 'triangle-strip' },
    });

    this.spriteUniforms = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.spriteUniformGroup = device.createBindGroup({ layout: spriteLayout0, entries: [{ binding: 0, resource: { buffer: this.spriteUniforms } }] });
    this.spriteTexLayout = spriteLayout1;
    this.frameUniforms = device.createBuffer({ size: FRAME_UNIFORM_SIZE, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.frameGroup = device.createBindGroup({ layout: frameLayout, entries: [{ binding: 0, resource: { buffer: this.frameUniforms } }] });
    this.drawUniforms = new GrowableBuffer(device, GPUBufferUsage.UNIFORM, 'draw-uniforms');
    this.compositeUniforms = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.spriteVertices = new GrowableBuffer(device, GPUBufferUsage.VERTEX, 'sprite-vertices');
    this.spriteIndices = new GrowableBuffer(device, GPUBufferUsage.INDEX, 'sprite-indices');

    const whiteTex = device.createTexture({ size: [1, 1], format: COLOR_FORMAT, usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
    device.queue.writeTexture({ texture: whiteTex }, new Uint8Array([255, 255, 255, 255]), { bytesPerRow: 4 }, [1, 1]);
    this.white = { texture: whiteTex, repeat: false };
  }

  private spriteTexLayout: GPUBindGroupLayout;
  private sceneTexLayout: GPUBindGroupLayout;
  private drawLayout: GPUBindGroupLayout;

  createTexture(handle: number, image: ImageData8, repeat: boolean): void {
    const texture = this.device.createTexture({
      size: [image.width, image.height],
      format: COLOR_FORMAT,
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
    });
    this.device.queue.writeTexture({ texture }, image.data, { bytesPerRow: image.width * 4 }, [image.width, image.height]);
    this.textures.set(handle, { texture, repeat });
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
    this.meshes.set(handle, { vertices, indices, indexFormat: isU16 ? 'uint16' : 'uint32', indexCount: mesh.indices.length });
  }

  destroyMesh(handle: number): void {
    const m = this.meshes.get(handle);
    m?.vertices.destroy();
    m?.indices.destroy();
    this.meshes.delete(handle);
  }

  /**
   * Pass targets are cached by size and depth need. At most
   * `MAX_CACHED_TARGETS` are kept; the least recently used one is destroyed.
   */
  private target(w: number, h: number, withDepth: boolean): Target {
    const key = `${w}x${h}${withDepth ? 'd' : ''}`;
    let t = this.targets.get(key);
    if (t) {
      this.targets.delete(key);
      this.targets.set(key, t);
      return t;
    }
    const color = this.device.createTexture({
      size: [w, h],
      format: COLOR_FORMAT,
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
    });
    const depth = withDepth ? this.device.createTexture({ size: [w, h], format: DEPTH_FORMAT, usage: GPUTextureUsage.RENDER_ATTACHMENT }) : undefined;
    const compositeGroup = this.device.createBindGroup({
      layout: this.compositePipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: this.compositeUniforms } },
        { binding: 1, resource: color.createView() },
        { binding: 2, resource: this.nearestClamp },
      ],
    });
    t = { color, depth, compositeGroup };
    this.targets.set(key, t);
    while (this.targets.size > MAX_CACHED_TARGETS) {
      const [oldKey, old] = this.targets.entries().next().value as [string, Target];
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

  beginFrame(width: number, height: number): void {
    if (!this.ctx) throw new Error('WebGPU backend has no canvas context');
    this.outW = width;
    this.outH = height;
    this.outputTexture = this.ctx.getCurrentTexture();
    this.outputCleared = false;
    this.device.pushErrorScope('validation');
  }

  private composite(encoder: GPUCommandEncoder, target: Target, rect: NdcRect): void {
    if (!this.outputTexture) throw new Error('beginFrame was not called');
    this.device.queue.writeBuffer(this.compositeUniforms, 0, new Float32Array(rect));
    const pass = encoder.beginRenderPass({
      colorAttachments: [
        { view: this.outputTexture.createView(), loadOp: this.outputCleared ? 'load' : 'clear', clearValue: { r: 0, g: 0, b: 0, a: 1 }, storeOp: 'store' },
      ],
    });
    this.outputCleared = true;
    pass.setPipeline(this.compositePipeline);
    pass.setBindGroup(0, target.compositeGroup);
    pass.draw(4);
    pass.end();
  }

  private clearValue(c: number | undefined): GPUColor {
    if (c === undefined) return { r: 0, g: 0, b: 0, a: 0 };
    const [r, g, b, a] = rgbaToFloats(c);
    // Targets hold premultiplied colour.
    return { r: r * a, g: g * a, b: b * a, a };
  }

  spritePass({ batch, clear, textureFor, rect }: SpritePassInput): void {
    const { header } = batch;
    const target = this.target(header.virtualWidth, header.virtualHeight, false);
    const q = this.device.queue;
    q.writeBuffer(this.spriteUniforms, 0, new Float32Array([header.virtualWidth, header.virtualHeight, 0, 0]));
    const encoder = this.device.createCommandEncoder({ label: 'sprites' });
    const pass = encoder.beginRenderPass({
      colorAttachments: [{ view: target.color.createView(), loadOp: 'clear', clearValue: this.clearValue(clear), storeOp: 'store' }],
    });
    if (batch.indexCount > 0) {
      const vbytes = batch.vertexCount * SPRITE_VERTEX_STRIDE;
      const vb = this.spriteVertices.ensure(vbytes);
      const ib = this.spriteIndices.ensure(batch.indexCount * 4);
      q.writeBuffer(vb, 0, batch.vertices.buffer, 0, vbytes);
      q.writeBuffer(ib, 0, batch.indices.buffer, 0, batch.indexCount * 4);
      pass.setVertexBuffer(0, vb);
      pass.setIndexBuffer(ib, 'uint32');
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
        pass.setPipeline(this.spritePipelines[b.blend] ?? this.spritePipelines[0]!);
        pass.setBindGroup(1, tex.spriteGroup);
        pass.drawIndexed(b.indexCount, 1, b.firstIndex);
      }
    }
    pass.end();
    this.composite(encoder, target, rect);
    q.submit([encoder.finish()]);
  }

  scenePass(input: ScenePassInput): void {
    const target = this.target(input.width, input.height, true);
    const q = this.device.queue;
    q.writeBuffer(this.frameUniforms, 0, input.frameUniforms);
    const drawBytes = Math.max(DRAW_UNIFORM_STRIDE, input.draws.length * DRAW_UNIFORM_STRIDE);
    const db = this.drawUniforms.ensure(drawBytes);
    if (this.drawGroupBuffer !== db) {
      this.drawGroup = this.device.createBindGroup({ layout: this.drawLayout, entries: [{ binding: 0, resource: { buffer: db, size: 160 } }] });
      this.drawGroupBuffer = db;
    }
    if (input.draws.length > 0) q.writeBuffer(db, 0, input.drawUniforms.buffer, input.drawUniforms.byteOffset, input.draws.length * DRAW_UNIFORM_STRIDE);
    const encoder = this.device.createCommandEncoder({ label: 'scene3d' });
    const pass = encoder.beginRenderPass({
      colorAttachments: [{ view: target.color.createView(), loadOp: 'clear', clearValue: this.clearValue(input.clear), storeOp: 'store' }],
      depthStencilAttachment: { view: target.depth!.createView(), depthLoadOp: 'clear', depthClearValue: 1, depthStoreOp: 'discard' },
    });
    pass.setBindGroup(0, this.frameGroup);
    input.draws.forEach((d, i) => {
      const mesh = this.meshes.get(d.meshHandle);
      if (!mesh) return;
      const tex = (d.textureHandle && this.textures.get(d.textureHandle)) || this.white;
      tex.sceneGroup ??= this.device.createBindGroup({
        layout: this.sceneTexLayout,
        entries: [
          { binding: 0, resource: tex.texture.createView() },
          { binding: 1, resource: tex.repeat ? this.nearestRepeat : this.nearestClamp },
        ],
      });
      pass.setPipeline(d.doubleSided ? this.scenePipelines.noCull : this.scenePipelines.cull);
      pass.setBindGroup(1, this.drawGroup!, [i * DRAW_UNIFORM_STRIDE]);
      pass.setBindGroup(2, tex.sceneGroup);
      pass.setVertexBuffer(0, mesh.vertices);
      pass.setIndexBuffer(mesh.indices, mesh.indexFormat);
      pass.drawIndexed(mesh.indexCount);
    });
    pass.end();
    this.composite(encoder, target, input.rect);
    q.submit([encoder.finish()]);
  }

  async endFrame(capture: boolean): Promise<ImageData8 | undefined> {
    const out = this.outputTexture;
    if (!out) {
      await this.device.popErrorScope();
      return undefined;
    }
    const encoder = this.device.createCommandEncoder({ label: 'end-frame' });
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
