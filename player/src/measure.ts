/**
 * The measuring copy of a published game (`retro32 publish --measure <file>`): this runs before the page of the game and watches it from outside while somebody
 * plays. After a minute of play it shows what it saw, as text to send to somebody. Then the same game can be measured in each of the looks, for a shorter
 * time each. It is never in the files that are given away.
 *
 * What it can see is what a page can see. The delay between a press and a picture ends when the page hands the picture to the browser: the screen and a
 * wireless keyboard take their time besides.
 */
const PLAY_MS = 60_000;
const LOOK_MS = 20_000;

/** The looks that the game is measured in, one after another. The second one says what the dearest parts of the first one cost. */
const STAGES = [
  { name: 'Modern', look: { preset: 'modern' } },
  { name: 'Modern without shadows, glow and smooth edges', look: { preset: 'modern', shadows: 'off', antialias: false, glow: 0 } },
  { name: 'PS1', look: { preset: 'ps1' } },
  { name: 'Game Boy', look: { preset: 'game-boy' } },
] as const;
/** Which of them this is; the page is loaded again for each. Without a number the game is as it was made. */
const KEPT = 'retro32/measured';
const stage = /^#look-(\d)$/.test(location.hash) ? Number(location.hash.slice(6)) : -1;
const current = STAGES[stage];

if (current) {
  // The game's own file is changed on its way from the page to the engine, and nowhere else.
  const decode = TextDecoder.prototype.decode;
  TextDecoder.prototype.decode = function (this: TextDecoder, ...args: Parameters<typeof decode>) {
    const text = decode.apply(this, args);
    if (!text.startsWith('{') || !text.includes('"schemaVersion"')) return text;
    const game = JSON.parse(text) as { settings: object; scenes: { look?: object }[] };
    for (const s of game.scenes) delete s.look;
    return JSON.stringify({ ...game, settings: { ...game.settings, look: current.look } });
  };
}

function keep(text: string): void {
  try {
    sessionStorage.setItem(KEPT, text);
  } catch {
    // This browser keeps nothing for such a page: every text has to be sent by itself.
  }
}
function kept(): string {
  try {
    return sessionStorage.getItem(KEPT) ?? '';
  } catch {
    return '';
  }
}

/** When each picture was handed to the browser, the time of the last frame callback before it, and the presses that wait for a picture. */
const pictures: number[] = [];
const delays: number[] = [];
let waiting: number[] = [];
let frameAt = 0;
let lastDraw = -1;
let playedMs = 0;
let ready = 0;
let pressed = 0;
let first = 0;
let context: AudioContext | undefined;
let meter: AnalyserNode | undefined;
let loudest = 0;
let kind = '';
let done = false;

const now = (): number => performance.now();
const hidden = (id: string): boolean => (document.getElementById(id) as HTMLElement | null)?.hidden ?? true;
const playing = (): boolean => ready > 0 && hidden('title') && hidden('over') && !done;

function drew(): void {
  const t = now();
  // The passes of one picture follow each other at once, and are one task of the page.
  if (lastDraw < 0) queueMicrotask(() => setTimeout(() => (lastDraw = -1)));
  else return;
  lastDraw = t;
  if (!playing()) return;
  pictures.push(t);
  if (first === 0 && pressed > 0) first = t - pressed;
  // The step that this picture shows took its input in the last frame callback.
  delays.push(...waiting.filter((at) => at <= frameAt).map((at) => t - at));
  waiting = waiting.filter((at) => at > frameAt);
}

/** Calls `drew` whenever this kind of graphics draws. */
function watch(proto: object | undefined, names: readonly string[], what: string): void {
  if (!proto) return;
  for (const name of names) {
    const real = (proto as Record<string, (...a: unknown[]) => unknown>)[name];
    if (!real) continue;
    (proto as Record<string, unknown>)[name] = function (this: unknown, ...args: unknown[]) {
      kind = what;
      drew();
      return real.apply(this, args);
    };
  }
}
watch(globalThis.WebGL2RenderingContext?.prototype, ['drawArrays', 'drawElements', 'drawArraysInstanced', 'drawElementsInstanced'], 'WebGL2');
watch(globalThis.GPUQueue?.prototype, ['submit'], 'WebGPU');

if (globalThis.AudioContext) {
  const Real = AudioContext;
  globalThis.AudioContext = class extends Real {
    private readonly between: AnalyserNode;
    constructor(options?: AudioContextOptions) {
      super(options);
      this.between = this.createAnalyser();
      this.between.fftSize = 2048;
      this.between.connect(super.destination);
      context = this;
      meter = this.between;
    }
    override get destination(): AudioDestinationNode {
      return (this.between as unknown as AudioDestinationNode | undefined) ?? super.destination;
    }
  };
}

