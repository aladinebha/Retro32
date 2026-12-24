import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { StoryDialogue, StoryPassage, StoryStep } from '@retro32/protocol/story';
import { lacksIds, lineIds, nameLines, nameStory } from './lines.ts';

/** `Mia: Hello` is said by Mia, `- Yes` is a choice, and `Hello` is told by nobody. Choices in a row belong together. */
function passage(id: string, ...lines: string[]): StoryPassage {
  const steps: StoryStep[] = [];
  for (const line of lines) {
    const last = steps.at(-1);
    if (line.startsWith('- ')) {
      if (last?.type === 'choose') last.choices.push({ text: line.slice(2) });
      else steps.push({ type: 'choose', choices: [{ text: line.slice(2) }] });
      continue;
    }
    const [who, text] = line.includes(': ') ? (line.split(': ') as [string, string]) : [undefined, line];
    steps.push({ type: 'say', ...(who === undefined ? {} : { who: who.toLowerCase() }), text });
  }
  return { id, steps };
}

/** The text of every line with its id. */
const byText = (passages: readonly StoryPassage[]): Record<string, string> => {
  const ids = lineIds(passages);
  const texts = passages.flatMap((p) => p.steps.flatMap((s) => (s.type === 'say' ? [s.text] : s.type === 'choose' ? s.choices.map((c) => c.text) : [])));
  return Object.fromEntries(texts.map((t, i) => [t, ids[i] as string]));
};

const START = ['Mia: You came!', 'Mia: Would you like a cup of tea?', '- Yes, please', '- Only water', 'A bird sings outside.', 'Ben: I have to go now.'];

test('every line and every choice gets an id, the same one wherever the same words are converted', () => {
  const [one, two] = [[passage('start', ...START)], [passage('start', ...START)]];
  assert.equal(lacksIds(one), true);
  nameLines('intro', one);
  nameLines('intro', two);
  assert.equal(lineIds(one).length, 6);
  assert.equal(new Set(lineIds(one)).size, 6);
  for (const id of lineIds(one)) assert.match(id, /^intro\.[a-z0-9]{5}$/);
  assert.deepEqual(two, one);
  assert.equal(lacksIds(one), false);
  assert.deepEqual(Object.keys(one[0]?.steps[0] ?? {}), ['type', 'id', 'who', 'text']);
  // What is said twice is two lines.
  const twice = [passage('start', 'Mia: La.', 'Mia: La.')];
  nameLines('song', twice);
  assert.equal(new Set(lineIds(twice)).size, 2);
});

test('a line keeps its id while the text around it changes, while it moves and while its own words are improved', () => {
  const old = [passage('start', ...START)];
  nameLines('intro', old);
  const was = byText(old);
  const next = [
    passage(
      'start',
      'Mia: Good morning.',
      'Mia: You came!',
      'Mia: Would you like a nice cup of green tea?',
      '- Yes, please',
      '- Nothing at all',
      '- Only water',
    ),
    passage('later', 'Ben: I have to go now.', 'A bird sings outside.'),
  ];
  nameLines('intro', next, old);
  const is = byText(next);
  for (const same of ['You came!', 'Yes, please', 'Only water', 'A bird sings outside.', 'I have to go now.']) assert.equal(is[same], was[same], same);
  assert.equal(is['Would you like a nice cup of green tea?'], was['Would you like a cup of tea?'], 'the same line with better words');
  assert.equal(new Set(Object.values(is)).size, 8);
  for (const fresh of ['Good morning.', 'Nothing at all']) assert.ok(!Object.values(was).includes(is[fresh] as string), `${fresh} is a new line`);
});

test('another person or another kind of thing is another line, and an id is never given out twice', () => {
  const old = [passage('start', 'Mia: Yes', '- Yes', 'Mia: Wait for me!')];
  nameLines('a', old);
  const next = [passage('start', 'Ben: Something else entirely', '- Yes', 'Mia: Wait for me!', 'Mia: Yes')];
  nameLines('a', next, old);
  assert.deepEqual(lineIds(next).slice(1), [lineIds(old)[1], lineIds(old)[2], lineIds(old)[0]], 'the choice is the choice, and the line of Mia has moved');
  // A dialogue that got another name keeps its ids; a new one under the old name keeps away from them.
  const taken = new Set(lineIds(old));
  const again = [passage('start', 'Mia: Yes', '- Yes', 'Mia: Wait for me!')];
  nameLines('a', again, [], taken);
  assert.ok(lineIds(again).every((id) => !taken.has(id)));
});

test('a long dialogue that is written again is compared quickly', () => {
  const words = 'the moon looks down on a small house where nobody has slept for many nights and somebody sings'.split(' ');
  const line = (i: number): string => `Mia: ${Array.from({ length: 9 }, (_, k) => words[(i * (k + 3) + k * k) % words.length]).join(' ')} ${i}`;
  const old = [passage('start', ...Array.from({ length: 1500 }, (_, i) => line(i)))];
  nameLines('long', old);
  const next = [passage('start', ...Array.from({ length: 1500 }, (_, i) => (i % 7 === 0 ? `${line(i)} again` : line(i))).filter((_, i) => i % 31 !== 0))];
  const start = performance.now();
  nameLines('long', next, old);
  const ms = performance.now() - start;
  const [was, is] = [byText(old), byText(next)];
  const kept = Object.entries(is).filter(([text, id]) => was[text.replace(/ again$/, '')] === id).length;
  assert.equal(kept, Object.keys(is).length);
  assert.ok(ms < 500, `${ms.toFixed(0)} ms`);
});

test('a story keeps the ids that it has and gets the ones that are missing', () => {
  const dialogues: StoryDialogue[] = [
    { id: 'a', passages: [passage('start', 'Mia: Hello', '- Bye')] },
    { id: 'b', passages: [passage('start', 'Mia: Hello')] },
  ];
  const first = dialogues[0]?.passages[0]?.steps[0];
  if (first?.type === 'say') first.id = 'old-name.x1';
  nameStory(dialogues);
  assert.deepEqual(
    dialogues.map((d) => lineIds(d.passages).map((id) => id.split('.')[0])),
    [['old-name', 'a'], ['b']],
  );
});
