/**
 * What shows a game, and goes on showing it when the browser takes the graphics away. That can happen at any time: another program needed
 * them, their driver was started again, a phone wanted its memory back while the page was in the background. Everything that was on the
 * graphics card is gone then, and nothing else is. The game itself is in its Worker and waits (`GameHost.hold`) until there is a picture again.
 *
 * A canvas belongs for good to the kind of graphics that was asked for on it first, and whether a lost one ever works again is up to the
 * browser. So a new canvas takes the place of the old one, with a new renderer on it that is made as the first one was (WebGPU, and WebGL2
 * when that does not work), and the page puts the art of the game into it again.
 */
import type { BackendPreference, CardWish, FrameStats, ImageData8, Quality, Renderer, RenderResult } from '@retro32/renderer';
import type { ResourceKind } from '@retro32/renderer/resources';

/** `shown`: the game is drawn. `away`: the graphics are gone and are being made again. `gone`: that has failed, until somebody calls `retry()`. */
export type ScreenState = 'shown' | 'away' | 'gone';

/** What a page says when the graphics do not come back, next to a button that tries again. */
export const SCREEN_GONE =
  'The browser took the graphics away and does not give them back. The game waits where it is. Close other tabs or programs that draw a lot, then try again.';

/** What a game is drawn with. */
export interface Art {
  /** Puts it into a renderer, at least what the next picture needs. It is called again for each new one, so it must be able to do it twice. */
  into(renderer: Renderer): void | Promise<void>;
  /** The game is in another scene now. */
  enter?(scene: string): void;
  /** Gets something that a picture needs and that is not in the renderer. */
  fetch?(missing: { kind: ResourceKind; id: number }): Promise<void>;
  /** Another game is shown. */
  close?(): void;
}

export interface ScreenOptions {
  /** Makes a renderer: `Renderer.create`. (It is handed over because it brings the shaders with it, which only a page needs.) */
  make: typeof Renderer.create;
  backend?: BackendPreference | undefined;
  /** Which graphics card the page would like, on a computer that has two. */
  card?: CardWish | undefined;
  onWarning?: ((message: string) => void) | undefined;
  /** What the page has to tell the person who plays, and when the game has to wait. `why` is the browser's own reason, for a person who repairs it. */
  onState?: ((state: ScreenState, why: string) => void) | undefined;
  /** Another canvas is in the place of the one before: whoever listened on that one listens on this one now. */
  onCanvas?: ((canvas: HTMLCanvasElement) => void) | undefined;
  /** A picture waits for something that has to be loaded first, and the game with it; then that it does not wait any more. A short wait is not told. */
  onWait?: ((waiting: boolean) => void) | undefined;
  /** What a picture needs could not be loaded. It is tried again when the promise resolves. Without this the picture fails. */
  onMissing?: ((why: Error) => Promise<void>) | undefined;
}

/** A wait that is longer than this is told (ms). */
const WAIT_MS = 150;

/** The pauses before each try to make the graphics again, in ms. A browser whose graphics have just crashed needs a few of them. */
const TRIES = [0, 250, 500, 1000, 2000, 4000];
/** A try that takes longer than this has failed. */
const TRY_MS = 10_000;
/** Graphics that are lost again and again: after so many times within a minute, WebGPU is not asked for again, and then nothing is. */
const OFTEN = { within: 60_000, webgpu: 2, any: 5 };

const messageOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** Resolves when somebody looks at the page: what is made in the background, a phone takes away again. */
function seen(): Promise<void> {
  return new Promise((ok) => {
    const look = (): void => {
      if (document.visibilityState === 'hidden') return;
      document.removeEventListener('visibilitychange', look);
      ok();
    };
    document.addEventListener('visibilitychange', look);
    look();
  });
}

/** Gives a canvas as many pixels as the screen has under it. */
export function fitCanvas(canvas: HTMLCanvasElement): void {
  const dense = window.devicePixelRatio || 1;
  const { width, height } = canvas.getBoundingClientRect();
  const size = [width, height].map((side) => Math.max(1, Math.round(side * dense))) as [number, number];
  // A canvas that is given a size is empty afterwards, even when it is the size that it had.
  if (canvas.width !== size[0]) canvas.width = size[0];
  if (canvas.height !== size[1]) canvas.height = size[1];
}

