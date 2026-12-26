/** The sounds of a project through the commands: brought in, made, changed, renamed, removed, written to a folder and read again, and heard in a game. */
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { type JsonObject, SOUND_PRESETS } from '@retro32/commands';
import type { SoundAsset } from '@retro32/protocol/sound';
import { base64OfBytes, encodeWav } from '@retro32/runtime';
import { editor, player, reader, rig } from './command-rig.ts';
import { createHost } from './headless/host.ts';

const game = async (t: { after(fn: () => void): void }) => {
  const r = rig(t);
  await r.call('project.create', { id: 'noise', name: 'Noise', kind: '2d' });
  return r;
};
const asset = (r: Awaited<ReturnType<typeof game>>, id: string) => (r.doc.project.assets as unknown as SoundAsset[]).find((a) => a.id === id) as SoundAsset;

/** A WAV file with a sine. */
function sine(seconds: number, hertz = 500, loud = 0.5, rate = 32_000): Uint8Array {
  const samples = Float32Array.from({ length: Math.round(seconds * rate) }, (_, i) => loud * Math.sin((2 * Math.PI * hertz * i) / rate));
  return encodeWav([samples], rate);
}
const text = (b: Uint8Array): string => base64OfBytes(b);
const fixture = (name: string): Uint8Array => new Uint8Array(readFileSync(new URL(`../../tests/fixtures/sounds/${name}`, import.meta.url)));

test('a piece of music of some megabytes comes in', async (t) => {
  const r = await game(t);
  const music = text(sine(40, 220));
  assert.ok(music.length > 3_000_000, `${music.length} characters`);
  await r.call('sound.import', { id: 'music', data: music });
  assert.equal(asset(r, 'music').id, 'music');
});

test('a sound file comes in as a file of the project and says how long it is', async (t) => {
  const r = await game(t);
  assert.deepEqual(await r.call('sound.import', { id: 'beep', data: text(sine(0.25)), vary: 0.1 }), {
    id: 'beep',
    source: 'assets/beep.wav',
    seconds: 0.25,
    replaced: false,
    bytes: 44 + 0.25 * 32_000 * 2,
    format: 'wav',
    channels: 1,
    rate: 32_000,
    revision: 2,
    changed: true,
  });
  assert.deepEqual(asset(r, 'beep'), { id: 'beep', kind: 'sound', source: 'assets/beep.wav', seconds: 0.25, vary: 0.1 });
  const mp3 = await r.call('sound.import', { id: 'song', data: text(fixture('beep.mp3')), group: 'music' });
  assert.deepEqual([mp3.source, mp3.format, mp3.note], ['assets/song.mp3', 'mp3', undefined]);
  const ogg = await r.call('sound.import', { id: 'wind', data: text(fixture('beep-opus.ogg')), group: 'ambience' });
  assert.deepEqual([ogg.source, ogg.codec, /Safari .* 18\.4/.test(String(ogg.note))], ['assets/wind.ogg', 'opus', true]);
  assert.deepEqual(await r.call('project.validate'), { valid: true, total: 0, issues: [], revision: 4 });

  const { sounds, unused } = (await r.call('sound.list', {}, reader)) as { sounds: JsonObject[]; unused: string[] };
  assert.deepEqual(
    sounds.map((s) => [s.id, s.group, s.loops, s.format]),
    [
      ['beep', 'effects', false, 'wav'],
      ['song', 'music', true, 'mp3'],
      ['wind', 'ambience', true, 'ogg'],
    ],
  );
  assert.deepEqual(unused, []);
});

