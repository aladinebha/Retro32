// biome-ignore-all lint/suspicious/noThenProperty: it is what the steps of a condition are called in the project file
/** Stories through the commands: written and read as text, held against the project, shown by a player and played to the end. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { JsonObject } from '@retro32/commands';
import type { Story } from '@retro32/protocol/story';
import { base64OfBytes, decodePng, encodePng } from '@retro32/runtime';
import { type Rig, reader, rig } from './command-rig.ts';
import { startScriptedGame } from './script-runner.ts';
import { IDLE } from './script-test-kit.ts';

const FACE = ['....', '.xx.', 'xxxx', 'xxxx'];

async function game(t: { after(fn: () => void): void }): Promise<Rig> {
  const r = rig(t);
  await r.call('project.create', { id: 'tale', name: 'Tale', kind: '2d' });
  return r;
}
const storyOf = (r: Rig): Story => r.doc.project.story as unknown as Story;
type Problem = { line: number; message: string };
const told = (v: unknown): string[] => (v as Problem[]).map((p) => `${p.line}: ${p.message}`);

const INTRO = `== start
[background garden]
[show mia left]
Mia (happy): You came, {name}! Tea?
- Yes, please! -> tea
- Only water.
  Mia (sad): Oh. All right.

== tea
[set had_tea]
Mia: Here you are.
`;

/** A project with a sheet for Mia (faces normal, happy, sad), a garden, and the dialogue above. */
async function tale(t: { after(fn: () => void): void }): Promise<Rig> {
  const r = await game(t);
  await r.call('sprite.draw', { id: 'mia', palette: { x: '#fc8' }, frames: [FACE, FACE, FACE] });
  for (const [i, name] of ['normal', 'happy', 'sad'].entries()) await r.call('animation2D.create', { id: 'mia', name, frames: [i] });
  await r.call('sprite.draw', {
    id: 'garden',
    palette: { g: '#4a4' },
    frames: [
      ['gg', 'gg'],
      ['gg', 'g.'],
    ],
  });
  await r.call('animation2D.create', { id: 'garden', name: 'rain', frames: [1] });
  await r.call('variable.set', { id: 'name', type: 'text' });
  await r.call('dialogue.write', { id: 'intro', text: INTRO, fillIn: ['variables'] });
  return r;
}

test('a dialogue is written as text, kept as steps and read back as the same text', async (t) => {
  const r = await tale(t);
  assert.deepEqual(
    storyOf(r).characters,
    [{ id: 'mia', name: 'Mia', color: '#ffb3c7', atlas: 'mia' }],
    'who speaks is a character, with the sheet of the same name',
  );
  assert.deepEqual(storyOf(r).dialogues?.[0]?.passages[1], {
    id: 'tea',
    steps: [
      { type: 'set', var: 'had_tea', value: true },
      { type: 'say', id: 'intro.g72np', who: 'mia', text: 'Here you are.' },
    ],
  });
  const read = await r.call('dialogue.read', { id: 'intro' }, reader);
  assert.equal(read.text, INTRO);
  assert.deepEqual(read.passages, ['start', 'tea']);
  assert.deepEqual(told(read.warnings), ['4: nothing sets "name", so nothing is written there']);
  assert.equal((await r.call('dialogue.read', { id: 'intro', passage: 'tea' })).text, '== tea\n[set had_tea]\nMia: Here you are.\n');
  // Writing the same text again changes nothing, so the next undo takes the dialogue back.
  const { revision } = r.doc;
  await r.call('dialogue.write', { id: 'intro', text: INTRO });
  assert.equal(r.doc.revision, revision);
  await r.call('history.undo');
  assert.equal(r.doc.project.story, undefined);
  assert.deepEqual(r.doc.project.variables, [{ id: 'name', type: 'text' }], 'and the variable that was declared with it');
});

test('who speaks for the first time is seen with the sheet of the same name', async (t) => {
  const r = await game(t);
  await r.call('sprite.draw', { id: 'mia', palette: { x: '#fc8' }, frames: [FACE] });
  const made = await r.call('dialogue.write', { id: 'talk', text: '[show ben left]\n[show mia right]\nBen: Hi.\nMia: Hello.\n' });
  assert.deepEqual(made.newCharacters, [
    { id: 'ben', name: 'Ben' },
    { id: 'mia', name: 'Mia', atlas: 'mia' },
  ]);
  assert.deepEqual(told(made.warnings), ['1: Ben has no pictures yet, so nothing is seen: give the character a sheet']);
});

