/**
 * Sound in a real browser: `pnpm sound:check`. The player runs in Chrome's Web Audio, first into memory, where every sample can be measured (loudness,
 * sides, pitch, seams, echo, limit), then in the running game page, where a press starts it, a pause stops it and the volume of the person holds.
 *
 * Nobody listens here: this proves the numbers, not that it sounds good. A person has to say that, on a real loudspeaker.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { partsOf, SOUND_MEMORY } from '@retro32/runtime';
import { build } from 'esbuild';
import puppeteer, { type Browser, type CDPSession, type Page } from 'puppeteer-core';
import { CHROME_ARGS, chromePath } from './chrome.ts';
import { testGames } from './golden.ts';
import { serveSite } from './site.ts';

const root = fileURLToPath(new URL('../../', import.meta.url));
let failed = 0;
function check(what: string, ok: boolean, detail: string): void {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what} (${detail})`);
  if (!ok) failed++;
}
const near = (a: number, b: number, by: number): boolean => Math.abs(a - b) <= by;

// -- Into memory ------------------------------------------------------------------------------------------------------

/** What the page of the first part can do; it is compiled below and runs in Chrome. */
const LAB = `
import { partsOf, SoundBank, SoundPlayer } from '@retro32/runtime';
const RATE = 32000;
const tone = (id, layer, more) => ({ id, kind: 'sound', source: 'builtin:tone', tone: { layers: [{ wave: 'sine', attack: 0, hold: 1, fall: 0, volume: 1, ...layer }] }, ...more });
const ASSETS = [
  tone('a', { from: 440 }),
  tone('loop', { from: 200 }, { loop: true }),
  tone('blip', { from: 1000, hold: 0.05 }),
  ...['beep.mp3', 'vorbis.ogg', 'opus.ogg'].map((f) => ({ id: f, kind: 'sound', source: 'assets/' + f, seconds: 0.25 })),
];
const bytesOf = (text) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
/** Plays lists of what is heard at given times, and gives the samples of both sides. */
window.play = async (seconds, lists, files = {}) => {
  const context = new OfflineAudioContext(2, seconds * RATE, RATE);
  const problems = [];
  const bank = new SoundBank(context, ASSETS, { read: async (source) => bytesOf(files[source]).buffer, onProblem: (m) => problems.push(m) });
  const player = new SoundPlayer(context, bank, { running: () => true, now: () => context.currentTime });
  for (const [, list] of lists) for (let i = 2; i < list.length; i += 7) await bank.load(list[i + 1]);
  for (const [at, list] of lists)
    if (at === 0) player.hear(list);
    else void context.suspend(at).then(() => { player.hear(list); return context.resume(); });
  const out = await context.startRendering();
  return { left: [...out.getChannelData(0)], right: [...out.getChannelData(1)], problems, durations: ASSETS.map((_, i) => bank.get(i + 1)?.duration ?? 0) };
};

/** Plays a loop of 22 seconds. It is long, so it is played in pieces, unless it says that it is shorter. The file comes with so many bytes a second. */
const song = async (file, bytes, { seconds, loopFrom = 0, pitch = 1, says = 22, arrives = 1e9 }) => {
  const context = new OfflineAudioContext(2, seconds * RATE, RATE);
  const problems = [];
  let [had, most] = [0, 0];
  let give = () => undefined;
  const bank = new SoundBank(context, [{ id: file, kind: 'sound', source: 'assets/' + file, seconds: says, loop: true, loopFrom }], {
    read: (_, part) => part ? new Promise((done) => {
      give = (time) => {
        const to = Math.min(bytes.length, Math.round(time * arrives));
        if (to > had) part(bytes.subarray(had, to));
        had = to;
        if (to === bytes.length) done();
      };
    }) : Promise.resolve(bytes.slice().buffer),
    onProblem: (m) => problems.push(m),
  });
  const player = new SoundPlayer(context, bank, { running: () => true, now: () => context.currentTime });
  const settled = async () => {
    for (let quiet = 0; quiet < 4; quiet = bank.long(1)?.unpacking ? 0 : quiet + 1) await new Promise((done) => setTimeout(done, 1));
    most = Math.max(most, bank.bytes);
  };
  if (bank.long(1)) {
    bank.long(1).piece(0);
    // Loading began two seconds before the game.
    give(2);
    await settled();
  } else await bank.load(1);
  const here = had / bytes.length;
  player.hear([0, 0, 1, 1, 0, 1, 0, pitch, 1]);
  await settled();
  for (let t = 1; t < seconds; t++) void context.suspend(t).then(async () => { give(2 + t); await settled(); return context.resume(); });
  const out = (await context.startRendering()).getChannelData(0);
  return { out, problems, here, most };
};
/** Cuts twenty parts out of a file and gives the largest difference between a sample of one and of the whole, at the samples a second of the file. */
window.parts = async (text) => {
  const bytes = bytesOf(text);
  const parts = partsOf(bytes);
  parts.read(bytes, true);
  const { rate, seconds } = parts;
  const unpack = (b) => new OfflineAudioContext(1, 1, rate).decodeAudioData(b.slice().buffer);
  const whole = (await unpack(bytes)).getChannelData(0);
  let off = Math.abs(whole.length - seconds * rate) < 1 ? 0 : 9;
  for (let n = 0; n < 20; n++) {
    const from = (seconds - 2) * ((n * 0.618) % 1);
    const cut = parts.cut(bytes, from, from + 1.5);
    const part = (await unpack(cut.file)).getChannelData(0);
    const first = Math.round(cut.ends * rate) - part.length;
    for (let i = Math.ceil(from * rate); i < (from + 1.5) * rate; i++) off = Math.max(off, Math.abs((part[i - first] ?? 9) - whole[i]));
  }
  return off;
};
/** The same song in pieces and as a whole. */
window.against = async (file, text, how) => {
  const bytes = bytesOf(text);
  const a = await song(file, bytes, how);
  const b = await song(file, bytes, { ...how, says: 19 });
  let [off, step, own] = [0, 0, 0];
  for (let from = 0; from + 1600 <= a.out.length; from += 1600) {
    let [d, p] = [0, 0];
    for (let i = from; i < from + 1600; i++) {
      d += (a.out[i] - b.out[i]) ** 2;
      p += b.out[i] ** 2;
      step = Math.max(step, i > 0 ? Math.abs(a.out[i] - a.out[i - 1]) : 0);
      own = Math.max(own, i > 0 ? Math.abs(b.out[i] - b.out[i - 1]) : 0);
    }
    if (p > 1) off = Math.max(off, Math.sqrt(d / p));
  }
  return { off, step, own, here: a.here, most: a.most, whole: b.most, problems: [...a.problems, ...b.problems] };
};
window.labReady = true;
`;

