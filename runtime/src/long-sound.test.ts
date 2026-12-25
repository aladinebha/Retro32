import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LongSound, LongVoice, type ReadSound } from './long-sound.ts';
import { decodeWav, encodeWav } from './sound-file.ts';
import type { Start } from './sound-voice.ts';

// -- A loudspeaker that works out every sample that would be heard ------------------------------------------------------------

const RATE = 8000;

class Loudness {
  private told: { value: number; at: number; ramp: boolean }[] = [];
  setValueAtTime(value: number, at: number): void {
    this.told.push({ value, at, ramp: false });
  }
  linearRampToValueAtTime(value: number, at: number): void {
    this.told.push({ value, at, ramp: true });
  }
  cancelScheduledValues(at: number): void {
    this.told = this.told.filter((e) => e.at < at);
  }
  at(t: number): number {
    let now = { value: 1, at: 0 };
    for (const e of this.told) {
      if (e.at <= t + 1e-9) now = e;
      else return e.ramp ? now.value + ((e.value - now.value) * (t - now.at)) / (e.at - now.at) : now.value;
    }
    return now.value;
  }
}

class Node {
  readonly gain = new Loudness();
  readonly playbackRate = { value: 1 };
  buffer: { getChannelData(c: number): Float32Array } | undefined;
  onended: (() => void) | null = null;
  begin = Number.POSITIVE_INFINITY;
  offset = 0;
  end = Number.POSITIVE_INFINITY;
  told = false;
  to: Node | undefined;
  private readonly speaker: Speaker;
  constructor(speaker: Speaker) {
    this.speaker = speaker;
  }
  connect(node: Node): Node {
    this.to = node;
    return node;
  }
  disconnect(): void {
    if (this.end > this.speaker.currentTime) this.end = this.speaker.currentTime;
  }
  start(at: number, offset: number): void {
    assert.ok(at >= this.speaker.currentTime, 'nothing begins in the past');
    [this.begin, this.offset] = [at, offset];
  }
  stop(at = this.speaker.currentTime): void {
    // One that is over stays over.
    if (this.end > this.speaker.currentTime) this.end = Math.max(at, this.speaker.currentTime);
  }
}

class Speaker {
  currentTime = 0;
  readonly sampleRate = RATE;
  readonly sources: Node[] = [];
  /** Samples that this browser leaves out at the beginning of what it unpacks. */
  leaves = (_: number): number => 0;
  unpacked = 0;
  createBufferSource(): Node {
    const n = new Node(this);
    this.sources.push(n);
    return n;
  }
  createGain = (): Node => new Node(this);
  async decodeAudioData(file: ArrayBuffer) {
    const { channels } = decodeWav(new Uint8Array(file));
    const samples = (channels[0] as Float32Array).subarray(this.leaves(this.unpacked++));
    return { length: samples.length, numberOfChannels: 1, sampleRate: RATE, duration: samples.length / RATE, getChannelData: () => samples };
  }
  /** Time goes on, and whatever ends meanwhile is told. */
  async wait(seconds: number): Promise<void> {
    const to = this.currentTime + seconds;
    for (;;) {
      await settled();
      const next = this.sources.filter((s) => !s.told && s.end <= to).sort((a, b) => a.end - b.end)[0];
      if (!next) break;
      next.told = true;
      this.currentTime = Math.max(this.currentTime, next.end);
      next.onended?.();
    }
    this.currentTime = to;
    await settled();
  }
  /** Everything that was heard until now. */
  heard(): Float32Array {
    const out = new Float32Array(Math.round(this.currentTime * RATE));
    for (const s of this.sources) {
      if (!s.buffer || s.begin >= s.end) continue;
      const samples = s.buffer.getChannelData(0);
      const [first, last] = [Math.ceil(s.begin * RATE - 1e-6), Math.min(out.length, Math.ceil(s.end * RATE - 1e-6))];
      for (let n = first; n < last; n++) {
        const at = s.offset * RATE + (n - s.begin * RATE) * s.playbackRate.value;
        const i = Math.floor(at + 1e-6);
        const part = Math.max(0, at - i);
        const x = (samples[i] ?? 0) * (1 - part) + (samples[i + 1] ?? 0) * part;
        out[n] = (out[n] as number) + x * (s.to?.gain.at(n / RATE) ?? 0);
      }
    }
    return out;
  }
}
const settled = async (): Promise<void> => {
  for (let i = 0; i < 4; i++) await new Promise((done) => setImmediate(done));
};

// -- What is played ------------------------------------------------------------------------------------------------------------

const SECONDS = 30;
/** Noise: one sample beside its place would be noticed. */
const noise = ((): Float32Array => {
  let s = 0x1357_9bdf;
  return Float32Array.from({ length: SECONDS * RATE }, () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return (s >> 17) / 0x8000;
  });
})();
/** Tells with its loudness where in the sound one is. */
const climb = Float32Array.from({ length: SECONDS * RATE }, (_, i) => i / (SECONDS * RATE));

