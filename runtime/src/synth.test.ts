import assert from 'node:assert/strict';
import { test } from 'node:test';
import { type SoundAsset, type Tune, toneSeconds, tuneSeconds } from '@retro32/protocol/sound';
import { finish } from './portions.ts';
import { peakOf, renderRecipe, renderTone, renderTune, SOUND_RATE } from './synth.ts';

const rms = (a: Float32Array, from = 0, to = a.length): number => Math.sqrt(a.subarray(from, to).reduce((s, v) => s + v * v, 0) / (to - from));

/** The pitch of a piece of sound: how far it has to be moved to look the same again. */
function pitchOf(a: Float32Array, near: number, from = 3200, length = 6400): number {
  const first = Math.floor((SOUND_RATE / near) * 0.8);
  const alike: number[] = [];
  for (let lag = first; lag <= (SOUND_RATE / near) * 1.25 + 1; lag++) {
    let sum = 0;
    for (let i = from; i < from + length; i++) sum += (a[i] as number) * (a[i + lag] as number);
    alike.push(sum);
  }
  const at = alike.indexOf(Math.max(...alike.slice(1, -1)));
  const [b, c, d] = alike.slice(at - 1, at + 2) as [number, number, number];
  return SOUND_RATE / (first + at + (b - d) / (2 * (b - 2 * c + d)));
}

const cents = (a: number, b: number): number => Math.abs(1200 * Math.log2(a / b));

test('every wave has the pitch that the recipe says, and is as long as the engine counts', () => {
  for (const wave of ['sine', 'triangle', 'saw', 'square', 'string'] as const)
    for (const from of [110, 440, 1200]) {
      const tone = { layers: [{ wave, from, fall: 1.2, volume: 0.8 }] };
      const made = renderTone(tone);
      assert.equal(made.length, Math.ceil(toneSeconds(tone) * SOUND_RATE));
      assert.ok(cents(pitchOf(made, from), from) < 3, `${wave} at ${from} Hz sounds at ${pitchOf(made, from)}`);
      assert.ok(peakOf(made) > 0.3 && peakOf(made) <= 0.8 * 1.02, `${wave} at ${from} Hz has the loudness ${peakOf(made)}`);
    }
});

test('a layer comes, stays and goes, a glide ends at its other pitch, and vibrato goes up and down', () => {
  const made = renderTone({ layers: [{ wave: 'sine', from: 440, at: 0.1, attack: 0.1, hold: 0.2, fall: 0.2, volume: 1 }] });
  const at = (s: number) => rms(made, Math.round(s * SOUND_RATE), Math.round((s + 0.02) * SOUND_RATE));
  assert.equal(at(0.05), 0);
  assert.ok(at(0.12) < at(0.16) && at(0.16) < at(0.25), 'it gets louder');
  assert.ok(Math.abs(at(0.25) - Math.SQRT1_2) < 0.01, 'it stays');
  assert.ok(at(0.45) < at(0.4) && at(0.57) < 0.05, 'and goes');

  const glide = renderTone({ layers: [{ wave: 'sine', from: 200, to: 800, attack: 0, hold: 1, fall: 0 }] });
  assert.ok(cents(pitchOf(glide, 220, 0, 1600), 212) < 60);
  assert.ok(cents(pitchOf(glide, 760, 28_800, 1600), 740) < 60);

  const steady = renderTone({ layers: [{ wave: 'sine', from: 440, hold: 1, vibrato: [2, 1] }] });
  assert.ok(pitchOf(steady, 440, 3000, 2000) > 455, 'up in the first quarter of a second');
  assert.ok(pitchOf(steady, 440, 11_000, 2000) < 426, 'and down in the second one');
});

test('filters, bits and rate do what they say', () => {
  const hiss = (more: object) => renderTone({ layers: [{ wave: 'noise', from: 16_000, hold: 0.5, fall: 0, volume: 1, ...more }] });
  const all = rms(hiss({}));
  assert.ok(rms(hiss({ low: 500 })) < all / 3);
  assert.ok(rms(hiss({ low: 16_000, lowTo: 100 }), 14_000, 16_000) < rms(hiss({ low: 16_000, lowTo: 100 }), 0, 2000) / 5, 'it closes');
  assert.ok(rms(renderTone({ layers: [{ wave: 'sine', from: 100, hold: 0.5, high: 2000 }] }), 4000, 12_000) < 0.01);

  const steps = new Set(renderTone({ bits: 3, layers: [{ wave: 'sine', hold: 0.2, volume: 1 }] }));
  assert.ok(steps.size <= 9, `${steps.size} levels with 3 bits`);
  const coarse = renderTone({ rate: 4000, layers: [{ wave: 'sine', hold: 0.1, volume: 1 }] });
  assert.ok(
    coarse.slice(0, 3200).every((v, i) => i % 8 === 0 || v === coarse[i - 1]),
    'eight samples are the same',
  );
});

test('the same recipe is the same sound, sample by sample, and is never louder than a loudspeaker can be', () => {
  const loud = { layers: Array.from({ length: 8 }, () => ({ wave: 'square' as const, volume: 1 })) };
  assert.ok(Math.abs(peakOf(renderTone(loud)) - 1) < 1e-6);
  const noise = { layers: [{ wave: 'noise' as const }, { wave: 'string' as const }] };
  assert.deepEqual(renderTone(noise), renderTone(noise));
});

