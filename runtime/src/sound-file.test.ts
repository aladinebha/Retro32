import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { decodeWav, encodeWav, prepareSoundFile, resample, SoundFileError, soundFileInfo, soundFormat } from './sound-file.ts';
import { peakOf, SOUND_RATE } from './synth.ts';

// A tone of 660 Hz and a quarter of a second, made with ffmpeg.
const file = (name: string): Uint8Array => new Uint8Array(readFileSync(new URL(`../../tests/fixtures/sounds/${name}`, import.meta.url)));
const sine = (hertz: number, rate: number, seconds: number): Float32Array =>
  Float32Array.from({ length: Math.round(rate * seconds) }, (_, i) => Math.sin((2 * Math.PI * hertz * i) / rate) / 2);
const refuses = (bytes: Uint8Array, why: RegExp): void =>
  assert.throws(
    () => prepareSoundFile(bytes),
    (e) => e instanceof SoundFileError && why.test(e.message),
    String(why),
  );

test('MP3 and OGG files say how long they are', () => {
  for (const [name, codec] of [
    ['beep.mp3', undefined],
    ['beep-vorbis.ogg', 'vorbis'],
    ['beep-opus.ogg', 'opus'],
  ] as const) {
    const info = soundFileInfo(file(name));
    assert.ok(Math.abs(info.seconds - 0.25) < 0.01, `${name}: ${info.seconds} s`);
    assert.equal(info.channels, 1);
    assert.equal(info.codec, codec);
    assert.equal(soundFormat(file(name)), name.endsWith('mp3') ? 'mp3' : 'ogg');
  }
});

test('the title of an MP3 file does not get into the project, and an OGG file stays as it is', () => {
  const { bytes, info } = prepareSoundFile(file('beep.mp3'));
  assert.ok(Buffer.from(file('beep.mp3')).includes('Beep') && !Buffer.from(bytes).includes('Beep'));
  assert.equal(bytes[0], 0xff);
  assert.equal(soundFileInfo(bytes).seconds, info.seconds, 'it is as long as before');
  assert.deepEqual(prepareSoundFile(file('beep-opus.ogg')).bytes, file('beep-opus.ogg'));
});

test('WAV files of every kind are read, and kept with 16 bits and no more samples than are played', () => {
  const tone = sine(440, 48_000, 0.5);
  const head = (kind: number, bits: number, data: Uint8Array): Uint8Array => {
    const b = encodeWav([new Float32Array(0)], 48_000);
    const v = new DataView(b.buffer);
    v.setUint16(20, kind, true);
    v.setUint16(34, bits, true);
    v.setUint32(40, data.length, true);
    return new Uint8Array([...b, ...data]);
  };
  const kinds: [string, Uint8Array][] = [
    ['16 bits', encodeWav([tone], 48_000)],
    [
      '8 bits',
      head(
        1,
        8,
        Uint8Array.from(tone, (x) => Math.round(x * 127) + 128),
      ),
    ],
    ['24 bits', head(1, 24, Uint8Array.from([...tone].flatMap((x) => [0, 8, 16].map((s) => (Math.round(x * 0x7f_ffff) >> s) & 255))))],
    ['32 bits', head(1, 32, new Uint8Array(Int32Array.from(tone, (x) => x * 0x7fff_ffff).buffer))],
    ['fractions', head(3, 32, new Uint8Array(tone.slice().buffer))],
    ['long fractions', head(3, 64, new Uint8Array(Float64Array.from(tone).buffer))],
  ];
  for (const [name, wav] of kinds) {
    const { bytes, info } = prepareSoundFile(wav);
    assert.deepEqual(info, { format: 'wav', seconds: 0.5, channels: 1, rate: SOUND_RATE }, name);
    const [samples] = decodeWav(bytes).channels as [Float32Array];
    const right = sine(440, SOUND_RATE, 0.5);
    let off = 0;
    for (let i = 100; i < samples.length - 100; i++) off = Math.max(off, Math.abs((samples[i] as number) - (right[i] as number)));
    assert.ok(off < 0.01, `${name} is off by ${off}`);
  }
});

