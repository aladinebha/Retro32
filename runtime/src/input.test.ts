import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { applyDeadzone, buttonActions, describeKeys, type GamepadLike, InputMapper, quantize, resolveBindings } from './input.ts';
import type { InputSettings, ProjectFile } from './project.ts';

const root = new URL('../../', import.meta.url);
const coinRun = JSON.parse(readFileSync(new URL('examples/coin-run/project.json', root), 'utf8')) as ProjectFile;
const coinInput = coinRun.settings.input;

test('button bits follow declaration order, skipping axis actions', () => {
  assert.deepEqual(buttonActions(coinInput), ['jump', 'confirm', 'pause']);
  const b = resolveBindings(coinInput);
  assert.deepEqual(
    b.buttons.map((x) => [x.name, x.bit]),
    [
      ['jump', 0],
      ['confirm', 1],
      ['pause', 2],
    ],
  );
  assert.deepEqual(b.warnings, []);
});

test('defaults match the core when the project has no input section', () => {
  assert.deepEqual(buttonActions(undefined), ['jump', 'attack', 'interact', 'confirm', 'cancel', 'pause']);
});

test('quantize clamps and rounds to [-127, 127]', () => {
  assert.equal(quantize(1), 127);
  assert.equal(quantize(-1), -127);
  assert.equal(quantize(2), 127);
  assert.equal(quantize(0.5), 64);
  assert.equal(quantize(Number.NaN), 0);
});

test('dead zone zeroes small deflections and keeps full deflection at 1', () => {
  assert.deepEqual(applyDeadzone(0.1, 0.1), [0, 0]);
  const [x, y] = applyDeadzone(1, 0);
  assert.equal(x, 1);
  assert.equal(y, 0);
  const [hx] = applyDeadzone(0.6, 0);
  assert.ok(Math.abs(hx - 0.5) < 1e-9, `0.6 maps to ${hx}`);
});

test('keyboard keys map to buttons and axes', () => {
  const m = new InputMapper(coinInput, { gamepads: () => [] });
  assert.equal(m.keyDown('ArrowRight'), true);
  m.keyDown('Space');
  assert.deepEqual(m.sample(), { buttons: 0b001, move: [127, 0], look: [0, 0] });
  m.keyDown('KeyA');
  assert.deepEqual(m.sample().move, [-127, 0], 'of two opposite keys the later press counts');
  m.keyUp('ArrowRight');
  m.keyUp('Space');
  m.keyDown('KeyW');
  assert.deepEqual(m.sample(), { buttons: 0, move: [-127, 127], look: [0, 0] });
  assert.equal(m.keyDown('KeyQ'), false, 'unbound keys are reported as unbound');
});

test('letting go of the later one of two opposite keys goes on with the earlier one', () => {
  const m = new InputMapper(coinInput, { gamepads: () => [] });
  m.keyDown('ArrowLeft');
  m.keyDown('ArrowRight');
  m.keyDown('ArrowLeft'); // The repeat of a key that is held is not a new press.
  assert.deepEqual(m.sample().move, [127, 0]);
  m.keyUp('ArrowRight');
  assert.deepEqual(m.sample().move, [-127, 0]);
  m.keyUp('ArrowLeft');
  assert.deepEqual(m.sample().move, [0, 0]);
});

test('a tap shorter than a step still reaches one step', () => {
  const m = new InputMapper(coinInput, { gamepads: () => [] });
  m.keyDown('KeyZ');
  m.keyUp('KeyZ');
  assert.equal(m.sample().buttons, 0b001);
  assert.equal(m.sample().buttons, 0, 'the latch clears after one step');
});

test('key repeat does not re-latch a held key', () => {
  const m = new InputMapper(coinInput, { gamepads: () => [] });
  const presses: string[] = [];
  m.onPress = (a) => presses.push(a);
  m.keyDown('Enter');
  m.keyDown('Enter');
  m.keyDown('Enter');
  assert.deepEqual(presses, ['confirm']);
});

test('releaseAll clears held keys (focus loss)', () => {
  const m = new InputMapper(coinInput, { gamepads: () => [] });
  m.keyDown('ArrowLeft');
  m.keyDown('Space');
  m.releaseAll();
  assert.deepEqual(m.sample(), { buttons: 0, move: [0, 0], look: [0, 0] });
});

function pad(buttons: number[] = [], axes: number[] = [0, 0, 0, 0]): GamepadLike {
  const b = Array.from({ length: 17 }, (_, i) => ({ pressed: buttons.includes(i), value: buttons.includes(i) ? 1 : 0 }));
  return { connected: true, mapping: 'standard', buttons: b, axes };
}

