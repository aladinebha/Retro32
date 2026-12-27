import assert from 'node:assert/strict';
import { afterEach, beforeEach, mock, test } from 'node:test';
import type { Renderer, RendererOptions, RenderResult } from '@retro32/renderer';
import { type Art, GameScreen, type ScreenOptions, type ScreenState } from './screen.ts';

/** As much of a page as the screen needs. */
class FakeCanvas {
  readonly name: string;
  focused = false;
  constructor(name: string) {
    this.name = name;
  }
  cloneNode(): FakeCanvas {
    return new FakeCanvas(`${this.name}'`);
  }
  replaceWith(fresh: FakeCanvas): void {
    page.canvas = fresh;
  }
  focus(): void {
    page.document.activeElement = this;
  }
}

const page = {
  canvas: new FakeCanvas('c'),
  document: { visibilityState: 'visible', activeElement: undefined as unknown, listeners: new Set<() => void>() },
  look(state: 'visible' | 'hidden'): void {
    page.document.visibilityState = state;
    for (const f of [...page.document.listeners]) f();
  },
};
Object.assign(globalThis, {
  document: Object.assign(page.document, {
    addEventListener: (_: string, f: () => void) => page.document.listeners.add(f),
    removeEventListener: (_: string, f: () => void) => page.document.listeners.delete(f),
  }),
});

const settle = async (): Promise<void> => {
  for (let i = 0; i < 30; i++) await Promise.resolve();
};
const pass = async (ms: number): Promise<void> => {
  mock.timers.tick(ms);
  await settle();
};

class FakeRenderer {
  readonly canvas: FakeCanvas;
  readonly diagnostics: { backend: string };
  readonly has: string[] = [];
  readonly drawn: number[] = [];
  lost: string | undefined;
  /** The graphics are gone, and the browser has not said so. */
  gone = false;
  destroyed = false;
  /** Frames get no answer. */
  silent = false;
  private readonly onLost: ((why: string) => void) | undefined;
  constructor(canvas: FakeCanvas, backend: string, opts: RendererOptions) {
    this.canvas = canvas;
    this.diagnostics = { backend };
    this.onLost = opts.onLost;
  }
  lose(why = 'taken away'): void {
    this.lost = why;
    this.onLost?.(why);
  }
  isLost(): Promise<boolean> {
    return Promise.resolve(this.gone || this.lost !== undefined);
  }
  resetSession(): void {
    this.has.length = 0;
  }
  put(what: string): void {
    if (this.gone) throw new Error('failed to create texture');
    this.has.push(what);
  }
  render(packet: Uint8Array): Promise<RenderResult> {
    if (this.silent) return new Promise(() => {});
    if (this.lost) return Promise.resolve({ ok: false, error: this.lost, lost: true });
    if (packet.length === 0) return Promise.resolve({ ok: false, error: 'an empty packet' });
    this.drawn.push(packet[0] as number);
    return Promise.resolve({ ok: true, stats: {} as never });
  }
  destroy(): void {
    this.destroyed = true;
  }
}

/** Every renderer that was made, the errors that the next ones make, and what the page was told. */
let made: FakeRenderer[];
let fails: string[];
let told: string[];
let canvases: string[];

async function screenOn(opts: Partial<ScreenOptions> = {}, backend = 'webgl2'): Promise<GameScreen> {
  page.canvas = new FakeCanvas('c');
  const make = async (canvas: FakeCanvas, o: RendererOptions): Promise<FakeRenderer> => {
    const error = fails.shift();
    if (error) throw new Error(error);
    const r = new FakeRenderer(canvas, o.backend === 'auto' ? backend : (o.backend ?? backend), o);
    made.push(r);
    return r;
  };
  return await GameScreen.create(page.canvas as unknown as HTMLCanvasElement, {
    make: make as unknown as typeof Renderer.create,
    onState: (state: ScreenState, why) => told.push(why ? `${state}: ${why}` : state),
    onCanvas: (c) => canvases.push((c as unknown as FakeCanvas).name),
    onWarning: (m) => told.push(`(${m})`),
    ...opts,
  });
}

const art = (what: string): Art => ({ into: (r) => (r as unknown as FakeRenderer).put(what) });
const last = (): FakeRenderer => made.at(-1) as FakeRenderer;

beforeEach(() => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  made = [];
  fails = [];
  told = [];
  canvases = [];
  page.document.visibilityState = 'visible';
  page.document.activeElement = undefined;
});
afterEach(() => mock.timers.reset());

