import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Story } from '@retro32/protocol/story';
import type { AssetEntry } from './project.ts';
import { SoundBank } from './sound-bank.ts';
import { decodeWav, encodeWav } from './sound-file.ts';
import { readHeard, sameHeard, splitSounds } from './sound-list.ts';
import { SoundPlayer } from './sound-player.ts';
import { SpokenLines } from './spoken-lines.ts';

// -- A loudspeaker that writes down what it is told ---------------------------------------------------------------------

class Param {
  value: number;
  constructor(value: number) {
    this.value = value;
  }
  cancelScheduledValues(): void {}
  setValueAtTime(): void {}
  linearRampToValueAtTime(): void {}
  setTargetAtTime(value: number): void {
    this.value = value;
  }
}

class FakeNode {
  readonly to = new Set<FakeNode>();
  readonly gain = new Param(1);
  readonly pan = new Param(0);
  readonly playbackRate = new Param(1);
  buffer: { duration: number } | undefined;
  loop = false;
  loopStart = 0;
  loopEnd = 0;
  started: { at: number; offset: number } | undefined;
  stopped: number | undefined;
  onended: (() => void) | undefined;
  connect(node: FakeNode): FakeNode {
    this.to.add(node);
    return node;
  }
  disconnect(): void {
    this.to.clear();
  }
  start(at: number, offset: number): void {
    this.started = { at, offset };
  }
  stop(at: number): void {
    this.stopped = at;
  }
}

class FakeContext {
  currentTime = 0;
  readonly sampleRate = 32_000;
  readonly destination = new FakeNode();
  readonly sources: FakeNode[] = [];
  readonly echoes: FakeNode[] = [];
  /** Bytes from which this browser unpacks a file; it refuses smaller ones. */
  least = 0;
  decodeAudioData = async (file: ArrayBuffer) => {
    if (file.byteLength < this.least) throw new Error('I do not know this kind of file');
    const { channels } = decodeWav(new Uint8Array(file));
    const buffer = this.createBuffer(channels.length, channels[0]?.length ?? 0, this.sampleRate);
    channels.forEach((c, i) => void buffer.copyToChannel(c, i));
    return buffer;
  };
  createGain = (): FakeNode => new FakeNode();
  createStereoPanner = (): FakeNode => new FakeNode();
  createWaveShaper = (): FakeNode => new FakeNode();
  createConvolver = (): FakeNode => {
    const n = new FakeNode();
    this.echoes.push(n);
    return n;
  };
  createBufferSource = (): FakeNode => {
    const n = new FakeNode();
    this.sources.push(n);
    return n;
  };
  createBuffer = (channels: number, length: number, rate: number) => {
    const data = Array.from({ length: channels }, () => new Float32Array(length));
    return {
      length,
      numberOfChannels: channels,
      duration: length / rate,
      getChannelData: (c: number) => data[c],
      copyToChannel: (from: Float32Array, c: number) => void data[c]?.set(from),
    };
  };
}

const tone = (hold: number) => ({ layers: [{ wave: 'sine' as const, hold }] });
const ASSETS: AssetEntry[] = [
  { id: 'hero', kind: 'atlas', source: 'builtin:hero' },
  { id: 'hit', kind: 'sound', source: 'builtin:tone', tone: tone(0.795) },
  { id: 'wind', kind: 'sound', source: 'builtin:tone', group: 'ambience', tone: tone(1.795), loopFrom: 0.5 },
  { id: 'song', kind: 'sound', source: 'assets/song.ogg', group: 'music', seconds: 5 },
  { id: 'long', kind: 'sound', source: 'builtin:tone', tone: tone(9.795) },
  { id: 'words', kind: 'sound', source: 'builtin:tone', group: 'voice', tone: tone(1.795) },
];
const [HIT, WIND, SONG, LONG, WORDS] = [2, 3, 4, 5, 6];

interface Said {
  id: number;
  sound: number;
  time?: number;
  loudness?: number;
  side?: number;
  pitch?: number;
  loops?: boolean;
  room?: boolean;
}
const list = (voices: Said[], echo: [number, number] = [0, 0]): number[] => [
  ...echo,
  ...voices.flatMap((v) => [v.id, v.sound, v.time ?? 0, v.loudness ?? 0.5, v.side ?? 0, v.pitch ?? 1, (v.loops ? 1 : 0) + (v.room ? 2 : 0)]),
];