interface Against {
  off: number;
  step: number;
  own: number;
  here: number;
  problems: string[];
}
interface Played {
  left: number[];
  right: number[];
  problems: string[];
  durations: number[];
}
const RATE = 32_000;
const rms = (a: number[], from = 0, to = a.length / RATE): number => {
  const part = a.slice(Math.round(from * RATE), Math.round(to * RATE));
  return Math.sqrt(part.reduce((s, v) => s + v * v, 0) / part.length);
};
const peak = (a: number[]): number => a.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
/** The largest step from one sample to the next. */
const jump = (a: number[], from: number, to: number): number => {
  let most = 0;
  for (let i = Math.round(from * RATE) + 1; i < to * RATE; i++) most = Math.max(most, Math.abs((a[i] as number) - (a[i - 1] as number)));
  return most;
};
const hertz = (a: number[], from: number, to: number): number => {
  let n = 0;
  for (let i = Math.round(from * RATE) + 1; i < to * RATE; i++) if ((a[i - 1] as number) < 0 && (a[i] as number) >= 0) n++;
  return n / (to - from);
};

async function inMemory(page: Page): Promise<void> {
  const bundle = await build({
    stdin: { contents: LAB, resolveDir: `${root}demo`, loader: 'ts' },
    bundle: true,
    format: 'iife',
    write: false,
    target: 'es2022',
  });
  await page.goto('about:blank');
  await page.addScriptTag({ content: bundle.outputFiles[0]?.text ?? '' });
  await page.waitForFunction('window.labReady === true');
  const files = Object.fromEntries(
    ['beep.mp3', 'vorbis.ogg', 'opus.ogg'].map((f) => [`assets/${f}`, readFileSync(`${root}tests/games/sound-room/assets/${f}`).toString('base64')]),
  );
  const play = (seconds: number, lists: [at: number, list: number[]][], own = {}): Promise<Played> =>
    page.evaluate(`window.play(${seconds}, ${JSON.stringify(lists)}, ${JSON.stringify(own)})`) as Promise<Played>;
  const [A, LOOP, BLIP, MP3] = [1, 2, 3, 4];
  const voice = (id: number, sound: number, more: { loud?: number; side?: number; pitch?: number; kind?: number; time?: number } = {}): number[] => [
    id,
    sound,
    more.time ?? 0,
    more.loud ?? 0.5,
    more.side ?? 0,
    more.pitch ?? 1,
    more.kind ?? 0,
  ];
  const full = Math.SQRT1_2;

  const middle = await play(1, [[0, [0, 0, ...voice(1, A)]]]);
  check(
    'a sound in the middle is equally loud on both sides, and as loud as the game says',
    near(rms(middle.left, 0.1, 0.9), 0.25, 0.01) && near(rms(middle.right, 0.1, 0.9), 0.25, 0.01),
    `rms ${rms(middle.left, 0.1, 0.9).toFixed(3)} and ${rms(middle.right, 0.1, 0.9).toFixed(3)}, right would be 0.250`,
  );
  check('it has its pitch', near(hertz(middle.left, 0, 1), 440, 1.5), `${hertz(middle.left, 0, 1).toFixed(1)} Hz`);
  const right = await play(1, [[0, [0, 0, ...voice(1, A, { side: 0.75, pitch: 2 })]]]);
  const [l, r] = [rms(right.left, 0, 0.4), rms(right.right, 0, 0.4)];
  check('a sound from the right is louder on the right, and still there on the left', r > 3 * l && l > 0.02, `left ${l.toFixed(3)}, right ${r.toFixed(3)}`);
  check(
    'twice as fast is an octave higher and over after half the time',
    near(hertz(right.right, 0, 0.45), 880, 4) && rms(right.right, 0.55) < 1e-4,
    `${hertz(right.right, 0, 0.45).toFixed(1)} Hz`,
  );

  const loop = await play(3, [[0, [0, 0, ...voice(1, LOOP, { kind: 1 })]]]);
  const own = 2 * Math.PI * (200 / RATE) * 0.5 * full;
  check(
    'a loop has no seam',
    jump(loop.left, 0.5, 2.9) < own * 1.02 && near(rms(loop.left, 2.1, 2.9), 0.25, 0.005),
    `largest step ${jump(loop.left, 0.5, 2.9).toFixed(4)}, the wave itself has ${own.toFixed(4)}`,
  );

  const cut = await play(1, [
    [0, [0, 0, ...voice(1, A)]],
    [0.5, [0, 0]],
  ]);
  check(
    'a sound that the game ends goes within 30 ms, without a crackle',
    rms(cut.left, 0.54) < 1e-5 && jump(cut.left, 0.49, 0.56) < 0.035,
    `largest step ${jump(cut.left, 0.49, 0.56).toFixed(4)}, the wave itself has ${(2 * Math.PI * (440 / RATE) * 0.5 * full).toFixed(4)}`,
  );

  const crowd = await play(1, [[0, [0, 0, ...Array.from({ length: 32 }, (_, i) => voice(i + 1, i % 2 ? A : LOOP, { loud: 1, kind: i % 2 ? 0 : 1 })).flat()]]]);
  check('thirty-two loud sounds at once stay below the limit', peak(crowd.left) <= 1.0001 && peak(crowd.left) > 0.9, `peak ${peak(crowd.left).toFixed(3)}`);
  const two = (loud: number): Promise<Played> => play(1, [[0, [0, 0, ...voice(1, A, { loud }), ...voice(2, LOOP, { loud, kind: 1 })]]]);
  const [soft, tenfold] = [peak((await two(0.045)).left), peak((await two(0.45)).left)];
  check(
    'what is not too loud is not touched by the limit',
    near(tenfold / soft, 10, 0.02),
    `ten times as loud is ${(tenfold / soft).toFixed(3)} times as loud`,
  );

  const room = await play(3, [[0, [2, 0.5, ...voice(1, BLIP, { loud: 1, kind: 2 })]]]);
  const dry = await play(3, [[0, [2, 0.5, ...voice(1, BLIP, { loud: 1 })]]]);
  const at = (t: number): number => rms(room.left, t, t + 0.1);
  const falls = 20 * Math.log10(at(0.2) / at(1.2));
  check(
    'a room answers, and is silent again after the seconds that the scene says',
    rms(dry.left, 0.2) < 1e-6 && at(0.2) > 0.003 && falls > 24 && falls < 40 && rms(room.left, 2.2) < 1e-4,
    `0.2 s after the sound ${at(0.2).toFixed(4)}, a second later ${falls.toFixed(0)} dB less (60 dB in 2 s would be 30)`,
  );
  check(
    'the echo is softer than the sound',
    rms(room.left, 0.06, 0.2) < rms(room.left, 0, 0.05) / 2,
    `${rms(room.left, 0.06, 0.2).toFixed(3)} after ${rms(room.left, 0, 0.05).toFixed(3)}`,
  );

  for (const [i, name] of ['beep.mp3', 'vorbis.ogg', 'opus.ogg'].entries()) {
    const f = await play(0.4, [[0, [0, 0, ...voice(1, MP3 + i, { loud: 1 })]]], files);
    const seconds = f.durations[MP3 + i - 1] ?? 0;
    check(
      `${name} is unpacked, as long as the import says, at its pitch`,
      f.problems.length === 0 && near(seconds, 0.25, 0.03) && near(hertz(f.left, 0.05, 0.2), 660, 8),
      `${seconds.toFixed(3)} s, ${hertz(f.left, 0.05, 0.2).toFixed(0)} Hz ${f.problems.join()}`,
    );
  }
  for (const name of ['song.mp3', 'song-vorbis.ogg', 'song-opus.ogg']) {
    const text = JSON.stringify(readFileSync(`${root}tests/fixtures/sounds/${name}`).toString('base64'));
    const beside = (await page.evaluate(`window.parts(${text})`)) as number;
    check(`${name}: a part that is cut out of it holds the same samples as the whole, wherever it is cut`, beside < 1e-3, `${beside.toFixed(6)} off at most`);
    const against = (how: object): Promise<Against> => page.evaluate(`window.against('${name}', ${text}, ${JSON.stringify(how)})`) as Promise<Against>;
    const same = (a: Against): boolean => a.problems.length === 0 && a.off < 0.2 && a.step < a.own * 1.5;
    const told = (a: Against): string =>
      `${(a.off * 100).toFixed(1)} % off at most, largest step ${a.step.toFixed(3)} and ${a.own.toFixed(3)} as a whole${a.problems.join()}`;
    const rounds = await against({ seconds: 50, loopFrom: 7.3 });
    check(`${name} in pieces is the same music as ${name} as a whole, round after round`, same(rounds), told(rounds));
    const fast = await against({ seconds: 20, pitch: 1.3 });
    check(`${name}: also when it is played faster`, same(fast), told(fast));
    // The music itself takes 2 to 4 kB a second.
    const slow = await against({ seconds: 24, arrives: 8000 });
    check(
      'it is heard while its file comes slowly, without a break',
      same(slow) && slow.here < 0.4,
      `${(slow.here * 100).toFixed(0)} % was there; ${told(slow)}`,
    );
  }

  const bad = await play(0.2, [[0, [0, 0, ...voice(1, MP3)]]], { 'assets/beep.mp3': Buffer.from('ID3 this is no sound').toString('base64') });
  check('a damaged file is a sentence and not a crash', bad.problems.length === 1 && peak(bad.left) === 0, bad.problems.join());
}

