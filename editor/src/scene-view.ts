/**
 * The picture of a scene, in the browser: the engine's own core is loaded with the view copy of the project and makes the
 * frame, and the engine's own renderer draws it, so what the person sees is what the game draws. Nothing here decides how
 * anything looks. (It needs WebAssembly and WebGL2; the viewport keeps working on outlines when they are not there.)
 */
import type { RObject } from '@retro32/commands';
import { Renderer } from '@retro32/renderer';
import { type AssetEntry, bindAssets, GameCore } from '@retro32/runtime';
import type { GameFrame } from './geometry2d.ts';
import { EDITOR_LIMITS, gameFrameOf, packetFor2D, type View2DParams } from './packet-view.ts';

export type Loaded = { ok: true; frame: GameFrame } | { ok: false; error: string };
export type Drawn = { ok: true; sprites: number } | { ok: false; error: string };

const message = (e: unknown): string => (e instanceof Error ? e.message : String(e));

export class ScenePicture {
  private readonly renderer: Renderer;
  private readonly core: GameCore;
  private base: Uint8Array | undefined;
  private assetsKey: string | undefined;
  private assetError: string | undefined;

  private constructor(renderer: Renderer, core: GameCore) {
    this.renderer = renderer;
    this.core = core;
  }

  /** Makes the renderer on `canvas` and starts the core from `wasmUrl`. Rejects (with a sentence) when either is not available. */
  static async create(canvas: HTMLCanvasElement, wasmUrl: string, onWarning: (message: string) => void): Promise<ScenePicture> {
    // WebGL2 is asked for by name: the editor's picture is the same on every backend, and a fallback from WebGPU would only add warnings.
    const [made, loaded] = await Promise.allSettled([
      Renderer.create(canvas, { backend: 'webgl2', limits: EDITOR_LIMITS, onWarning }),
      GameCore.fromUrl(wasmUrl),
    ]);
    if (made.status === 'fulfilled' && loaded.status === 'fulfilled') return new ScenePicture(made.value, loaded.value);
    // One of the two failed: let go of the other one, and say what went wrong.
    if (made.status === 'fulfilled') made.value.destroy();
    throw made.status === 'rejected' ? made.reason : (loaded as PromiseRejectedResult).reason;
  }

  /**
   * Gives the core the project as the viewport shows it. The art is bound again only when the project's asset list changed.
   * Returns the game's own frame (where its camera is, and the size of its picture), or why the core did not take the project.
   */
  load(project: RObject): Loaded {
    const assets = (project.assets ?? []) as unknown as readonly AssetEntry[];
    const key = JSON.stringify(assets);
    if (key !== this.assetsKey) {
      this.assetsKey = key;
      this.assetError = undefined;
      try {
        this.renderer.resetSession();
        bindAssets(this.renderer, assets);
      } catch (e) {
        this.assetError = message(e);
      }
    }
    try {
      this.core.load(JSON.stringify(project));
      this.base = this.core.packet(1).slice();
    } catch (e) {
      this.base = undefined;
      return { ok: false, error: message(e) };
    }
    const frame = gameFrameOf(this.base);
    if (!frame) {
      this.base = undefined;
      return { ok: false, error: 'the engine made no 2D picture for this scene' };
    }
    return { ok: true, frame };
  }

  /** Draws the loaded scene through the viewport's camera. The drawing is issued before this returns a promise; the promise says how it went. */
  async draw(view: View2DParams): Promise<Drawn> {
    const base = this.base;
    if (!base) return { ok: false, error: 'there is no picture to draw yet' };
    try {
      const made = packetFor2D(base, view);
      const result = await this.renderer.render(made.packet);
      if (!result.ok) return { ok: false, error: this.assetError ?? result.error };
      return { ok: true, sprites: made.sprites };
    } catch (e) {
      return { ok: false, error: message(e) };
    }
  }

  /** The art of the project could not be made (a source this build does not know), or undefined. */
  get artProblem(): string | undefined {
    return this.assetError;
  }

  destroy(): void {
    this.renderer.destroy();
  }
}