function stage(opts: { running?: () => boolean; ready?: boolean } = {}) {
  const context = new FakeContext();
  const problems: string[] = [];
  const bank = new SoundBank(context as unknown as BaseAudioContext, ASSETS, {
    read: () => Promise.reject(new Error('no such file')),
    onProblem: (m) => problems.push(m),
  });
  let clock = 0;
  const player = new SoundPlayer(context as unknown as BaseAudioContext, bank, { running: opts.running ?? (() => true), now: () => clock });
  /** Time goes on, for the game and, unless it is told not to, for the loudspeaker. */
  const wait = (s: number, heard = true): void => {
    clock += s;
    if (heard) context.currentTime += s;
  };
  const make = async (...sounds: number[]): Promise<void> => {
    for (const s of sounds) await bank.load(s);
  };
  return { context, bank, player, problems, wait, make };
}

// -- What the game says ------------------------------------------------------------------------------------------------

test('the list of the core comes apart into what is heard and what began', () => {
  const voice = [7, 3, 0.25, 0.5, -0.2, 1.5, 3];
  const { heard, began } = splitSounds(Float64Array.from([1, 2, 1.5, 0.3, ...voice, 9, 3, 0, 2]));
  assert.deepEqual(heard, [1.5, 0.3, ...voice]);
  assert.deepEqual(began, [
    [9, 3],
    [0, 2],
  ]);
  assert.deepEqual(readHeard(heard), {
    echo: { seconds: 1.5, amount: 0.3 },
    voices: [{ id: 7, sound: 3, time: 0.25, loudness: 0.5, side: -0.2, pitch: 1.5, loops: true, inRoom: true }],
  });
  assert.ok(sameHeard(heard, [1.5, 0.3, 7, 3, 0.9, 0.5, -0.2, 1.5, 3]), 'the time does not count');
  assert.ok(!sameHeard(heard, [1.5, 0.3, 7, 3, 0.25, 0.4, -0.2, 1.5, 3]) && !sameHeard(heard, [1.5, 0.3]));
});

test('numbers that no loudspeaker could take are brought into range', () => {
  const [v] = readHeard([99, -1, 1, 2, -5, 1e9, 7, 0, 1e9]).voices;
  assert.deepEqual([v?.time, v?.loudness, v?.side, v?.pitch], [0, 4, 1, 0.05]);
  assert.equal(readHeard([0, 0, Number.NaN, 2, 0]).voices.length, 0, 'half a voice is none');
  assert.deepEqual(readHeard([99, 5]).echo, { seconds: 10, amount: 1 });
});

// -- The player --------------------------------------------------------------------------------------------------------

test('a sound starts once, follows the game, and is ended when the game has it no more', async () => {
  const { context, player, wait, make } = stage();
  await make(HIT, WIND);
  player.hear(
    list([
      { id: 1, sound: HIT },
      { id: 2, sound: WIND, loops: true, side: -0.5 },
    ]),
  );
  const [hit, wind] = context.sources as [FakeNode, FakeNode];
  assert.deepEqual(
    [hit.started, wind.started],
    [
      { at: 0, offset: 0 },
      { at: 0.03, offset: 0 },
    ],
    'a blow at once; a loop a moment later, together with all others',
  );
  assert.ok(!hit.loop && wind.loop && wind.loopStart === 0.5 && Math.abs(wind.loopEnd - 2) < 0.001);

  wait(0.1);
  player.hear(
    list([
      { id: 1, sound: HIT, time: 0.1 },
      { id: 2, sound: WIND, time: 0.1, loops: true, loudness: 0.2, pitch: 2 },
    ]),
  );
  assert.equal(context.sources.length, 2, 'nothing starts again');
  assert.equal([...wind.to][0]?.gain.value, 0.2);
  assert.equal(wind.playbackRate.value, 2);

  player.hear(list([{ id: 1, sound: HIT, time: 0.1 }]));
  assert.ok(wind.stopped !== undefined && wind.stopped > 0.1 && wind.stopped < 0.15, 'it goes away quickly, but not from one sample to the next');
  assert.equal(hit.stopped, undefined);
  assert.deepEqual(player.playing, [1]);
});

test('the last bit of a sound is not cut off when the game says that it is over', async () => {
  const { context, player, wait, make } = stage();
  await make(HIT);
  player.hear(list([{ id: 1, sound: HIT }]));
  wait(0.92);
  player.hear(list([]));
  assert.equal(context.sources[0]?.stopped, undefined, 'it has less than a tenth of a second left');
});

