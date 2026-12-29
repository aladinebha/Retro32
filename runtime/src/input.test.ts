import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { applyDeadzone, buttonActions, describeKeys, FULL_TURN, type GamepadLike, InputMapper, quantize, resolveBindings } from './input.ts';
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
  assert.deepEqual(m.sample(), { buttons: 0b001, move: [0, 127], look: [0, 0], device: 'gamepad' });
  assert.deepEqual(presses, ['jump']);
  current = pad([15, 9], [0, 0, 0, 0]); // d-pad right + Start
  m.poll();
  assert.deepEqual(m.sample(), { buttons: 0b010, move: [127, 0], look: [0, 0], device: 'gamepad' });
  assert.deepEqual(presses, ['jump', 'confirm']);
  current = null;
  m.poll();
  assert.deepEqual(m.sample(), { buttons: 0, move: [0, 0], look: [0, 0], device: 'gamepad' });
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
  assert.deepEqual(m.sample(), { buttons: 1, move: [64, -127], look: [0, 0], device: 'touch' });
  m.setTouchButton(0, false);
  assert.equal(m.sample().buttons, 0);
  m.setTouchButton(1, true);
  m.setTouchButton(1, false);
  assert.equal(m.sample().buttons, 0b10, 'a quick touch tap is latched');
});

test('the input says what the player used last, and is not fooled by a stick at rest, a table that shakes or a key that means nothing', () => {
  let current: GamepadLike | null = pad([], [0.1, -0.1, 0, 0]);
  const m = new InputMapper(
    {
      actions: {
        move: { axis: { left: ['KeyA'] }, gamepad: ['LeftStick'] },
        look: { mouse: true, gamepad: ['RightStick'] },
        hit: { mouse: ['Left'], gamepad: ['X'] },
      },
    },
    { gamepads: () => [current] },
  );
  const used = (): string => {
    m.poll();
    return m.sample().device ?? 'keyboard';
  };
  assert.equal(used(), 'keyboard', 'a stick is never quite in the middle');
  current = pad([], [0, 0, 0.6, 0]);
  assert.equal(used(), 'gamepad');
  current = pad();
  assert.equal(used(), 'gamepad', 'until something else is used');
  m.turn(20, 10);
  m.keyDown('F5');
  m.setMouseButton(1, true);
  assert.equal(used(), 'gamepad');
  m.turn(60, 0);
  assert.equal(used(), 'keyboard', 'the mouse belongs to the keyboard');
  current = pad([2]);
  assert.equal(used(), 'gamepad');
  current = pad();
  m.keyDown('KeyA');
  assert.equal(used(), 'keyboard');
  m.turn(1, 0, 0.3, 'touch');
  assert.equal(used(), 'touch');
  m.setMouseButton(0, true);
  assert.equal(used(), 'keyboard');
  m.setTouchMove(0, 0);
  assert.equal(used(), 'keyboard', 'a stick on the screen that is let go');
  m.setTouchMove(0, 1);
  assert.equal(used(), 'touch');
});

test('a finger on the picture is a finger, and a mouse there is the mouse', () => {
  const m = new InputMapper({ pointer: true, actions: {} }, { gamepads: () => [] });
  m.setPointer(5, 5, 2, 'touch');
  m.setPointer(5, 5, 0);
  assert.deepEqual([m.sample().device, m.sample().device], ['touch', 'touch']);
  m.setPointer(5, 5, 1);
  assert.equal(m.sample().device, 'touch', 'a mouse that only passes by');
  m.setPointer(5, 5, 2);
  assert.equal(m.sample().device, undefined);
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

test('a game that looks around with the mouse turns as far as the mouse was moved, however it is spread over the steps', () => {
  const m = new InputMapper(
    { actions: { look: { mouse: true, axis: { left: ['KeyQ'], right: ['KeyE'] } }, hit: { mouse: ['Left', 'WheelUp'] } } },
    { gamepads: () => [] },
  );
  assert.equal(m.bindings.mouse, true);
  const turned = (steps: number): number => {
    let sum = 0;
    for (let i = 0; i < steps; i++) sum += (m.sample().look[0] / 127) * FULL_TURN;
    return sum;
  };
  // 100 pixels are 11 degrees. One step can turn 12; a quicker hand is finished in the next steps.
  m.turn(100, 0);
  assert.ok(Math.abs(turned(1) - 11) < 0.05);
  m.turn(200, 0);
  assert.ok(Math.abs(turned(1) - 12) < 1e-9, 'no more than the axis can say');
  assert.ok(Math.abs(turned(4) - 10) < 0.1, 'and the rest a step later');
  // A hand that is so slow that each step rounds to nothing still gets there.
  let slow = 0;
  for (let i = 0; i < 300; i++) {
    m.turn(0.3, 0);
    slow += turned(1);
  }
  assert.ok(Math.abs(slow - 9.9) < 0.1, `${slow} degrees for 90 pixels`);
  // Down on the table is down in the picture, and +y is up.
  m.turn(0, 50);
  assert.ok(m.sample().look[1] < 0);
  m.upsideDown = true;
  m.turn(0, 50);
  assert.ok(m.sample().look[1] > 0);
  m.releaseMouse();
  m.turnSpeed = 2;
  m.turn(50, 0);
  assert.ok(Math.abs(turned(1) - 11) < 0.1, 'twice as fast');
  // A key or a stick that is held is slower, or it could not be aimed with.
  m.keyDown('KeyE');
  assert.ok(Math.abs(turned(60) - 180) < 1, 'half a turn in a second');
  m.keyUp('KeyE');
  // What a flick leaves behind is over soon.
  m.turn(100_000, 0);
  assert.ok(turned(60) < 40);
  assert.deepEqual(describeKeys(m.bindings), 'hit: mouse left/mouse wheelup | look: mouse');
});

test('the buttons of the mouse are pressed like keys, and are let go when the game loses the mouse', () => {
  const m = new InputMapper({ actions: { hit: { mouse: ['Left'] }, throw: { mouse: ['Right', 'WheelDown'] } } }, { gamepads: () => [] });
  assert.equal(m.bindings.look.mouse, false);
  const presses: string[] = [];
  m.onPress = (a) => presses.push(a);
  m.setMouseButton(0, true);
  assert.equal(m.sample().buttons, 1);
  assert.equal(m.sample().buttons, 1, 'held');
  m.setMouseButton(0, false);
  m.setMouseButton(6, true);
  m.setMouseButton(6, false);
  assert.equal(m.sample().buttons, 0b10, 'a notch of the wheel reaches one step');
  assert.equal(m.sample().buttons, 0);
  m.setMouseButton(1, true);
  assert.equal(m.sample().buttons, 0, 'a button that means nothing here');
  m.setMouseButton(2, true);
  m.sample();
  m.releaseMouse();
  assert.equal(m.sample().buttons, 0);
  assert.deepEqual(presses, ['hit', 'throw', 'throw']);
  m.turn(500, 500);
  assert.deepEqual(m.sample().look, [0, 0], 'the mouse turns nothing in a game that did not ask for it');
  const odd = resolveBindings({ actions: { hit: { mouse: ['Left', 'Third'] } } });
  assert.deepEqual(odd.buttons[0]?.mouse, [0]);
  assert.match(odd.warnings.join(), /hit: "Third" is not a button of a mouse \(Left, Middle, Right, Back, Forward, WheelUp, WheelDown\)/);
});