export class GameScreen {
  /** The canvas that is in the page now. */
  canvas: HTMLCanvasElement;
  renderer: Renderer;
  state: ScreenState = 'shown';
  /** Why the graphics are not there. */
  why = '';
  private readonly opts: ScreenOptions;
  private backend: BackendPreference;
  private art: Art | undefined;
  private closed = false;
  /** When the graphics were lost, in the last minute. */
  private losses: number[] = [];
  /** How much is drawn, as it was asked for last; a renderer that comes after a loss gets it too. */
  private wanted: Readonly<Quality> | undefined;
  /** Frames that the browser has not finished; one that has lost the graphics may never do it. */
  private readonly drawing = new Set<(result: RenderResult) => void>();
  private readonly waiting: { ok: () => void; fail: (e: Error) => void }[] = [];

  private constructor(canvas: HTMLCanvasElement, renderer: Renderer, opts: ScreenOptions) {
    this.canvas = canvas;
    this.renderer = renderer;
    this.opts = opts;
    this.backend = opts.backend ?? 'auto';
  }

  /** Makes the graphics on `canvas`. Rejects when the browser has none (that is no loss: there never were any). */
  static async create(canvas: HTMLCanvasElement, opts: ScreenOptions): Promise<GameScreen> {
    let screen: GameScreen | undefined;
    const renderer = await makeOn(canvas, opts.backend ?? 'auto', opts, (made, why) => {
      if (screen && screen.renderer === made) screen.lose(why);
    });
    screen = new GameScreen(canvas, renderer, opts);
    if (renderer.lost) screen.lose(renderer.lost);
    return screen;
  }

  /** How much is drawn for the eye alone, by this renderer and all that come after it. */
  get quality(): Readonly<Quality> {
    return this.wanted ?? this.renderer.quality;
  }

  set quality(quality: Readonly<Quality>) {
    this.wanted = quality;
    this.renderer.quality = { ...quality };
  }

  /** Shows a game: `art` puts what it is drawn with into the renderer, now and for every renderer that comes after it. Rejects with what `art` throws. */
  async show(art: Art): Promise<void> {
    if (art !== this.art) this.art?.close?.();
    this.art = art;
    if (this.state === 'shown') {
      const { renderer } = this;
      try {
        renderer.resetSession();
        await art.into(renderer);
        return;
      } catch (e) {
        if (this.state === 'shown' && !(await renderer.isLost())) throw e;
        if (renderer === this.renderer) this.lose(messageOf(e));
      }
    }
    if (this.state === 'gone') this.retry();
    await this.back();
  }

  /** The game is in this scene from the next frame on. */
  enter(scene: string): void {
    this.art?.enter?.(scene);
  }

