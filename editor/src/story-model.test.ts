// biome-ignore-all lint/suspicious/noThenProperty: it is what the steps of a condition are called in the project file
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Cast, type JsonObject, type RObject } from '@retro32/commands';
import {
  characterEntries,
  dialogueEntries,
  newDialogue,
  passageAt,
  passagesIn,
  piecesOf,
  playFrom,
  speakerNear,
  storyWords,
  suggestionsFor,
  wordsNow,
} from './story-model.ts';

const mia = { id: 'mia', name: 'Mia', color: '#ffb3c7', atlas: 'mia' };
const player = (more: object) => ({ Transform2D: {}, DialoguePlayer: more });
const project = {
  assets: [
    { id: 'mia', kind: 'atlas', clips: { normal: {}, 'normal-talk': {}, sad: {} } },
    { id: 'garden', kind: 'atlas', clips: { night: {} } },
    { id: 'letters', kind: 'atlas', font: {} },
    { id: 'dialogue-look', kind: 'atlas' },
  ],
  scenes: [
    { id: 'main', entities: [{ id: 1, name: 'Camera', components: {} }] },
    {
      id: 'home',
      entities: [
        { id: 2, name: 'Box', components: player({ dialogue: 'intro', passage: 'tea', lines: 2 }) },
        { id: 3, name: 'Other', components: player({ dialogue: 'end' }) },
      ],
    },
  ],
  entryScene: 'main',
  story: {
    characters: [mia, { id: 'old-tom', name: 'Old Tom' }],
    dialogues: [
      {
        id: 'intro',
        passages: [
          {
            id: 'start',
            steps: [
              { type: 'say', who: 'mia', text: 'Hi' },
              { type: 'set', var: 'has_key', value: true },
            ],
          },
          { id: 'tea', steps: [{ type: 'if', when: { var: 'has_key', equals: true }, then: [{ type: 'say', text: 'Dark.' }] }] },
        ],
      },
      { id: 'end', passages: [{ id: 'bye', steps: [{ type: 'add', var: 'coins', value: 1 }] }] },
    ],
  },
} as unknown as RObject;

test('dialogues and characters are listed with what there is to know about them', () => {
  assert.deepEqual(dialogueEntries(project), [
    { id: 'intro', passages: 2, lines: 2, players: ['Box'], before: [] },
    { id: 'end', passages: 1, lines: 0, players: ['Other'], before: [] },
  ]);
  const goes = {
    type: 'choose',
    choices: [
      { text: 'On', go: 'end/bye' },
      { text: 'Again', go: 'tea' },
    ],
  };
  const story = {
    dialogues: [
      { id: 'intro', passages: [{ id: 'tea', steps: [goes, { type: 'go', to: 'end/bye' }] }] },
      { id: 'end', passages: [{ id: 'bye', steps: [] }] },
    ],
  };
  assert.deepEqual(
    dialogueEntries({ story } as unknown as RObject).map((d) => [d.id, d.before]),
    [
      ['intro', []],
      ['end', ['intro']],
    ],
    'what goes to a dialogue is known, and going on inside one is no arrow from outside',
  );
  assert.deepEqual(
    characterEntries(project).map((c) => [c.id, c.lines]),
    [
      ['mia', 1],
      ['old-tom', 0],
    ],
  );
  assert.deepEqual([dialogueEntries({} as RObject), characterEntries({} as RObject)], [[], []]);
});