// -- In the running game ------------------------------------------------------------------------------------------------

interface Now {
  state: string;
  rate: number;
  playing: number[];
  ready: number;
  bytes: number;
  peak: number;
}

/** Asks a page without the browser taking it for a press, which it does with everything that Puppeteer asks. */
async function quietly<T>(at: CDPSession, expression: string): Promise<T> {
  const { result } = await at.send('Runtime.evaluate', { expression, returnByValue: true, userGesture: false });
  return result.value as T;
}
const now = (at: CDPSession): Promise<Now | undefined> => quietly(at, 'window.retro32Play?.sound()');
async function until(at: CDPSession, ok: (n: Now) => boolean, ms = 8000): Promise<Now | undefined> {
  let last: Now | undefined;
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((done) => setTimeout(done, 100))) {
    last = await now(at);
    if (last && ok(last)) return last;
  }
  return last;
}
const said = (n: Now | undefined): string => (n ? `${n.state}, ${n.playing.length} playing, ${n.ready} ready, peak ${n.peak.toFixed(3)}` : 'no sound');

async function inTheGame(page: Page, origin: string): Promise<void> {
  await page.goto(`${origin}/run.html?hooks=1&game=sound-room&backend=webgl2`);
  const at = await page.createCDPSession();
  let n = await until(at, (x) => x.ready === 5, 30_000);
  check(
    'before a press the browser plays nothing, and the sounds of the game are made meanwhile',
    n?.state === 'suspended' && n.playing.length === 0 && n.ready === 5,
    said(n),
  );
  await page.mouse.click(300, 200);
  n = await until(at, (x) => x.state === 'running' && x.playing.length === 5 && x.peak > 0.05);
  check(
    'a press starts all five: three files, a tone and the music',
    n?.state === 'running' && n.playing.length === 5 && n.peak > 0.05,
    `${said(n)}, ${n?.rate} samples a second`,
  );
  await page.keyboard.press('Escape');
  n = await until(at, (x) => x.state === 'suspended');
  check('a pause stops them', n?.state === 'suspended', said(n));
  await page.keyboard.press('Escape');
  n = await until(at, (x) => x.state === 'running' && x.peak > 0.05);
  check('and they go on afterwards', n?.state === 'running' && n.peak > 0.05 && n.playing.length === 5, said(n));
}