const beep = { layers: [{ wave: 'sine' as const, from: 261.63, attack: 0.002, fall: 0.05 }] };
const organ = { sustain: true, layers: [{ wave: 'triangle' as const, from: 261.63, fall: 0.05 }] };
/** 60 beats a minute and four steps in a beat: a step is a quarter of a second. */
const tune = (more: Partial<Tune>): Tune => ({ tempo: 60, instruments: { beep, organ }, tracks: [{ instrument: 'beep', notes: ['C4 . A4 .'] }], ...more });
const step = SOUND_RATE / 4;

test('a tune plays its notes in time and in tune, and a shorter track begins again', () => {
  const t = tune({ tracks: [{ instrument: 'beep', notes: ['C4 . A4 .', '| . . . .'] }] });
  const [left, right] = finish(renderTune(t));
  assert.equal(left.length, tuneSeconds(t) * SOUND_RATE);
  assert.deepEqual(left, right, 'in the middle');
  assert.ok(cents(pitchOf(left, 261, 0, 800), 261.63) < 25);
  assert.ok(cents(pitchOf(left, 440, 2 * step, 800), 440) < 25);
  assert.equal(rms(left, step, 2 * step), 0, 'silence between them');
  assert.equal(rms(left, 4 * step), 0);

  const [two] = finish(renderTune(tune({ tracks: [t.tracks[0] as Tune['tracks'][0], { instrument: 'beep', notes: ['C5 .'] }] })));
  for (const s of [0, 2, 4, 6]) assert.ok(rms(two, s * step, s * step + 1000) > 0.05, `step ${s}`);
});

test('an instrument that holds its notes holds them as long as the track says, and one that does not plays them as they are', () => {
  const [held] = finish(renderTune(tune({ tracks: [{ instrument: 'organ', notes: ['C4 - - .'] }] })));
  assert.ok(rms(held, 2 * step, 2.8 * step) > 0.1 && rms(held, 3.5 * step) === 0);
  const [plain] = finish(renderTune(tune({ tracks: [{ instrument: 'beep', notes: ['C4 - - .'] }] })));
  assert.equal(rms(plain, step), 0);
});

test('chords, sides, loudness, swing and drums', () => {
  const [one] = finish(renderTune(tune({ tracks: [{ instrument: 'beep', notes: ['C4 .'] }] })));
  const [chord] = finish(renderTune(tune({ tracks: [{ instrument: 'beep', notes: ['C4,E4,G4 .'] }] })));
  assert.ok(rms(chord) > rms(one) * 1.4);
  const [left, right] = finish(renderTune(tune({ tracks: [{ instrument: 'beep', pan: -1, notes: ['C4 .'] }] })));
  assert.ok(rms(left) > 0.05 && rms(right) < 1e-6);
  const [loud] = finish(renderTune(tune({ tracks: [{ instrument: 'beep', notes: ['C4! . C4? .'] }] })));
  assert.ok(Math.abs(rms(loud, 0, step) / rms(loud, 2 * step, 3 * step) - 1.3 / 0.6) < 0.01);
  const [late] = finish(renderTune(tune({ swing: 0.5, tracks: [{ instrument: 'beep', notes: ['C4 C4'] }] })));
  assert.equal(rms(late, step, 1.5 * step - 1), 0);
  assert.ok(rms(late, 1.5 * step, 2 * step) > 0.05);
  const [drum] = finish(renderTune(tune({ tracks: [{ instrument: 'beep', notes: ['x .'] }] })));
  assert.deepEqual(drum, one, 'x is the tone as it was made, which is the one of C4');
  const [between] = finish(renderTune(tune({ tracks: [{ instrument: 'beep', notes: ['Ed4 .'] }] })));
  assert.ok(cents(pitchOf(between, 320, 0, 800), 261.63 * 2 ** (3.5 / 12)) < 25, 'a half flat');
});

test('what still sounds at the end of a tune that loops goes on where the loop begins', () => {
  const long = { layers: [{ wave: 'sine' as const, from: 440, fall: 0.5 }] };
  const t = tune({ instruments: { long }, tracks: [{ instrument: 'long', notes: ['. . . . . . . C4'] }] });
  assert.equal(rms(finish(renderTune(t))[0], 0, step), 0, 'not when it does not loop');
  assert.ok(rms(finish(renderTune(t, 0))[0], 0, step) > 0.01);
  const later = finish(renderTune(t, 1))[0];
  assert.equal(rms(later, 0, 4 * step), 0);
  assert.ok(rms(later, 4 * step, 5 * step) > 0.01);
});

test('a recipe is made in portions: one note at a time', () => {
  const asset: SoundAsset = { id: 'a', kind: 'sound', source: 'builtin:tune', tune: tune({ tracks: [{ instrument: 'beep', notes: ['C4 D4 E4 F4'] }] }) };
  const work = renderRecipe(asset, false);
  for (let i = 0; i < 4; i++) assert.equal(work.next().done, false);
  const last = work.next();
  assert.ok(last.done && last.value.length === 2);
  assert.equal(finish(renderRecipe({ tone: beep }, false)).length, 1);
});