test('passages that are written later are added empty when that is asked for, and are gone when nothing leads there', async (t) => {
  const r = await game(t);
  const text = 'Mia: Tea?\n- Yes -> tea\n- No -> teh-end\n';
  const e = await r.fail('dialogue.write', { id: 'talk', text });
  assert.match(e.message, /line 2: there is no passage "tea": start one with == tea/);
  const made = await r.call('dialogue.write', { id: 'talk', text, fillIn: ['passages'] });
  assert.deepEqual(told(made.warnings), [
    '2: the passage "tea" is not written yet: start it with == tea',
    '3: the passage "teh-end" is not written yet: start it with == teh-end',
  ]);
  assert.equal((await r.call('dialogue.read', { id: 'talk' }, reader)).text, `== start\n${text}\n== tea\n# to be written\n\n== teh-end\n# to be written\n`);
  const next = await r.call('dialogue.write', { id: 'talk', text: `${text.replace('teh', 'the')}\n== the-end\n`, fillIn: ['passages'] });
  assert.deepEqual(told(next.warnings), ['2: the passage "tea" is not written yet: start it with == tea', '5: there is nothing in the passage "the-end" yet']);
  assert.deepEqual((await r.call('dialogue.read', { id: 'talk' }, reader)).passages, ['start', 'the-end', 'tea']);
  // Another dialogue is not made up, and neither is a passage of another one.
  const far = await r.fail('dialogue.write', { id: 'more', text: '-> talk/nowhere\n- Yes\n  -> shop/start\n', fillIn: ['passages'] });
  assert.match(far.message, /line 1: there is no passage "nowhere" in the dialogue "talk"/);
  assert.match(far.message, /line 3: there is no dialogue "shop"/);
  // Where somebody enters there has to be a passage.
  await r.call('dialogue.write', { id: 'more', text: '-> talk/the-end\n' });
  const gone = await r.call('dialogue.write', { id: 'talk', text: 'Mia: Bye.\n', fillIn: ['passages'] });
  assert.deepEqual(told(gone.warnings), ['1: the passage "the-end" is not written yet: start it with == the-end']);
});

test('a story without art gets plain pictures of its people and places, and they grow with it until somebody paints on them', async (t) => {
  const r = await game(t);
  const text = '[background harbour]\n[show mia left]\nMia (happy): Look!\n[background harbour night]\nMia (sad): It is dark.\nVoice: Who is there?\n';
  assert.match((await r.fail('dialogue.write', { id: 'sea', text })).message, /there is no picture "harbour"/);
  const steps = r.doc.revision;
  const made = await r.call('dialogue.write', { id: 'sea', text, fillIn: ['pictures'] });
  assert.equal(r.doc.revision, steps + 1, 'one step to undo');
  assert.deepEqual(made.drawn, ['harbour', 'mia'], 'the voice is never shown');
  assert.deepEqual(made.warnings, []);
  assert.deepEqual(
    storyOf(r).characters?.map((c) => c.atlas),
    ['mia', undefined],
  );
  const sheet = (id: string) => {
    const a = (r.doc.project.assets as unknown as { id: string; clips: object; grid: { cell: number[]; frames: number } }[]).find((x) => x.id === id);
    return { frames: a?.grid.frames, clips: Object.keys(a?.clips ?? {}), cell: a?.grid.cell };
  };
  assert.deepEqual(sheet('harbour'), { frames: 2, clips: ['night'], cell: [320, 224] });
  assert.deepEqual(sheet('mia'), { frames: 6, clips: ['normal', 'normal-talk', 'happy', 'happy-talk', 'sad', 'sad-talk'], cell: [102, 136] });

  // The story goes on: another face, and rain.
  const more = `${text}[background harbour rain]\nMia (angry): And wet!\n`;
  assert.match((await r.fail('dialogue.write', { id: 'sea', text: more })).message, /has no clip "rain"/);
  assert.deepEqual((await r.call('dialogue.write', { id: 'sea', text: more, fillIn: ['pictures'] })).drawn, ['harbour', 'mia']);
  assert.deepEqual(sheet('mia').clips.slice(4), ['sad', 'sad-talk', 'angry', 'angry-talk']);
  assert.deepEqual((await r.call('dialogue.write', { id: 'sea', text: more, fillIn: ['pictures'] })).drawn, [], 'nothing is missing now');

  // A place that is always the same has no clips.
  assert.deepEqual((await r.call('dialogue.write', { id: 'home', text: '[background kitchen]\n', fillIn: ['pictures'] })).drawn, ['kitchen']);
  assert.deepEqual(sheet('kitchen'), { frames: 1, clips: [], cell: [320, 224] });

  // Somebody draws a better Mia: she is not painted over.
  const picture = decodePng(r.doc.files.get('assets/mia.png') as Uint8Array);
  picture.data[4] = 255;
  await r.call('sprite.import', { id: 'mia', data: base64OfBytes(encodePng(picture)), replace: true });
  const own = r.doc.files.get('assets/mia.png');
  const last = await r.call('dialogue.write', { id: 'sea', text: `${more}Mia (shy): Sorry.\n`, fillIn: ['pictures'] });
  assert.deepEqual([last.drawn, told(last.warnings)], [[], ['9: the sheet "mia" has no clip "shy", so Mia looks as usual']]);
  assert.equal(r.doc.files.get('assets/mia.png'), own);
});

