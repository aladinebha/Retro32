/** Contract implemented by the WebGPU and WebGL2 backends. */
import type { SpriteBatchOutput } from '../renderer-2d/sprite-batch.ts';
import type { ImageData8, MeshData } from './resources.ts';

export type BackendName = 'webgpu' | 'webgl2';

/** Output-space rectangle in normalised device coordinates: x0, y0 (bottom-left), x1, y1. */
export type NdcRect = [number, number, number, number];

export interface ScenePassDraw {
  meshHandle: number;
  /** 0 = untextured (white). */
  textureHandle: number;
  doubleSided: boolean;
}

export interface ScenePassInput {
  width: number;
  height: number;
  /** RGBA8 clear colour, or undefined for transparent. */
  clear: number | undefined;
  frameUniforms: Float32Array<ArrayBuffer>;
  drawUniforms: Float32Array<ArrayBuffer>;
  draws: readonly ScenePassDraw[];
  rect: NdcRect;
}

export interface SpritePassInput {
  batch: SpriteBatchOutput;
  clear: number | undefined;
  textureFor: (atlasId: number) => number;
  rect: NdcRect;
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
  createTexture(handle: number, image: ImageData8, repeat: boolean): void;
  destroyTexture(handle: number): void;
  createMesh(handle: number, mesh: MeshData): void;
  destroyMesh(handle: number): void;
  beginFrame(width: number, height: number): void;
  spritePass(input: SpritePassInput): void;
  scenePass(input: ScenePassInput): void;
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