test('what is no sound is refused with a reason', async (t) => {
  const r = await game(t);
  await r.call('sprite.draw', { id: 'dot', palette: { o: '#fff' }, frames: [['o']] });
  const says = async (method: string, params: JsonObject, reason: RegExp) =>
    assert.match((await r.fail(method, params)).message, reason, JSON.stringify(params));
  await says('sound.import', { id: 'x', data: '%%%' }, /not base64 text/);
  await says('sound.import', { id: 'x', data: text(new TextEncoder().encode('not a sound at all')) }, /not a WAV, MP3 or OGG file/);
  await says('sound.import', { id: 'dot', data: text(sine(0.1)), replace: true }, /"dot" is of the kind "atlas", not a sound/);
  await says('sound.import', { id: 'gone', data: text(sine(0.1)), replace: true }, /there is no asset "gone"/);
  await says('sound.make', { id: 'x' }, /give one of `preset`, `tone` and `tune`/);
  await says('sound.make', { id: 'x', preset: 'trumpet' }, /no sound "trumpet" in the engine; there are coin, jump/);
  await says('sound.make', { id: 'x', preset: 'calm', pitch: 2 }, /"calm" is a piece in notes/);
  await says('sound.make', { id: 'x', tone: { layers: [{ wave: 'flute' }] } }, /\/assets\/1\/tone\/layers\/0\/wave/);
  await says('sound.make', { id: 'x', tone: { layers: 'loud' } }, /`tone` needs "layers", a list of objects/);
  await says('sound.make', { id: 'x', tune: { tempo: 100, instruments: {}, tracks: [{ instrument: 'a', notes: 'C4' }] } }, /needs "notes", a list of lines/);
  await says(
    'sound.make',
    { id: 'x', tune: { tempo: 100, instruments: { a: { layers: [{ wave: 'sine' }] } }, tracks: [{ instrument: 'a', notes: ['C4 H4'] }] } },
    /notes\/0 "H4" is not a note/,
  );
  await says('asset.add', { id: 'x', kind: 'sound', source: 'builtin:tone' }, /use sound\.make/);
  await says('asset.add', { id: 'x', kind: 'sound', source: 'assets/none.wav' }, /There is no file assets\/none\.wav/);
  await says('asset.add', { id: 'x', kind: 'sound', source: 'assets/dot.png' }, /is not a sound file of the project/);
  await r.call('sound.import', { id: 'beep', data: text(sine(0.1)) });
  await says('asset.add', { id: 'x', kind: 'atlas', source: 'assets/beep.wav' }, /assets\/beep\.wav is a sound, and a picture is needed here/);
  await says('sound.import', { id: 'beep', data: text(sine(0.1)) }, /already exists: give `replace`/);
  await says('sound.set', { id: 'dot', volume: 0.5 }, /not a sound/);
  await says('sound.set', { id: 'beep', loopFrom: 0.05 }, /loopFrom must be before the end of a sound that loops/);
});

test('every sound that comes with the engine goes into a project, and can be measured', async (t) => {
  const r = await game(t);
  const { presets } = (await r.call('sound.presets', {}, reader)) as { presets: { id: string; group: string; seconds: number; loops: boolean }[] };
  assert.deepEqual(
    presets.map((p) => p.id),
    SOUND_PRESETS.map((p) => p.id),
  );
  assert.ok(presets.every((p) => p.loops === (p.group === 'ambience' || (p.group === 'music' && !['victory', 'defeat'].includes(p.id)))));
  await r.call('commands.batch', { commands: presets.map((p) => ({ method: 'sound.make', params: { id: p.id, preset: p.id } })) });
  assert.deepEqual((await r.call('project.validate')).issues, []);
  for (const p of presets) {
    const m = (await r.call('sound.measure', { id: p.id }, reader)) as { peak: number; loudness: number; parts: unknown[]; seconds: number };
    assert.ok(m.peak > 0.1 && m.peak <= 1 && m.loudness > -40 && m.parts.length === 8, `${p.id}: ${JSON.stringify(m)}`);
    assert.ok(Math.abs(m.seconds - p.seconds) < 0.006, p.id);
  }
});

test('an effect of the engine is made deeper and longer, and the numbers say so', async (t) => {
  const r = await game(t);
  await r.call('sound.make', { id: 'ping', tone: { layers: [{ wave: 'sine', from: 880, hold: 0.4, fall: 0.1 }] } });
  const ping = (await r.call('sound.measure', { id: 'ping', parts: 2 })) as { parts: { pitch: number; loudness: number }[] };
  assert.ok(Math.abs((ping.parts[0]?.pitch ?? 0) - 880) <= 2, JSON.stringify(ping));
  // Half as loud as can be is 6 decibels less.
  assert.ok(Math.abs((ping.parts[0]?.loudness ?? 0) + 6) < 0.3, JSON.stringify(ping));
  const usual = (await r.call('sound.make', { id: 'bell', preset: 'bell' })).seconds as number;
  const deep = (await r.call('sound.make', { id: 'deep', preset: 'bell', pitch: 0.5, length: 1.5 })).seconds as number;
  assert.ok(Math.abs(deep / usual - 1.5) < 0.01);
  const pitch = async (id: string) => ((await r.call('sound.measure', { id })).parts as { pitch: number }[])[0]?.pitch as number;
  assert.ok(Math.abs((await pitch('bell')) / (await pitch('deep')) - 2) < 0.02);
  await r.call('sound.import', { id: 'wav', data: text(sine(1, 250, 1)) });
  const wav = (await r.call('sound.measure', { id: 'wav', parts: 1 })) as { peak: number; loudness: number; parts: { pitch: number }[] };
  assert.deepEqual([wav.peak, wav.loudness, wav.parts[0]?.pitch], [1, 0, 250]);
});

