import assert from 'node:assert/strict';
import { test } from 'node:test';
import { InputMapper } from './input.ts';
import { attachMouse, hasMouse, leaveMouse, takeMouse } from './mouse.ts';

/** A page with one canvas, and a browser that gives the mouse away as `answers` says: "yes", or the name of the error. */
class FakePage extends EventTarget {
  pointerLockElement: unknown = null;
  readonly canvas = new FakeCanvas(this);
  answers: string[] = [];
  asked: (object | undefined)[] = [];
  give(what: unknown): void {
    this.pointerLockElement = what;
    this.dispatchEvent(new Event('pointerlockchange'));
  }
  exitPointerLock(): void {
    this.give(null);
  }
  /** What a hand does with the mouse. The canvas is what lies under it. */
  hand(type: string, what: object = {}, target: unknown = this.canvas): Event {
    const e = Object.assign(new Event(type, { cancelable: true }), what);
    Object.defineProperty(e, 'target', { value: target });
    (type === 'wheel' || type === 'contextmenu' ? this.canvas : this).dispatchEvent(e);
    return e;
  }
}
class FakeCanvas extends EventTarget {
  readonly ownerDocument: FakePage;
  constructor(page: FakePage) {
    super();
    this.ownerDocument = page;
  }
  async requestPointerLock(options?: object): Promise<void> {
    this.ownerDocument.asked.push(options);
    const answer = this.ownerDocument.answers.shift() ?? 'yes';
    if (answer !== 'yes') throw Object.assign(new Error('no'), { name: answer });
    this.ownerDocument.give(this);
  }
}

const game = () => {
  const page = new FakePage();
  const canvas = page.canvas as unknown as HTMLCanvasElement;
  const input = new InputMapper(
    { actions: { look: { mouse: true }, hit: { mouse: ['Left'] }, next: { mouse: ['WheelDown', 'Back'] } } },
    { gamepads: () => [] },
  );
  return { page, canvas, input };
};
const settled = () => new Promise((done) => setTimeout(done, 1));

test('the first click takes the mouse and does not hit; after that it turns the view and presses', async () => {
  const { page, canvas, input } = game();
  const heard: boolean[] = [];
  const stop = attachMouse(canvas, input, (taken) => heard.push(taken));
  page.hand('mousemove', { movementX: 100, movementY: 0 });
  assert.deepEqual(input.sample().look, [0, 0], 'the arrow goes over the picture and nothing turns');
  page.hand('mousedown', { button: 0 });
  await settled();
  assert.deepEqual([heard, hasMouse(canvas), input.sample().buttons], [[true], true, 0]);
  assert.deepEqual(page.asked, [{ unadjustedMovement: true }]);
  page.hand('mousemove', { movementX: 100, movementY: 0 });
  assert.ok(input.sample().look[0] > 100);
  page.hand('mousemove', { movementX: 4000, movementY: 3 });
  input.sample();
  assert.deepEqual(input.sample().look, [0, 0], 'a jump of a whole screen is not a hand');
  page.hand('mousedown', { button: 0 });
  assert.equal(input.sample().buttons, 1);
  page.hand('mouseup', { button: 0 });
  assert.equal(page.hand('mousedown', { button: 3 }).defaultPrevented, true, 'the button at the side does not leave the page');
  page.hand('mouseup', { button: 3 });
  assert.equal(input.sample().buttons, 2);
  // Escape: the browser takes the mouse back, whatever is held.
  page.hand('mousedown', { button: 0 });
  page.exitPointerLock();
  assert.deepEqual([heard, input.sample().buttons, input.sample().buttons], [[true, false], 1, 0]);
  stop();
  page.hand('mousedown', { button: 0 });
  await settled();
  assert.equal(page.asked.length, 1, 'after it was stopped a click asks for nothing');
});

test('the wheel presses once for each notch, also when it comes in small parts', async () => {
  const { page, canvas, input } = game();
  const stop = attachMouse(canvas, input);
  assert.equal(page.hand('wheel', { deltaY: 100, deltaMode: 0 }).defaultPrevented, false, 'the page can be scrolled as long as the mouse is not taken');
  await takeMouse(canvas);
  const pressed = (deltaY: number, deltaMode = 0): number => {
    page.hand('wheel', { deltaY, deltaMode });
    return input.sample().buttons;
  };
  assert.deepEqual([pressed(100), pressed(3, 1), pressed(-100)], [2, 2, 0]);
  assert.deepEqual([pressed(40), pressed(40), pressed(40)], [0, 0, 2]);
  assert.deepEqual([pressed(80), pressed(-80), pressed(40)], [0, 0, 0], 'there and back is no notch');
  stop();
  assert.equal(hasMouse(canvas), false, 'the page has its mouse again');
});

test('a browser that wants a moment after Escape is asked again, and one that cannot is not', async () => {
  const { page, canvas } = game();
  page.answers = ['SecurityError', 'yes'];
  assert.equal(await takeMouse(canvas), true);
  assert.equal(page.asked.length, 2);
  leaveMouse(canvas);
  page.answers = ['NotSupportedError', 'yes'];
  assert.equal(await takeMouse(canvas), true);
  assert.deepEqual(page.asked.slice(2), [{ unadjustedMovement: true }, undefined], 'without the exact movement, then');
  leaveMouse(canvas);
  page.answers = ['SecurityError'];
  assert.equal(await takeMouse(canvas, () => false), false, 'the game was stopped meanwhile');
  assert.equal(page.asked.length, 5);
});

test('where the mouse is never given away it plays the game for as long as it is over the picture', async () => {
  const { page, canvas, input } = game();
  Object.assign(canvas, { requestPointerLock: undefined });
  attachMouse(canvas, input);
  page.hand('mousedown', { button: 0 });
  await new Promise((done) => setTimeout(done, 1500));
  page.hand('mousemove', { movementX: 50, movementY: 0 });
  assert.ok(input.sample().look[0] > 50);
  page.hand('mousedown', { button: 0 });
  assert.equal(input.sample().buttons, 1);
  page.hand('mousemove', { movementX: 50, movementY: 0 }, page);
  input.sample();
  assert.deepEqual(input.sample().look, [0, 0], 'beside the picture it belongs to the page');
});