test('a sound that comes a little late starts at its beginning; one that comes too late is not heard; a long one goes with what is seen', async () => {
  const { context, player, wait, make } = stage();
  await make(HIT, WIND, LONG);
  player.hear(
    list([
      { id: 1, sound: HIT, time: 0.03 },
      { id: 2, sound: HIT, time: 0.2 },
      { id: 3, sound: HIT, time: 0.5 },
      { id: 4, sound: LONG, time: 4 },
      { id: 5, sound: WIND, time: 4, loops: true },
    ]),
  );
  const offsets = context.sources.map((s) => Number(s.started?.offset.toFixed(3)));
  assert.deepEqual(offsets, [0, 0.2, 4, 0], 'a loop begins at its beginning, however late it comes');
  wait(0.1);
});

test('words are heard from the first one on when their recording was late, and to the last one', async () => {
  const { context, player, wait, make } = stage();
  await make(WORDS);
  player.hear(
    list([
      { id: 1, sound: WORDS, time: 0.6 },
      { id: 2, sound: WORDS, time: 1.7 },
    ]),
  );
  assert.deepEqual(
    context.sources.map((s) => s.started?.offset),
    [0],
    'one that is a second and a half late is not heard any more',
  );
  wait(1.3);
  player.hear(list([]));
  assert.equal(context.sources[0]?.stopped, undefined, 'the game thinks that it is over, and it is not');
});

test('loops that began together stay together, also when one of them is ready later', async () => {
  const { context, player, wait, make } = stage();
  await make(WIND);
  const both = (time: number): number[] =>
    list([
      { id: 1, sound: WIND, time, loops: true },
      { id: 2, sound: LONG, time, loops: true },
    ]);
  player.hear(both(0));
  assert.equal(context.sources.length, 1);
  // The game counts from the beginning of the loop again: that is no reason to take it for one that began later.
  wait(2.5);
  player.hear(both(1));
  for (let i = 0; i < 50 && context.sources.length < 2; i++) await new Promise((done) => setTimeout(done, 5));
  const [wind, long] = context.sources as [FakeNode, FakeNode];
  assert.deepEqual([wind.started?.offset, wind.started?.at], [0, 0.03]);
  assert.ok(Math.abs((long.started?.offset ?? 0) - 2.5) < 1e-6 && Math.abs((long.started?.at ?? 0) - 2.53) < 1e-6, JSON.stringify(long.started));

  player.hear(
    list([
      { id: 1, sound: WIND, time: 1, loops: true },
      { id: 2, sound: LONG, time: 1, loops: true },
      { id: 3, sound: WIND, loops: true },
    ]),
  );
  assert.equal(context.sources[2]?.started?.offset, 0, 'one that begins now begins at its beginning');
});

test('a sound that is not ready yet starts as soon as it is, from the right place', async () => {
  const { context, player, wait } = stage();
  player.hear(list([{ id: 1, sound: LONG }]));
  assert.equal(context.sources.length, 0);
  wait(0.4);
  for (let i = 0; i < 50 && context.sources.length === 0; i++) await new Promise((done) => setTimeout(done, 5));
  assert.equal(context.sources[0]?.started?.offset, 0.4);
});

test('nothing piles up while the browser does not play yet: afterwards only what still sounds is heard', async () => {
  let allowed = false;
  const { context, player, wait, make } = stage({ running: () => allowed });
  await make(HIT, WIND);
  for (let i = 1; i < 20; i++) {
    player.hear(
      list([
        { id: i, sound: HIT },
        { id: 100, sound: WIND, time: i, loops: true },
      ]),
    );
    wait(1, false);
  }
  assert.equal(context.sources.length, 0);
  allowed = true;
  player.wake();
  assert.equal(context.sources.length, 1);
  assert.ok(context.sources[0]?.loop, 'the wind');
});

test('sound stands still with the game', async () => {
  const { context, player, wait, make } = stage();
  await make(LONG);
  player.setPaused(true);
  player.hear(list([{ id: 1, sound: LONG }]));
  wait(5, false);
  player.setPaused(false);
  assert.equal(context.sources.length, 1);
  assert.equal(context.sources[0]?.started?.offset, 0, 'the five seconds of the pause do not count');
});

test('a sound that cannot be read is told once, and the game goes on', async () => {
  const { context, player, problems, make } = stage();
  await make(SONG, HIT);
  player.hear(
    list([
      { id: 1, sound: SONG, loops: true },
      { id: 2, sound: HIT },
      { id: 3, sound: 1 },
      { id: 4, sound: 77 },
    ]),
  );
  player.hear(
    list([
      { id: 1, sound: SONG, loops: true, loudness: 0.1 },
      { id: 2, sound: HIT },
    ]),
  );
  assert.deepEqual(problems, ['the sound "song" cannot be played: no such file']);
  assert.equal(context.sources.length, 1);
});

