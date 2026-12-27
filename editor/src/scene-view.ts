/**
 * The picture of a scene, in the browser: the engine's own core is loaded with the view copy of the project and makes the
 * frame, and the engine's own renderer draws it, so what the person sees is what the game draws. Nothing here decides how
 * anything looks. (It needs WebAssembly and WebGL2; the viewport keeps working on outlines when they are not there.)
 */
import { artFilesOf, type CellEdit, type FileContent, type Files, type RObject } from '@retro32/commands';
import { Renderer } from '@retro32/renderer';
import { type AssetEntry, bindAssets, GameCore, GameScreen, type ScreenState } from '@retro32/runtime';
import type { GameFrame, TextBox } from './geometry2d.ts';
import { type T3, T3_IDENTITY } from './geometry3d.ts';
import { EDITOR_LIMITS, type Game3D, game3DOf, gameFrameOf, packetFor2D, packetFor3D, snapsAt, type View2DParams, type View3DParams } from './packet-view.ts';
import { artOf } from './pictures.ts';

/**
 * The engine's own picture of the scene: its 2D frame (where its camera is, and the size of its picture) and its 3D pass, whichever of them the
 * project has, and where its texts are.
 */
export type Loaded = { ok: true; frame: GameFrame | undefined; game3d: Game3D | undefined; texts: ReadonlyMap<number, TextBox> } | { ok: false; error: string };
export type Drawn = { ok: true; sprites: number; leftOut: boolean } | NotDrawn;
export type Drawn3D = { ok: true; draws: number; picture: { width: number; height: number } } | NotDrawn;
/** `lost`: the browser has taken the graphics away (see `ScenePicture.loss`). */
interface NotDrawn {
  ok: false;
  error: string;
  lost?: true | undefined;
}

export interface PictureEvents {
  onWarning(message: string): void;
  /** The browser has taken the graphics away or given them back: `loss` says which, and everything has to be drawn again. */
  onChange(): void;
}

/** What the scene view says while the browser has taken its graphics away. */
const LOST_NOTES: Readonly<Record<Exclude<ScreenState, 'shown'>, string>> = {
  away: 'The browser has lost the picture of the scene and is getting it back.',
  gone: 'The browser took the graphics away from this page and does not give them back. You can still select things on their outlines and change them. To see the picture again, load the page again: nothing of your project is lost.',
};

/** The most entities that one question to the engine may name. */
const MOST_ASKED = 64;

const message = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** The entities of the scene that the core starts which have a component. */
function having(project: RObject, component: string): number[] {
  const scenes = (project.scenes ?? []) as unknown as readonly { id: string; entities: readonly { id: number; components: object }[] }[];
  const shown = scenes.find((s) => s.id === project.entryScene) ?? scenes[0];
  return shown?.entities.filter((e) => component in e.components).map((e) => e.id) ?? [];
}

export class ScenePicture {
  private readonly screen: GameScreen;
  private readonly core: GameCore;
  private base: Uint8Array | undefined;
  /**
   * The scene has tile maps or layers that repeat, or lamps: the engine makes a frame with only what the game's camera sees of them, so it is asked
   * again for each view.
   */
  private endless = false;
  private assetsKey: string | undefined;
  private pictures: readonly (FileContent | undefined)[] = [];
  private assetError: string | undefined;
  /** Why the engine did not take the project the last time (its own words), so that the viewport can say it instead of "no picture yet". */
  private loadError: string | undefined;

  private constructor(screen: GameScreen, core: GameCore) {
    this.screen = screen;
    this.core = core;
  }

  /** Makes the picture on a canvas in `box` and starts the core from `wasmUrl`. Rejects (with a sentence) when either is not available. */
  static async create(box: HTMLElement, wasmUrl: string, { onWarning, onChange }: PictureEvents): Promise<ScenePicture> {
    const canvas = document.createElement('canvas');
    canvas.className = 'vp-picture';
    box.replaceChildren(canvas);
    // WebGL2 is asked for by name: the editor's picture is the same on every backend, and a fallback from WebGPU would only add warnings.
    const make: typeof Renderer.create = (on, opts) => Renderer.create(on, { ...opts, limits: EDITOR_LIMITS });
    const [made, loaded] = await Promise.allSettled([
      GameScreen.create(canvas, { make, backend: 'webgl2', onWarning, onState: onChange }),
      GameCore.fromUrl(wasmUrl),
    ]);
    if (made.status === 'fulfilled' && loaded.status === 'fulfilled') return new ScenePicture(made.value, loaded.value);
    // One of the two failed: let go of the other one, and say what went wrong.
    if (made.status === 'fulfilled') made.value.destroy();
    throw made.status === 'rejected' ? made.reason : (loaded as PromiseRejectedResult).reason;
  }

