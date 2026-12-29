import { SPRITE_RECT_STRIDE, SPRITE_VERTEX_STRIDE, type SpriteBatchOutput } from '../../renderer-2d/sprite-batch.ts';
import { BILLBOARD_VERTEX_STRIDE, type BillboardBatch } from '../../renderer-3d/billboard-batch.ts';
import { MOST_IN_RUN, type Run } from '../../renderer-3d/runs.ts';
import { BONE_FLOATS, DRAW_UNIFORM_STRIDE, FRAME_UNIFORM_SIZE } from '../../renderer-3d/uniforms.ts';
import billboardFrag from '../../shaders/glsl/billboard.frag';
import billboardVert from '../../shaders/glsl/billboard.vert';
import blurFrag from '../../shaders/glsl/blur.frag';
import compositeFrag from '../../shaders/glsl/composite.frag';
import compositeVert from '../../shaders/glsl/composite.vert';
import enlargedFrag from '../../shaders/glsl/enlarged.frag';
import evenedFrag from '../../shaders/glsl/evened.frag';
import finishFrag from '../../shaders/glsl/finish.frag';
import finishVert from '../../shaders/glsl/finish.vert';
import frameBlock from '../../shaders/glsl/frame.vert';
import lights2dFrag from '../../shaders/glsl/lights2d.frag';
import lights2dVert from '../../shaders/glsl/lights2d.vert';
import scene3dFrag from '../../shaders/glsl/scene3d.frag';
import scene3dVert from '../../shaders/glsl/scene3d.vert';
import spriteFrag from '../../shaders/glsl/sprite.frag';
import spriteVert from '../../shaders/glsl/sprite.vert';
import spriteSmoothFrag from '../../shaders/glsl/sprite-smooth.frag';
import spriteSmoothVert from '../../shaders/glsl/sprite-smooth.vert';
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

interface GlTexture {
  texture: WebGLTexture;
  repeat: boolean;
}

interface GlMesh {
  vao: WebGLVertexArrayObject;
  vbo: WebGLBuffer;
  ibo: WebGLBuffer;
  /** For one that bends: which bones its corners hang from. */
  skin: WebGLBuffer | undefined;
  indexType: number;
  indexCount: number;
}

interface Target {
  fbo: WebGLFramebuffer;
  /** Nothing for one with several samples in a pixel, which cannot be read. */
  color: WebGLTexture | undefined;
  buffers: WebGLRenderbuffer[];
  width: number;
  height: number;
  /** The frame in which it was used last. */
  used: number;
}

interface DepthPicture {
  fbo: WebGLFramebuffer;
  depth: WebGLTexture;
  width: number;
  height: number;
}

/** What a target is for. Two passes that are drawn one after the other share one; a picture that is read while another is written does not. */
type Role = 'pass' | 'scene' | 'many' | 'mirror' | 'beyond' | 'picture' | 'other' | 'glow' | 'blur';

const MAX_CACHED_TARGETS = 4;
/** Bones in a line of the picture that the shaders read them from (`scene3d.vert`). */
const BONES_IN_LINE = 256;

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

/**
 * What a program for meshes does: the picture that the sun takes; what is nearest in each pixel; the colours of that; a picture upside down, which finds
 * out for itself what is nearest; and what is seen through.
 */
type Job = 'sun' | 'first' | 'colour' | 'mirrored' | 'through';

/** What the 3D shaders are told for each of them; those that only look how far away something is ask for its texture where parts of it are cut out. */
function definesFor(job: Job, bent: boolean, holes: boolean): { vert: string; frag: string } {
  const own = { sun: 'SHADOW', first: 'FIRST', colour: '', mirrored: 'MIRRORED', through: 'THROUGH' }[job];
  const depth = job === 'sun' || job === 'first';
  const define = (...names: string[]): string =>
    names
      .filter((n) => n !== '')
      .map((n) => `#define ${n}\n`)
      .join('');
  return {
    vert: define(bent ? 'BENT' : '', depth ? own : ''),
    frag: define(depth && !holes ? 'NOTHING' : job === 'colour' && holes ? 'CUT' : own, depth ? '' : 'LAMP_RAYS'),
  };
}

/** Where the textures of the 3D shaders are. The bones have a place of their own, between them. */
const UNITS = { uTex: 0, uShadow: 1, uBones: 2, uMirror: 3, uBeyond: 4, uGlow: 5, uFar: 6, uDetail: 7 } as const;