test('sounds that the engine has come into a story by their names, and a character gets a voice', async (t) => {
  const r = await tale(t);
  const text = '== start\n[music mystery]\n[sound bell]\nMia: Who is there?\n[music none 2]\n';
  const e = await r.fail('dialogue.write', { id: 'second', text });
  assert.deepEqual(told((e.data as { problems: unknown }).problems), [
    '2: there is no sound "mystery", but the engine has one of that name',
    '3: there is no sound "bell", but the engine has one of that name',
  ]);
  assert.ok((e.data as { problems: { about?: string }[] }).problems.every((p) => p.about === 'sound'));
  const done = await r.call('dialogue.write', { id: 'second', text, fillIn: ['sounds'] });
  assert.deepEqual([done.newSounds, told(done.warnings)], [['mystery', 'bell'], []]);
  assert.equal((await r.call('dialogue.read', { id: 'second' })).text, text);

  // A sound that is not there and that nobody has is a mistake, whatever is filled in.
  const other = await r.fail('dialogue.write', { id: 'third', text: '[sound bel]\n[music trumpets]\n[sound mystery]', fillIn: ['sounds'] });
  assert.deepEqual(told((other.data as { problems: unknown }).problems), [
    '1: there is no sound "bel": did you mean "bell"?',
    '2: there is no sound "trumpets": bring it in or make it first',
  ]);
  const endless = await r.call('dialogue.write', { id: 'third', text: '[sound mystery]\nMia: Hi' });
  assert.deepEqual(told(endless.warnings), ['1: "mystery" starts again at its end, so it never stops: write [music mystery]']);

  await r.call('sound.make', { id: 'blip', preset: 'talk-high' });
  await r.call('dialogue.setCharacter', { id: 'mia', voice: 'blip' });
  const mia = ((await r.call('dialogue.list')).characters as { id: string; voice?: string }[]).find((c) => c.id === 'mia');
  assert.equal(mia?.voice, 'blip');
  assert.match((await r.fail('dialogue.setCharacter', { id: 'mia', voice: 'mia' })).message, /asset "mia" is not a sound/);
  await r.call('asset.rename', { id: 'blip', to: 'mia-voice' });
  await r.call('asset.rename', { id: 'bell', to: 'gong' });
  assert.match(String((await r.call('dialogue.read', { id: 'second' })).text), /\[sound gong\]/);
  await r.call('dialogue.setCharacter', { id: 'mia', voice: null });
  await r.call('asset.remove', { id: 'mia-voice' });
});