test('another sound takes the place of one, and what was set stays', async (t) => {
  const r = await game(t);
  const files = () => [...r.doc.files.keys()].sort();
  await r.call('sound.import', { id: 'song', data: text(sine(2)), group: 'music', volume: 0.5, loopFrom: 1.5 });
  await r.call('sound.import', { id: 'song', data: text(sine(1.8, 300)), replace: true });
  assert.deepEqual(asset(r, 'song'), { id: 'song', kind: 'sound', source: 'assets/song.wav', seconds: 1.8, group: 'music', volume: 0.5, loopFrom: 1.5 });
  await r.call('sound.import', { id: 'song', data: text(fixture('beep.mp3')), replace: true });
  assert.equal(asset(r, 'song').source, 'assets/song.mp3');
  assert.equal(asset(r, 'song').loopFrom, undefined, 'it is shorter than where the old one went on');
  assert.deepEqual(files(), ['assets/song.mp3'], 'the old file is gone');
  await r.call('asset.add', { id: 'copy', kind: 'sound', source: 'assets/song.mp3' });
  assert.equal(asset(r, 'copy').seconds, asset(r, 'song').seconds, 'measured, not given');
  await r.call('sound.make', { id: 'song', preset: 'calm', replace: true });
  assert.deepEqual([asset(r, 'song').source, asset(r, 'song').seconds, asset(r, 'song').volume], ['builtin:tune', undefined, 0.7]);
  assert.deepEqual(files(), ['assets/song.mp3'], 'another sound still plays the file');
  await r.call('sound.set', { id: 'song', volume: null, loop: false });
  assert.deepEqual([asset(r, 'song').volume, asset(r, 'song').loop, asset(r, 'song').group], [undefined, false, 'music']);
  assert.match((await r.fail('sound.delete', { path: 'assets/song.mp3' })).message, /is the sound of "copy"/);
  await r.call('sound.import', { id: 'long', data: text(sine(3)) });
  await r.call('asset.update', { id: 'copy', source: 'assets/long.wav' });
  assert.equal(asset(r, 'copy').seconds, 3);
  assert.deepEqual((await r.call('sound.list')).unused, ['assets/song.mp3']);
  await r.call('sound.delete', { path: 'assets/song.mp3' });
  await r.call('asset.remove', { id: 'copy' });
  assert.deepEqual(files(), ['assets/long.wav']);
  await r.call('asset.remove', { id: 'long' });
  assert.deepEqual(files(), []);
});

test('a sound with a new name keeps its places, and the scripts that name it are told', async (t) => {
  const r = await game(t);
  await r.call('sound.make', { id: 'hum', preset: 'wind' });
  await r.call('sound.make', { id: 'step', preset: 'step' });
  await r.call('scene.update', { id: 'main', sound: { music: 'hum', ambience: 'hum', echo: { seconds: 2 } } });
  await r.call('entity.create', {
    scene: 'main',
    name: 'Fire',
    components: { Transform2D: {}, SoundSource: { sound: 'hum', on: { step: 'step', turn: 'hum' } } },
  });
  await r.call('dialogue.setCharacter', { id: 'mia', name: 'Mia' });
  await r.call('script.write', {
    path: 'scripts/act.ts',
    asset: 'act',
    source: "import { audio, Behavior } from 'retro32';\nexport default class Act extends Behavior {\n  onStart() { audio.play('hum'); }\n}\n",
  });
  assert.match((await r.fail('asset.remove', { id: 'hum' })).message, /hum/);
  assert.deepEqual(await r.call('asset.rename', { id: 'hum', to: 'breeze' }), { updated: 4, scripts: ['scripts/act.ts'], revision: 8, changed: true });
  const scene = (await r.call('scene.get', { id: 'main', entities: 'full' })).scene as { sound: unknown; entities: { name: string; components: JsonObject }[] };
  assert.deepEqual(scene.sound, { music: 'breeze', ambience: 'breeze', echo: { seconds: 2 } });
  assert.deepEqual(scene.entities.find((e) => e.name === 'Fire')?.components.SoundSource, { sound: 'breeze', on: { step: 'step', turn: 'breeze' } });
  const { sounds } = (await r.call('sound.list')) as { sounds: { id: string; usedBy: string[] }[] };
  assert.deepEqual(sounds.find((s) => s.id === 'breeze')?.usedBy, [
    'the music of scene "main"',
    'the ambience of scene "main"',
    'entity 2 "Fire" of scene "main"',
  ]);
  await r.call('scene.update', { id: 'main', sound: { music: null, ambience: null } });
  await r.call('component.remove', { scene: 'main', entity: 2, name: 'SoundSource' });
  assert.deepEqual((await r.call('asset.remove', { id: 'breeze' })).scripts, undefined);
});