test('what is in the room is heard in its echo, and another room is another echo', async () => {
  const { context, player, make } = stage();
  await make(HIT, WIND);
  player.hear(
    list(
      [
        { id: 1, sound: HIT, room: true },
        { id: 2, sound: WIND, loops: true },
      ],
      [2, 0.4],
    ),
  );
  const [cave] = context.echoes as [FakeNode];
  const heardIn = (echo: FakeNode): number[] =>
    context.sources.flatMap((s, i) => {
      const side = [...([...s.to][0]?.to ?? [])][0];
      return [...(side?.to ?? [])].some((n) => n.to.has(echo)) ? [i] : [];
    });
  assert.equal(cave.buffer?.duration, 2);
  assert.deepEqual(heardIn(cave), [0]);
  player.hear(
    list(
      [
        { id: 1, sound: HIT, room: true },
        { id: 2, sound: WIND, loops: true },
      ],
      [0.5, 0.2],
    ),
  );
  assert.equal(context.echoes.length, 2);
  assert.deepEqual([heardIn(cave), heardIn(context.echoes[1] as FakeNode)], [[], [0]]);
  player.hear(list([], [0, 0]));
  assert.equal(context.echoes.length, 2);
});

test('the volume belongs to who listens, and a closed player is silent', async () => {
  const { context, player, make } = stage();
  await make(WIND);
  player.volume = 7;
  assert.equal(player.volume, 1);
  player.volume = 0.25;
  player.hear(list([{ id: 1, sound: WIND, loops: true }]));
  player.close();
  assert.ok(context.sources[0]?.stopped !== undefined);
  player.hear(list([{ id: 2, sound: WIND, loops: true }]));
  assert.equal(context.sources.length, 1);
});

// -- The store of ready sounds ------------------------------------------------------------------------------------------

test('sounds are made before they are needed, those of the first scene first, until there is enough', async () => {
  const context = new FakeContext();
  const made: string[] = [];
  const real = context.createBuffer;
  context.createBuffer = (c, l, r) => {
    made.push((l / r).toFixed(1));
    return real(c, l, r);
  };
  const bank = new SoundBank(context as unknown as BaseAudioContext, ASSETS, { read: () => Promise.reject(new Error('x')), memory: 2_000_000 });
  bank.prepare(['wind']);
  for (let i = 0; i < 50 && bank.size < 3; i++) await new Promise((done) => setTimeout(done, 5));
  assert.deepEqual(made, ['2.0', '1.0', '10.0'], 'wind, hit, long');
  bank.close();
});

test('in another scene the sounds that are needed soon take the place of those that are far away', async () => {
  const context = new FakeContext();
  // Half of the memory has room for the 1 s and the 2 s, or for the 10 s alone.
  const bank = new SoundBank(context as unknown as BaseAudioContext, ASSETS.slice(0, WORDS - 1), {
    read: () => Promise.reject(new Error('x')),
    memory: 1_600_000,
  });
  const settled = async (): Promise<void> => {
    for (let i = 0; i < 40; i++) await new Promise((done) => setTimeout(done, 5));
  };
  await bank.load(HIT);
  await bank.load(WIND);
  bank.prepare(['long'], ['hit', 'wind']);
  await settled();
  assert.deepEqual([bank.bytes <= 1_600_000, bank.get(LONG) !== undefined], [true, true]);
  bank.prepare(['wind'], ['hit', 'long']);
  await settled();
  assert.ok(bank.get(WIND) && bank.get(HIT));
  assert.equal(bank.size, 2, 'the long one is furthest away');
  bank.close();
});