/** Games with songs of three minutes. They are made of the one of 22 seconds: the frames of an MP3 file can be put one behind the other. */
function longGames(dir: string): Record<string, string> {
  const file = new Uint8Array(readFileSync(`${root}tests/fixtures/sounds/song.mp3`));
  const parts = partsOf(file);
  parts.read(file, true);
  const once = parts.cut(file, 0, 22);
  const long = Buffer.concat(Array.from({ length: 9 }, () => once.file));
  const seconds = 9 * (once.ends - (once.begins ?? 0));
  const like = JSON.parse(readFileSync(`${root}tests/games/sound-room/project.json`, 'utf8')) as {
    scenes: { entities: { id: number; name: string; components: Record<string, unknown> }[] }[];
  };
  const [camera] = like.scenes[0]?.entities ?? [];
  const out: Record<string, string> = {};
  for (const [id, songs] of [
    ['one-song', 1],
    ['four-songs', 4],
  ] as const) {
    out[id] = join(dir, id);
    mkdirSync(join(dir, id, 'assets'), { recursive: true });
    const names = Array.from({ length: songs }, (_, i) => `song-${i + 1}`);
    for (const n of names) writeFileSync(join(dir, id, 'assets', `${n}.mp3`), long);
    const project = {
      ...like,
      id,
      name: id,
      assets: names.map((n) => ({ id: n, kind: 'sound', source: `assets/${n}.mp3`, group: 'music', seconds })),
      scenes: [
        {
          id: 'room',
          name: 'Room',
          sound: { music: names[0] },
          entities: [
            camera,
            ...names.slice(1).map((n, i) => ({ id: i + 2, name: n, components: { Transform2D: {}, SoundSource: { sound: n, volume: 0.5 } } })),
          ],
        },
      ],
    };
    writeFileSync(join(dir, id, 'project.json'), JSON.stringify(project));
  }
  return out;
}