test('one passage of a long dialogue is changed without sending the others', async (t) => {
  const r = await tale(t);
  const done = await r.call('dialogue.write', { id: 'intro', keepOthers: true, text: '== tea\nMia: It is hot.\n-> after\n\n== after\nThe end.' });
  assert.deepEqual([done.created, done.passages, done.newCharacters], [false, 3, []]);
  assert.equal(
    (await r.call('dialogue.read', { id: 'intro' })).text,
    INTRO.replace('[set had_tea]\nMia: Here you are.', 'Mia: It is hot.\n-> after\n\n== after\nThe end.'),
  );
  // An arrow into a passage that was not sent is no mistake; one that leads nowhere is.
  await r.call('dialogue.write', { id: 'intro', keepOthers: true, text: '== after\n-> start' });
  assert.match((await r.fail('dialogue.write', { id: 'intro', text: '== after\n-> start' })).message, /line 2: there is no passage "start"/);
});

test('a text with mistakes changes nothing, and every line says what to write instead', async (t) => {
  const r = await tale(t);
  const { revision } = r.doc;
  const text = `== start
[background gardn]
[background garden snow]
[show ben]
Mia: Hi
- Yes -> tee
- No -> outro/start
- Maybe -> second
[scene nowhere]
== tea
[shw mia]`;
  const e = await r.fail('dialogue.write', { id: 'second', text });
  assert.equal(e.code, 'INVALID_PARAMS');
  assert.deepEqual(told((e.data as { problems: unknown }).problems), [
    '2: there is no picture "gardn": did you mean "garden"?',
    '3: the picture "garden" has no clip "snow"',
    '4: there is no character "ben": a line that they say makes them one, for example "Mia: Hello!"',
    '6: there is no passage "tee": did you mean "tea"?',
    '7: there is no dialogue "outro": did you mean "intro"?',
    '8: there is no passage "second": start one with == second',
    '9: there is no scene "nowhere"',
    '11: there is no [shw]: did you mean [show mia happy left]?',
  ]);
  assert.match(e.message, /^nothing was changed: the text has 8 mistakes\nline 2: there is no picture "gardn"/);
  assert.equal(r.doc.revision, revision);
  assert.match((await r.fail('dialogue.write', { id: 'second', text: '-> intro' })).message, /line 1: "intro" is another dialogue: write -> intro\/start/);
});

test('what can be played but is hardly meant is told as well', async (t) => {
  const r = await tale(t);
  await r.call('variable.set', { id: 'coins', type: 'int' });
  await r.call('variable.set', { id: 'gold', type: 'bool' });
  await r.call('variable.set', { id: 'silver', type: 'int', start: 0 });
  await r.call('script.write', { path: 'scripts/hud.ts', source: "import { vars } from 'retro32';\nvars.set('coins', 1);\n// 'secret'" });
  const text = `== start
[show ben]
Ben: Hi
Mia (angry): Go away! -> tea
Mio: What?
[if had_tea and coins > 2 and gold and silver > 1]
  [end]
  Ben: Never.
-> tea
A door.
== tea
[set had_tea]
== lost
Nobody comes here.
== secret
A script comes here.`;
  const done = await r.call('dialogue.write', { id: 'second', text });
  assert.deepEqual(told(done.warnings), [
    '2: Ben has no pictures yet, so nothing is seen: give the character a sheet',
    '4: an arrow behind words that are said does nothing: put it into the next line',
    '4: the sheet "mia" has no clip "angry", so Mia looks as usual',
    '4: Mia speaks and is never seen: write [show mia] above this line',
    '6: nothing sets "gold", so it counts as 0 and as false',
    '8: this line is never reached: the one above it goes somewhere else',
    '10: this line is never reached: the one above it goes somewhere else',
    '13: nothing leads to the passage "lost": write -> lost somewhere',
  ]);
  assert.deepEqual(done.newCharacters, [
    { id: 'ben', name: 'Ben' },
    { id: 'mio', name: 'Mio' },
  ]);
});