test('of the recorded lines only the beginnings are read ahead, and then those that come after the one that is heard', async () => {
  const context = new FakeContext();
  const lines = ['a1', 'a2', 'a3', 'a4', 'a5', 'b1', 'b2', 'c1', 'far'];
  const say = (voice: string) => ({ type: 'say' as const, text: voice, voice });
  const story: Story = {
    dialogues: [
      {
        id: 'a',
        passages: [
          {
            id: 'start',
            steps: [
              say('a1'),
              say('a2'),
              {
                type: 'choose',
                choices: [
                  { text: 'x', steps: [say('a3')] },
                  { text: 'y', go: 'end' },
                ],
              },
              say('a4'),
            ],
          },
          { id: 'end', steps: [say('a5'), { type: 'go', to: 'b/start' }] },
        ],
      },
      { id: 'b', passages: [{ id: 'start', steps: [say('b1'), say('b2')] }] },
      { id: 'c', passages: [{ id: 'start', steps: [say('c1')] }] },
    ],
  };
  const spoken = new SpokenLines(story);
  assert.deepEqual([...spoken.openings], ['a1', 'b1', 'c1']);
  assert.deepEqual([spoken.after('a1'), spoken.after('a4'), spoken.after('a5')], [['a2', 'a3', 'a4'], ['a5'], ['b1']]);

  const read: string[] = [];
  const wav = encodeWav([new Float32Array(3200)], 32_000).buffer as ArrayBuffer;
  const assets = lines.map((id): AssetEntry => ({ id, kind: 'sound', source: `assets/${id}.wav`, seconds: 0.1, group: 'voice' }));
  const bank = new SoundBank(context as unknown as BaseAudioContext, assets, {
    read: async (source) => {
      read.push(source.slice(7, -4));
      return wav.slice(0);
    },
    lines: spoken,
  });
  const settled = async (): Promise<string[]> => {
    await new Promise((done) => setTimeout(done, 40));
    return read.splice(0);
  };
  bank.prepare([], ['a1', 'b1', 'a2']);
  assert.deepEqual(await settled(), ['a1', 'b1'], 'nothing leads to c, and "far" is in another language');
  await bank.load(1);
  assert.deepEqual(await settled(), ['a2', 'a3', 'a4']);
  await bank.load(4);
  assert.deepEqual(await settled(), ['a5']);
  bank.get(4);
  assert.deepEqual(await settled(), [], 'nothing twice');
  bank.close();
});

test('what was not used for longest is forgotten when the memory is full, and made again when it is wanted', async () => {
  const context = new FakeContext();
  // Two of the three fit: 1 s, 2 s and 10 s of 32,000 samples with 4 bytes.
  const bank = new SoundBank(context as unknown as BaseAudioContext, ASSETS, { read: () => Promise.reject(new Error('x')), memory: 1_600_000 });
  await bank.load(HIT);
  await bank.load(WIND);
  assert.ok(bank.get(HIT));
  await bank.load(LONG);
  assert.ok(bank.bytes <= 1_600_000);
  assert.equal(bank.size, 2);
  assert.ok(bank.get(HIT), 'it was used after the wind');
  assert.equal(bank.get(WIND), undefined);
  assert.ok(await bank.load(WIND));
});

test('a sound that is asked for while it is being made anyway is told to be ready', async () => {
  const context = new FakeContext();
  const bank = new SoundBank(context as unknown as BaseAudioContext, ASSETS, { read: () => Promise.reject(new Error('x')) });
  let told = 0;
  bank.onReady = () => {
    told++;
  };
  // As at the beginning of a game: the music is on its way when the first list of the game wants it.
  bank.prepare(['wind']);
  assert.equal(bank.get(WIND), undefined);
  for (let i = 0; i < 50 && bank.size < 3; i++) await new Promise((done) => setTimeout(done, 5));
  assert.equal(told, 1);
  assert.ok(bank.get(WIND));
  bank.close();
});

// -- Long sounds --------------------------------------------------------------------------------------------------------

/** A game with long music and a story that is told, each half a minute long. */
const MUSIC: AssetEntry[] = [
  ...['one', 'two', 'three'].map((id) => ({ id, kind: 'sound', source: `assets/${id}.wav`, group: 'music', seconds: 30 }) as const),
  ...['intro', 'end'].map((id) => ({ id, kind: 'sound', source: `assets/${id}.wav`, group: 'voice', seconds: 30 }) as const),
  { id: 'hit', kind: 'sound', source: 'builtin:tone', tone: tone(0.5) },
];
const [ONE, TWO, , , , BLOW] = [1, 2, 3, 4, 5, 6];
const HALF_A_MINUTE = encodeWav([new Float32Array(30 * 32_000).fill(0.1)], 32_000);