for (const type of ['keydown', 'pointerdown'])
  addEventListener(
    type,
    (e) => {
      if ((e as KeyboardEvent).repeat) return;
      if (playing()) waiting.push(e.timeStamp);
      else if (ready > 0 && pressed === 0) pressed = e.timeStamp;
    },
    true,
  );

const at = (sorted: readonly number[], part: number): number => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * part))] ?? 0;
const ms = (n: number): string => `${n.toFixed(1)} ms`;

function report(): string {
  const gaps = pictures.slice(1).flatMap((t, i) => {
    const gap = t - (pictures[i] as number);
    // Longer than that somebody was in the menu or on another page.
    return gap < 1000 ? [gap] : [];
  });
  const sorted = [...gaps].sort((a, b) => a - b);
  const waited = [...delays].sort((a, b) => a - b);
  const played = gaps.reduce((a, b) => a + b, 0);
  const canvas = document.querySelector('canvas');
  const drawn = `Pictures: ${((gaps.length * 1000) / Math.max(1, played)).toFixed(1)} a second in ${(played / 1000).toFixed(0)} s of play; between two of them ${ms(at(sorted, 0.5))}, 1 of 100 longer than ${ms(at(sorted, 0.99))}, the longest ${ms(sorted.at(-1) ?? 0)}; ${canvas?.width ?? 0} x ${canvas?.height ?? 0}`;
  if (current) return `${kept()}\n${current.name}: ${drawn}`;
  const latency = context && ((context.baseLatency ?? 0) + (context.outputLatency ?? 0)) * 1000;
  return [
    `Game: ${document.title}`,
    `Device: ${navigator.userAgent}`,
    `Screen: ${innerWidth} x ${innerHeight}, ${devicePixelRatio} pixels each; ${navigator.hardwareConcurrency ?? '?'} processors`,
    `Graphics: ${kind}`,
    `Start: ready after ${(ready / 1000).toFixed(2)} s, first picture of the game ${ms(first)} after the press on Play`,
    drawn,
    waited.length === 0
      ? 'Input: nothing was pressed'
      : `Input: from a press to its picture ${ms(at(waited, 0.5))}, 1 of 20 longer than ${ms(at(waited, 0.95))} (${waited.length} presses; the screen itself comes on top)`,
    context ? `Sound: ${context.state}, loudest ${loudest.toFixed(2)} of 1, ${ms(latency ?? 0)} to the loudspeaker as the browser says` : 'Sound: none',
  ].join('\n');
}

function show(): void {
  done = true;
  const text = report();
  keep(text);
  const box = document.createElement('div');
  box.id = 'measured';
  const pre = document.createElement('pre');
  pre.textContent = text;
  const copy = document.createElement('button');
  copy.type = 'button';
  copy.textContent = 'Select the text';
  copy.addEventListener('click', () => {
    getSelection()?.selectAllChildren(pre);
    void navigator.clipboard?.writeText(text).then(
      () => (copy.textContent = 'Copied'),
      () => undefined,
    );
  });
  const title = document.createElement('p');
  title.textContent = 'Measured. Please send this text, or a picture of it.';
  const following = STAGES[stage + 1];
  const next = document.createElement('button');
  next.type = 'button';
  next.textContent = following ? `Measure the next look: ${following.name} (${LOOK_MS / 1000} seconds)` : '';
  next.addEventListener('click', () => {
    location.hash = `look-${stage + 1}`;
    location.reload();
  });
  box.append(title, pre, copy, ...(following ? [next] : []));
  document.body.append(box);
}

const bar = document.createElement('p');
bar.id = 'measuring';
const wanted = current ? LOOK_MS : PLAY_MS;
let before = now();
function tick(): void {
  if (done) return;
  requestAnimationFrame(tick);
  const t = now();
  frameAt = t;
  if (!bar.isConnected && document.body) document.body.append(bar);
  if (ready === 0 && document.querySelector('#start .first:enabled')) ready = t;
  if (playing() && t - before < 1000) playedMs += t - before;
  before = t;
  if (meter && playing()) {
    const samples = new Float32Array(meter.fftSize);
    meter.getFloatTimeDomainData(samples);
    for (const s of samples) loudest = Math.max(loudest, Math.abs(s));
  }
  const left = Math.ceil((wanted - playedMs) / 1000);
  bar.textContent = `Measuring copy${current ? `, ${current.name}` : ''}. Play for ${left} more ${left === 1 ? 'second' : 'seconds'}.`;
  if (playedMs >= wanted) {
    bar.remove();
    show();
  }
}
requestAnimationFrame(tick);