test('gamepad buttons, stick (y inverted, dead zone) and d-pad', () => {
  let current: GamepadLike | null = pad([0], [0, -1, 0, 0]);
  const m = new InputMapper(coinInput, { gamepads: () => [null, current] });
  const presses: string[] = [];
  m.onPress = (a) => presses.push(a);
  m.poll();
  assert.deepEqual(m.sample(), { buttons: 0b001, move: [0, 127], look: [0, 0] });
  assert.deepEqual(presses, ['jump']);
  current = pad([15, 9], [0, 0, 0, 0]); // d-pad right + Start
  m.poll();
  assert.deepEqual(m.sample(), { buttons: 0b010, move: [127, 0], look: [0, 0] });
  assert.deepEqual(presses, ['jump', 'confirm']);
  current = null;
  m.poll();
  assert.deepEqual(m.sample(), { buttons: 0, move: [0, 0], look: [0, 0] });
});

test('analogue trigger counts as held above half travel', () => {
  const input: InputSettings = { actions: { fire: { gamepad: ['RT'] } } };
  const p = pad();
  const buttons = p.buttons.map((b, i) => (i === 7 ? { pressed: false, value: 0.8 } : b));
  const m = new InputMapper(input, { gamepads: () => [{ ...p, buttons }] });
  m.poll();
  assert.equal(m.sample().buttons, 1);
});

test('touch stick and buttons', () => {
  const m = new InputMapper(coinInput, { gamepads: () => [] });
  m.setTouchMove(0.5, -1);
  m.setTouchButton(0, true);
  assert.deepEqual(m.sample(), { buttons: 1, move: [64, -127], look: [0, 0] });
  m.setTouchButton(0, false);
  assert.equal(m.sample().buttons, 0);
  m.setTouchButton(1, true);
  m.setTouchButton(1, false);
  assert.equal(m.sample().buttons, 0b10, 'a quick touch tap is latched');
});

test('a four-entry keys list reads as left, right, up, down; other counts warn', () => {
  const four = resolveBindings({ actions: { move: { keys: ['KeyJ', 'KeyL', 'KeyI', 'KeyK'] } } });
  assert.deepEqual([...four.move.left], ['KeyJ']);
  assert.deepEqual([...four.move.down], ['KeyK']);
  assert.deepEqual(four.warnings, []);
  const two = resolveBindings({ actions: { move: { keys: ['KeyJ', 'KeyL'] }, jump: { gamepad: ['Turbo'] }, look: { gamepad: ['A'] } } });
  assert.equal(two.warnings.length, 3);
  assert.ok(
    two.warnings.some((w) => /^move: .*exactly four entries/.test(w)),
    two.warnings.join('\n'),
  );
});

test('a key that no keyboard has is told', () => {
  const b = resolveBindings({ actions: { move: { keys: ['WASD', 'Arrows'] }, jump: { keys: ['w', 'Space'] }, look: { axis: { up: ['Up', 'ArrowUp'] } } } });
  assert.deepEqual(
    b.warnings.map((w) => w.split(' is not the name')[0]?.slice(0, 40)),
    ['jump: "w"', 'move: "keys" needs exactly four entries ', 'look: "Up"'],
  );
});

test('every example project resolves without warnings', () => {
  for (const id of ['coin-run', 'gem-garden', 'empty-2d', 'empty-3d', 'empty-hybrid']) {
    const p = JSON.parse(readFileSync(new URL(`examples/${id}/project.json`, root), 'utf8')) as ProjectFile;
    assert.deepEqual(resolveBindings(p.settings.input).warnings, [], id);
  }
});

test('describeKeys lists the controls', () => {
  assert.equal(describeKeys(resolveBindings(coinInput)), 'move: ←/A →/D ↑/W ↓/S | jump: Space/Z | confirm: Enter | pause: P/Escape');
});

test('names that exist on every JavaScript object are not mistaken for bindings', () => {
  const input: InputSettings = {
    actions: {
      move: { gamepad: ['toString'], axis: { left: ['constructor'] } },
      jump: { keys: ['constructor'], gamepad: ['constructor', 'A'] },
    },
  };
  const b = resolveBindings(input);
  assert.deepEqual(b.buttons[0]!.pads, [0], 'only "A" maps to a gamepad button');
  assert.equal(b.warnings.length, 4, b.warnings.join('\n'));
  const m = new InputMapper(input, { gamepads: () => [pad([0], [0, 0, 0, 0])] });
  m.poll(); // used to throw: "constructor" resolved to Object.prototype.constructor
  assert.equal(m.sample().buttons, 1);
  assert.equal(describeKeys(b), 'move: constructor | jump: constructor');
});

test('clearLatched drops undelivered presses but keeps held keys', () => {
  const m = new InputMapper(coinInput, { gamepads: () => [] });
  m.keyDown('Enter');
  m.keyUp('Enter');
  m.keyDown('Space');
  m.clearLatched();
  assert.equal(m.sample().buttons, 0b001, 'the confirm tap is gone; jump is still held');
});