const VERSION = '#version 300 es\nprecision highp float;\nprecision highp int;\n';
/** The 3D shaders, which share the numbers of a pass. */
const in3d = (body: string, defines = ''): string => `${VERSION}${defines}${frameBlock}${body}`;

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
  /** What shines where nothing does, and what a ground shows that does not mirror. */
  private black: WebGLTexture;
  private spriteProg: WebGLProgram;
  private smoothProg: WebGLProgram;
  /** For meshes, by what they do (see `meshProgram`). The browser makes them beside the page; one is looked at when it is used first. */
  private meshPrograms = new Map<string, { program: WebGLProgram; shaders: WebGLShader[]; ready: boolean }>();
  /** The picture that the bones of meshes that bend are read from. */
  private bones: WebGLTexture | undefined;
  private boardProg: WebGLProgram;
  private lightsProg: WebGLProgram;
  private lightsSizeLoc: WebGLUniformLocation | null;
  private brightProg: WebGLProgram;
  private blurProg: WebGLProgram;
  private finishProg: WebGLProgram;
  /** By how a target is laid, and where such a program is told the place. */
  private layPrograms = new Map<'plain' | 'evened' | 'enlarged', { program: WebGLProgram; rect: WebGLUniformLocation | null }>();
  private finishUbo: WebGLBuffer;
  private rectVbo: WebGLBuffer;
  private rectSize = 0;
  private boardVao: WebGLVertexArrayObject;
  private lightVao: WebGLVertexArrayObject;
  private looseVbo: WebGLBuffer;
  /** For textures: hard and laid once, hard and repeated, filtered and laid once, filtered and repeated. */
  private samplers: WebGLSampler[];
  private linear: WebGLSampler;
  private linearRepeat: WebGLSampler;
  private shadowMap: DepthPicture | undefined;
  private farMap: DepthPicture | undefined;
  private noShadow: WebGLTexture;
  private picture: Picture | undefined;
  /** Which of the two targets of a frame has the picture so far. */
  private side: 'picture' | 'other' = 'picture';
  private frame = 0;
  private spriteUbo: WebGLBuffer;
  private frameUbo: WebGLBuffer;
  /** The numbers of all things of a scene, and how many bytes there are for them. */
  private drawUbo: WebGLBuffer;
  private drawSize = 0;
  private spriteVao: WebGLVertexArrayObject;
  private spriteVbo: WebGLBuffer;
  private spriteIbo: WebGLBuffer;
  private emptyVao: WebGLVertexArrayObject;
  private spriteVboSize = 0;
  private spriteIboSize = 0;
  private outputCleared = false;
  private outW = 0;
  private outH = 0;

  static create(canvas: HTMLCanvasElement | OffscreenCanvas, events: BackendEvents, card?: CardWish): WebGl2Backend {
    const gl = canvas.getContext('webgl2', {
      antialias: false,
      alpha: false,
      depth: false,
      premultipliedAlpha: true,
      preserveDrawingBuffer: false,
      ...(card && { powerPreference: card }),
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
    this.smoothProg = program(gl, spriteSmoothVert, spriteSmoothFrag, 'sprite-smooth');
    this.meshProgram('colour', false, false);
    this.boardProg = program(gl, in3d(billboardVert), in3d(billboardFrag), 'billboard');
    this.lightsProg = program(gl, lights2dVert, lights2dFrag, 'lights2d');
    this.lightsSizeLoc = gl.getUniformLocation(this.lightsProg, 'uSize');
    this.brightProg = program(gl, finishVert, blurFrag.replace('precision', '#define BRIGHT\nprecision'), 'bright');
    this.blurProg = program(gl, finishVert, blurFrag, 'blur');
    this.finishProg = program(gl, finishVert, finishFrag, 'finish');
    this.layProgram('over');

    const blocks: [WebGLProgram, string, number][] = [
      [this.spriteProg, 'SpriteUniforms', 0],
      [this.smoothProg, 'SpriteUniforms', 0],
      [this.boardProg, 'Frame', 1],
      [this.finishProg, 'Finish', 3],
    ];
    for (const [prog, name, place] of blocks) gl.uniformBlockBinding(prog, gl.getUniformBlockIndex(prog, name), place);
    const pictures: [WebGLProgram, string, number][] = [
      [this.spriteProg, 'uAtlas', 0],
      [this.smoothProg, 'uAtlas', 0],
      [this.boardProg, 'uTex', 0],
      [this.brightProg, 'uSrc', 0],
      [this.blurProg, 'uSrc', 0],
      [this.finishProg, 'uSrc', 0],
      [this.finishProg, 'uGlow', 1],
    ];
    for (const [prog, name, unit] of pictures) {
      gl.useProgram(prog);
      gl.uniform1i(gl.getUniformLocation(prog, name), unit);
    }

    this.spriteUbo = must(gl.createBuffer(), 'buffer');
    gl.bindBuffer(gl.UNIFORM_BUFFER, this.spriteUbo);
    gl.bufferData(gl.UNIFORM_BUFFER, 16, gl.DYNAMIC_DRAW);
    this.frameUbo = must(gl.createBuffer(), 'buffer');
    gl.bindBuffer(gl.UNIFORM_BUFFER, this.frameUbo);
    gl.bufferData(gl.UNIFORM_BUFFER, FRAME_UNIFORM_SIZE, gl.DYNAMIC_DRAW);
    this.drawUbo = must(gl.createBuffer(), 'buffer');

    this.finishUbo = must(gl.createBuffer(), 'buffer');
    gl.bindBuffer(gl.UNIFORM_BUFFER, this.finishUbo);
    gl.bufferData(gl.UNIFORM_BUFFER, FINISH_UNIFORM_SIZE, gl.DYNAMIC_DRAW);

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
    this.rectVbo = must(gl.createBuffer(), 'buffer');
    gl.bindBuffer(gl.ARRAY_BUFFER, this.rectVbo);
    gl.vertexAttribIPointer(3, 4, gl.UNSIGNED_SHORT, SPRITE_RECT_STRIDE, 0);
    gl.bindVertexArray(null);
    this.emptyVao = must(gl.createVertexArray(), 'vao');

    // Billboards and lights are few, and share one buffer.
    this.looseVbo = must(gl.createBuffer(), 'buffer');
    gl.bindBuffer(gl.ARRAY_BUFFER, this.looseVbo);
    this.boardVao = must(gl.createVertexArray(), 'vao');
    gl.bindVertexArray(this.boardVao);
    for (const place of [0, 1, 2]) gl.enableVertexAttribArray(place);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, BILLBOARD_VERTEX_STRIDE, 0);
    gl.vertexAttribPointer(1, 2, gl.FLOAT, false, BILLBOARD_VERTEX_STRIDE, 12);
    gl.vertexAttribPointer(2, 4, gl.UNSIGNED_BYTE, true, BILLBOARD_VERTEX_STRIDE, 20);
    this.lightVao = must(gl.createVertexArray(), 'vao');
    gl.bindVertexArray(this.lightVao);
    for (const place of [0, 1, 2]) gl.enableVertexAttribArray(place);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, LIGHT_VERTEX_STRIDE, 0);
    gl.vertexAttribPointer(1, 2, gl.FLOAT, false, LIGHT_VERTEX_STRIDE, 8);
    gl.vertexAttribPointer(2, 3, gl.FLOAT, false, LIGHT_VERTEX_STRIDE, 16);
    gl.bindVertexArray(null);

    const aslant = gl.getExtension('EXT_texture_filter_anisotropic');
    const sampler = (filtered: boolean, repeat: boolean, small: boolean): WebGLSampler => {
      const it = must(gl.createSampler(), 'sampler');
      gl.samplerParameteri(it, gl.TEXTURE_MAG_FILTER, filtered ? gl.LINEAR : gl.NEAREST);
      gl.samplerParameteri(it, gl.TEXTURE_MIN_FILTER, filtered ? (small ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR) : gl.NEAREST);
      const wrap = repeat ? gl.REPEAT : gl.CLAMP_TO_EDGE;
      gl.samplerParameteri(it, gl.TEXTURE_WRAP_S, wrap);
      gl.samplerParameteri(it, gl.TEXTURE_WRAP_T, wrap);
      if (small && aslant)
        gl.samplerParameterf(it, aslant.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(ASLANT_SAMPLES, gl.getParameter(aslant.MAX_TEXTURE_MAX_ANISOTROPY_EXT) as number));
      return it;
    };
    this.samplers = [sampler(false, false, false), sampler(false, true, false), sampler(true, false, true), sampler(true, true, true)];
    this.linear = sampler(true, false, false);
    this.linearRepeat = sampler(true, true, false);
    // A shader that asks for shadows must be given a picture of them, also when there are none.
    this.noShadow = this.depthTexture(1, 1, true);

    this.black = this.uploadTexture({ width: 1, height: 1, data: new Uint8Array(4) }, false, false);
    this.white = { texture: this.uploadTexture({ width: 1, height: 1, data: new Uint8Array([255, 255, 255, 255]) }, false, false), repeat: false };
  }

  /** Has the browser make a program for meshes, without waiting for it. */
  private startProgram(job: Job, bent: boolean, holes: boolean): { program: WebGLProgram; shaders: WebGLShader[]; ready: boolean } {
    const gl = this.gl;
    const name = `${job}${bent ? '-bent' : ''}${holes ? '-holes' : ''}`;
    let it = this.meshPrograms.get(name);
    if (!it) {
      const { vert, frag } = definesFor(job, bent, holes);
      const made = must(gl.createProgram(), 'program');
      const shaders = [
        [gl.VERTEX_SHADER, in3d(scene3dVert, vert)],
        [gl.FRAGMENT_SHADER, in3d(scene3dFrag, frag)],
      ].map(([type, src]) => {
        const sh = must(gl.createShader(type as number), 'shader');
        gl.shaderSource(sh, src as string);
        gl.compileShader(sh);
        gl.attachShader(made, sh);
        return sh;
      });
      gl.linkProgram(made);
      it = { program: made, shaders, ready: false };
      this.meshPrograms.set(name, it);
    }
    return it;
  }

  private meshProgram(job: Job, bent: boolean, holes: boolean): WebGLProgram {
    const gl = this.gl;
    const it = this.startProgram(job, bent, holes && job !== 'mirrored' && job !== 'through');
    if (it.ready) return it.program;
    if (!gl.getProgramParameter(it.program, gl.LINK_STATUS)) {
      const why = it.shaders.map((sh) => gl.getShaderInfoLog(sh)).find((text) => text) ?? gl.getProgramInfoLog(it.program);
      throw new Error(`scene3d-${job}${bent ? '-bent' : ''}: ${why}`);
    }
    for (const sh of it.shaders) gl.deleteShader(sh);
    for (const [name, place] of [
      ['Frame', 1],
      ['Draws', 2],
    ] as const) {
      const block = gl.getUniformBlockIndex(it.program, name);
      if (block !== gl.INVALID_INDEX) gl.uniformBlockBinding(it.program, block, place);
    }
    gl.useProgram(it.program);
    for (const [name, unit] of Object.entries(UNITS)) gl.uniform1i(gl.getUniformLocation(it.program, name), unit);
    it.ready = true;
    return it.program;
  }

  /** Has the programs ready that a scene with meshes may need later: a thing that is seen through, or bends, comes in the middle of a game. */
  private warm(bent: boolean): void {
    for (const holes of [false, true]) for (const job of ['sun', 'first', 'colour'] as const) this.startProgram(job, bent, holes);
    this.startProgram('through', bent, false);
  }

  /** The bones of a pass as a picture of numbers, 256 of them in a line. */
  private writeBones(bones: Float32Array<ArrayBuffer>, count: number): void {
    const gl = this.gl;
    const lines = Math.ceil(count / BONES_IN_LINE);
    const whole = lines * BONES_IN_LINE * BONE_FLOATS;
    let data = bones;
    if (data.length < whole) {
      data = new Float32Array(whole);
      data.set(bones);
    }
    if (!this.bones) {
      this.bones = must(gl.createTexture(), 'texture');
      this.source(2, this.bones, null);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAX_LEVEL, 0);
    }
    this.source(2, this.bones, null);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, BONES_IN_LINE * 3, lines, 0, gl.RGBA, gl.FLOAT, data);
    // Pictures that are made later in this frame are bound to the unit in use, and the bones have to stay in theirs.
    gl.activeTexture(gl.TEXTURE0);
  }

  private uploadTexture(image: ImageData8, repeat: boolean, small: boolean): WebGLTexture {
    const gl = this.gl;
    const tex = must(gl.createTexture(), 'texture');
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, image.width, image.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, image.data);
    if (small) {
      smallerOnes(image).forEach((one, i) => {
        gl.texImage2D(gl.TEXTURE_2D, i + 1, gl.RGBA8, one.width, one.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, one.data);
      });
    } else gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAX_LEVEL, 0);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    const wrap = repeat ? gl.REPEAT : gl.CLAMP_TO_EDGE;
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap);
    return tex;
  }

  private depthTexture(width: number, height: number, compared: boolean): WebGLTexture {
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE0);
    const depth = must(gl.createTexture(), 'texture');
    gl.bindTexture(gl.TEXTURE_2D, depth);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH_COMPONENT24, width, height);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, compared ? gl.LINEAR : gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, compared ? gl.LINEAR : gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    if (!compared) return depth;
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL);
    return depth;
  }

  createTexture(handle: number, image: ImageData8, repeat: boolean, small: boolean): void {
    this.textures.set(handle, { texture: this.uploadTexture(image, repeat, small), repeat });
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
    let skin: WebGLBuffer | undefined;
    this.warm(mesh.skin !== undefined);
    if (mesh.skin) {
      skin = must(gl.createBuffer(), 'buffer');
      gl.bindBuffer(gl.ARRAY_BUFFER, skin);
      gl.bufferData(gl.ARRAY_BUFFER, mesh.skin.bends, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(4);
      gl.vertexAttribIPointer(4, 4, gl.UNSIGNED_BYTE, SKIN_VERTEX_STRIDE, 0);
      gl.enableVertexAttribArray(5);
      gl.vertexAttribPointer(5, 4, gl.UNSIGNED_BYTE, true, SKIN_VERTEX_STRIDE, 4);
    }
    gl.bindVertexArray(null);
    const indexType = mesh.indices instanceof Uint16Array ? gl.UNSIGNED_SHORT : gl.UNSIGNED_INT;
    this.meshes.set(handle, { vao, vbo, ibo, skin, indexType, indexCount: mesh.indices.length });
  }

  destroyMesh(handle: number): void {
    const m = this.meshes.get(handle);
    if (m) {
      this.gl.deleteVertexArray(m.vao);
      this.gl.deleteBuffer(m.vbo);
      this.gl.deleteBuffer(m.ibo);
      if (m.skin) this.gl.deleteBuffer(m.skin);
    }
    this.meshes.delete(handle);
  }

  /** A place for the shadows, as large as they are to be. There is one, and it is made anew when the size changes. */
  private shadows(size: number): DepthPicture {
    if (this.shadowMap?.width !== size) this.shadowMap = this.depthPicture(this.shadowMap, size, size, true);
    return this.shadowMap;
  }

  private depthPicture(old: DepthPicture | undefined, width: number, height: number, compared: boolean): DepthPicture {
    const gl = this.gl;
    if (old) {
      gl.deleteFramebuffer(old.fbo);
      gl.deleteTexture(old.depth);
    }
    const depth = this.depthTexture(width, height, compared);
    const fbo = must(gl.createFramebuffer(), 'framebuffer');
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, depth, 0);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw new Error('WebGL2: incomplete framebuffer for shadows');
    return { fbo, depth, width, height };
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
    const gl = this.gl;
    // A picture that is made is bound to the unit in use. The first is bound anew for every draw; what the others have must stay.
    gl.activeTexture(gl.TEXTURE0);
    const samples = role === 'many' ? Math.min(4, gl.getParameter(gl.MAX_SAMPLES) as number) : 0;
    const fbo = must(gl.createFramebuffer(), 'framebuffer');
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    const buffer = (format: number, attachment: number): WebGLRenderbuffer => {
      const it = must(gl.createRenderbuffer(), 'renderbuffer');
      gl.bindRenderbuffer(gl.RENDERBUFFER, it);
      if (samples) gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, format, w, h);
      else gl.renderbufferStorage(gl.RENDERBUFFER, format, w, h);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, attachment, gl.RENDERBUFFER, it);
      return it;
    };
    const buffers: WebGLRenderbuffer[] = [];
    let color: WebGLTexture | undefined;
    if (samples) buffers.push(buffer(gl.RGBA8, gl.COLOR_ATTACHMENT0));
    else {
      color = must(gl.createTexture(), 'texture');
      gl.bindTexture(gl.TEXTURE_2D, color);
      gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, w, h);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, color, 0);
    }
    if (samples || role === 'scene' || role === 'mirror' || role === 'beyond') buffers.push(buffer(gl.DEPTH_COMPONENT24, gl.DEPTH_ATTACHMENT));
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw new Error('WebGL2: incomplete framebuffer');
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    t = { fbo, color, buffers, width: w, height: h, used: this.frame };
    this.targets.set(key, t);
    for (const [oldKey, old] of this.targets) {
      if (this.targets.size <= MAX_CACHED_TARGETS) break;
      if (old.used === this.frame) continue;
      gl.deleteFramebuffer(old.fbo);
      if (old.color) gl.deleteTexture(old.color);
      for (const b of old.buffers) gl.deleteRenderbuffer(b);
      this.targets.delete(oldKey);
    }
    return t;
  }

  get cachedTargets(): number {
    return this.targets.size;
  }

  beginFrame(width: number, height: number, picture: Picture | undefined): void {
    this.outW = width;
    this.outH = height;
    this.outputCleared = false;
    this.picture = picture;
    this.side = 'picture';
    this.frame++;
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

  /** Lays a target on the picture of the frame, or on the canvas when the frame has none. */
  private composite(t: Target, rect: NdcRect, laid: Laid = 'over'): void {
    const gl = this.gl;
    const picture = this.picture;
    if (picture) {
      const to = this.target(this.side, picture.width, picture.height);
      gl.bindFramebuffer(gl.FRAMEBUFFER, to.fbo);
      gl.viewport(0, 0, to.width, to.height);
      this.lay(t, [-1, -1, 1, 1], laid, laid === 'evened' || (picture.smooth && t.height !== to.height));
    } else {
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, this.outW, this.outH);
      this.lay(t, rect, laid, laid === 'evened');
    }
  }

  goOn(on: Picture | undefined): void {
    const { gl, picture, side, outputCleared } = this;
    this.picture = on;
    this.side = 'picture';
    this.outputCleared = false;
    if (!picture || !outputCleared) return;
    const from = this.target(side, picture.width, picture.height);
    const to = on && this.target('picture', on.width, on.height);
    gl.bindFramebuffer(gl.FRAMEBUFFER, to?.fbo ?? null);
    gl.viewport(0, 0, to?.width ?? this.outW, to?.height ?? this.outH);
    this.lay(from, on ? [-1, -1, 1, 1] : picture.rect, picture.enlarged ? 'enlarged' : 'over', picture.smooth);
  }

  /** The program that lays a target; made when it is needed first. */
  private layProgram(laid: Laid): { program: WebGLProgram; rect: WebGLUniformLocation | null } {
    const gl = this.gl;
    const name = laid === 'evened' || laid === 'enlarged' ? laid : 'plain';
    let made = this.layPrograms.get(name);
    if (!made) {
      const it = program(gl, compositeVert, { plain: compositeFrag, evened: evenedFrag, enlarged: enlargedFrag }[name], `composite-${name}`);
      gl.useProgram(it);
      gl.uniform1i(gl.getUniformLocation(it, 'uSrc'), 0);
      made = { program: it, rect: gl.getUniformLocation(it, 'uRect') };
      this.layPrograms.set(name, made);
    }
    return made;
  }

  private lay(t: Target, rect: NdcRect, laid: Laid, smooth: boolean): void {
    const gl = this.gl;
    if (!t.color) throw new Error('WebGL2: a target that cannot be read');
    if (!this.outputCleared) {
      gl.clearColor(0, 0, 0, 1);
      gl.clear(gl.COLOR_BUFFER_BIT);
      this.outputCleared = true;
    }
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);
    // What is enlarged is a whole picture, and nothing is under it.
    if (laid === 'enlarged') gl.disable(gl.BLEND);
    else gl.enable(gl.BLEND);
    if (laid === 'light') gl.blendFuncSeparate(gl.DST_COLOR, gl.ZERO, gl.ZERO, gl.ONE);
    else gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    const it = this.layProgram(laid);
    gl.useProgram(it.program);
    gl.uniform4f(it.rect, rect[0], rect[1], rect[2], rect[3]);
    this.source(0, t.color, smooth ? this.linear : null);
    this.four();
  }

  /** The picture that a shader reads at place `unit`; with no sampler, as the picture itself says. */
  private source(unit: number, texture: WebGLTexture, sampler: WebGLSampler | null): void {
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.bindSampler(unit, sampler);
  }

  private four(): void {
    const gl = this.gl;
    gl.bindVertexArray(this.emptyVao);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.bindVertexArray(null);
    gl.bindSampler(0, null);
    gl.bindSampler(1, null);
  }

  private blend(mode: number): void {
    const gl = this.gl;
    if (mode === 1) gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE, gl.ZERO, gl.ONE);
    else gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  }

  spritePass({ batch, width, height, filter, clear, textureFor, rect }: SpritePassInput): void {
    const gl = this.gl;
    const { header } = batch;
    const t = this.target('pass', width, height);
    this.bindTarget(t, clear, false);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);
    if (batch.indexCount > 0) {
      gl.useProgram(filter === 'none' ? this.spriteProg : this.smoothProg);
      gl.bindBuffer(gl.UNIFORM_BUFFER, this.spriteUbo);
      gl.bufferSubData(gl.UNIFORM_BUFFER, 0, new Float32Array([header.virtualWidth, header.virtualHeight, filter === 'smooth' ? 1 : 0, 0]));
      gl.bindBufferBase(gl.UNIFORM_BUFFER, 0, this.spriteUbo);
      gl.bindVertexArray(this.spriteVao);
      this.giveRects(filter === 'none' ? undefined : batch);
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
        this.blend(b.blend);
        gl.bindTexture(gl.TEXTURE_2D, tex.texture);
        gl.drawElements(gl.TRIANGLES, b.indexCount, gl.UNSIGNED_INT, b.firstIndex * 4);
      }
      gl.bindVertexArray(null);
    }
    this.composite(t, rect);
  }

  private giveRects(batch: SpriteBatchOutput | undefined): void {
    const gl = this.gl;
    if (!batch?.rects) {
      gl.disableVertexAttribArray(3);
      return;
    }
    gl.enableVertexAttribArray(3);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.rectVbo);
    const bytes = batch.vertexCount * SPRITE_RECT_STRIDE;
    if (bytes > this.rectSize) {
      this.rectSize = 2 ** Math.ceil(Math.log2(bytes));
      gl.bufferData(gl.ARRAY_BUFFER, this.rectSize, gl.DYNAMIC_DRAW);
    }
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, batch.rects, 0, batch.vertexCount * 4);
  }

  scenePass(input: ScenePassInput): void {
    const gl = this.gl;
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LESS);
    gl.depthMask(true);
    gl.disable(gl.BLEND);
    gl.frontFace(gl.CCW);
    gl.cullFace(gl.BACK);
    gl.bindBuffer(gl.UNIFORM_BUFFER, this.frameUbo);
    gl.bufferSubData(gl.UNIFORM_BUFFER, 0, input.frameUniforms);
    gl.bindBufferBase(gl.UNIFORM_BUFFER, 1, this.frameUbo);
    // What an earlier pass has shown must not be read while it is drawn again.
    this.source(3, this.black, null);
    this.source(4, this.black, null);
    this.source(6, this.black, null);
    this.giveDraws(input);
    if (input.boneCount > 0) this.writeBones(input.bones, input.boneCount);
    let shadow = this.noShadow;
    if (input.shadowSize > 0) {
      const map = this.shadows(input.shadowSize);
      this.source(1, this.noShadow, null);
      gl.bindFramebuffer(gl.FRAMEBUFFER, map.fbo);
      gl.viewport(0, 0, map.width, map.height);
      gl.clearDepth(1);
      gl.clear(gl.DEPTH_BUFFER_BIT);
      this.drawRuns(input, input.runs.sun, 'sun', true);
      shadow = map.depth;
    }
    if (input.mirrored) {
      const { width, height, here, beyond } = input.mirrored;
      this.source(1, shadow, null);
      const seen = [this.drawMirrored('mirror', width, height, here, input), beyond && this.drawMirrored('beyond', width, height, beyond, input)];
      seen.forEach((it, i) => {
        if (it?.color) this.source(3 + i, it.color, this.linear);
      });
      gl.bindBuffer(gl.UNIFORM_BUFFER, this.frameUbo);
      gl.bufferSubData(gl.UNIFORM_BUFFER, 0, input.frameUniforms);
    }
    const t = this.target('scene', input.width, input.height);
    const to = input.antialias ? this.target('many', input.width, input.height) : t;
    this.bindTarget(to, input.clear, true);
    // What is nearest in each pixel, so that no colour is worked out that nobody sees. A little farther away than it is: a card may
    // round the same corner in another way when it is drawn again.
    gl.colorMask(false, false, false, false);
    gl.enable(gl.POLYGON_OFFSET_FILL);
    gl.polygonOffset(0.05, 4);
    this.drawRuns(input, input.runs.first, 'first');
    gl.disable(gl.POLYGON_OFFSET_FILL);
    gl.colorMask(true, true, true, true);
    if (input.contact) this.source(6, this.farFrom(to), null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, to.fbo);
    this.source(1, shadow, null);
    gl.depthFunc(gl.LEQUAL);
    this.drawRuns(input, input.runs.here, 'colour');
    this.drawThrough(input, 'here');
    if (input.billboards) this.drawBillboards(input.billboards, input);
    gl.bindVertexArray(null);
    for (const unit of [0, 3, 4, 5, 6]) gl.bindSampler(unit, null);
    if (to !== t) {
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, to.fbo);
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, t.fbo);
      gl.blitFramebuffer(0, 0, t.width, t.height, 0, 0, t.width, t.height, gl.COLOR_BUFFER_BIT, gl.NEAREST);
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
    }
    this.composite(t, input.rect, input.evened ? 'evened' : 'over');
  }

  /** How far away everything in a target is, as a texture: a copy, because nothing is read from what is drawn on. */
  private farFrom(it: Target): WebGLTexture {
    const gl = this.gl;
    const { width, height } = it;
    if (this.farMap?.width !== width || this.farMap.height !== height) this.farMap = this.depthPicture(this.farMap, width, height, false);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, it.fbo);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, this.farMap.fbo);
    gl.blitFramebuffer(0, 0, width, height, 0, 0, width, height, gl.DEPTH_BUFFER_BIT, gl.NEAREST);
    return this.farMap.depth;
  }

  private drawMirrored(role: 'mirror' | 'beyond', width: number, height: number, uniforms: Float32Array<ArrayBuffer>, input: ScenePassInput): Target {
    const gl = this.gl;
    const t = this.target(role, width, height);
    this.bindTarget(t, input.clear, true);
    gl.bindBuffer(gl.UNIFORM_BUFFER, this.frameUbo);
    gl.bufferSubData(gl.UNIFORM_BUFFER, 0, uniforms);
    // Both sides: seen from below, the far side of a thing closes the gap where it stands on the ground.
    this.drawRuns(input, input.runs[role], 'mirrored', true);
    this.drawThrough(input, role);
    if (input.billboards && role === 'mirror') this.drawBillboards(input.billboards, input);
    return t;
  }

  /** What is seen through, over all that is solid, the farthest first. */
  private drawThrough(input: ScenePassInput, part: 'here' | 'mirror' | 'beyond'): void {
    const gl = this.gl;
    const runs = input.runs.through[part];
    if (runs.length === 0) return;
    gl.enable(gl.BLEND);
    gl.depthMask(false);
    this.drawRuns(input, runs, 'through');
    gl.depthMask(true);
    gl.disable(gl.BLEND);
  }

  /** One order for each run; and what a run has in common with the one before it is not told again. */
  private drawRuns(input: ScenePassInput, runs: readonly Run[], job: Job, bothSides = false): void {
    const gl = this.gl;
    const coloured = job !== 'sun' && job !== 'first';
    const white = this.samplers[3] ?? null;
    let last: { program?: WebGLProgram; twoSides?: boolean; mesh?: GlMesh; pictures: (WebGLTexture | null)[]; sampler?: WebGLSampler | null } = {
      pictures: [],
    };
    for (const { kind, at, count } of runs) {
      const mesh = this.meshes.get(kind.meshHandle);
      if (!mesh) continue;
      const program = this.meshProgram(job, kind.bent, kind.holes);
      if (program !== last.program) gl.useProgram(program);
      const twoSides = bothSides || kind.doubleSided;
      if (twoSides !== last.twoSides) {
        if (twoSides) gl.disable(gl.CULL_FACE);
        else gl.enable(gl.CULL_FACE);
      }
      if (kind.clear) this.blend(kind.clear === 'light' ? 1 : 0);
      const tex = (kind.textureHandle && this.textures.get(kind.textureHandle)) || this.white;
      const filtered = input.smooth && tex !== this.white;
      const sampler = this.samplers[(filtered ? 2 : 0) + (tex.repeat ? 1 : 0)] ?? null;
      const other = sampler !== last.sampler;
      const pictures = [tex.texture];
      if (coloured) {
        pictures.push(
          (kind.glowHandle && this.textures.get(kind.glowHandle)?.texture) || this.black,
          (kind.detailHandle && this.textures.get(kind.detailHandle)?.texture) || this.black,
        );
        if (other || pictures[1] !== last.pictures[1]) this.source(5, pictures[1]!, sampler);
        if (pictures[2] !== last.pictures[2]) this.source(7, pictures[2]!, white);
      }
      if (other || pictures[0] !== last.pictures[0]) this.source(0, pictures[0]!, sampler);
      if (mesh !== last.mesh) gl.bindVertexArray(mesh.vao);
      last = { program, twoSides, mesh, pictures, sampler };
      gl.bindBufferRange(gl.UNIFORM_BUFFER, 2, this.drawUbo, at * DRAW_UNIFORM_STRIDE, MOST_IN_RUN * DRAW_UNIFORM_STRIDE);
      gl.drawElementsInstanced(gl.TRIANGLES, mesh.indexCount, mesh.indexType, 0, count);
    }
  }

  /** The numbers of all things at once. A shader is given room for as many as one order can draw, also after the last of them. */
  private giveDraws(input: ScenePassInput): void {
    const gl = this.gl;
    const bytes = (input.drawCount + MOST_IN_RUN) * DRAW_UNIFORM_STRIDE;
    gl.bindBuffer(gl.UNIFORM_BUFFER, this.drawUbo);
    if (bytes > this.drawSize) this.drawSize = 2 ** Math.ceil(Math.log2(bytes));
    // A new one each time: the card may still read the old one, for the picture before this.
    gl.bufferData(gl.UNIFORM_BUFFER, this.drawSize, gl.DYNAMIC_DRAW);
    if (input.drawCount > 0) gl.bufferSubData(gl.UNIFORM_BUFFER, 0, input.drawUniforms, 0, (input.drawCount * DRAW_UNIFORM_STRIDE) / 4);
  }

  private drawBillboards(boards: BillboardBatch, input: ScenePassInput): void {
    const gl = this.gl;
    gl.useProgram(this.boardProg);
    gl.bindVertexArray(this.boardVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.looseVbo);
    gl.bufferData(gl.ARRAY_BUFFER, boards.vertices, gl.STREAM_DRAW, 0, boards.vertexCount * (BILLBOARD_VERTEX_STRIDE / 4));
    gl.disable(gl.CULL_FACE);
    gl.enable(gl.BLEND);
    gl.depthMask(false);
    for (const b of boards.batches) {
      const tex = b.atlasId === 0 ? this.white : this.textures.get(input.textureFor(b.atlasId));
      if (!tex) continue;
      this.blend(b.blend);
      this.source(0, tex.texture, input.smooth ? (b.repeat ? this.linearRepeat : this.linear) : b.repeat ? this.samplers[1]! : null);
      gl.drawArrays(gl.TRIANGLES, b.firstIndex, b.indexCount);
    }
    gl.depthMask(true);
    gl.disable(gl.BLEND);
  }

  lightsPass(input: LightsPassInput): void {
    const gl = this.gl;
    const t = this.target('pass', input.width, input.height);
    this.bindTarget(t, (input.ambient | 0xff000000) >>> 0, false);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);
    if (input.vertexCount > 0) {
      gl.useProgram(this.lightsProg);
      gl.uniform2f(this.lightsSizeLoc, input.virtualWidth, input.virtualHeight);
      gl.bindVertexArray(this.lightVao);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.looseVbo);
      gl.bufferData(gl.ARRAY_BUFFER, input.vertices, gl.STREAM_DRAW, 0, input.vertexCount * (LIGHT_VERTEX_STRIDE / 4));
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE);
      gl.drawArrays(gl.TRIANGLES, 0, input.vertexCount);
      gl.bindVertexArray(null);
    }
    this.composite(t, input.rect, 'light');
  }

  finishPass({ uniforms, glow }: FinishPassInput): void {
    const gl = this.gl;
    const picture = this.picture;
    if (!picture) throw new Error('a finish needs a picture');
    const from = this.target(this.side, picture.width, picture.height);
    if (!from.color) return;
    if (!this.outputCleared) {
      this.bindTarget(from, 0xff000000, false);
      this.outputCleared = true;
    }
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);
    gl.disable(gl.BLEND);
    let shining = from.color;
    if (glow) {
      const a = this.target('glow', glow.width, glow.height);
      const b = this.target('blur', glow.width, glow.height);
      const step = (prog: WebGLProgram, src: Target, to: Target, x: number, y: number, z: number): void => {
        gl.bindFramebuffer(gl.FRAMEBUFFER, to.fbo);
        gl.viewport(0, 0, to.width, to.height);
        gl.useProgram(prog);
        gl.uniform4f(gl.getUniformLocation(prog, 'uStep'), x, y, z, 0);
        if (src.color) this.source(0, src.color, this.linear);
        this.four();
      };
      step(this.brightProg, from, a, 1 / glow.width, 1 / glow.height, glow.threshold);
      step(this.blurProg, a, b, glow.stride / glow.width, 0, 0);
      step(this.blurProg, b, a, 0, glow.stride / glow.height, 0);
      if (a.color) shining = a.color;
    }
    this.side = this.side === 'picture' ? 'other' : 'picture';
    const to = this.target(this.side, picture.width, picture.height);
    gl.bindFramebuffer(gl.FRAMEBUFFER, to.fbo);
    gl.viewport(0, 0, to.width, to.height);
    gl.useProgram(this.finishProg);
    gl.bindBuffer(gl.UNIFORM_BUFFER, this.finishUbo);
    gl.bufferSubData(gl.UNIFORM_BUFFER, 0, uniforms);
    gl.bindBufferBase(gl.UNIFORM_BUFFER, 3, this.finishUbo);
    this.source(0, from.color, null);
    this.source(1, shining, this.linear);
    this.four();
  }

  async endFrame(capture: boolean): Promise<ImageData8 | undefined> {
    const gl = this.gl;
    if (this.picture) this.goOn(undefined);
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
