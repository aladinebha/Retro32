// biome-ignore-all lint/suspicious/noThenProperty: it is what the steps of a condition are called in the project file
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { closest } from '@retro32/protocol/alike';
import type { StoryCharacter, StoryCondition, StoryPassage, StoryStep } from '@retro32/protocol/story';
import { idOf, parseDialogue, printCondition, printDialogue } from './story-text.ts';

const CAST: StoryCharacter[] = [
  { id: 'mia', name: 'Mia', atlas: 'mia' },
  { id: 'voice', name: 'A voice' },
];

/** The passages of a text without mistakes. */
function read(text: string, cast: readonly StoryCharacter[] = CAST): StoryPassage[] {
  const p = parseDialogue(text, cast);
  assert.deepEqual(p.errors, []);
  return p.passages;
}
const steps = (text: string, cast?: readonly StoryCharacter[]): StoryStep[] => read(text, cast).flatMap((p) => p.steps);
/** The mistakes of a text as `line: message`. */
const wrong = (text: string): string[] => parseDialogue(text, CAST).errors.map((e) => `${e.line}: ${e.message}`);

const TEA = `== start
[background garden]
[background garden rain]
[show mia happy left]
Mia: Hello, {name}!
Mia (sad): Oh no.
A bird sings.

# She waits for an answer.
A voice: Tea?
- Yes, please! -> tea
- [if coins >= 3 and not has_cup] Buy a cup.
  [add coins -3]
  Mia (happy): Thank you!
- No.
  - Really? -> chapter-2/start
  - Yes, really.
A cloud passes.
[if has_key] -> tea
[else if name = "Zoe"]
  [hide mia]
  [wait 0.5]
[else]
  [event open-door]
[scene level-2]

== tea
[set has_tea]
[set name "Zoe \\"Z\\" \\\\"]
[set coins 5]
[set has_key false]
[background none]
[hide all]
[end]
`;

test('a dialogue is read from text, one step for each line, and written back the same', () => {
  const passages = read(TEA);
  assert.deepEqual(passages, [
    {
      id: 'start',
      steps: [
        { type: 'background', atlas: 'garden' },
        { type: 'background', atlas: 'garden', clip: 'rain' },
        { type: 'show', who: 'mia', face: 'happy', at: 'left' },
        { type: 'say', who: 'mia', text: 'Hello, {name}!' },
        { type: 'say', who: 'mia', face: 'sad', text: 'Oh no.' },
        { type: 'say', text: 'A bird sings.' },
        { type: 'note', text: '' },
        { type: 'note', text: 'She waits for an answer.' },
        { type: 'say', who: 'voice', text: 'Tea?' },
        {
          type: 'choose',
          choices: [
            { text: 'Yes, please!', go: 'tea' },
            {
              text: 'Buy a cup.',
              when: {
                all: [{ var: 'coins', gte: 3 }, { not: { var: 'has_cup', equals: true } }],
              },
              steps: [
                { type: 'add', var: 'coins', value: -3 },
                { type: 'say', who: 'mia', face: 'happy', text: 'Thank you!' },
              ],
            },
            { text: 'No.', steps: [{ type: 'choose', choices: [{ text: 'Really?', go: 'chapter-2/start' }, { text: 'Yes, really.' }] }] },
          ],
        },
        { type: 'say', text: 'A cloud passes.' },
        {
          type: 'if',
          when: { var: 'has_key', equals: true },
          then: [{ type: 'go', to: 'tea' }],
          else: [
            {
              type: 'if',
              when: { var: 'name', equals: 'Zoe' },
              then: [
                { type: 'hide', who: 'mia' },
                { type: 'wait', seconds: 0.5 },
              ],
              else: [{ type: 'event', name: 'open-door' }],
            },
          ],
        },
        { type: 'scene', to: 'level-2' },
      ],
    },
    {
      id: 'tea',
      steps: [
        { type: 'set', var: 'has_tea', value: true },
        { type: 'set', var: 'name', value: 'Zoe "Z" \\' },
        { type: 'set', var: 'coins', value: 5 },
        { type: 'set', var: 'has_key', value: false },
        { type: 'background' },
        { type: 'hide' },
        { type: 'end' },
      ],
    },
  ]);
  assert.equal(printDialogue(passages, CAST), TEA);
});

