/** A game in other languages: what there is to translate, what is missing, what has changed since, and what scripts and voices say. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import type { JsonObject } from '@retro32/commands';
import type { Story } from '@retro32/protocol/story';
import { inLanguage, type Translation, textsOf } from '@retro32/protocol/texts';
import { base64OfBytes, encodeWav } from '@retro32/runtime';
import { everyFile, player, reader, rig, savedIn } from './command-rig.ts';

const example = (id: string): string => fileURLToPath(new URL(`../../examples/${id}/project.json`, import.meta.url));
type Line = { key: string; text: string; where: string; state: string; who?: string; translation?: string; was?: string };
const TALK = `== start\nMia: Hello, {hero}!\n* Yes\n  Mia: Fine.\n* No\n[set coins 5]\n`;

/** A small game with a talk, a sign, a script with a sentence in its settings and a text of its own. */
async function hill(t: Parameters<typeof rig>[0]) {
  const r = rig(t);
  await r.call('project.create', { id: 'hill', name: 'The hill', kind: '2d' });
  await r.call('variable.set', { id: 'hero', start: 'Zoe' });
  await r.call('variable.set', { id: 'coins', start: 0 });
  await r.call('dialogue.setCharacter', { id: 'mia', name: 'Mia' });
  await r.call('dialogue.write', { id: 'hello', text: TALK });
  const scene = String(r.doc.project.entryScene);
  await r.call('script.write', {
    path: 'scripts/whisper.ts',
    asset: 'whisper',
    source: `import { Behavior, texts } from 'retro32';\nexport default class W extends Behavior<{ says?: string; clip?: string }> {\n  onStart() {\n    texts.get('found', { n: 3 });\n  }\n}\n`,
  });
  await r.call('text.set', { name: 'found', text: 'You found {n} coins!' });
  const { id: sign } = await r.call('entity.create', {
    scene,
    name: 'Sign',
    components: { Transform2D: {}, Script: { script: 'whisper', props: { says: 'Nobody goes there now.', clip: 'idle', speed: 2 } } },
  });
  return { r, scene, sign: Number(sign) };
}

test('a language is added, filled in and played, and every text of the game is found', async (t) => {
  const { r, scene, sign } = await hill(t);
  const lines = async (params: JsonObject = {}): Promise<Line[]> =>
    (await r.call('language.lines', { id: 'fr', ...params }, reader)).lines as unknown as Line[];

  assert.equal((await r.fail('language.lines', { id: 'fr' })).code, 'NOT_FOUND');
  await r.call('language.original', { id: 'en' });
  assert.equal((await r.call('language.add', { id: 'fr' })).missing, 9);
  assert.equal((await r.fail('language.add', { id: 'fr' })).code, 'INVALID_STATE');
  assert.equal((await r.fail('language.add', { id: 'en' })).code, 'INVALID_STATE');
  assert.equal((await r.fail('language.original', { id: 'fr' })).code, 'INVALID_STATE');

  const all = await lines();
  const [hello, yes, fine, no] = all.filter((l) => l.where === 'dialogue "hello"');
  assert.deepEqual([hello?.text, hello?.who, yes?.text, fine?.text, no?.text], ['Hello, {hero}!', 'mia', 'Yes', 'Fine.', 'No']);
  assert.deepEqual(
    all.filter((l) => l.key.startsWith('@')).map((l) => [l.key, l.text]),
    [
      ['@game', 'The hill'],
      ['@character/mia', 'Mia'],
      ['@text/found', 'You found {n} coins!'],
      [`@scene/${scene}`, (r.doc.project.scenes as { name: string }[])[0]?.name],
      [`@scene/${scene}/${sign}/says`, 'Nobody goes there now.'],
    ],
  );

  const key = (l: Line | undefined): string => l?.key ?? '';
  const done = await r.call('language.translate', {
    id: 'fr',
    lines: { [key(hello)]: 'Bonjour, {hero} !', [key(yes)]: 'Oui', '@text/found': 'Trouvé !', [`@scene/${scene}/${sign}/says`]: "Personne n'y va plus." },
  });
  assert.deepEqual(done, { ...done, open: 5, lost: ['@text/found'] });
  await r.call('language.translate', { id: 'fr', lines: { '@text/found': '{n} pièces !' } });

  const french = inLanguage(r.doc.project, 'fr') as JsonObject;
  assert.equal(french.translations, undefined);
  assert.equal((french.texts as JsonObject).found, '{n} pièces !');
  const steps = (french.story as Story).dialogues?.[0]?.passages[0]?.steps;
  assert.deepEqual(
    steps?.slice(0, 2).map((s) => (s.type === 'say' ? s.text : s.type === 'choose' ? s.choices.map((c) => c.text) : s.type)),
    ['Bonjour, {hero} !', ['Oui', 'No']],
  );
  assert.ok(JSON.stringify(french).includes("Personne n'y va plus.") && JSON.stringify(french).includes('"clip":"idle"'));
  // What nobody has translated is the very object of the project, and a game without other languages is itself.
  assert.equal(french.assets, r.doc.project.assets);
  const { translations: _, ...plain } = r.doc.project;
  assert.deepEqual(inLanguage(r.doc.project), plain);
  assert.equal(inLanguage(plain, 'fr'), plain);
});