test('a story saves the game and lets the player come in at a thing, which can be renamed', async (t) => {
  const r = rig(t);
  await r.call('project.create', { id: 'doors', name: 'Doors', kind: '2d' });
  await r.call('scene.create', { id: 'cave', name: 'Cave' });
  const door = (await r.call('entity.create', { scene: 'cave', name: 'Door', components: { Transform2D: {} } })).id as number;
  const lantern = (await r.call('entity.create', { scene: 'main', name: 'Lantern', components: { Transform2D: {} } })).id as number;
  const write = async (text: string): Promise<string[]> => told((await r.call('dialogue.write', { id: 'way', text })).warnings);
  assert.deepEqual(await write('Shall we?\n[save at Lantern]\n[if x]\n  [scene cave at Dor]\n[scene cave at Door]'.replace('[if x]', '- Yes')), [
    '2: whoever goes on here sees the answers and not the question: put [save] above the line that asks',
    '4: the scene "cave" has nothing called "Dor": did you mean "Door"?',
  ]);
  assert.deepEqual(await write('[save at Tower]\nShall we?\n- Yes\n[scene cave at Tower]'), [
    '1: no scene has anything called "Tower", so whoever goes on stands where they came in',
    '4: the scene "cave" has nothing called "Tower", so the player comes in where the scene has them',
  ]);
  await write('[save at Lantern]\n[scene cave at Door]');
  await r.call('entity.update', { scene: 'cave', id: door, name: 'Old [door]' });
  await r.call('entity.update', { scene: 'main', id: lantern, name: 'Lamp' });
  assert.equal((await r.call('dialogue.read', { id: 'way' })).text, '== start\n[save at Lamp]\n[scene cave at "Old [door]"]\n');
  // Somebody else is called so too: that one is meant from then on.
  await r.call('entity.create', { scene: 'cave', name: 'Lamp', components: { Transform2D: {} } });
  await r.call('entity.update', { scene: 'main', id: lantern, name: 'Light' });
  assert.match(String((await r.call('dialogue.read', { id: 'way' })).text), /\[save at Lamp\]/);
});

test('a circle in which nothing is ever said is told, and one with a way out is not', async (t) => {
  const r = rig(t);
  await r.call('project.create', { id: 'rounds', name: 'Rounds', kind: '2d' });
  await r.call('variable.set', { id: 'lamp', type: 'bool' });
  const circles = async (text: string): Promise<string[]> => {
    const res = await r.call('dialogue.write', { id: 'round', text });
    return (res.warnings as unknown as { message: string }[]).filter((w) => w.message.includes('circle')).map((w) => w.message.split('"')[1] ?? '');
  };
  assert.deepEqual(await circles('Hello.\n-> a\n\n== a\n-> b\n\n== b\n[event bell]\n-> a'), ['a', 'b']);
  assert.deepEqual(await circles('-> start'), ['start']);
  assert.deepEqual(await circles('[if lamp]\n  -> a\n[else]\n  -> start\n\n== a\n-> start'), ['start', 'a'], 'both ways lead round');
  assert.deepEqual(await circles('Hello.\n-> start'), [], 'something is said each time');
  assert.deepEqual(await circles('[wait 1]\n-> start'), []);
  assert.deepEqual(await circles('[if lamp]\n  -> a\n-> start\n\n== a\nThere is light.'), [], 'it waits for the lamp');
  assert.deepEqual(await circles('* Again\n  -> start\n* Enough\n  [end]'), []);
});

