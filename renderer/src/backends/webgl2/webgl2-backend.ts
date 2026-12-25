import { SPRITE_VERTEX_STRIDE } from '../../renderer-2d/sprite-batch.ts';
import { DRAW_UNIFORM_SIZE, DRAW_UNIFORM_STRIDE, FRAME_UNIFORM_SIZE } from '../../renderer-3d/uniforms.ts';
import compositeFrag from '../../shaders/glsl/composite.frag';
import compositeVert from '../../shaders/glsl/composite.vert';
import scene3dFrag from '../../shaders/glsl/scene3d.frag';
import scene3dVert from '../../shaders/glsl/scene3d.vert';
import spriteFrag from '../../shaders/glsl/sprite.frag';
import spriteVert from '../../shaders/glsl/sprite.vert';
import { type Backend, type BackendEvents, type NdcRect, rgbaToFloats, type ScenePassInput, type SpritePassInput } from '../../shared/backend.ts';
import { type ImageData8, MESH_VERTEX_STRIDE, type MeshData } from '../../shared/resources.ts';

interface GlTexture {
  texture: WebGLTexture;
  repeat: boolean;
}

interface GlMesh {
  vao: WebGLVertexArrayObject;
  vbo: WebGLBuffer;
  ibo: WebGLBuffer;
  indexType: number;
  indexCount: number;
}

interface Target {
  fbo: WebGLFramebuffer;
  color: WebGLTexture;
  depth: WebGLRenderbuffer | undefined;
  width: number;
  height: number;
}

const MAX_CACHED_TARGETS = 4;

function compile(gl: WebGL2RenderingContext, type: number, src: string, label: string): WebGLShader {
  const sh = gl.createShader(type);
  if (!sh) throw new Error(`createShader failed for ${label}`);
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(`${label}: ${gl.getShaderInfoLog(sh)}`);
  return sh;
}

function program(gl: WebGL2RenderingContext, vs: string, fs: string, label: string): WebGLProgram {
  const p = gl.createProgram();
  if (!p) throw new Error(`createProgram failed for ${label}`);
  gl.attachShader(p, compile(gl, gl.VERTEX_SHADER, vs, `${label}.vert`));
  gl.attachShader(p, compile(gl, gl.FRAGMENT_SHADER, fs, `${label}.frag`));
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(`${label}: ${gl.getProgramInfoLog(p)}`);
  return p;
}

function must<T>(v: T | null, what: string): T {
  if (v === null) throw new Error(`WebGL2: failed to create ${what}`);
  return v;
}

export class WebGl2Backend implements Backend {
  readonly name = 'webgl2' as const;
  readonly notes: string[] = [];
  private textures = new Map<number, GlTexture>();
  private meshes = new Map<number, GlMesh>();
  private targets = new Map<string, Target>();
  private white: GlTexture;
  private spriteProg: WebGLProgram;
  private sceneProg: WebGLProgram;
  private compositeProg: WebGLProgram;
  private compositeRectLoc: WebGLUniformLocation | null;
  private spriteUbo: WebGLBuffer;
  private frameUbo: WebGLBuffer;
  private drawUbo: WebGLBuffer;
  private spriteVao: WebGLVertexArrayObject;
  private spriteVbo: WebGLBuffer;
  private spriteIbo: WebGLBuffer;
  private emptyVao: WebGLVertexArrayObject;
  private spriteVboSize = 0;
  private spriteIboSize = 0;
  private outputCleared = false;
  private outW = 0;
  private outH = 0;

  static create(canvas: HTMLCanvasElement | OffscreenCanvas, events: BackendEvents): WebGl2Backend {
    const gl = canvas.getContext('webgl2', {
      antialias: false,
      alpha: false,
      depth: false,
      premultipliedAlpha: true,
      preserveDrawingBuffer: false,
    }) as WebGL2RenderingContext | null;
    if (!gl) throw new Error('WebGL2 is not available in this browser');
    const backend = new WebGl2Backend(gl);
    canvas.addEventListener('webglcontextlost', () => {
      if (backend.lostReason || backend.destroyed) return;
      backend.lostReason = 'WebGL2 context lost';
      events.onLost(backend.lostReason);
    });
    return backend;
  }

  lostReason: string | undefined;
  private destroyed = false;
  private gl: WebGL2RenderingContext;