function stage(samples: Float32Array, read?: (file: Uint8Array) => ReadSound) {
  const speaker = new Speaker();
  const file = encodeWav([samples], RATE);
  const failures: string[] = [];
  const told = { ready: 0, over: 0, lost: 0 };
  const context = speaker as unknown as BaseAudioContext;
  const sound = new LongSound(context, read?.(file) ?? (async () => file.slice().buffer), {
    onGrow: () => undefined,
    onReady: () => told.ready++,
    onFail: (e) => failures.push(e.message),
  });
  const play = (how: Partial<Start> = {}): LongVoice =>
    new LongVoice(context, sound, speaker.createGain() as unknown as AudioNode, {
      at: speaker.currentTime + 0.03,
      place: 0,
      pitch: 1,
      loopFrom: undefined,
      onOver: (lost) => {
        if (lost) told.lost++;
        else told.over++;
      },
      ...how,
    });
  return { speaker, sound, file, failures, told, play };
}
/** The first sample that is not what it should be. */
function wrong(got: Float32Array, right: (n: number) => number, from = 0, to = got.length): string | undefined {
  for (let n = from; n < to; n++) {
    const r = right(n);
    if (Math.abs((got[n] as number) - r) > 1e-4) return `sample ${n} (${(n / RATE).toFixed(3)} s) is ${got[n]}, not ${r}`;
  }
  return undefined;
}

test('a long sound comes out as it went in, sample by sample, also where two pieces meet and where its loop begins again', async () => {
  const { speaker, sound, play } = stage(noise);
  await sound.loaded;
  const voice = play({ loopFrom: 5 });
  await speaker.wait(75);
  const at = (n: number): number => (n < 240 ? 0 : (noise[n - 240 < noise.length ? n - 240 : 40_000 + ((n - 240 - noise.length) % 200_000)] as number));
  assert.equal(wrong(speaker.heard(), at), undefined);
  assert.ok(Math.abs(voice.place(75) - 74.97) < 1e-6, 'it knows where it is, with every round');
  assert.equal(voice.left(), Number.POSITIVE_INFINITY);
  voice.stop(75.05);
  await speaker.wait(3);
  assert.equal(
    wrong(speaker.heard(), () => 0, 75.05 * RATE),
    undefined,
    'and then it is silent',
  );
});

test('one that ends by itself does so with its last sample', async () => {
  const { speaker, sound, told, play } = stage(noise);
  await sound.loaded;
  sound.piece(20 * RATE);
  await settled();
  const voice = play({ place: 20 });
  await speaker.wait(4);
  assert.ok(Math.abs(voice.left() - 6.03) < 1e-6);
  await speaker.wait(8);
  assert.deepEqual(told.over, 1);
  // It began in the middle, so it got louder first.
  assert.equal(
    wrong(speaker.heard(), (n) => (n < 80_240 ? (noise[20 * RATE + n - 240] as number) : 0), 400),
    undefined,
  );
  assert.equal(sound.voices.size, 0);
});

test('it is heard while its file is still on its way, waits when nothing more has come, and goes on where it stopped', async () => {
  let give = (_: number): void => undefined;
  let end = (): void => undefined;
  const { speaker, sound, file, told, play } = stage(noise, (all) => (part) => {
    let had = 0;
    give = (to) => {
      part(all.subarray(had, to));
      had = to;
    };
    return new Promise((done) => {
      end = () => done(undefined);
    });
  });
  const bytes = (seconds: number): number => 44 + seconds * RATE * 2;
  give(10);
  give(bytes(1));
  sound.piece(0);
  await settled();
  assert.deepEqual([sound.ready, told.ready], [false, 0]);
  give(bytes(2));
  await settled();
  assert.deepEqual([sound.ready, told.ready], [true, 1], 'the first second and a half is enough');
  const voice = play({ loopFrom: 0 });
  await speaker.wait(4);
  assert.ok(Math.abs(voice.place(4) - 1.5) < 1e-6, 'it stands where the music has stopped');
  give(bytes(5));
  await speaker.wait(1);
  give(file.length);
  await speaker.wait(1);
  end();
  await speaker.wait(40);
  const heard = speaker.heard();
  assert.equal(
    wrong(heard, (n) => (n < 240 ? 0 : (noise[n - 240] as number)), 0, 1.53 * RATE),
    undefined,
  );
  assert.equal(
    wrong(heard, () => 0, 1.54 * RATE, 4.03 * RATE),
    undefined,
  );
  // Softly again, and from then on without a break, round after round.
  const late = 4.03 * RATE - 1.5 * RATE;
  assert.equal(
    wrong(heard, (n) => noise[(n - late) % noise.length] as number, 4.04 * RATE),
    undefined,
  );
});