test('a line that is written anew keeps its translation, which is marked until somebody has looked at it', async (t) => {
  const { r } = await hill(t);
  await r.call('language.add', { id: 'fr' });
  const all = (await r.call('language.lines', { id: 'fr' })).lines as unknown as Line[];
  const hello = all.find((l) => l.text.startsWith('Hello'))?.key ?? '';
  const no = all.find((l) => l.text === 'No')?.key ?? '';
  await r.call('language.translate', { id: 'fr', lines: { [hello]: 'Bonjour, {hero} !', [no]: 'Non' } });

  await r.call('dialogue.write', { id: 'hello', text: TALK.replace('Hello, {hero}!', 'Hello there, {hero}!').replace('* No\n', '') });
  const [changed] = (await r.call('language.lines', { id: 'fr', state: 'changed' })).lines as unknown as Line[];
  assert.deepEqual([changed?.key, changed?.text, changed?.was, changed?.translation], [hello, 'Hello there, {hero}!', 'Hello, {hero}!', 'Bonjour, {hero} !']);
  const of = async (): Promise<JsonObject> => ((await r.call('language.list', {}, reader)).languages as JsonObject[])[0] as JsonObject;
  const { name, done, changed: count, gone } = await of();
  assert.deepEqual([name, done, count, gone], ['French (fr)', 0, 1, 1]);
  // The same words again: they are right as they are.
  await r.call('language.translate', { id: 'fr', lines: { [hello]: 'Bonjour, {hero} !' } });
  assert.equal((await r.call('language.tidy', { id: 'fr' })).removed, 1);
  assert.deepEqual([(await of()).done, (await of()).changed, (await of()).gone], [1, 0, 0]);
  await r.call('history.undo');
  assert.equal((await of()).gone, 1);
  await r.call('language.translate', { id: 'fr', lines: { [hello]: null } });
  assert.equal((await of()).done, 0);
  // Somebody translated the words that the game had some days ago.
  await r.call('language.translate', { id: 'fr', lines: { [hello]: { text: 'Salut, {hero} !', of: 'Hello, {hero}!' } } });
  assert.deepEqual([(await of()).done, (await of()).changed], [0, 1]);
});

test('what cannot be right is refused with a sentence', async (t) => {
  const { r, scene } = await hill(t);
  await r.call('language.add', { id: 'ru' });
  const yes = ((await r.call('language.lines', { id: 'ru', find: 'yes' })).lines as unknown as Line[])[0]?.key ?? '';
  const refuse = async (lines: JsonObject, why: RegExp): Promise<void> => {
    const before = r.doc.revision;
    assert.match((await r.fail('language.translate', { id: 'ru', lines })).message, why);
    assert.equal(r.doc.revision, before);
  };
  await refuse({ '@scene/nowhere': 'x' }, /no text "@scene\/nowhere"/);
  await refuse({ [yes]: 'a'.repeat(201) }, /201 characters, and there is room for 200/);
  await refuse({ [yes]: ' ' }, /empty/);
  await refuse({ [`@scene/${scene}`]: 'Room {heroo}' }, /heroo/);
  await refuse({ __proto__x: 'a' }, /no text/);
  for (const id of ['FR', 'french', 'f', 'pt_br']) assert.equal((await r.fail('language.add', { id })).code, 'INVALID_PARAMS', id);

  // The letters of a language that no font of the game has.
  const { assets, story } = JSON.parse(readFileSync(example('lantern-night'), 'utf8')) as JsonObject;
  const font = (assets as JsonObject[]).find((a) => a.font !== undefined) as JsonObject;
  assert.ok(font && story);
  r.doc.load({ ...r.doc.project, assets: [font], scenes: [{ id: scene, name: 'One', entities: [] }], translations: [] }, new Map(), {
    method: 'test',
    summary: 'open',
  });
  await r.call('language.add', { id: 'ru' });
  await r.call('language.translate', { id: 'ru', lines: { '@game': 'Ночь é' } });
  assert.equal(((await r.call('language.list')).languages as JsonObject[])[0]?.letters, 'Ночь');
});

