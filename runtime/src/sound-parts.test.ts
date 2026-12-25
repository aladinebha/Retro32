import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { decodeWav, encodeWav } from './sound-file.ts';
import { partsOf, SoundFileError, type SoundParts } from './sound-parts.ts';

// A tone that wanders between 220 and 660 Hz and is after 22 seconds where it began, made with ffmpeg.
const file = (name: string): Uint8Array => new Uint8Array(readFileSync(new URL(`../../tests/fixtures/sounds/${name}`, import.meta.url)));
const read = (b: Uint8Array): SoundParts => {
  const parts = partsOf(b);
  parts.read(b, true);
  return parts;
};
const near = (a: number, b: number, by: number, what: string): void => assert.ok(Math.abs(a - b) <= by, `${what}: ${a}, not ${b}`);

test('a file that is still arriving says how much of it is here, and in the end the same as a whole one', () => {
  for (const name of ['song.mp3', 'song-vorbis.ogg', 'song-opus.ogg', 'wav']) {
    const b = name === 'wav' ? encodeWav([new Float32Array(22 * 8000)], 8000) : file(name);
    const parts = partsOf(b.subarray(0, 12));
    let before = 0;
    for (let to = 12; to < b.length; to += 997) {
      parts.read(b.subarray(0, to), false);
      assert.ok(parts.seconds >= before, `${name} gets longer`);
      before = parts.seconds;
      // The head of an OGG file and its large pages are not music yet.
      near(parts.seconds, (22 * to) / b.length, 3.5, `${name}, ${to} of ${b.length} bytes`);
    }
    parts.read(b, true);
    near(parts.seconds, 22, 1e-3, name);
    assert.equal(parts.seconds, read(b).seconds);
  }
});

test('a part of a WAV file is a WAV file with the same samples', () => {
  const [left, right] = [0, 1].map((c) => Float32Array.from({ length: 80_000 }, (_, i) => ((i * 7 + c * 13) % 1000) / 1000 - 0.5)) as [
    Float32Array,
    Float32Array,
  ];
  const b = encodeWav([left, right], 8000);
  const parts = read(b);
  const cut = parts.cut(b, 3, 4.5);
  assert.ok((cut.begins as number) <= 3 && (cut.begins as number) > 2.9 && cut.ends >= 4.5 && cut.ends < 4.6);
  const { rate, channels } = decodeWav(cut.file);
  assert.equal(rate, 8000);
  assert.equal(channels[1]?.length, Math.round((cut.ends - (cut.begins as number)) * 8000));
  const first = (cut.begins as number) * 8000;
  for (const i of [0, 777, (channels[1]?.length ?? 0) - 1]) near(channels[1]?.[i] as number, right[first + i] as number, 1e-4, `sample ${i}`);
  const all = parts.cut(b, 0, 10);
  assert.deepEqual([all.begins, all.ends, all.file.length], [0, 10, b.length]);
});

test('a part of an MP3 file begins some frames earlier, because a frame needs those before it', () => {
  const b = file('song.mp3');
  const parts = read(b);
  const cut = parts.cut(b, 10, 16);
  const [begins, ends] = [cut.begins as number, cut.ends];
  const frame = 1152 / 44_100;
  assert.ok(begins < 10 - 9 * frame && begins > 10 - 25 * frame, `it begins at ${begins}`);
  assert.ok(ends >= 16 && ends < 16 + frame, `it ends at ${ends}`);
  assert.deepEqual([...cut.file.subarray(0, 2)], [0xff, 0xfb], 'it begins with a frame');
  // As a file of its own it holds as much as it says.
  near(read(cut.file).seconds, ends - begins, 1e-9, 'its length');
  // The silence that packing puts before a sound is known, so the first sample is one of silence: 1105 of them with this program.
  near(parts.cut(b, 0, 1.5).begins as number, -1105 / 44_100, 1e-9, 'the first part');
  near(parts.cut(b, 21, 22).ends, 22, 0.05, 'the last part');
});

test('a part of an OGG file has the head of the file and whole pages', () => {
  for (const name of ['song-vorbis.ogg', 'song-opus.ogg']) {
    const b = file(name);
    const parts = read(b);
    const cut = parts.cut(b, 10, 16);
    assert.equal(cut.begins, undefined, 'where it begins is for the browser to say');
    assert.ok(cut.ends >= 16 && cut.ends < 18, `${name} ends at ${cut.ends}`);
    const own = read(cut.file);
    assert.equal(own.codec, parts.codec);
    near(own.seconds, cut.ends, 1e-9, `${name}: its pages keep their place in the whole`);
    assert.ok(cut.file.length < b.length / 2, `${name}: ${cut.file.length} of ${b.length} bytes`);
    assert.deepEqual(parts.cut(b, 0, 30).file, b, `${name}: all of it is the file`);
  }
});

test('a file whose parts would not fit together is not cut', () => {
  // Frames with 44,100 and with 48,000 samples a second in one file.
  const b = file('song.mp3');
  const mixed = b.slice();
  const at = mixed.findIndex((v, i) => i > 4000 && v === 0xff && mixed[i + 1] === 0xfb && ((mixed[i + 2] as number) & 0xf0) === 0x10);
  assert.ok(at > 0);
  mixed[at + 2] = (mixed[at + 2] as number) | 4;
  assert.throws(() => read(mixed).cut(mixed, 1, 2), SoundFileError);

  // A page with 255 packets of 120 ms: half a minute in 300 bytes, and it says that it takes no time.
  const page = (packets: Uint8Array[]): number[] => [
    ...new TextEncoder().encode('OggS'),
    ...[0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    packets.length,
    ...packets.map((p) => p.length),
    ...packets.flatMap((p) => [...p]),
  ];
  const head = new Uint8Array([...new TextEncoder().encode('OpusHead'), 1, 1, 0, 0, 0x80, 0xbb, 0, 0, 0, 0, 0]);
  const long = page(Array.from({ length: 255 }, () => new Uint8Array([(3 << 3) | 1])));
  const bomb = new Uint8Array([...page([head]), ...page([head]), ...Array.from({ length: 20 }, () => long).flat()]);
  assert.throws(() => read(bomb).cut(bomb, 0, 1.5), /holds too much/);
});

test('an MP3 file of another program, which notes its silence elsewhere or not at all, is read from its first frame with sound', () => {
  const b = file('song.mp3');
  const parts = read(b);
  const tag = b.findIndex((_, i) => b[i] === 0x49 && b[i + 1] === 0x6e && b[i + 2] === 0x66 && b[i + 3] === 0x6f);
  assert.ok(tag > 0 && tag < 100, 'there is a note in the first frame');
  const plain = b.slice(parts.cut(b, 0, 30).file.byteLength === b.length ? 0 : b.length - parts.cut(b, 0, 30).file.length);
  near(read(plain).cut(plain, 0, 1.5).begins as number, 0, 1e-9, 'without a note');
  near(read(plain).seconds, 22 + (1105 + 1007) / 44_100, 0.03, 'and then the silence counts');
  const other = b.slice();
  const first = other.findIndex((v, i) => v === 0xff && other[i + 1] === 0xfb);
  other.fill(0, first + 4, first + 60);
  other.set(new TextEncoder().encode('VBRI'), first + 36);
  assert.equal(read(other).seconds, read(plain).seconds);
});