  /**
   * Gives the core the project as the viewport shows it. The art is bound again only when the project's asset list or a picture changed.
   * Returns what the game's own frame holds (where its 2D camera is and the size of its picture, and its 3D pass), or why the core
   * did not take the project. `need` is what the viewport cannot do without: the 2D viewport a 2D frame, the 3D viewport a 3D pass. The studio of
   * a cinematic shows the picture of the game as it is, at any size (`moment` and `drawGame`), and needs neither.
   */
  load(project: RObject, files: Files, need: '2d' | '3d' | 'film' = '2d'): Loaded {
    const assets = (project.assets ?? []) as unknown as readonly AssetEntry[];
    const key = JSON.stringify(assets);
    // The files are compared as they are held: a picture that nobody changed is the same object, which costs nothing to compare.
    const used = artFilesOf(project).map((source) => files.get(source));
    if (key !== this.assetsKey || used.length !== this.pictures.length || used.some((t, i) => t !== this.pictures[i])) {
      this.assetsKey = key;
      this.pictures = used;
      this.assetError = undefined;
      // This is done before `show` returns, and once more whenever the browser has lost the graphics and got them back.
      const shown = this.screen.show({
        into: (renderer) => {
          renderer.fit = need === 'film';
          try {
            const { art, problems } = artOf(project, files);
            if (problems.length > 0) this.assetError = `${problems[0]}${problems.length > 1 ? ` (and ${problems.length - 1} more)` : ''}`;
            bindAssets(renderer, assets, art);
          } catch (e) {
            this.assetError ??= message(e);
          }
        },
      });
      // With no graphics there is nothing to show it on, which `loss` says.
      shown.catch(() => undefined);
    }
    try {
      this.core.load(JSON.stringify(project));
      this.base = this.core.packet(1).slice();
      this.endless = ['Tilemap2D', 'Parallax2D', 'Light'].some((name) => having(project, name).length > 0);
      this.loadError = undefined;
    } catch (e) {
      this.base = undefined;
      this.loadError = message(e);
      return { ok: false, error: this.loadError };
    }
    const frame = gameFrameOf(this.base);
    const game3d = game3DOf(this.base);
    if (need === 'film') return { ok: true, frame, game3d, texts: new Map() };
    if (need === '2d' ? !frame : !game3d) {
      this.base = undefined;
      this.loadError = need === '2d' ? 'the engine made no 2D picture for this scene' : 'the engine made no 3D picture for this scene';
      return { ok: false, error: this.loadError };
    }
    const boxes = new Map<number, TextBox>();
    for (const id of having(project, 'Text2D')) {
      const box = this.core.textBox(id);
      if (box) boxes.set(id, box);
    }
    return { ok: true, frame, game3d, texts: boxes };
  }

  /** Puts tiles into a map of the loaded scene, for a stroke that is not in the project yet. Loading the scene again takes them away. */
  paint(entity: number, edits: readonly CellEdit[]): void {
    if (this.base) for (const [column, row, tile] of edits) this.core.scriptSetTile(entity, column, row, tile);
  }

  /** Draws the loaded scene through the viewport's camera. The drawing is issued before this returns a promise; the promise says how it went. */
  async draw(view: View2DParams): Promise<Drawn> {
    const base = this.base;
    if (!base) return { ok: false, error: this.loadError ?? 'there is no picture to draw yet' };
    try {
      const seen = this.endless
        ? this.core.packetFor({ x: view.cx, y: view.cy, zoom: view.zoom, width: view.width, height: view.height, snap: snapsAt(view.zoom) })
        : base;
      const leftOut = this.endless && this.core.leftOut;
      const made = packetFor2D(seen, view);
      const result = await this.screen.render(made.packet);
      if (!result.ok) return { ok: false, error: this.assetError ?? result.error, lost: result.lost };
      return { ok: true, sprites: made.sprites, leftOut };
    } catch (e) {
      return { ok: false, error: message(e) };
    }
  }