test('after a loss the game is on a new canvas, with its art, and the frames go there', async () => {
  const screen = await screenOn();
  await screen.show(art('hero'));
  page.canvas.focus();
  assert.deepEqual(await screen.render(new Uint8Array([1])), { ok: true, stats: {} });
  const first = last();
  first.lose();
  assert.equal(screen.state, 'away');
  assert.deepEqual(await screen.render(new Uint8Array([2])), { ok: false, error: 'taken away', lost: true }, 'a frame that cannot be drawn is nobody’s fault');
  await pass(0);
  assert.equal(screen.state, 'shown');
  assert.deepEqual(told, ['away: taken away', 'shown']);
  assert.equal(made.length, 2);
  assert.deepEqual(last().has, ['hero']);
  assert.equal(first.destroyed, true, 'what the old one still held is let go');
  assert.equal(last().canvas, page.canvas, 'the new one draws on the canvas that is in the page');
  assert.equal(screen.canvas as unknown, page.canvas);
  assert.deepEqual(canvases, ["c'"]);
  assert.equal(page.document.activeElement, page.canvas, 'the keyboard stays with the game');
  await screen.render(new Uint8Array([3]));
  assert.deepEqual(last().drawn, [3]);
});

test('an error of a frame is still one, and so is one of the art', async () => {
  const screen = await screenOn();
  await screen.show(art('hero'));
  assert.deepEqual(await screen.render(new Uint8Array(0)), { ok: false, error: 'an empty packet' });
  await assert.rejects(
    screen.show({
      into: () => {
        throw new Error('no such picture');
      },
    }),
    /no such picture/,
  );
  assert.equal(screen.state, 'shown');
  assert.equal(made.length, 1);
});

test('it tries again when the browser is not ready yet, and gives up with a reason after about eight seconds', async () => {
  const screen = await screenOn();
  await screen.show(art('hero'));
  fails = ['not yet', 'not yet'];
  last().lose();
  await pass(0);
  assert.equal(screen.state, 'away');
  await pass(250);
  assert.equal(screen.state, 'away');
  await pass(500);
  assert.equal(screen.state, 'shown');
  assert.deepEqual(last().has, ['hero']);

  fails = Array(6).fill('blocked');
  last().lose('gone again');
  const back = screen.back().then(
    () => 'back',
    (e: Error) => e.message,
  );
  for (const ms of [0, 250, 500, 1000, 2000]) await pass(ms);
  assert.equal(screen.state, 'away');
  await pass(4000);
  assert.equal(screen.state, 'gone');
  assert.equal(await back, 'blocked');
  assert.equal(told.at(-1), 'gone: blocked');
  assert.deepEqual(await screen.render(new Uint8Array([1])), { ok: false, error: 'blocked', lost: true });

  screen.retry();
  await pass(0);
  assert.equal(screen.state, 'shown');
  assert.deepEqual(last().has, ['hero']);
});

test('in the background it waits until somebody looks at the page', async () => {
  const screen = await screenOn();
  await screen.show(art('hero'));
  page.look('hidden');
  last().lose();
  await pass(60_000);
  assert.equal(made.length, 1);
  page.look('visible');
  await settle();
  assert.equal(screen.state, 'shown');
  assert.equal(made.length, 2);
  assert.equal(page.document.listeners.size, 0);
});

test('a frame that the browser never finishes does not hold up the game', async () => {
  const screen = await screenOn();
  await screen.show(art('hero'));
  last().silent = true;
  const frame = screen.render(new Uint8Array([1]));
  await settle();
  last().lose();
  assert.deepEqual(await frame, { ok: false, error: 'taken away', lost: true });
  await pass(0);
  assert.equal(screen.state, 'shown');
});

test('a game that is opened while the graphics are away gets them when they are back', async () => {
  const screen = await screenOn();
  await screen.show(art('hero'));
  fails = ['not yet'];
  last().lose();
  await pass(0);
  let there = false;
  const shown = screen.show(art('boat')).then(() => {
    there = true;
  });
  await settle();
  assert.equal(there, false);
  await pass(250);
  await shown;
  assert.deepEqual(last().has, ['boat']);
});

test('a loss that shows first in an error of the art, before the browser says it, is a loss', async () => {
  const screen = await screenOn();
  last().gone = true;
  const shown = screen.show(art('hero'));
  await settle();
  assert.equal(screen.state, 'away');
  await pass(0);
  await shown;
  assert.deepEqual(last().has, ['hero']);
  assert.equal(made.length, 2);
  // The browser says it only now, about a renderer that nobody uses any more.
  made[0]?.lose();
  assert.equal(screen.state, 'shown');
});

test('a game that is opened after the graphics did not come back asks for them once more', async () => {
  const screen = await screenOn();
  await screen.show(art('hero'));
  fails = Array(6).fill('blocked');
  last().lose();
  for (const ms of [0, 250, 500, 1000, 2000, 4000]) await pass(ms);
  assert.equal(screen.state, 'gone');
  const shown = screen.show(art('boat'));
  await pass(0);
  await shown;
  assert.deepEqual(last().has, ['boat']);
});