test('a dialogue is renamed with everything that goes there, and stays while something does', async (t) => {
  const r = await tale(t);
  await r.call('dialogue.write', { id: 'second', text: 'Mia: Back again.\n- Yes -> intro/tea\n- No\n-> intro/start' });
  const player = await r.call('dialogue.createPlayer', { scene: 'main', dialogue: 'intro' });
  await r.call('component.set', { scene: 'main', entity: player.id, name: 'DialoguePlayer', value: { passage: 'tea' } });
  await r.call('script.write', { path: 'scripts/npc.ts', source: "// plays 'intro'" });

  const renamed = await r.call('dialogue.rename', { id: 'intro', to: 'chapter-1' });
  assert.deepEqual([renamed.updated, renamed.scripts], [3, ['scripts/npc.ts']]);
  assert.equal((await r.call('dialogue.read', { id: 'second' })).text, '== start\nMia: Back again.\n- Yes -> chapter-1/tea\n- No\n-> chapter-1/start\n');
  const { components } = (await r.call('entity.get', { scene: 'main', id: player.id })).entity as { components: { DialoguePlayer: JsonObject } };
  assert.deepEqual(components.DialoguePlayer, { dialogue: 'chapter-1', passage: 'tea' });
  assert.equal((await r.fail('dialogue.rename', { id: 'second', to: 'chapter-1' })).code, 'INVALID_STATE');

  // A passage that something enters from outside cannot get lost.
  assert.match(
    (await r.fail('dialogue.write', { id: 'chapter-1', text: 'Mia: Hi' })).message,
    /line 1: the passage "tea" is gone, and entity \d+ "Dialogue" of scene "main" goes there/,
  );
  assert.match(
    (await r.fail('dialogue.delete', { id: 'chapter-1' })).message,
    /is used by entity \d+ "Dialogue" of scene "main", the passage "start" of dialogue "second": change that first/,
  );
  assert.match((await r.fail('dialogue.delete', { id: 'nope' })).message, /there is no dialogue "nope"; the dialogues are: chapter-1, second/);
  assert.match(
    (await r.fail('dialogue.deleteCharacter', { id: 'mia' })).message,
    /Mia is in "start" of dialogue "chapter-1", "tea" of dialogue "chapter-1", "start" of dialogue "second": write/,
  );
  await r.call('dialogue.delete', { id: 'second' });
  const { dialogues, characters } = await r.call('dialogue.list', {}, reader);
  assert.deepEqual(dialogues, [
    { id: 'chapter-1', passages: 2, start: 'start', lines: 3, choices: 1, players: [`entity ${player.id} "Dialogue" of scene "main"`] },
  ]);
  assert.deepEqual(characters, [{ id: 'mia', name: 'Mia', color: '#ffb3c7', atlas: 'mia', lines: 3, faces: ['normal', 'happy', 'sad'] }]);
});

test('characters are made, changed and taken away', async (t) => {
  const r = await tale(t);
  assert.deepEqual(await r.call('dialogue.setCharacter', { id: 'old-man' }).then(({ created, name, faces }) => [created, name, faces]), [true, 'Old man', []]);
  await r.call('dialogue.setCharacter', { id: 'old-man', name: 'Gustav', color: '#112233', atlas: 'mia' });
  await r.call('dialogue.setCharacter', { id: 'old-man', color: null });
  assert.deepEqual(storyOf(r).characters?.[1], { id: 'old-man', name: 'Gustav', atlas: 'mia' });
  assert.match((await r.fail('dialogue.setCharacter', { id: 'old-man', atlas: 'nope' })).message, /there is no asset "nope"/);
  await r.call('asset.add', { id: 'floor', kind: 'texture', source: 'builtin:checker' });
  assert.match((await r.fail('dialogue.setCharacter', { id: 'old-man', atlas: 'floor' })).message, /is not a sprite sheet/);
  // By name or by id, whoever is known is not made again.
  const done = await r.call('dialogue.write', { id: 'second', text: 'Gustav: Hm.\nold-man: Hm!' });
  assert.deepEqual(done.newCharacters, []);
  await r.call('dialogue.delete', { id: 'second' });
  await r.call('dialogue.deleteCharacter', { id: 'old-man' });
  assert.equal(storyOf(r).characters?.length, 1);
});

test('sheets and clips that a story uses are renamed with it, and stay while it does', async (t) => {
  const r = await tale(t);
  await r.call('dialogue.write', { id: 'intro', keepOthers: true, text: '== tea\n[background garden rain]\n[show mia sad]' });
  const uses = (await r.call('sprite.get', { id: 'mia' })).usedBy;
  assert.deepEqual(uses, [{ who: 'character "Mia"', story: true }]);
  assert.equal((await r.call('asset.rename', { id: 'mia', to: 'mia-school' })).updated, 1);
  assert.equal((await r.call('asset.rename', { id: 'garden', to: 'park' })).updated, 2);
  assert.equal((await r.call('animation2D.rename', { id: 'park', name: 'rain', to: 'storm' })).updated, 1);
  assert.equal((await r.call('animation2D.rename', { id: 'mia-school', name: 'sad', to: 'crying' })).updated, 2);
  const { text } = await r.call('dialogue.read', { id: 'intro' });
  assert.equal(
    text,
    INTRO.replace('garden', 'park')
      .replace('(sad)', '(crying)')
      .replace(/== tea[\s\S]*/, '== tea\n[background park storm]\n[show mia crying]\n'),
  );
  assert.match((await r.fail('animation2D.delete', { id: 'park', name: 'storm' })).message, /clip "storm" is used by "tea" of dialogue "intro"/);
  assert.match(
    (await r.fail('animation2D.delete', { id: 'mia-school', name: 'crying' })).message,
    /is used by "start" of dialogue "intro", "tea" of dialogue "intro"/,
  );
  assert.equal((await r.fail('asset.remove', { id: 'park' })).code, 'VALIDATION_FAILED');
  assert.equal((await r.fail('asset.remove', { id: 'mia-school' })).code, 'VALIDATION_FAILED');
  await r.call('scene.create', { id: 'end', name: 'End' });
  await r.call('dialogue.write', { id: 'intro', keepOthers: true, text: '== tea\n[scene end]' });
  await assert.rejects(r.approve('scene.delete', { id: 'end' }), /scene "end" does not exist/);
});