test('two channels stay two unless they are the same', () => {
  const [a, b] = [sine(440, 32_000, 0.1), sine(550, 32_000, 0.1)];
  assert.equal(prepareSoundFile(encodeWav([a, b], 32_000)).info.channels, 2);
  assert.equal(prepareSoundFile(encodeWav([a, a], 32_000)).info.channels, 1);
});

test('fewer samples a second: what fits stays, what is too high goes', () => {
  const loud = (hertz: number): number => peakOf(resample(sine(hertz, 48_000, 0.2), 48_000, 32_000).slice(200, -200));
  assert.ok(Math.abs(loud(1000) - 0.5) < 0.005 && Math.abs(loud(12_000) - 0.5) < 0.01);
  assert.ok(loud(19_000) < 0.005);
});

test('files that are no sound, are damaged or are too long are refused with a sentence', () => {
  refuses(new Uint8Array(0), /not a WAV, MP3 or OGG file/);
  refuses(new TextEncoder().encode('hello, I am a sound'), /not a WAV, MP3 or OGG file/);
  refuses(new TextEncoder().encode('RIFF\0\0\0\0WAVEfmt '), /no sound in the WAV/);
  refuses(new TextEncoder().encode('ID3 and nothing else'), /not an MP3 file/);
  refuses(file('beep-vorbis.ogg').slice(0, 40), /OGG file is damaged|something else/);
  refuses(encodeWav([new Float32Array(10)], 32_000), /no sound in the file/);
  refuses(encodeWav([new Float32Array(1000 * 601)], 1000), /10 minutes at most/);
  refuses(encodeWav([sine(3, 32_000, 140)], 32_000), /8\.0 MB.*Save it as MP3 or OGG/);
  const adpcm = encodeWav([sine(440, 32_000, 0.1)], 32_000);
  adpcm[20] = 2;
  refuses(adpcm, /16 bits/);
});

test('a small file that unpacks to hours is refused, whatever it says about its length', () => {
  // One page of an Opus stream with 255 packets of 120 ms, again and again; the place in the sound stays at 0.
  const page = (packets: Uint8Array[], serial = 1): number[] => [
    ...new TextEncoder().encode('OggS'),
    ...[0, 0, 0, 0, 0, 0, 0, 0, 0, 0, serial, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    packets.length,
    ...packets.map((p) => p.length),
    ...packets.flatMap((p) => [...p]),
  ];
  const head = new Uint8Array([...new TextEncoder().encode('OpusHead'), 1, 1, 0, 0, 0x80, 0xbb, 0, 0, 0, 0, 0]);
  const long = page(Array.from({ length: 255 }, () => new Uint8Array([(3 << 3) | 1])));
  refuses(new Uint8Array([...page([head]), ...Array.from({ length: 200 }, () => long).flat()]), /more than 10 minutes/);
  refuses(new Uint8Array([...page([head]), ...page([head], 2)]), /more than one piece/);
});

test('bytes that are changed at random never do more than being refused', () => {
  let s = 7;
  const random = (n: number): number => {
    s = (s * 1_103_515_245 + 12_345) & 0x7fff_ffff;
    return s % n;
  };
  for (const name of ['beep.mp3', 'beep-vorbis.ogg', 'beep-opus.ogg', 'wav'])
    for (let i = 0; i < 300; i++) {
      const b = name === 'wav' ? encodeWav([sine(440, 8000, 0.05)], 8000) : file(name);
      for (let k = 0; k < 4; k++) b[random(Math.min(b.length, k < 2 ? 80 : b.length))] = random(256);
      try {
        const { info } = prepareSoundFile(random(4) === 0 ? b.slice(0, random(b.length)) : b);
        assert.ok(info.seconds > 0 && info.seconds <= 600);
      } catch (e) {
        assert.ok(e instanceof SoundFileError, `${name}: ${String(e)}`);
      }
    }
});