  private constructor(gl: WebGL2RenderingContext) {
    this.gl = gl;
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    this.notes.push(`renderer: ${dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)}`);
    this.spriteProg = program(gl, spriteVert, spriteFrag, 'sprite');
    this.sceneProg = program(gl, scene3dVert, scene3dFrag, 'scene3d');
    this.compositeProg = program(gl, compositeVert, compositeFrag, 'composite');
    this.compositeRectLoc = gl.getUniformLocation(this.compositeProg, 'uRect');

    gl.uniformBlockBinding(this.spriteProg, gl.getUniformBlockIndex(this.spriteProg, 'SpriteUniforms'), 0);
    gl.uniformBlockBinding(this.sceneProg, gl.getUniformBlockIndex(this.sceneProg, 'Frame'), 1);
    gl.uniformBlockBinding(this.sceneProg, gl.getUniformBlockIndex(this.sceneProg, 'Draw'), 2);
    gl.useProgram(this.spriteProg);
    gl.uniform1i(gl.getUniformLocation(this.spriteProg, 'uAtlas'), 0);
    gl.useProgram(this.sceneProg);
    gl.uniform1i(gl.getUniformLocation(this.sceneProg, 'uTex'), 0);
    gl.useProgram(this.compositeProg);
    gl.uniform1i(gl.getUniformLocation(this.compositeProg, 'uSrc'), 0);

    this.spriteUbo = must(gl.createBuffer(), 'buffer');
    gl.bindBuffer(gl.UNIFORM_BUFFER, this.spriteUbo);
    gl.bufferData(gl.UNIFORM_BUFFER, 16, gl.DYNAMIC_DRAW);
    this.frameUbo = must(gl.createBuffer(), 'buffer');
    gl.bindBuffer(gl.UNIFORM_BUFFER, this.frameUbo);
    gl.bufferData(gl.UNIFORM_BUFFER, FRAME_UNIFORM_SIZE, gl.DYNAMIC_DRAW);
    this.drawUbo = must(gl.createBuffer(), 'buffer');
    gl.bindBuffer(gl.UNIFORM_BUFFER, this.drawUbo);
    gl.bufferData(gl.UNIFORM_BUFFER, DRAW_UNIFORM_SIZE, gl.DYNAMIC_DRAW);

    this.spriteVao = must(gl.createVertexArray(), 'vao');
    this.spriteVbo = must(gl.createBuffer(), 'buffer');
    this.spriteIbo = must(gl.createBuffer(), 'buffer');
    gl.bindVertexArray(this.spriteVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.spriteVbo);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.spriteIbo);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, SPRITE_VERTEX_STRIDE, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 2, gl.FLOAT, false, SPRITE_VERTEX_STRIDE, 8);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 4, gl.UNSIGNED_BYTE, true, SPRITE_VERTEX_STRIDE, 16);
    gl.bindVertexArray(null);
    this.emptyVao = must(gl.createVertexArray(), 'vao');

    this.white = { texture: this.uploadTexture({ width: 1, height: 1, data: new Uint8Array([255, 255, 255, 255]) }, false), repeat: false };
  }

  private uploadTexture(image: ImageData8, repeat: boolean): WebGLTexture {
    const gl = this.gl;
    const tex = must(gl.createTexture(), 'texture');
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, image.width, image.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, image.data);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    const wrap = repeat ? gl.REPEAT : gl.CLAMP_TO_EDGE;
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap);
    return tex;
  }

  createTexture(handle: number, image: ImageData8, repeat: boolean): void {
    this.textures.set(handle, { texture: this.uploadTexture(image, repeat), repeat });
  }

  destroyTexture(handle: number): void {
    const t = this.textures.get(handle);
    if (t) this.gl.deleteTexture(t.texture);
    this.textures.delete(handle);
  }

  createMesh(handle: number, mesh: MeshData): void {
    const gl = this.gl;
    const vao = must(gl.createVertexArray(), 'vao');
    const vbo = must(gl.createBuffer(), 'buffer');
    const ibo = must(gl.createBuffer(), 'buffer');
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, mesh.vertices, gl.STATIC_DRAW);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, mesh.indices, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, MESH_VERTEX_STRIDE, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 3, gl.FLOAT, false, MESH_VERTEX_STRIDE, 12);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 2, gl.FLOAT, false, MESH_VERTEX_STRIDE, 24);
    gl.enableVertexAttribArray(3);
    gl.vertexAttribPointer(3, 4, gl.UNSIGNED_BYTE, true, MESH_VERTEX_STRIDE, 32);
    gl.bindVertexArray(null);
    const indexType = mesh.indices instanceof Uint16Array ? gl.UNSIGNED_SHORT : gl.UNSIGNED_INT;
    this.meshes.set(handle, { vao, vbo, ibo, indexType, indexCount: mesh.indices.length });
  }

  destroyMesh(handle: number): void {
    const m = this.meshes.get(handle);
    if (m) {
      this.gl.deleteVertexArray(m.vao);
      this.gl.deleteBuffer(m.vbo);
      this.gl.deleteBuffer(m.ibo);
    }
    this.meshes.delete(handle);
  }

  /** Pass targets cached by size and depth need, at most `MAX_CACHED_TARGETS`, least recently used evicted. */
  private target(w: number, h: number, withDepth: boolean): Target {
    const key = `${w}x${h}${withDepth ? 'd' : ''}`;
    let t = this.targets.get(key);
    if (t) {
      this.targets.delete(key);
      this.targets.set(key, t);
      return t;
    }
    const gl = this.gl;
    const color = must(gl.createTexture(), 'texture');
    gl.bindTexture(gl.TEXTURE_2D, color);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, w, h);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const fbo = must(gl.createFramebuffer(), 'framebuffer');
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, color, 0);
    let depth: WebGLRenderbuffer | undefined;
    if (withDepth) {
      depth = must(gl.createRenderbuffer(), 'renderbuffer');
      gl.bindRenderbuffer(gl.RENDERBUFFER, depth);
      gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, w, h);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depth);
    }
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw new Error('WebGL2: incomplete framebuffer');
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    t = { fbo, color, depth, width: w, height: h };
    this.targets.set(key, t);
    while (this.targets.size > MAX_CACHED_TARGETS) {
      const [oldKey, old] = this.targets.entries().next().value as [string, Target];
      gl.deleteFramebuffer(old.fbo);
      gl.deleteTexture(old.color);
      if (old.depth) gl.deleteRenderbuffer(old.depth);
      this.targets.delete(oldKey);
    }
    return t;
  }

  get cachedTargets(): number {
    return this.targets.size;
  }

  beginFrame(width: number, height: number): void {
    this.outW = width;
    this.outH = height;
    this.outputCleared = false;
  }

  private bindTarget(t: Target, clear: number | undefined, depth: boolean): void {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, t.fbo);
    gl.viewport(0, 0, t.width, t.height);
    const [r, g, b, a] = clear === undefined ? [0, 0, 0, 0] : rgbaToFloats(clear);
    gl.clearColor(r * a, g * a, b * a, a);
    gl.clearDepth(1);
    gl.depthMask(true);
    gl.clear(gl.COLOR_BUFFER_BIT | (depth ? gl.DEPTH_BUFFER_BIT : 0));
  }

  private composite(t: Target, rect: NdcRect): void {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.outW, this.outH);
    if (!this.outputCleared) {
      gl.disable(gl.BLEND);
      gl.clearColor(0, 0, 0, 1);
      gl.clear(gl.COLOR_BUFFER_BIT);
      this.outputCleared = true;
    }
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);
    gl.enable(gl.BLEND);
    gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.useProgram(this.compositeProg);
    gl.uniform4f(this.compositeRectLoc, rect[0], rect[1], rect[2], rect[3]);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, t.color);
    gl.bindVertexArray(this.emptyVao);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.bindVertexArray(null);
  }

  spritePass({ batch, clear, textureFor, rect }: SpritePassInput): void {
    const gl = this.gl;
    const { header } = batch;
    const t = this.target(header.virtualWidth, header.virtualHeight, false);
    this.bindTarget(t, clear, false);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);
    if (batch.indexCount > 0) {
      gl.useProgram(this.spriteProg);
      gl.bindBuffer(gl.UNIFORM_BUFFER, this.spriteUbo);
      gl.bufferSubData(gl.UNIFORM_BUFFER, 0, new Float32Array([header.virtualWidth, header.virtualHeight, 0, 0]));
      gl.bindBufferBase(gl.UNIFORM_BUFFER, 0, this.spriteUbo);
      gl.bindVertexArray(this.spriteVao);
      const vbytes = batch.vertexCount * SPRITE_VERTEX_STRIDE;
      gl.bindBuffer(gl.ARRAY_BUFFER, this.spriteVbo);
      if (vbytes > this.spriteVboSize) {
        this.spriteVboSize = 2 ** Math.ceil(Math.log2(vbytes));
        gl.bufferData(gl.ARRAY_BUFFER, this.spriteVboSize, gl.DYNAMIC_DRAW);
      }
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, batch.vertices, 0, batch.vertexCount * (SPRITE_VERTEX_STRIDE / 4));
      const ibytes = batch.indexCount * 4;
      if (ibytes > this.spriteIboSize) {
        this.spriteIboSize = 2 ** Math.ceil(Math.log2(ibytes));
        gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, this.spriteIboSize, gl.DYNAMIC_DRAW);
      }
      gl.bufferSubData(gl.ELEMENT_ARRAY_BUFFER, 0, batch.indices, 0, batch.indexCount);
      gl.enable(gl.BLEND);
      gl.activeTexture(gl.TEXTURE0);
      for (const b of batch.batches) {
        const tex = this.textures.get(textureFor(b.atlasId));
        if (!tex) continue;
        if (b.blend === 1) gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE, gl.ZERO, gl.ONE);
        else gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        gl.bindTexture(gl.TEXTURE_2D, tex.texture);
        gl.drawElements(gl.TRIANGLES, b.indexCount, gl.UNSIGNED_INT, b.firstIndex * 4);
      }
      gl.bindVertexArray(null);
    }
    this.composite(t, rect);
  }

  scenePass(input: ScenePassInput): void {
    const gl = this.gl;
    const t = this.target(input.width, input.height, true);
    this.bindTarget(t, input.clear, true);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LESS);
    gl.disable(gl.BLEND);
    gl.frontFace(gl.CCW);
    gl.cullFace(gl.BACK);
    gl.useProgram(this.sceneProg);
    gl.bindBuffer(gl.UNIFORM_BUFFER, this.frameUbo);
    gl.bufferSubData(gl.UNIFORM_BUFFER, 0, input.frameUniforms);
    gl.bindBufferBase(gl.UNIFORM_BUFFER, 1, this.frameUbo);
    gl.bindBufferBase(gl.UNIFORM_BUFFER, 2, this.drawUbo);
    gl.activeTexture(gl.TEXTURE0);
    const floatsPerDraw = DRAW_UNIFORM_STRIDE / 4;
    input.draws.forEach((d, i) => {
      const mesh = this.meshes.get(d.meshHandle);
      if (!mesh) return;
      const tex = (d.textureHandle && this.textures.get(d.textureHandle)) || this.white;
      if (d.doubleSided) gl.disable(gl.CULL_FACE);
      else gl.enable(gl.CULL_FACE);
      gl.bindBuffer(gl.UNIFORM_BUFFER, this.drawUbo);
      gl.bufferSubData(gl.UNIFORM_BUFFER, 0, input.drawUniforms, i * floatsPerDraw, DRAW_UNIFORM_SIZE / 4);
      gl.bindTexture(gl.TEXTURE_2D, tex.texture);
      gl.bindVertexArray(mesh.vao);
      gl.drawElements(gl.TRIANGLES, mesh.indexCount, mesh.indexType, 0);
    });
    gl.bindVertexArray(null);
    this.composite(t, input.rect);
  }

  async endFrame(capture: boolean): Promise<ImageData8 | undefined> {
    const gl = this.gl;
    if (!this.outputCleared) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, this.outW, this.outH);
      gl.clearColor(0, 0, 0, 1);
      gl.clear(gl.COLOR_BUFFER_BIT);
    }
    if (!capture) return undefined;
    const err = gl.getError();
    if (err !== gl.NO_ERROR) throw new Error(`WebGL2 error 0x${err.toString(16)} during the frame`);
    const w = this.outW;
    const h = this.outH;
    const raw = new Uint8Array(w * h * 4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, raw);
    // GL rows start at the bottom; flip so row 0 is the top.
    const data = new Uint8Array(w * h * 4);
    for (let y = 0; y < h; y++) data.set(raw.subarray((h - 1 - y) * w * 4, (h - y) * w * 4), y * w * 4);
    for (let i = 3; i < data.length; i += 4) data[i] = 255;
    return { width: w, height: h, data };
  }

  isLost(): Promise<boolean> {
    return Promise.resolve(this.gl.isContextLost());
  }

  destroy(): void {
    this.destroyed = true;
    if (!this.gl.isContextLost()) this.gl.getExtension('WEBGL_lose_context')?.loseContext();
  }
}