test('sound and music are steps of their own', () => {
  const text = '== start\n[sound bell]\n[music calm]\n[music battle 2.5]\n[music none]\n[music none 0]\n[music "none"]\n';
  const passages = read(text);
  assert.deepEqual(passages[0]?.steps, [
    { type: 'sound', sound: 'bell' },
    { type: 'music', sound: 'calm' },
    { type: 'music', sound: 'battle', fade: 2.5 },
    { type: 'music' },
    { type: 'music', fade: 0 },
    { type: 'music', sound: 'none' },
  ]);
  assert.equal(printDialogue(passages, CAST), text);
  assert.deepEqual(steps('[music calm 3s]'), [{ type: 'music', sound: 'calm', fade: 3 }]);
});

test('the game is saved, and the player comes in at a thing with any name', () => {
  const text = '== start\n[save]\n[save at Old lantern]\n[scene cave at Door to the yard]\n[save at "Door [\\"north\\"] \\\\"]\n[save at "\\ x"]\n';
  const passages = read(text);
  assert.deepEqual(passages[0]?.steps, [
    { type: 'save' },
    { type: 'save', at: 'Old lantern' },
    { type: 'scene', to: 'cave', at: 'Door to the yard' },
    { type: 'save', at: 'Door ["north"] \\' },
    { type: 'save', at: ' x' },
  ]);
  assert.equal(printDialogue(passages, CAST), text);
  assert.deepEqual(steps('[save AT  "Lantern"]\n[scene cave  at at]'), [
    { type: 'save', at: 'Lantern' },
    { type: 'scene', to: 'cave', at: 'at' },
  ]);
});

test('what people write in other ways is understood too', () => {
  const same = (a: string, b: string): void => assert.deepEqual(read(a), read(b), a);
  same('Mia: Hi', '== start\nMia: Hi\n');
  same('=== tea ===\nMia: Hi', '== tea\nMia: Hi');
  same('mia: Hi\r\nMIA (HAPPY)：Hi', 'Mia: Hi\nMia (happy): Hi');
  same('* Yes → tea\n*\tNo', '- Yes -> tea\n- No');
  same('[if has_key -> tea]', '[if has_key] -> tea');
  same('[ If ( a==1 ) or b is not 2 ]\n\t-> tea', '[if a = 1 or b != 2] -> tea');
  same('[show Mia at center]\n[Show A voice (left) at right]', '[show mia middle]\n[show voice (left) right]');
  same(
    '[set coins = 5]\n[set coins=5]\n[add coins]\n[wait 2s]\n[hide]\n[background]',
    '[set coins 5]\n[set coins 5]\n[add coins 1]\n[wait 2]\n[hide all]\n[background none]',
  );
  // Indented as a whole, with tabs, with four spaces, and with too many empty lines.
  same('\n\n    == start\n\n    - Yes\n\n\n        Mia: Good.\n\n    - No\n\n\n    Mia: Bye.\n\n\n', '== start\n- Yes\n  Mia: Good.\n- No\n\nMia: Bye.');
  same('- Yes\n\tMia: Good.', '- Yes\n  Mia: Good.');
  assert.deepEqual(read(''), [{ id: 'start', steps: [] }]);
});

test('somebody new who speaks becomes a character, and a sentence with a colon stays one', () => {
  const p = parseDialogue(
    `[show Old Man]
Old Man: Halt!
old man: Halt, I say!
Zoë (angry): No.
さくら：こんにちは
Guard 2: Hm.
zoe-2 (sad): Hm.
It was late: too late.
At 10:30 the bell rang.
See https://example.com/x
Warning\\: the bridge is out.
\\- not a choice
Zed:`,
    CAST,
  );
  assert.deepEqual(p.errors, []);
  assert.deepEqual(
    p.newCharacters.map((c) => [c.id, c.name]),
    [
      ['old-man', 'Old Man'],
      ['zoe', 'Zoë'],
      ['character', 'さくら'],
      ['guard-2', 'Guard 2'],
      ['zoe-2', 'zoe-2'],
    ],
  );
  assert.equal(new Set(p.newCharacters.map((c) => c.color)).size, 5, 'each has a colour of their own');
  assert.deepEqual(
    p.passages[0]?.steps.map((s) => (s.type === 'say' ? [s.who, s.text] : [s.type])),
    [
      ['show'],
      ['old-man', 'Halt!'],
      ['old-man', 'Halt, I say!'],
      ['zoe', 'No.'],
      ['character', 'こんにちは'],
      ['guard-2', 'Hm.'],
      ['zoe-2', 'Hm.'],
      [undefined, 'It was late: too late.'],
      [undefined, 'At 10:30 the bell rang.'],
      [undefined, 'See https://example.com/x'],
      [undefined, 'Warning: the bridge is out.'],
      [undefined, '- not a choice'],
      [undefined, 'Zed:'],
    ],
  );
});