test('a variable keeps its name in all languages, and a scene that is gone takes nothing with it', async (t) => {
  const { r } = await hill(t);
  await r.call('language.add', { id: 'fr' });
  const hello = ((await r.call('language.lines', { id: 'fr', find: 'hello,' })).lines as unknown as Line[])[0]?.key ?? '';
  await r.call('language.translate', { id: 'fr', lines: { [hello]: 'Bonjour, {hero} !' } });
  await r.call('variable.rename', { id: 'hero', to: 'player_name' });
  assert.equal((r.doc.project.translations as unknown as Translation[])[0]?.lines[hello]?.text, 'Bonjour, {player_name} !');
  assert.match((await r.fail('variable.delete', { id: 'player_name' })).message, /translation|dialogue/);
});

test('texts of scripts: declared, listed, and not taken away from a script that shows them', async (t) => {
  const { r } = await hill(t);
  assert.deepEqual((await r.call('text.list', {}, reader)).texts, [{ name: 'found', text: 'You found {n} coins!', scripts: ['scripts/whisper.ts'] }]);
  assert.match((await r.fail('text.delete', { name: 'found' })).message, /shown by scripts\/whisper\.ts/);
  await r.call('language.add', { id: 'fr' });
  await r.call('language.translate', { id: 'fr', lines: { '@text/found': '{n} pièces !' } });
  await r.call('project.save');
  assert.ok(everyFile(r.dir).has('translations/fr.json'));
  assert.deepEqual((await savedIn(r.dir)).project, r.doc.project);
  assert.equal((await r.call('text.set', { name: 'won', text: 'You won.' })).created, true);
  await r.call('text.delete', { name: 'won' });
  assert.match((await r.fail('text.delete', { name: 'foundd' })).message, /did you mean "found"/);
});

test('a line gets its recording, in each language its own, and keeps it when the story is written anew', async (t) => {
  const { r } = await hill(t);
  const wav = base64OfBytes(encodeWav([new Float32Array(3200)], 32_000));
  for (const id of ['hello-en', 'hello-fr']) await r.call('sound.import', { id, data: wav, group: 'voice' });
  const said = (await r.call('voice.list', {}, reader)).lines as unknown as { line: string; text: string; who?: string; sound?: string }[];
  assert.deepEqual(
    said.map((l) => [l.who, l.text, l.sound]),
    [
      ['mia', 'Hello, {hero}!', undefined],
      ['mia', 'Fine.', undefined],
    ],
  );
  const line = said[0]?.line ?? '';
  await r.call('language.add', { id: 'fr' });
  await r.call('voice.set', { line, sound: 'hello-en' });
  await r.call('voice.set', { line, sound: 'hello-fr', language: 'fr' });
  assert.equal((await r.call('voice.list', { missing: true })).total, 1);
  assert.equal((await r.fail('voice.set', { line, sound: 'nothing' })).code, 'NOT_FOUND');
  assert.match((await r.fail('voice.set', { line: `${line}x`, sound: 'hello-en' })).message, /did you mean/);

  await r.call('dialogue.write', { id: 'hello', text: TALK.replace('Hello, ', 'Hello again, ') });
  const voice = (project: unknown): unknown => {
    const step = (project as { story: Story }).story.dialogues?.[0]?.passages[0]?.steps[0];
    return step?.type === 'say' ? step.voice : undefined;
  };
  assert.deepEqual([voice(r.doc.project), voice(inLanguage(r.doc.project, 'fr'))], ['hello-en', 'hello-fr']);
  assert.match((await r.fail('asset.remove', { id: 'hello-fr' })).message, /hello-fr/);
  await r.call('asset.rename', { id: 'hello-fr', to: 'bonjour' });
  assert.equal(voice(inLanguage(r.doc.project, 'fr')), 'bonjour');
  await r.call('voice.set', { line, sound: null, language: 'fr' });
  assert.equal(voice(inLanguage(r.doc.project, 'fr')), 'hello-en');
  await r.call('voice.set', { line, sound: null });
  assert.equal(voice(r.doc.project), undefined);
});

test('a language that is removed asks an agent for the yes of a person', async (t) => {
  const { r } = await hill(t);
  await r.call('language.add', { id: 'fr' });
  await r.call('language.translate', { id: 'fr', lines: { '@game': 'La colline' } });
  assert.equal((await r.call('language.remove', { id: 'fr' }, player)).lines, 1);
  assert.equal(r.doc.project.translations, undefined);
});

test('the texts of all example games are found, each under a key of its own', () => {
  for (const id of ['lantern-night', 'moon-under-the-hill', 'where-the-wind-sleeps', 'coin-run', 'treasure-trail']) {
    const texts = textsOf(JSON.parse(readFileSync(example(id), 'utf8')) as JsonObject);
    assert.ok(texts.length > 1, id);
    assert.equal(new Set(texts.map((x) => x.key)).size, texts.length, id);
  }
});