  /** Draws the loaded scene's 3D pass through the viewport's camera (see `packetFor3D`). */
  async draw3D(view: View3DParams): Promise<Drawn3D> {
    const base = this.base;
    if (!base) return { ok: false, error: this.loadError ?? 'there is no picture to draw yet' };
    try {
      const made = packetFor3D(base, view);
      const result = await this.screen.render(made.packet);
      if (!result.ok) return { ok: false, error: this.assetError ?? result.error, lost: result.lost };
      return { ok: true, draws: made.draws, picture: made.picture };
    } catch (e) {
      return { ok: false, error: message(e) };
    }
  }

  /** Lets the engine go on for some of its steps: a movement that is being played. */
  advance(steps: number): void {
    if (!this.base) return;
    for (let i = 0; i < steps; i++) this.core.step({ buttons: 0, move: [0, 0], look: [0, 0] });
    if (steps > 0) this.base = this.core.packet(1).slice();
  }

  /** Goes to a moment of the first cinematic of the loaded project, in a game that begins anew. `advance` goes on from there. */
  moment(seconds: number): void {
    if (!this.base) return;
    this.core.showCinematic(0, seconds);
    this.base = this.core.packet(1).slice();
  }

  /** Draws what the player sees, as the game draws it. */
  async drawGame(): Promise<{ ok: true } | NotDrawn> {
    if (!this.base) return { ok: false, error: this.loadError ?? 'there is no picture to draw yet' };
    const result = await this.screen.render(this.base);
    return result.ok ? { ok: true } : { ok: false, error: this.assetError ?? result.error, lost: result.lost };
  }

  /** The cameras of the game as they are in the last picture. */
  cameras(): { frame: GameFrame | undefined; game3d: Game3D | undefined } {
    return this.base ? { frame: gameFrameOf(this.base), game3d: game3DOf(this.base) } : { frame: undefined, game3d: undefined };
  }

  /** What is heard now, for a loudspeaker. */
  sounds(): Float64Array | undefined {
    return this.core.sounds();
  }

  /** Where the last picture is on the canvas, in canvas pixels. */
  get rect(): GameScreen['picture'] {
    return this.screen.picture;
  }

  /** Gives the canvas as many pixels as the page has under it. */
  fit(): void {
    this.screen.fit();
  }

  /** How many steps the engine makes in a second. */
  get stepHz(): number {
    return this.core.stepHz;
  }

  /** Where entities of the loaded scene are in the world, as the engine has them: also those that a movement has turned or moved. */
  placesOf(ids: readonly number[]): Map<number, T3> {
    const out = new Map<number, T3>();
    for (let i = 0; this.base && i < ids.length; i += MOST_ASKED) {
      const request = { op: 'inspect', fields: ['Transform3D'], ids: ids.slice(i, i + MOST_ASKED) };
      const reply = JSON.parse(this.core.scriptCall(JSON.stringify(request))) as {
        entities?: { id: number; components: { Transform3D?: Partial<T3> & { world?: T3 } } }[];
      };
      for (const e of reply.entities ?? []) {
        const at = e.components.Transform3D;
        if (at) out.set(e.id, at.world ?? { ...T3_IDENTITY, ...at });
      }
    }
    return out;
  }

  /** What is wrong with the art of the project (a picture that is missing, a source this build does not know), or undefined. */
  get artProblem(): string | undefined {
    return this.assetError;
  }

  /** The canvas that is in the page now: it is another one after a loss of the graphics. */
  get canvas(): HTMLCanvasElement {
    return this.screen.canvas;
  }

  /** Why nothing can be drawn just now, for the person: the browser has taken the graphics away. */
  get loss(): string | undefined {
    const { state } = this.screen;
    return state === 'shown' ? undefined : LOST_NOTES[state];
  }

  destroy(): void {
    this.screen.destroy();
  }
}
