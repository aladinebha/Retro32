/** Contract implemented by the WebGPU and WebGL2 backends. */
import type { SpriteBatchOutput } from '../renderer-2d/sprite-batch.ts';
import type { BillboardBatch } from '../renderer-3d/billboard-batch.ts';
import type { Runs } from '../renderer-3d/runs.ts';
import type { ImageData8, MeshData } from './resources.ts';

export type BackendName = 'webgpu' | 'webgl2';

/** Output-space rectangle in normalised device coordinates: x0, y0 (bottom-left), x1, y1. */
export type NdcRect = [number, number, number, number];

/** A picture of the scene upside down, which the wet ground shows: the first is of what is here, the second of the other side. */
export interface Mirrored {
  width: number;
  height: number;
  /** Frame uniforms of their own. */
  here: Float32Array<ArrayBuffer>;
  beyond: Float32Array<ArrayBuffer> | undefined;
}

/**
 * How a pass that was drawn is laid on what is there: over it, or as light that falls on it. The other two lay it over that, too: `evened` smooths its
 * edges, and `enlarged` shows it larger along its edges and not across them.
 */
export type Laid = 'over' | 'light' | 'evened' | 'enlarged';

export interface ScenePassInput {
  width: number;
  height: number;
  /** RGBA8 clear colour, or undefined for transparent. */
  clear: number | undefined;
  frameUniforms: Float32Array<ArrayBuffer>;
  /** The numbers of all things, one after the other as `runs` counts them, and how many things there are. */
  drawUniforms: Float32Array<ArrayBuffer>;
  drawCount: number;
  runs: Runs;
  /** The matrices of the bones of all things, three rows of four numbers for each. */
  bones: Float32Array<ArrayBuffer>;
  boneCount: number;
  billboards: BillboardBatch | undefined;
  textureFor: (atlasId: number) => number;
  /** Textures are filtered. */
  smooth: boolean;
  /** Edges are smoothed while they are drawn, or in what was drawn. */
  antialias: boolean;
  evened: boolean;
  /** Pixels on a side of the picture that the sun takes; 0 = no shadows. */
  shadowSize: number;
  /** Whether the scene asks how far away everything is around a pixel, for the shade where things touch. */
  contact: boolean;
  /** Drawn before the scene. Nothing where no ground mirrors. */
  mirrored: Mirrored | undefined;
  rect: NdcRect;
}

export interface SpritePassInput {
  batch: SpriteBatchOutput;
  /** The size in which it is drawn. */
  width: number;
  height: number;
  /** `none`: a pixel of the sheet is a pixel or none. `smooth`: filtered. `sharp`: hard pixels at any size, whose edges are as wide as one pixel. */
  filter: 'none' | 'smooth' | 'sharp';
  clear: number | undefined;
  textureFor: (atlasId: number) => number;
  rect: NdcRect;
}

/** The lights of a 2D picture, as squares around them: x, y in virtual pixels; the place in the light, -1 to 1; red, green, blue. */
export const LIGHT_VERTEX_STRIDE = 28;

export interface LightsPassInput {
  width: number;
  height: number;
  virtualWidth: number;
  virtualHeight: number;
  /** RGBA8. */
  ambient: number;
  vertices: Float32Array<ArrayBuffer>;
  /** Six corners for each light. */
  vertexCount: number;
  rect: NdcRect;
}

/** Bytes of what a finish is told: four vec4 and 32 colours. */
export const FINISH_UNIFORM_SIZE = 576;

export interface FinishPassInput {
  uniforms: Float32Array<ArrayBuffer>;
  /** The size of the small picture that glows, from one place that the blur looks at to the next in its pixels, and how bright something must be. */
  glow: { width: number; height: number; stride: number; threshold: number } | undefined;
}

/** A picture of its own, in which the passes are put together before it is shown: only then can the whole of it be changed. */
export interface Picture {
  width: number;
  height: number;
  /** Where it is shown on the canvas. */
  rect: NdcRect;
  /** Filtered when it is shown larger or smaller. */
  smooth: boolean;
  /** Shown larger with a filter that looks for its edges. */
  enlarged: boolean;
}

export interface Backend {
  readonly name: BackendName;
  /** Human-readable notes about capabilities or degradations. */
  readonly notes: string[];
  /** Set once the browser has taken the device or context away; the backend draws nothing afterwards. */
  readonly lostReason: string | undefined;
  /** Whether that is why a call has just failed: a call may fail before the browser says that everything is gone. */
  isLost(): Promise<boolean>;
  /** Number of cached pass targets (bounded; see the backends). */
  readonly cachedTargets: number;
  /** `small`: also makes the picture in half its size, a quarter, and so on, for textures that are seen from far away. */
  createTexture(handle: number, image: ImageData8, repeat: boolean, small: boolean): void;
  destroyTexture(handle: number): void;
  createMesh(handle: number, mesh: MeshData): void;
  destroyMesh(handle: number): void;
  beginFrame(width: number, height: number, picture: Picture | undefined): void;
  spritePass(input: SpritePassInput): void;
  scenePass(input: ScenePassInput): void;
  lightsPass(input: LightsPassInput): void;
  /** Changes the picture so far; only in a frame that has a `Picture`. */
  finishPass(input: FinishPassInput): void;
  /** Shows the picture so far on another one, or on the canvas. What is drawn from now on goes there. */
  goOn(on: Picture | undefined): void;
  /**
   * Finishes the frame; when `capture` is true, resolves with the output
   * pixels (row 0 = top). Rejects if the GPU API reported an error for the
   * frame (WebGPU always; WebGL2 when capturing, since checking forces a sync).
   */
  endFrame(capture: boolean): Promise<ImageData8 | undefined>;
  destroy(): void;
}

/** What a backend tells the renderer while it is there. */
export interface BackendEvents {
  /** A problem or a degradation, in words. */
  onError(message: string): void;
  /** The browser has taken the graphics away, for the reason given. Not told by a backend that was destroyed. */
  onLost(reason: string): void;
}

export function rgbaToFloats(c: number): [number, number, number, number] {
  return [(c & 0xff) / 255, ((c >>> 8) & 0xff) / 255, ((c >>> 16) & 0xff) / 255, ((c >>> 24) & 0xff) / 255];
}