test('a new dialogue has a free id and says how to write one, with somebody who is there already', () => {
  assert.equal(newDialogue('The Old House!', project).id, 'the-old-house');
  assert.equal(newDialogue('Intro', project).id, 'intro-2');
  assert.match(newDialogue('x', project).text, /^#.*\nMia: Hello!/);
  assert.match(newDialogue('x', {} as RObject).text, /^#.*\nMia: Hello!/);
});

test('a game can begin at a passage: its scene opens, that player plays it and the others wait', () => {
  const from = playFrom(project, 'intro', 'start') as unknown as { entryScene: string; scenes: { entities: { components: JsonObject }[] }[] };
  assert.equal(from.entryScene, 'home');
  assert.deepEqual(
    from.scenes[1]?.entities.map((e) => e.components.DialoguePlayer),
    [
      { dialogue: 'intro', lines: 2, autoplay: true, passage: 'start' },
      { dialogue: 'end', autoplay: false },
    ],
  );
  assert.equal(from.scenes[0], (project.scenes as unknown as object[])[0], 'the rest is as it was');
  // A cinematic that opens the scene does not come first; those of other scenes stay as they are.
  const films = [
    { id: 'a', scene: 'home', opens: true },
    { id: 'b', scene: 'road', opens: true },
    { id: 'c', scene: 'home' },
  ];
  const quick = playFrom({ ...project, cinematics: films } as unknown as RObject, 'intro', 'start') as unknown as { cinematics: object[] };
  assert.deepEqual(quick.cinematics, [{ id: 'a', scene: 'home' }, films[1], films[2]]);
  // A dialogue that nobody plays yet is played by the first player there is.
  const other = playFrom({ ...project, story: {} } as RObject, 'new', undefined) as unknown as typeof from;
  assert.deepEqual(other.scenes[1]?.entities[0]?.components.DialoguePlayer, { dialogue: 'new', lines: 2, autoplay: true });
  assert.equal(playFrom({ scenes: [] } as unknown as RObject, 'intro', undefined), undefined);
  const text = 'Mia: Hi\n== The Tea ==\nA\n  == end\n';
  assert.deepEqual(
    [1, 2, 3, 4, 9].map((line) => passageAt(text, line)),
    ['start', 'the-tea', 'the-tea', 'end', 'end'],
  );
});

test('the parts of a line are found as the reader understands them', () => {
  const cast = new Cast([mia]);
  const show = (line: string): string =>
    piecesOf(line, cast)
      .map((p) => `${p.part}${p.color ?? ''}<${line.slice(p.from, p.to)}>`)
      .join(' ');
  assert.equal(show('# a note: [no]'), 'note<# a note: [no]>');
  assert.equal(show('== tea'), 'heading<== tea>');
  assert.equal(show('Mia (sad): I have {coins} \\{x} -> not'), 'name#ffb3c7<Mia > face<(sad)> variable<{coins}>');
  assert.equal(show('  Zoe: Hi'), 'name<Zoe>');
  assert.equal(show('It was late: too late.'), '');
  assert.equal(show('-> shop/start'), 'target<-> shop/start>');
  assert.equal(show('  - Yes, {n:2} -> tea '), 'choice<-> variable<{n:2}> target<-> tea>');
  assert.equal(show('- [if coins >= 3 and name = "a]b"] Buy'), 'choice<-> command<[if coins >= > value<3> command< and name = > value<"a]b"> command<]>');
  assert.equal(show('[if has_key] -> gate'), 'command<[if has_key]> target<-> gate>');
  assert.equal(show('[background garden'), 'command<[background garden>');
  assert.equal(show(''), '');
});

test('what can come next is suggested from the project', () => {
  const words = storyWords(project, 'intro');
  const text = 'Mia: Hi\n== The Tea\n== end\n';
  const next = (before: string): string => {
    const s = suggestionsFor(before, text, words);
    return s ? `${before.slice(0, s.from)}| ${s.options.map((o) => o.insert ?? o.label).join(',')}` : '';
  };
  assert.equal(next('- Yes -> t'), '- Yes -> | start,the-tea,end,end/bye');
  assert.equal(next('->'), '->| start,the-tea,end,end/bye');
  assert.equal(next('Mia: look -> t'), '');
  assert.equal(next('[ba').split(',')[0], '[| background ');
  assert.equal(next('[background '), '[background | garden,none');
  assert.equal(next('[background garden n'), '[background garden | night');
  assert.equal(next('[show '), '[show | mia,old-tom');
  assert.equal(next('[show mia s'), '[show mia | normal,sad,left,middle,right');
  assert.equal(next('[hide '), '[hide | mia,old-tom,all');
  assert.equal(next('- [if has'), '- [if | coins,has_key');
  assert.equal(next('[scene '), '[scene | main,home');
  assert.equal(next('[scene home at '), '[scene home at | Box,Other');
  assert.equal(next('[scene home at The oth'), '[scene home at | Box,Other', 'a name can have several words');
  assert.equal(next('[save at B'), '[save at | Camera,Box,Other');
  assert.equal(next('[scene home '), '');
  assert.equal(next('[wait 0.'), '');
  assert.equal(next('M'), '| Mia: ,Old Tom: ');
  assert.equal(next('Mia (s'), 'Mia (| normal): ,sad): ');
  assert.equal(next('Mia: You have {co'), 'Mia: You have {| coins},has_key}');
  assert.equal(next('Mia: M'), '');
});

test('the passages of a text, who talks at a line, and words that are only looked up again when the project has changed', () => {
  assert.deepEqual(passagesIn('# a note\n\n== a\nx\n== b ==\n'), [
    { id: 'a', line: 3 },
    { id: 'b', line: 5 },
  ]);
  assert.deepEqual(
    [passagesIn('Hi\n== a'), passagesIn('')],
    [
      [
        { id: 'start', line: 1 },
        { id: 'a', line: 2 },
      ],
      [],
    ],
  );
  const words = storyWords(project);
  const text = 'It rains.\nOld Tom: Hm.\n- Yes\nMia: Oh.';
  assert.deepEqual(
    [1, 3, 4].map((line) => speakerNear(text, line, words).id),
    ['mia', 'old-tom', 'mia'],
  );
  assert.equal(speakerNear('', 1, storyWords({} as RObject)).label, 'Mia');
  let now = project;
  const read = wordsNow(() => ({ project: now, dialogue: 'intro' }));
  const first = read();
  assert.equal(read(), first);
  now = { ...project };
  assert.notEqual(read(), first);
});

test('after [sound only what is over at once is offered, after [music what goes on, and silence', () => {
  const project = {
    kind: '2d',
    assets: [
      { id: 'bell', kind: 'sound', source: 'builtin:tone', tone: { layers: [{ wave: 'sine' }] } },
      { id: 'calm', kind: 'sound', group: 'music', source: 'assets/calm.mp3', seconds: 20 },
    ],
  } as unknown as RObject;
  const words = storyWords(project);
  const labels = (before: string) => suggestionsFor(before, before, words)?.options.map((o) => o.label);
  assert.deepEqual(labels('[sound '), ['bell']);
  assert.deepEqual(labels('[music '), ['calm', 'none']);
  assert.equal(labels('[music calm '), undefined);
  assert.ok(labels('[so')?.includes('sound'));
});

test('after [cinematic the cinematics of the project are offered, with their names', () => {
  const words = storyWords({ kind: '2d', cinematics: [{ id: 'the-fall', name: 'The fall' }, { id: 'end' }] } as unknown as RObject);
  assert.deepEqual(suggestionsFor('[cinematic ', '[cinematic ', words)?.options, [
    { label: 'the-fall', detail: 'The fall' },
    { label: 'end', detail: 'end' },
  ]);
  assert.equal(suggestionsFor('[cinematic end ', '[cinematic end ', words), undefined);
});

test('in a condition the chapters, quests and endings are suggested, and then their states', () => {
  const words = storyWords({
    kind: '2d',
    variables: [{ id: 'coins', type: 'int' }],
    progress: [{ id: 'the-gate', kind: 'chapter', label: 'The gate' }],
  } as unknown as RObject);
  const options = (before: string) => suggestionsFor(before, before, words)?.options;
  assert.deepEqual(options('[if '), [
    { label: 'coins', detail: 'variable' },
    { label: 'the-gate', insert: 'the-gate is done', detail: 'chapter The gate' },
  ]);
  assert.deepEqual(
    [suggestionsFor('[if the-g', '', words)?.from, options('[if coins and the-gate is ')?.map((o) => o.label), options('[if the-gate is not ')?.length],
    [4, ['locked', 'open', 'done', 'failed'], 4],
  );
  assert.deepEqual(
    options('[set ')?.map((o) => o.label),
    ['coins'],
    'they cannot be set',
  );
});