async function longMusic(page: Page, origin: string): Promise<void> {
  await page.goto(`${origin}/run.html?hooks=1&backend=webgl2`);
  await page.waitForFunction('window.retro32Ready === true');
  const at = await page.createCDPSession();
  await at.send('Network.enable');
  const files = new Map<string, { bytes: number; done: boolean }>();
  at.on('Network.requestWillBeSent', (e) => void (e.request.url.endsWith('.mp3') && files.set(e.requestId, { bytes: 0, done: false })));
  at.on('Network.dataReceived', (e) => {
    const f = files.get(e.requestId);
    if (f) f.bytes += e.dataLength;
  });
  at.on('Network.loadingFinished', (e) => {
    const f = files.get(e.requestId);
    if (f) f.done = true;
  });
  // As much as a bad telephone network gives.
  await at.send('Network.emulateNetworkConditions', { offline: false, latency: 200, downloadThroughput: 50_000, uploadThroughput: 50_000 });
  await page.mouse.click(300, 200);
  const from = Date.now();
  await page.evaluate(`window.retro32Play.open('one-song')`);
  let n = await until(at, (x) => x.playing.length === 1 && x.peak > 0.05, 20_000);
  const [song] = files.values();
  check(
    'three minutes of music are heard long before their file is here',
    n?.playing.length === 1 && n.peak > 0.05 && song?.done === false && song.bytes < 200_000,
    `after ${((Date.now() - from) / 1000).toFixed(1)} s and ${((song?.bytes ?? 0) / 1000).toFixed(0)} kB; ${said(n)}`,
  );
  let least = 1;
  for (let i = 0; i < 60; i++) {
    await new Promise((done) => setTimeout(done, 100));
    least = Math.min(least, (await now(at))?.peak ?? 0);
  }
  check('and they go on while it comes', least > 0.05 && song?.done === false, `the softest of 60 moments has a peak of ${least.toFixed(3)}`);

  await at.send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  await page.evaluate(`window.retro32Play.open('four-songs')`);
  let most = 0;
  n = await until(at, (x) => {
    most = Math.max(most, x.bytes);
    return x.playing.length === 4 && x.peak > 0.05;
  });
  for (let i = 0; i < 80; i++) {
    await new Promise((done) => setTimeout(done, 100));
    most = Math.max(most, (await now(at))?.bytes ?? 0);
  }
  n = await now(at);
  const whole = 4 * 198 * RATE * 4;
  check(
    'four of them at once take a part of the memory that sounds may take',
    n?.playing.length === 4 && most > 0 && most < SOUND_MEMORY / 2,
    `${(most / 1e6).toFixed(1)} MB; as a whole they would take ${(whole / 1e6).toFixed(0)} MB`,
  );
}

