import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ImageData8, ProjectFile, ReplayFile } from '@retro32/runtime';
import { coverChoices, judge, type Played, planPlays, usedActions } from './try-out.ts';

const project = (components: Record<string, unknown> = {}): ProjectFile =>
  ({
    schemaVersion: 2,
    id: 'my-game',
    name: 'My game',
    kind: '2d',
    settings: { simulation: { fixedStepHz: 60, seed: 1 } },
    scenes: [{ entities: [{ components }] }],
    entryScene: 'a',
  }) as ProjectFile;
/** A picture with `colours` columns. */
const picture = (colours: number, shift = 0): ImageData8 => ({
  width: 48,
  height: 24,
  data: new Uint8Array(48 * 24 * 4).map((_, i) => (i % 4 === 3 ? 255 : (Math.floor((((i >> 2) % 48) * colours) / 48) * 60 + shift) % 256)),
});
const played = (name: string, marks: [step: number, hash: string, picture: ImageData8][], more: Partial<Played> = {}): Played => ({
  name,
  steps: 1200,
  marks: marks.map(([step, hash, picture]) => ({ step, hash, picture })),
  ...more,
});
const codes = (p: Played[]): string[] => judge(p, 60).map((f) => `${f.level} ${f.code}`);

test('the actions that a game listens to are those of its scripts and of the engine', () => {
  assert.deepEqual(usedActions(project(), []), []);
  assert.deepEqual(usedActions(project(), ['if (input.pressed("attack")) go(); input.axis("move")']), ['move', 'attack']);
  assert.deepEqual(usedActions(project({ CharacterController2D: {} }), []), ['move', 'jump']);
  assert.ok(usedActions(project({ DialoguePlayer: {} }), []).includes('confirm'));
});

test('the plan: every mark is reached exactly, nothing is held shortly before one, and it is the same every time', () => {
  const plays = planPlays(
    project(),
    ['move', 'jump', 'pause'],
    new Map([['won', { project: '', simulation: { fixedStepHz: 60, seed: 1 }, inputs: [{ steps: 90, move: [127, 0] }, { steps: 70 }] } as ReplayFile]]),
  );
  assert.deepEqual(
    plays.map((p) => p.name),
    ['idle', 'random', 'won'],
  );
  for (const p of plays)
    assert.equal(
      p.holds.reduce((sum, h) => sum + h.steps, 0),
      p.marks.at(-1),
      p.name,
    );
  const random = plays[1];
  let step = 0;
  const pressed = new Set<number>();
  for (const h of random?.holds ?? []) {
    pressed.add(h.buttons);
    const still = h.buttons === 0 && h.move.join() === '0,0' && !h.pointer;
    for (const m of random?.marks ?? []) if (m > step && m <= step + h.steps + 3) assert.ok(still || m > step + h.steps + 3, `before ${m}`);
    step += h.steps;
  }
  assert.equal(pressed.size, 2, 'jump or nothing: pause is not pressed');
  assert.deepEqual(planPlays(project(), ['move', 'jump', 'pause']), plays.slice(0, 2));
  assert.equal(
    planPlays(project(), [], new Map([['old', { inputs: [{ steps: 99, buttons: ['gone'] }] } as unknown as ReplayFile]])).length,
    2,
    'a recorded game with a button that is gone',
  );
});

test('what is said about a game', () => {
  const [full, empty] = [picture(4), picture(1)];
  assert.deepEqual(codes([played('idle', [[30, 'a', full]]), played('random', [[30, 'b', full]])]), ['good PLAYED']);
  assert.deepEqual(codes([played('idle', [[30, 'a', full]]), played('random', [[30, 'a', full]])]), ['look NO_ANSWER', 'good PLAYED']);
  assert.deepEqual(codes([played('idle', [[30, 'a', empty]]), played('random', [[30, 'b', empty]])]), ['stop NOTHING_TO_SEE', 'good PLAYED']);
  assert.deepEqual(
    codes([
      played('idle', [
        [30, 'a', empty],
        [120, 'b', empty],
        [300, 'c', full],
      ]),
      played('random', [[30, 'x', empty]]),
    ]),
    ['look BEGINS_EMPTY', 'good PLAYED'],
  );
  const failure = { message: 'x is not a function', script: 'hero', line: 7 };
  const [f, ...others] = judge(
    [played('idle', [[30, 'a', full]]), played('random', [], { steps: 90, failure }), played('won', [], { steps: 200, failure })],
    60,
  );
  assert.equal(others.length, 0);
  assert.equal(
    f?.text,
    'The game breaks after 1.5 seconds, when somebody presses things by chance, and in the recorded game "won": x is not a function (line 7)',
  );
  assert.equal(f?.where, 'script:hero');
});

test('the pictures to choose from: the fullest first, no empty one, and none twice', () => {
  const list = coverChoices([
    played('idle', [
      [1, 'a', picture(1)],
      [2, 'b', picture(2)],
      [3, 'c', picture(2, 1)],
    ]),
    played('random', [[4, 'd', picture(4)]]),
  ]);
  assert.deepEqual(
    list.map((c) => c.step),
    [4, 2],
  );
});