test('with another pitch it goes on at the same place', async () => {
  const { speaker, sound, play } = stage(climb);
  await sound.loaded;
  const voice = play({ loopFrom: 0 });
  /** The place that should be heard, and how far beside it one may be: 16 bits tell half a millisecond, and where the pitch changes, both are heard. */
  const right: [place: number, by: number][] = [];
  let [place, pitch] = [0, 1];
  const until = (end: number): void => {
    for (let n = 0; right.length < end; n++) {
      right.push([place, n < 80 ? 0.005 : 0.0006]);
      if (right.length > 240) place += pitch / RATE;
    }
  };
  const wait = async (seconds: number, then: number): Promise<void> => {
    await speaker.wait(seconds);
    voice.pitch = then;
    // What it is told is heard a moment later.
    until(Math.ceil((speaker.currentTime + 0.03) * RATE - 1e-3));
    pitch = then;
  };
  await wait(2, 2);
  await wait(1, 0.5);
  // A glide: another pitch in every step of the game.
  for (let i = 0; i < 60; i++) await wait(1 / 60, 0.5 + i / 60);
  await wait(3, 1);
  await wait(9, 1);
  const heard = speaker.heard();
  const beside = (n: number): number => Math.abs((heard[n] as number) * SECONDS - (right[n]?.[0] ?? 0));
  const bad = [...heard.keys()].find((n) => n > 240 && beside(n) > (right[n]?.[1] ?? 0));
  assert.equal(bad, undefined, `after ${(bad ?? 0) / RATE} s it is ${(beside(bad ?? 0) * 1000).toFixed(1)} ms beside its place`);
  assert.ok(Math.abs(voice.place(speaker.currentTime) - (right[heard.length]?.[0] ?? 0)) < 2e-4);
  // Back at the pitch that it has, every sample is heard as it is.
  assert.ok(
    speaker.sources
      .slice(-2)
      .every((s) => Math.abs(s.offset * RATE - Math.round(s.offset * RATE)) < 1e-6 && Number.isInteger(Math.round(s.begin * RATE * 1e6) / 1e6)),
  );
});

test('only a few seconds of it are unpacked at a time', async () => {
  const { speaker, sound, file, play } = stage(noise);
  await sound.loaded;
  play({ loopFrom: 0 });
  let most = 0;
  for (let i = 0; i < 70; i++) {
    await speaker.wait(1);
    most = Math.max(most, sound.bytes);
  }
  const unpacked = (most - file.length) / 4 / RATE;
  assert.ok(unpacked > 6 && unpacked < 21, `${unpacked.toFixed(1)} seconds of ${SECONDS}`);
  assert.ok(speaker.unpacked < 18, `${speaker.unpacked} pieces were unpacked for 70 seconds`);
});

test('a browser that leaves out a little where a piece begins does no harm; one that leaves out more is found out', async () => {
  const kind = stage(noise);
  kind.speaker.leaves = (piece) => (piece === 0 ? 0 : 60);
  await kind.sound.loaded;
  kind.play();
  await kind.speaker.wait(29);
  assert.equal(
    wrong(kind.speaker.heard(), (n) => (n < 240 ? 0 : (noise[n - 240] as number))),
    undefined,
  );

  const other = stage(noise);
  other.speaker.leaves = (piece) => (piece === 0 ? 0 : 1500);
  await other.sound.loaded;
  other.play();
  await other.speaker.wait(1);
  assert.deepEqual([other.failures.length, other.told.lost, other.told.over, other.sound.bytes], [1, 1, 0, 0], 'it is played as a whole from then on');
  assert.match(other.failures[0] ?? '', /leaves something out/);
});

test('a file that cannot be read, or that is no sound, is told once', async () => {
  for (const [read, why] of [
    [async () => Promise.reject(new Error('no such file')), /no such file/],
    [async () => new TextEncoder().encode('hello, I am a sound').buffer as ArrayBuffer, /not a WAV, MP3 or OGG file/],
    [async () => encodeWav([new Float32Array(0)], RATE).buffer as ArrayBuffer, /no sound/],
  ] as [ReadSound, RegExp][]) {
    const { sound, failures } = stage(noise, () => read);
    sound.piece(0);
    await sound.loaded;
    await settled();
    assert.equal(failures.length, 1);
    assert.match(failures[0] ?? '', why);
    assert.equal(sound.piece(0), undefined);
  }
});

test('nothing more is read when the game is closed', async () => {
  let ended: AbortSignal | undefined;
  const { sound, failures } = stage(noise, () => (_, signal) => {
    ended = signal;
    return new Promise((_done, fail) => signal.addEventListener('abort', () => fail(new Error('stopped'))));
  });
  sound.close();
  await sound.loaded;
  assert.ok(ended?.aborted);
  assert.deepEqual(failures, [], 'and that is no failure');
});