test('two characters with one name are told apart by their ids', () => {
  const cast = [...CAST, { id: 'mia-2', name: 'Mia' }, { id: 'odd', name: 'Dr: No' }, { id: 'lines', name: 'A\nB' }, { id: 'all', name: 'All' }];
  const told: StoryStep[] = [
    { type: 'say', who: 'mia', text: 'a' },
    { type: 'say', who: 'mia-2', text: 'b' },
    { type: 'say', who: 'odd', text: 'c' },
    { type: 'say', who: 'lines', text: 'd' },
    { type: 'hide' },
    { type: 'hide', who: 'all' },
    { type: 'show', who: 'mia', face: 'left' },
    { type: 'background', atlas: 'none' },
  ];
  const text = printDialogue([{ id: 'start', steps: told }], cast);
  assert.equal(text, '== start\nmia: a\nmia-2: b\nodd: c\nlines: d\n[hide]\n[hide all]\n[show mia (left)]\n[background "none"]\n');
  assert.deepEqual(steps(text, cast), told);
});

test('empty lines and notes keep their place, and two questions after each other stay two', () => {
  const text = `== start
Mia: One.

Mia: Two.
- Yes
  Mia: Good.
  # she smiles

- No
# the rude one
- Go away

[choices]
- Left
- Right
# a note at the end
`;
  const out = steps(text);
  assert.deepEqual(
    out.map((s) => (s.type === 'choose' ? s.choices.map((c) => c.text) : s.type === 'note' ? `#${s.text}` : s.type)),
    ['say', '#', 'say', ['Yes', 'No', 'Go away'], '#', ['Left', 'Right'], '#a note at the end'],
  );
  // A note between two choices goes with the one above it, and stays there from then on.
  const again = printDialogue([{ id: 'start', steps: out }], CAST);
  assert.match(again, /- No\n {2}# the rude one\n- Go away\n\n\[choices\]\n- Left/);
  assert.deepEqual(steps(again), out);
});

test('every mistake is told with its line and with what to write instead', () => {
  const cases: [string, string | RegExp][] = [
    ['[shw mia]', '1: there is no [shw]: did you mean [show mia happy left]?'],
    ['[goto tea]', '1: there is no [goto]: to go on in another passage, write -> and its name'],
    ['[sighs]', /^1: there is no \[sighs\]: there are background, .*; words that start with "\[" get a backslash in front: \\\[$/],
    ['[show mja]', '1: there is no character "mja": did you mean "mia"?'],
    ['[show Gustav]', '1: there is no character "Gustav": a line that they say makes them one, for example "Mia: Hello!"'],
    ['[show mia happy sad]', '1: "happy sad" is too much here: after the character comes one face, and left, middle or right'],
    ['[show]', '1: something is missing: write it like [show mia happy left]'],
    ['[show mia', '1: a "]" is missing'],
    ['[end] Mia: Hi', '1: put "Mia: Hi" into a line of its own'],
    ['Mia (to the wind): Hi', /^1: "\(to the wind\)" is not a face: a face is one word/],
    ['Mia:', '1: Mia says nothing: write the words behind the colon'],
    ['== The Garden\nMia: Hi', '1: the name of a passage has small letters, digits, "-" and "_": write "the-garden" instead of "The Garden"'],
    ['==\nMia: Hi', '1: a passage needs a name'],
    ['== a\n== b\n== a', '3: there is a passage "a" in line 1 already'],
    ['-> The Garden', /^1: the name of a passage .* write "the-garden" instead of "The Garden"$/],
    ['->', '1: there is nothing behind the arrow: write the name of a passage, for example -> tea'],
    ['-> a/b/c', '1: "a/b/c" is not a passage: write -> passage or -> dialogue/passage'],
    ['- -> tea', '1: a choice needs words, for example: - Yes, please! -> tea'],
    ['---', '1: a line of dashes means nothing: a new passage starts with == and its name'],
    ['- Buy it [if coins > 3] -> shop', '1: the condition of a choice stands in front: - [if coins > 3] Buy it'],
    ['- a\n- b\n- c\n- d\n- e\n- f\n- g\n- h', '7: there are at most 6 choices at a time'],
    [`- ${'x'.repeat(201)}`, '1: a choice has at most 200 characters, and this one has 201'],
    [`Mia: ${'x'.repeat(2001)}`, '1: a line has at most 2000 characters, and this one has 2001: make two of it'],
    [`Mia: ${'x'.repeat(9000)}`, '1: a line has at most 2000 characters: make two of it'],
    ['[if has-key] -> tea', '1: "has-key" cannot be a variable: it has letters, digits and "_", for example has_key'],
    ['[set tick 4]', '1: "tick" is a name that the game uses itself: choose another one'],
    ['[if] -> tea', '1: there is no condition: write for example [if has_key] or [if coins >= 5]'],
    ['[if name = Zoe] -> tea', '1: "Zoe" is neither a number nor true or false; a text stands in quotes: "Zoe"'],
    ['[if name > "Zoe"] -> tea', '1: only numbers can be compared with ">"'],
    ['[if a b] -> tea', '1: "b" is too much: put "and" or "or" between two conditions'],
    ['[if a and] -> tea', '1: the condition stops in the middle'],
    ['[if (a or b] -> tea', '1: a ")" is missing'],
    ['[if = 4] -> tea', '1: "=" stands where a variable should be'],
    ['[if a =] -> tea', '1: what should "a" be compared with?'],
    ['[if a]\nMia: Hi', '1: there is nothing below [if ...]: indent the lines that belong to it'],
    ['[if a] Mia: Hi', /^1: put what comes after \[if \.\.\.\] into the next line, indented/],
    ['Mia: Hi\n[else]\n  Mia: Hi', '2: [else] stands after the lines of an [if ...], and starts at the same place'],
    ['[if a] -> tea\n[else] Mia: Hi', '2: put what comes after [else] into the next line, indented'],
    ['Mia: Hi\n  Mia: Hi', '2: this line is indented, but only a choice, [if ...] and [else] have indented lines below them'],
    ['- Yes\n    Mia: Hi\n  Mia: Hi', '3: this line is indented, but the lines above it start at another place'],
    ['  Mia: Hi\nMia: Hi', '2: this line starts further to the left than the lines above it'],
    ['[set coins 5 6]', '1: "coins 5 6" has too much in it; a text stands in quotes: [set coins "..."]'],
    ['[set name "Zoe]', '1: a text in quotes has no end'],
    ['[set]', '1: something is missing: write it like [set has_key] or [set coins 5]'],
    ['[add coins many]', '1: "many" is not a number: write it like [add coins 1]'],
    ['[wait]', '1: a pause is 0 to 60 seconds: write it like [wait 1]'],
    ['[wait 61]', '1: a pause is 0 to 60 seconds: write it like [wait 1]'],
    ['[sound]', '1: something is missing: write it like [sound bell]'],
    ['[sound Big Bell]', '1: "Bell" is too much here: write it like [sound bell]'],
    ['[music calm slowly]', '1: the music comes and goes in 0 to 60 seconds: write it like [music calm 3]'],
    ['[play bell]', '1: there is no [play]: write [sound bell] or [music calm]'],
    ['[stop]', '1: there is no [stop]: to end the music, write [music none]'],
    ['[save Lantern]', '1: "Lantern" is too much here: write it like [save] or [save at Lantern]'],
    ['[save at]', '1: something is missing: write it like [save] or [save at Lantern]'],
    [`[save at ${'x'.repeat(129)}]`, '1: the name of a thing has at most 128 characters'],
    ['[scene cave Door]', '1: "Door" is too much here: write it like [scene level-2] or [scene cave at Door]'],
    ['[scene]', '1: something is missing: write it like [scene level-2] or [scene cave at Door]'],
    ['[checkpoint]', '1: there is no [checkpoint]: write [save]'],
    ['[event Open the door]', '1: "the door" is too much here: write it like [event open-door]'],
    ['[event Open]', '1: the name of an event has small letters, digits, "-" and "_": write "open" instead of "Open"'],
  ];
  for (const [text, message] of cases) {
    const said = wrong(text);
    assert.equal(said.length, 1, `${text}\n${said.join('\n')}`);
    if (typeof message === 'string') assert.equal(said[0], message);
    else assert.match(said[0] as string, message);
  }
});

test('reading goes on after a mistake, and stops telling them when there are too many', () => {
  assert.deepEqual(
    wrong('== start\nMia: Hi\n[shw mia]\n- a\n  [wait x]\n== start\n-> A').map((m) => m.split(':')[0]),
    ['3', '5', '6', '7'],
  );
  assert.equal(wrong('[shw]\n'.repeat(1000)).length, 50);
});

test('a text that is nested too deep, or has too many characters, is refused where it goes too far', () => {
  const chain = (n: number): string => `[if a] -> x\n${'[else if b] -> x\n'.repeat(n)}[else] -> x`;
  assert.deepEqual(wrong(chain(8)), []);
  assert.deepEqual(wrong(chain(9)), ['10: there are more than 8 [else if ...] after each other: use an [if ...] of its own for the rest']);
  const deep = (n: number): string => Array.from({ length: n }, (_, i) => `${'  '.repeat(i)}- a`).join('\n');
  assert.deepEqual(wrong(deep(9)), []);
  assert.deepEqual(wrong(deep(12)), ['10: this is indented more than 8 times: put a part of it into a passage of its own']);
  const crowd = Array.from({ length: 63 }, (_, i) => `Guard ${i}: Hi`).join('\n');
  assert.deepEqual(wrong(crowd), ['63: Guard 62 is one too many: a game has at most 64 characters', '63: who is "Guard 62"?']);
});

test('conditions keep their meaning whatever they are put together from', () => {
  const a: StoryCondition = { var: 'a', equals: true };
  const b: StoryCondition = { var: 'b', gte: -2.5 };
  const c: StoryCondition = { var: 'not', notEquals: 'x "y"' };
  const cases: [StoryCondition, string][] = [
    [{ all: [a, b, c] }, 'a and b >= -2.5 and $not != "x \\"y\\""'],
    [{ any: [{ all: [a, b] }, c] }, '(a and b >= -2.5) or $not != "x \\"y\\""'],
    [{ all: [{ any: [a, b] }, { not: { any: [a, b] } }] }, '(a or b >= -2.5) and not (a or b >= -2.5)'],
    [{ not: { not: b } }, 'not not (b >= -2.5)'],
    [{ not: a }, 'not a'],
    [{ var: 'a', equals: false }, 'a = false'],
    [{ var: 'a', notEquals: true }, 'a != true'],
    [{ all: [a, { all: [a, a] }] }, 'a and (a and a)'],
    [{ all: [{ node: 'the-gate', is: 'done' }, { not: { node: 'and', is: 'locked' } }, a] }, 'the-gate is done and $and is not locked and a'],
    [{ not: { not: { node: '3-keys', is: 'open' } } }, 'not ($3-keys is not open)'],
    [{ var: 'mood', equals: 'done' }, 'mood = "done"'],
  ];
  for (const [when, text] of cases) {
    assert.equal(printCondition(when), text);
    assert.deepEqual(steps(`[if ${text}] -> x`), [{ type: 'if', when, then: [{ type: 'go', to: 'x' }] }]);
  }
  assert.equal(printCondition({ all: [{ any: [a] }] }), 'a');
});

/** A small generator of numbers, so that a failure can be repeated. */
function dice(seed: number): (n: number) => number {
  let s = seed >>> 0;
  return (n) => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return Math.floor((s / 2 ** 32) * n);
  };
}

const PIECES = [
  'Mia',
  ':',
  ': ',
  ' ',
  '  ',
  '\\',
  '->',
  '→',
  '[',
  ']',
  '(sad)',
  '#',
  '- ',
  '==',
  '* ',
  '"',
  '\n',
  '\r',
  '\u00a0',
  '\u2028',
  'é',
  '{x}',
  'n',
  'u0041',
  'if a',
  'zoe',
  '...',
  '🙂',
  'A voice',
  '-',
  '\t',
];

/** Any story that the project file may hold, with texts that look like instructions. */
function anyStory(seed: number): StoryPassage[] {
  const d = dice(seed);
  const pick = <T>(list: readonly T[]): T => list[d(list.length)] as T;
  const text = (): string => Array.from({ length: 1 + d(5) }, () => pick(PIECES)).join('');
  const id = (): string => pick(['a', 'b-2', 'left', 'at', 'center', 'none', 'all', 'if', 'happy']);
  const variable = (): string => pick(['a', 'coins', 'not', 'is', 'And', '_x9']);
  const value = (): number | boolean | string => pick([0, -3, 0.25, 1e21, 5e-7, true, false, '', 'a "b" ]', text(), text()]);
  const when = (deep = 0): StoryCondition => {
    const n = d(deep > 2 ? 3 : 6);
    if (n < 2) return { var: variable(), [pick(['equals', 'notEquals'])]: value() };
    if (n === 2) return { var: variable(), [pick(['gt', 'gte', 'lt', 'lte'])]: pick([0, -3.5, 7]) };
    if (n === 3) return { not: when(deep + 1) };
    return { [pick(['all', 'any'])]: Array.from({ length: 2 + d(2) }, () => when(deep + 1)) };
  };
  const who = (): string => pick(['mia', 'voice', 'all', 'twin', 'odd']);
  const some = (deep: number): StoryStep[] => Array.from({ length: d(4) + 1 }, () => step(deep));
  const step = (deep: number): StoryStep => {
    switch (d(deep > 2 ? 12 : 16)) {
      case 0:
      case 1:
        return { type: 'say', text: text() };
      case 2:
        return { type: 'say', who: who(), ...(d(2) ? { face: id() } : {}), text: text() };
      case 3:
        return { type: 'show', who: who(), ...(d(2) ? { face: id() } : {}), ...(d(2) ? { at: pick(['left', 'middle', 'right'] as const) } : {}) };
      case 4:
        return { type: 'hide', ...(d(2) ? { who: who() } : {}) };
      case 5:
        return { type: 'background', ...(d(3) ? { atlas: id(), ...(d(2) ? { clip: id() } : {}) } : {}) };
      case 6:
        return { type: 'set', var: variable(), value: value() };
      case 7:
        return { type: 'add', var: variable(), value: pick([1, -2.5, 1e30]) };
      case 8:
        return { type: 'go', to: pick(['a', 'b/c-1']) };
      case 9:
        return { type: 'note', text: pick(['', ' [x', 'a: b', '# x', '\\n', '- x']) };
      case 10:
        return pick<StoryStep>([
          { type: 'end' },
          { type: 'scene', to: 'two', ...(d(2) ? { at: text() } : {}) },
          { type: 'save', ...(d(3) ? { at: pick([text(), 'at', 'Old lantern', ' "a" ']) } : {}) },
          { type: 'event', name: 'if' },
          { type: 'sound', sound: id() },
          { type: 'music', ...(d(3) ? { sound: id() } : {}), ...(d(2) ? { fade: pick([0, 0.5, 60]) } : {}) },
        ]);
      case 11:
        return { type: 'wait', seconds: pick([0, 0.5, 60]) };
      case 12:
      case 13:
        return { type: 'if', when: when(), then: d(6) ? some(deep + 1) : [], ...(d(2) ? { else: some(deep + 1) } : {}) };
      default:
        return {
          type: 'choose',
          choices: Array.from({ length: 1 + d(3) }, () => ({
            text: text(),
            ...(d(3) ? {} : { when: when() }),
            ...(d(2) ? { steps: some(deep + 1) } : {}),
            ...(d(2) ? { go: pick(['a', 'b/c-1']) } : {}),
          })),
        };
    }
  };
  return Array.from({ length: 1 + d(3) }, (_, i) => ({ id: `p${i}`, steps: some(0) }));
}

/** The steps without empty lines and other notes, whose place in the text may move. */
function played(steps: readonly StoryStep[]): StoryStep[] {
  return steps
    .filter((s) => s.type !== 'note')
    .map((s) => {
      if (s.type === 'if') {
        const other = played(s.else ?? []);
        return { type: 'if', when: s.when, then: played(s.then), ...(other.length > 0 ? { else: other } : {}) };
      }
      if (s.type !== 'choose') return s;
      return {
        type: 'choose',
        choices: s.choices.map((c) => {
          const below = played(c.steps ?? []);
          return {
            text: c.text,
            ...(c.when ? { when: c.when } : {}),
            ...(below.length > 0 ? { steps: below } : {}),
            ...(c.go === undefined ? {} : { go: c.go }),
          };
        }),
      };
    });
}

test('any story survives being written as text and read again', () => {
  const cast: StoryCharacter[] = [...CAST, { id: 'all', name: 'Everybody' }, { id: 'twin', name: 'Mia' }, { id: 'odd', name: '- [x] (y)' }];
  for (let seed = 1; seed <= 3000; seed++) {
    const story = anyStory(seed);
    const text = printDialogue(story, cast);
    const back = parseDialogue(text, cast);
    const about = `seed ${seed}\n${text}`;
    assert.deepEqual(back.errors, [], about);
    assert.deepEqual(back.newCharacters, [], about);
    assert.deepEqual(
      back.passages.map((p) => ({ id: p.id, steps: played(p.steps) })),
      story.map((p) => ({ id: p.id, steps: played(p.steps) })),
      about,
    );
    // What was read once does not change any more, notes and empty lines included.
    const second = printDialogue(back.passages, cast);
    assert.deepEqual(parseDialogue(second, cast).passages, back.passages, about);
  }
});

test('no text makes the reader fail or take long', () => {
  const d = dice(7);
  const parts = [...PIECES, '\n', '\n  ', '\n    ', '[if a]', '[else]', '[show mia', '- [if ', '(', '[set a "', '] -> b', 'Mia (x', '[choices]', '=='];
  for (let i = 0; i < 3000; i++) {
    const text = Array.from({ length: d(30) }, () => parts[d(parts.length)]).join('');
    const p = parseDialogue(text, CAST);
    if (p.errors.length === 0)
      assert.deepEqual(
        parseDialogue(printDialogue(p.passages, [...CAST, ...p.newCharacters]), [...CAST, ...p.newCharacters]).passages.length,
        p.passages.length,
      );
  }
  const n = 100_000;
  const long: [string, string][] = [
    ['spaces after a bracket', `Mia (${' '.repeat(n)}`],
    ['equal signs', `${'='.repeat(n)}x${'='.repeat(n)}x`],
    ['conditions without end', `- ${'[if '.repeat(n / 4)}`],
    ['quotes', `[set a ${'"\\'.repeat(n / 2)}]`],
    ['lines that are indented more and more', Array.from({ length: 2000 }, (_, i) => `${' '.repeat(i)}a`).join('\n')],
    ['conditions in each other', Array.from({ length: 1000 }, (_, i) => `${' '.repeat(i)}[if a]`).join('\n')],
    ['brackets in each other', `[if ${'('.repeat(4000)}a] -> x`],
    ['many not', `[if ${'not '.repeat(1200)}a] -> x`],
    ['passages', Array.from({ length: 20_000 }, (_, i) => `== p${i}\n-> p${i}`).join('\n')],
    ['notes between choices', `- a\n${'# x\n'.repeat(20_000)}- b`],
    ['empty lines', `Mia: a${'\n'.repeat(n)}Mia: b`],
    ['lines', 'Mia: a\n'.repeat(n * 2)],
    ['conditions with nothing below them', '[if a]\n\n'.repeat(20_000)],
    ['names', Array.from({ length: 20_000 }, (_, i) => `さくら${i}: Hi`).join('\n')],
  ];
  for (const [what, text] of long) {
    const from = performance.now();
    parseDialogue(text, CAST);
    const ms = performance.now() - from;
    assert.ok(ms < 1500, `${what}: ${Math.round(ms)} ms`);
  }
});

test('a word that is close to a known one is found, and nothing else', () => {
  assert.equal(closest('gardn', ['garden', 'kitchen']), 'garden');
  assert.equal(closest('gadren', ['garden', 'kitchen']), 'garden');
  assert.equal(closest('tea', ['ten', 'sea', 'tee']), 'ten');
  assert.equal(closest('tea', ['garden', 'a']), undefined);
  assert.equal(closest('a', ['b']), undefined);
  assert.equal(idOf('  Çà et là! '), 'ca-et-la');
  assert.equal(idOf('さくら', 'character'), 'character');
});