async function inTheFrame(browser: Browser, page: Page, origin: string): Promise<void> {
  await page.goto(`${origin}/play.html?game=sound-room&hooks=1&backend=webgl2`);
  // The frame is on another site, so it is a page of its own for the browser.
  const target = await browser.waitForTarget((t) => t.url().includes('/run.html'), { timeout: 30_000 });
  const at = await target.createCDPSession();
  let n = await until(at, (x) => x.ready === 5, 30_000);
  check('in a frame, too, nothing is heard before a press', n?.state === 'suspended' && n.playing.length === 0, said(n));
  // A press in the page around the game, as Play in the editor is one.
  await page.click('#restart');
  n = await until(at, (x) => x.state === 'running' && x.peak > 0.05);
  check('a press outside of the frame of the game is enough', n?.state === 'running' && n.peak > 0.05, said(n));
  const volume = (value: number): Promise<unknown> =>
    page.evaluate(
      `document.querySelector('iframe').contentWindow.postMessage({ type: 'volume', value: ${value} }, new URL(document.querySelector('iframe').src).origin)`,
    );
  await volume(0);
  n = await until(at, (x) => x.peak < 1e-3);
  check('volume 0 is silence, and the game goes on', n !== undefined && n.peak < 1e-3 && n.playing.length === 5, said(n));
  await page.click('#restart');
  await new Promise((done) => setTimeout(done, 1500));
  n = await now(at);
  check('it stays silent when the game starts again', n !== undefined && n.peak < 1e-3 && n.playing.length > 0, said(n));
  await volume(1);
  n = await until(at, (x) => x.peak > 0.05);
  check('and comes back', (n?.peak ?? 0) > 0.05, said(n));
}

const dir = mkdtempSync(join(tmpdir(), 'retro32-sound-'));
const site = await serveSite({ shellDir: `${root}demo/dist`, runtimeDir: `${root}dist/runtime`, games: { ...(await testGames()), ...longGames(dir) } });
// Headless Chrome plays without a press unless it is told to do as every other one.
const browser = await puppeteer.launch({
  executablePath: chromePath(),
  headless: true,
  args: [...CHROME_ARGS, '--autoplay-policy=document-user-activation-required'],
});
try {
  console.log(`browser: ${await browser.version()}`);
  const [lab, game, long, frame] = await Promise.all([browser.newPage(), browser.newPage(), browser.newPage(), browser.newPage()]);
  await inMemory(lab);
  await lab.close();
  // One page after the other: a page behind another one stands still, and so does its sound.
  for (const [page, run] of [
    [game, () => inTheGame(game, site.runtimeOrigin)],
    [long, () => longMusic(long, site.runtimeOrigin)],
    [frame, () => inTheFrame(browser, frame, site.shellOrigin)],
  ] as const) {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.bringToFront();
    await run();
    check('no error in the page', errors.length === 0, errors.join('; ') || 'none');
    await page.close();
  }
} finally {
  await browser.close();
  await site.close();
  rmSync(dir, { recursive: true });
}
console.log(failed === 0 ? 'sound: all checks passed' : `sound: ${failed} check(s) FAILED`);
process.exitCode = failed === 0 ? 0 : 1;