test('WebGPU that is lost twice within a minute makes place for WebGL2; graphics that are always lost are given up', async () => {
  const screen = await screenOn({}, 'webgpu');
  await screen.show(art('hero'));
  assert.equal(last().diagnostics.backend, 'webgpu');
  last().lose();
  await pass(0);
  assert.equal(last().diagnostics.backend, 'webgpu', 'once can happen to anybody');
  last().lose();
  await pass(0);
  assert.equal(last().diagnostics.backend, 'webgl2');
  assert.ok(told.some((t) => /WebGL2 takes its place/.test(t)));
  for (let i = 0; i < 3; i++) {
    last().lose();
    await pass(0);
  }
  assert.equal(screen.state, 'shown');
  last().lose();
  await pass(0);
  assert.equal(screen.state, 'gone');
  assert.equal(made.length, 6);
  screen.retry();
  await pass(0);
  assert.equal(screen.state, 'shown');
});

test('a backend that was asked for by name is kept', async () => {
  const screen = await screenOn({ backend: 'webgpu' });
  await screen.show(art('hero'));
  for (let i = 0; i < 3; i++) {
    last().lose();
    await pass(0);
  }
  assert.equal(last().diagnostics.backend, 'webgpu');
});

test('a try that never ends has failed after ten seconds, and what it makes later is thrown away', async () => {
  let finish: (() => void) | undefined;
  let times = 0;
  const screen = await screenOn({
    make: (async (canvas: FakeCanvas, o: RendererOptions) => {
      const r = new FakeRenderer(canvas, 'webgl2', o);
      made.push(r);
      if (++times === 2) await new Promise<void>((ok) => (finish = ok));
      return r;
    }) as unknown as typeof Renderer.create,
  });
  await screen.show(art('hero'));
  last().lose();
  await pass(0);
  const slow = last();
  await pass(10_000);
  assert.equal(screen.state, 'away');
  await pass(250);
  assert.equal(screen.state, 'shown');
  finish?.();
  await settle();
  assert.equal(slow.destroyed, true);
  assert.deepEqual(slow.has, []);
  assert.deepEqual(last().has, ['hero']);
});

test('a screen that is closed makes nothing any more', async () => {
  const screen = await screenOn();
  await screen.show(art('hero'));
  fails = ['not yet'];
  last().lose();
  await pass(0);
  screen.destroy();
  await pass(10_000);
  assert.equal(made.length, 1);
  await assert.rejects(screen.back(), /closed/);
});

/** Art that has to be fetched: a renderer that misses number 7 until it is there. */
function late(screen: GameScreen, fetch: () => Promise<void>): void {
  const r = last();
  const draw = r.render.bind(r);
  r.render = (packet) => (r.has.includes('seven') ? draw(packet) : Promise.resolve({ ok: false, error: 'missing atlas 7', missing: { kind: 'atlas', id: 7 } }));
  void screen.show({
    into: () => {},
    fetch: async (missing) => {
      assert.deepEqual(missing, { kind: 'atlas', id: 7 });
      await fetch();
      r.put('seven');
    },
  });
}

test('a picture waits for what it needs, and a wait that is long enough to be seen is told', async () => {
  const waits: boolean[] = [];
  const screen = await screenOn({ onWait: (w) => waits.push(w) });
  let come = (): void => {};
  late(screen, () => new Promise((ok) => (come = ok)));
  const quick = screen.render(new Uint8Array([1]));
  await settle();
  come();
  assert.equal((await quick).ok, true);
  assert.deepEqual(waits, []);

  last().has.length = 0;
  const slow = screen.render(new Uint8Array([2]));
  await settle();
  mock.timers.tick(200);
  assert.deepEqual(waits, [true]);
  come();
  assert.equal((await slow).ok, true);
  assert.deepEqual(
    [waits, last().drawn],
    [
      [true, false],
      [1, 2],
    ],
  );
});

test('what cannot be loaded is asked for again when the page says so, and without a page that does the picture fails', async () => {
  let tries = 0;
  const asked: string[] = [];
  const screen = await screenOn({ onMissing: async (why) => void asked.push(why.message) });
  const fetch = async (): Promise<void> => {
    if (++tries < 3) throw new Error('no connection');
  };
  late(screen, fetch);
  assert.equal((await screen.render(new Uint8Array([1]))).ok, true);
  assert.deepEqual([tries, asked], [3, ['no connection', 'no connection']]);

  const plain = await screenOn();
  tries = 0;
  late(plain, fetch);
  assert.deepEqual(await plain.render(new Uint8Array([1])), { ok: false, error: 'no connection' });
});