  /**
   * Draws a frame, and gets what it needs first if that is not here. While the graphics are not there the result says `lost`, which is nothing that
   * the frame can be blamed for.
   */
  async render(packet: Uint8Array, opts?: { capture?: boolean }): Promise<RenderResult> {
    let told = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      for (;;) {
        const { art } = this;
        const result = await this.draw(packet, opts);
        if (result.ok || !result.missing || !art?.fetch) return result;
        timer ??= setTimeout(() => {
          told = true;
          this.opts.onWait?.(true);
        }, WAIT_MS);
        try {
          await art.fetch(result.missing);
        } catch (e) {
          if (this.closed || art !== this.art) return result;
          const why = e instanceof Error ? e : new Error(String(e));
          if (!this.opts.onMissing) return { ok: false, error: why.message };
          await this.opts.onMissing(why);
        }
      }
    } finally {
      clearTimeout(timer);
      if (told) this.opts.onWait?.(false);
    }
  }

  private async draw(packet: Uint8Array, opts?: { capture?: boolean }): Promise<RenderResult> {
    if (this.state !== 'shown') return { ok: false, error: this.why, lost: true };
    const { renderer } = this;
    let answer: ((result: RenderResult) => void) | undefined;
    try {
      const result = await new Promise<RenderResult>((ok, fail) => {
        answer = ok;
        this.drawing.add(ok);
        renderer.render(packet, opts).then(ok, fail);
      });
      if (!result.ok && result.lost && renderer === this.renderer) this.lose(result.error);
      return result;
    } finally {
      if (answer) this.drawing.delete(answer);
    }
  }

  /** Draws a frame and gives its pixels. While the graphics are away it waits for them. */
  async capture(packet: Uint8Array): Promise<{ pixels: ImageData8; stats: FrameStats }> {
    for (;;) {
      const result = await this.render(packet, { capture: true });
      if (result.ok && result.pixels) return { pixels: result.pixels, stats: result.stats };
      if (result.ok || !result.lost) throw new Error(result.ok ? 'the renderer returned no pixels' : result.error);
      await this.back();
    }
  }

  /** Resolves when the game is shown, which it mostly is; rejects when the graphics do not come back. */
  back(): Promise<void> {
    if (this.state === 'shown') return Promise.resolve();
    if (this.state === 'gone') return Promise.reject(new Error(this.why));
    return new Promise((ok, fail) => this.waiting.push({ ok, fail }));
  }

  /** Tries once more to make the graphics, after it had failed. */
  retry(): void {
    if (this.state !== 'gone' || this.closed) return;
    this.losses = [];
    void this.again();
  }

  /** Gives the canvas as many pixels as the screen has under it. Call it when the page has another size, and draw again. */
  fit(): void {
    fitCanvas(this.canvas);
  }

  /** Where the last picture is on the canvas, in canvas pixels. */
  get picture(): Renderer['picture'] {
    return this.renderer.picture;
  }

  destroy(): void {
    this.closed = true;
    this.state = 'gone';
    this.why = 'the screen was closed';
    for (const { fail } of this.waiting.splice(0)) fail(new Error(this.why));
    this.renderer.destroy();
  }

  private set(state: ScreenState, why: string): void {
    this.state = state;
    this.why = why;
    if (state !== 'shown') for (const answer of this.drawing) answer({ ok: false, error: why, lost: true });
    if (state === 'shown') for (const { ok } of this.waiting.splice(0)) ok();
    if (state === 'gone') for (const { fail } of this.waiting.splice(0)) fail(new Error(why));
    this.opts.onState?.(state, why);
  }

  private lose(why: string): void {
    if (this.state !== 'shown' || this.closed) return;
    const now = performance.now();
    this.losses = [...this.losses.filter((t) => now - t < OFTEN.within), now];
    if (this.renderer.diagnostics.backend === 'webgpu' && this.backend === 'auto' && this.losses.length >= OFTEN.webgpu) {
      this.backend = 'webgl2';
      this.opts.onWarning?.(`WebGPU was lost ${this.losses.length} times within a minute; WebGL2 takes its place`);
    }
    if (this.losses.length > OFTEN.any) this.set('gone', why);
    else void this.again(why);
  }

  private async again(first = this.why): Promise<void> {
    let why = first;
    this.set('away', why);
    for (const pause of TRIES) {
      await new Promise((ok) => setTimeout(ok, pause));
      await seen();
      if (this.closed) return;
      try {
        await this.renew();
        if (!this.closed) this.set('shown', '');
        return;
      } catch (e) {
        why = messageOf(e);
        this.opts.onWarning?.(`the graphics did not come back: ${why}`);
      }
    }
    if (!this.closed) this.set('gone', why);
  }

  /** Puts a new canvas in the place of the old one, a new renderer on it, and the art into that. */
  private async renew(): Promise<void> {
    const old = this.canvas;
    const focused = document.activeElement === old;
    const canvas = old.cloneNode(false) as HTMLCanvasElement;
    old.replaceWith(canvas);
    this.renderer.destroy();
    this.canvas = canvas;
    if (focused) canvas.focus({ preventScroll: true });
    this.opts.onCanvas?.(canvas);
    const renderer = await makeOn(canvas, this.backend, this.opts, (made, why) => {
      if (this.renderer === made) this.lose(why);
    });
    if (this.closed) {
      renderer.destroy();
      return;
    }
    this.renderer = renderer;
    if (this.wanted) renderer.quality = { ...this.wanted };
    // Another game may be opened while the art of this one is put in.
    for (let done: Art | undefined; done !== this.art; ) {
      done = this.art;
      renderer.resetSession();
      await done?.into(renderer);
    }
    if (renderer.lost) throw new Error(renderer.lost);
  }
}

/** A renderer on a canvas that has none yet, within `TRY_MS`. (A loss before it is there is not told; its `lost` says it.) */
function makeOn(canvas: HTMLCanvasElement, backend: BackendPreference, opts: ScreenOptions, onLost: (made: Renderer, why: string) => void): Promise<Renderer> {
  let made: Renderer | undefined;
  return new Promise((ok, fail) => {
    let late = false;
    const timer = setTimeout(() => {
      late = true;
      fail(new Error(`the browser did not make the graphics in ${TRY_MS / 1000} seconds`));
    }, TRY_MS);
    const told = (why: string): void => {
      if (made) onLost(made, why);
    };
    opts.make(canvas, { backend, card: opts.card, ...(opts.onWarning ? { onWarning: opts.onWarning } : {}), onLost: told }).then(
      (renderer) => {
        clearTimeout(timer);
        made = renderer;
        if (late) renderer.destroy();
        else ok(renderer);
      },
      (e: unknown) => {
        clearTimeout(timer);
        fail(e);
      },
    );
  });
}