function musicBox(more: { memory?: number; broken?: string } = {}) {
  const context = new FakeContext();
  const read: string[] = [];
  const problems: string[] = [];
  const bank = new SoundBank(context as unknown as BaseAudioContext, MUSIC, {
    read: async (source, part) => {
      read.push(`${source.slice(7, -4)}${part ? '' : ' as a whole'}`);
      if (source.includes(more.broken ?? '-')) throw new Error('no such file');
      await new Promise((done) => setTimeout(done, 2));
      if (!part) return HALF_A_MINUTE.slice().buffer;
      for (let at = 0; at < HALF_A_MINUTE.length; at += 500_000) part(HALF_A_MINUTE.subarray(at, at + 500_000));
      return undefined;
    },
    onProblem: (m) => problems.push(m),
    ...(more.memory ? { memory: more.memory } : {}),
  });
  const player = new SoundPlayer(context as unknown as BaseAudioContext, bank, { running: () => true, now: () => context.currentTime });
  const until = async (ok: () => boolean): Promise<void> => {
    for (let i = 0; i < 200 && !ok(); i++) await new Promise((done) => setTimeout(done, 5));
    assert.ok(ok(), `${read.join()} ${problems.join()}`);
  };
  return { context, bank, player, read, problems, until };
}

test('the music of the first scene is read at once, what is told by and by, and other music when somebody wants it', async () => {
  const { context, bank, player, read, until } = musicBox();
  bank.prepare(['two']);
  await until(() => read.length === 3 && bank.size === 4);
  assert.deepEqual(read, ['two', 'intro', 'end']);
  player.hear(list([{ id: 1, sound: TWO, loops: true }]));
  assert.ok(context.sources.length > 0, 'it is heard at once');
  const [first] = context.sources as [FakeNode];
  assert.ok((first.buffer?.duration ?? 9) < 2 && !first.loop, 'in pieces');
  player.hear(list([{ id: 2, sound: ONE, loops: true }]));
  await until(() => read.length === 4 && player.playing.includes(2));
  assert.deepEqual(player.playing, [2]);
  assert.ok(bank.bytes < 20_000_000, `${bank.bytes} bytes`);
  bank.close();
  assert.equal(bank.bytes, 0);
});

test('long sounds that nobody plays are forgotten when the memory is full, and one that plays never', async () => {
  // A file has 1.9 MB, and as many bytes are unpacked in the first seven seconds and a half of two of them.
  const { bank, player, read, until } = musicBox({ memory: 9_000_000 });
  const hear = async (id: number, sound: number): Promise<void> => {
    player.hear(list([{ id, sound, loops: true }]));
    await until(() => player.playing.includes(id));
  };
  await hear(1, ONE);
  await hear(2, TWO);
  await hear(3, 3);
  await hear(4, ONE);
  await until(() => bank.bytes <= 9_000_000);
  assert.deepEqual(read, ['one', 'two', 'three', 'one'], 'the one that was used longest ago had to go');
  await bank.load(BLOW);
  assert.ok(bank.get(BLOW), 'there is room for a blow');
  assert.ok(player.playing.includes(4));
  bank.close();
});

test('a browser that cannot unpack a part of a file plays the file as a whole, and says what that means', async () => {
  const { context, bank, player, read, problems, until } = musicBox();
  context.least = 1_000_000;
  player.hear(list([{ id: 1, sound: ONE, loops: true }]));
  await until(() => context.sources.length === 1);
  assert.deepEqual(read, ['one', 'one as a whole']);
  assert.ok(context.sources[0]?.loop && context.sources[0].buffer?.duration === 30);
  assert.deepEqual(problems, ['the sound "one" is played as a whole, which takes more memory: I do not know this kind of file']);
  bank.close();
});

test('a long sound that cannot be read is told once', async () => {
  const { bank, player, problems, until } = musicBox({ broken: 'one' });
  player.hear(list([{ id: 1, sound: ONE, loops: true }]));
  await until(() => problems.length > 0);
  player.hear(list([{ id: 1, sound: ONE, loops: true, loudness: 0.1 }]));
  await new Promise((done) => setTimeout(done, 20));
  assert.deepEqual(problems, ['the sound "one" cannot be played: no such file']);
  bank.close();
});

test('the listener sets how loud each kind of sound is, also for what plays already', async () => {
  const { context, player, make } = stage();
  await make(HIT, WIND);
  player.hear(
    list([
      { id: 1, sound: HIT },
      { id: 2, sound: WIND, loops: true },
    ]),
  );
  const loudness = (): number[] => context.sources.map((s) => (([...s.to][0] as FakeNode).gain.value * 100) | 0);
  const before = loudness();
  player.levels = { ambience: 0 };
  assert.deepEqual(loudness(), [before[0], 0]);
  assert.deepEqual(player.levels, { ambience: 0 });
  player.levels = {};
  assert.deepEqual(loudness(), before);
});