test('a save that loses a dialogue, or most of one, asks a person first', async (t) => {
  const r = await tale(t);
  await r.call('dialogue.write', { id: 'long', text: 'Mia: La.\n'.repeat(60) });
  await r.call('dialogue.write', { id: 'other', text: 'Gustav: Hm.' });
  await r.call('project.save');
  await r.call('dialogue.write', { id: 'long', text: 'Mia: La.\n'.repeat(25) });
  await r.call('dialogue.delete', { id: 'other' });
  await r.call('dialogue.deleteCharacter', { id: 'gustav' });
  const e = await r.fail('project.save');
  assert.equal(e.code, 'CONFIRMATION_REQUIRED');
  for (const words of ['removes 1 dialogue ("other")', 'removes 1 character ("Gustav")', 'empties most of the dialogue "long" (60 → 25 steps)'])
    assert.ok(r.prompts.at(-1)?.includes(words), `${words}\n${r.prompts.at(-1)}`);
});

test('a player is laid out in one call, and the story is played to both of its ends', async (t) => {
  const r = await tale(t);
  const made = await r.call('dialogue.createPlayer', { scene: 'main', dialogue: 'intro' });
  assert.deepEqual(made.addedAssets, ['letters', 'dialogue-look']);
  assert.deepEqual(Object.keys(made.children as JsonObject), [
    'Background',
    'Left',
    'Middle',
    'Right',
    'Box',
    'Name',
    'Line',
    'Next',
    ...[1, 2, 3, 4, 5, 6].map((n) => `Choice ${n}`),
  ]);
  const children = made.children as Record<string, number>;
  const seen = async (answers: number[]): Promise<string[]> => {
    const play = await startScriptedGame({ project: JSON.stringify(r.doc.project), scripts: [] });
    const out: string[] = [];
    try {
      const state = (id: number): { components: Record<string, JsonObject> } => JSON.parse(play.sim.inspect({ ids: [id] })).entities[0];
      const player = (): JsonObject => state(made.id as number).components.DialoguePlayer as JsonObject;
      const step = (n: number, more: object = {}) => {
        for (let i = 0; i < n; i++) play.sim.frame([{ ...IDLE, ...more }], undefined);
      };
      const press = () => {
        step(1, { buttons: 1 });
        step(20);
      };
      step(120);
      for (let i = 0; i < 12 && player().playing; i++) {
        const p = player();
        const left = state(children.Left as number).components.SpriteRenderer as JsonObject;
        out.push(
          `${p.moment} ${p.who || '-'} ${left.visible ? `sees ${left.atlas}/${left.frame}` : ''}: ${p.moment === 'choice' ? JSON.stringify(p.choices) : p.line}`,
        );
        for (let n = p.moment === 'choice' ? (answers.shift() ?? 0) : 0; n > 0; n--) {
          step(1, { move: [0, 127] });
          step(12);
        }
        press();
        step(120);
      }
    } finally {
      play.cleanup();
    }
    return out;
  };
  const choice = 'choice mia sees mia/1: ["Yes, please!","Only water."]';
  assert.deepEqual(await seen([0]), [choice, 'line mia sees mia/1: Here you are.']);
  assert.deepEqual(await seen([1]), [choice, 'line mia sees mia/2: Oh. All right.']);
});