test('in the project folder a sound is a file with its own ending, and another program can change it', async (t) => {
  const r = await game(t);
  await r.call('sound.import', { id: 'beep', data: text(sine(1)), group: 'music', loopFrom: 0.6 });
  await r.call('sound.import', { id: 'song', data: text(fixture('beep.mp3')) });
  await r.call('project.save');
  const stored = readdirSync(join(r.dir, 'assets')).sort();
  assert.ok(stored.length === 2 && stored.every((f) => /^[0-9a-f]{32}\.(wav|mp3)$/.test(f)), stored.join());
  const names = JSON.parse(readFileSync(join(r.dir, 'project.json'), 'utf8')).files as Record<string, string>;
  assert.deepEqual(readFileSync(join(r.dir, 'assets', `${names['assets/beep.wav']}.wav`)), Buffer.from(sine(1)));

  const open = async () => {
    const host = createHost({ folder: r.dir, validateResults: true });
    await host.dispatcher.execute('project.open', {}, editor);
    return host;
  };
  const again = await open();
  assert.deepEqual(again.doc.files.get('assets/beep.wav'), sine(1));
  assert.deepEqual(await again.dispatcher.execute('project.validate', {}, editor), { valid: true, total: 0, issues: [], revision: 1 });

  // Somebody cuts the sound in another program and puts it there under the name that it has in the project.
  writeFileSync(join(r.dir, 'assets/beep.wav'), sine(0.5));
  const cut = await open();
  const beep = (cut.doc.project.assets as unknown as SoundAsset[]).find((a) => a.id === 'beep');
  assert.deepEqual([beep?.seconds, beep?.loopFrom], [0.5, undefined], 'its length is measured again, and it does not go on after its end');
  assert.equal(((await cut.dispatcher.execute('project.validate', {}, editor)) as { valid: boolean }).valid, true);

  writeFileSync(join(r.dir, 'assets/beep.wav'), 'no sound');
  const bad = await open();
  assert.match(
    ((await bad.dispatcher.execute('project.validate', {}, editor)) as { issues: string[] }).issues.join('\n'),
    /asset "beep" \(assets\/beep\.wav\): This is not a WAV, MP3 or OGG file\./,
  );
});

test('a tester asks whether a sound was heard, and an agent what is heard now', async (t) => {
  const r = await game(t);
  await r.call('sound.make', { id: 'song', preset: 'calm' });
  await r.call('sound.make', { id: 'hit', preset: 'hit' });
  await r.call('scene.update', { id: 'main', sound: { music: 'song' } });
  await r.call('script.write', {
    path: 'scripts/act.ts',
    asset: 'act',
    source:
      "import { audio, Behavior, time } from 'retro32';\nexport default class Act extends Behavior {\n  onUpdate() { if (time.tick === 5) audio.play('hit'); }\n}\n",
  });
  await r.call('entity.create', { scene: 'main', name: 'Act', components: { Script: { script: 'act' } } });
  await r.call('runtime.run', { runner: 'trusted' }, player);
  await r.call('runtime.step', { ticks: 3 }, player);
  const heard = async () =>
    (await r.call('runtime.state', { entities: false, sounds: true }, player)).sounds as { music: string; playing: { sound: string }[] };
  assert.deepEqual([(await heard()).music, (await heard()).playing.map((s) => s.sound)], ['song', ['song']]);
  const hit = { event: { kind: 'sound', b: 'hit' } };
  assert.equal((await r.call('runtime.assert', { conditions: [hit] }, player)).passed, false);
  await r.call('runtime.step', { ticks: 4 }, player);
  assert.equal((await r.call('runtime.assert', { conditions: [hit, { count: { has: 'SoundSource' }, equals: 0 }] }, player)).passed, true);
  assert.deepEqual((await heard()).playing.map((s) => s.sound).sort(), ['hit', 'song']);
  await r.call('runtime.stop', {}, player);
});
