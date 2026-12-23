import assert from 'node:assert/strict';
import { test } from 'node:test';
import { describeKeys, InputMapper, POINTER, pointerUse, resolveBindings, usesPointer } from './input.ts';
import { attachPointer, pictureSize, tapPicture } from './pointer.ts';
import type { InputSettings, ProjectFile } from './project.ts';

const tapped: InputSettings = { actions: { move: {}, jump: { keys: ['Space'], pointer: true }, pause: { keys: ['KeyP'] } } };
const mapper = (settings: InputSettings = { pointer: true }): InputMapper => new InputMapper(settings, { gamepads: () => [] });
const { gone, there, pressed } = POINTER;

test('a game uses the pointer when its settings or one of its button actions say so', () => {
  assert.equal(usesPointer(undefined), false);
  assert.equal(usesPointer({ actions: { jump: { keys: ['Space'] } } }), false);
  assert.equal(usesPointer({ pointer: true }), true);
  assert.equal(usesPointer(tapped), true);
  // The default actions stay when only the pointer is asked for.
  assert.deepEqual(
    resolveBindings({ pointer: true }).buttons.map((b) => b.name),
    ['jump', 'attack', 'interact', 'confirm', 'cancel', 'pause'],
  );
  assert.equal(describeKeys(resolveBindings(tapped)), 'jump: Space/tap | pause: P');
  assert.match(describeKeys(resolveBindings({ pointer: true, actions: { jump: { keys: ['Space'] } } })), /^jump: Space \| mouse or touch$/);
});

test('the dialogues of any game are tapped, while the rest of it is played as before', () => {
  const player = { components: { DialoguePlayer: {} } };
  assert.equal(pointerUse({}), false);
  assert.equal(pointerUse({ scenes: [{ entities: [{ components: { Text2D: {} } }, {}] }, {}], prefabs: [{}] }), false);
  assert.equal(pointerUse({ scenes: [{}, { entities: [player] }] }), 'dialogue');
  assert.equal(pointerUse({ prefabs: [player] }), 'dialogue');
  assert.equal(pointerUse({ settings: { input: { pointer: true } }, scenes: [{ entities: [player] }] }), 'game');
  const m = new InputMapper({ actions: { jump: { keys: ['Space'] } } }, { gamepads: () => [], pointer: 'dialogue' });
  m.setPointer(5, 6, pressed);
  assert.deepEqual(m.sample(), { buttons: 0, move: [0, 0], look: [0, 0], pointer: [5, 6, pressed] });
  assert.equal(describeKeys(m.bindings), 'jump: Space | tap: go on in a dialogue');
});

test('a tap on something that lies over the picture reaches the game at its place', () => {
  const canvas = new FakeCanvas();
  const m = mapper();
  const [clientX, clientY] = at(33, 44);
  tapPicture(canvas as unknown as HTMLCanvasElement, m, { size: [320, 224], picture: () => ({ x: 40, y: 30, width: 560, height: 420 }) }, { clientX, clientY });
  assert.deepEqual(
    [m.sample().pointer, m.sample().pointer],
    [
      [33, 44, pressed],
      [33, 44, gone],
    ],
  );
});

test('a game that does not use the pointer gets none', () => {
  const m = mapper({ actions: { jump: { keys: ['Space'] } } });
  m.setPointer(5, 6, pressed);
  assert.equal(m.sample().pointer, undefined);
});

test('a tap that is over before the next step still reaches it, at the place where it was', () => {
  const m = mapper();
  assert.deepEqual(m.sample().pointer, [0, 0, gone]);
  m.setPointer(40, 50, there);
  assert.deepEqual(m.sample().pointer, [40, 50, there]);
  m.setPointer(41, 50, pressed);
  m.setPointer(41, 50, gone);
  m.setPointer(90, 90, there);
  assert.deepEqual(m.sample().pointer, [41, 50, pressed]);
  assert.deepEqual(m.sample().pointer, [41, 50, gone]);
  assert.deepEqual(m.sample().pointer, [90, 90, there]);
  assert.deepEqual(m.sample().pointer, [90, 90, there]);
});

test('a press that follows a release at once is a second press', () => {
  const m = mapper();
  m.setPointer(10, 10, pressed);
  assert.deepEqual(m.sample().pointer, [10, 10, pressed]);
  m.setPointer(10, 10, gone);
  m.setPointer(20, 10, pressed);
  assert.deepEqual(m.sample().pointer, [10, 10, gone], 'the game sees the release first');
  m.setPointer(22, 12, pressed);
  assert.deepEqual(m.sample().pointer, [20, 10, pressed]);
  assert.deepEqual(m.sample().pointer, [22, 12, pressed], 'and then where it moved');
});

test('a burst of taps does not pile up', () => {
  const m = mapper();
  for (let i = 0; i < 50; i++) {
    m.setPointer(i, 0, pressed);
    m.setPointer(i, 0, gone);
  }
  const seen = Array.from({ length: 12 }, () => m.sample().pointer);
  assert.deepEqual(seen.slice(0, 2), [
    [46, 0, pressed],
    [46, 0, gone],
  ]);
  assert.deepEqual(seen.slice(8), new Array(4).fill([49, 0, gone]));
});

test('pausing forgets taps, and losing the page lets go', () => {
  const m = mapper(tapped);
  const actions: string[] = [];
  m.onPress = (a) => actions.push(a);
  m.setPointer(5, 5, pressed);
  assert.deepEqual(actions, ['jump'], 'the host hears of the action that is bound to it');
  m.setPointer(5, 5, gone);
  m.clearLatched();
  assert.deepEqual(m.sample().pointer, [5, 5, gone]);
  m.setPointer(7, 7, pressed);
  m.releaseAll();
  assert.deepEqual(m.sample().pointer, [7, 7, gone]);
});

/** As much of a canvas as the attachment touches: 640 by 480 pixels, shown at (100, 50) in half the size. */
class FakeCanvas extends EventTarget {
  width = 640;
  height = 480;
  style = { touchAction: 'pan-x' };
  captured: number[] = [];
  focused = 0;
  getBoundingClientRect() {
    return { left: 100, top: 50, width: 320, height: 240 };
  }
  setPointerCapture(id: number): void {
    if (id === 99) throw new Error('no such pointer');
    this.captured.push(id);
  }
  focus(): void {
    this.focused++;
  }
  send(type: string, x: number, y: number, more: Record<string, unknown> = {}): Event {
    const e = new Event(type, { cancelable: true });
    this.dispatchEvent(Object.assign(e, { clientX: x, clientY: y, pointerId: 1, pointerType: 'mouse', button: 0, buttons: 0, ...more }));
    return e;
  }
}

function attached() {
  const canvas = new FakeCanvas();
  const page = new EventTarget();
  (globalThis as { window?: unknown }).window = page;
  const m = mapper();
  // The picture has 320 by 224 pixels and stands in the middle of the canvas: 560 by 420 of its pixels, with bars around it.
  const picture = { x: 40, y: 30, width: 560, height: 420 };
  const detach = attachPointer(canvas as unknown as HTMLCanvasElement, m, { size: [320, 224], picture: () => picture });
  return { canvas, page, m, detach };
}

/** The place on the page of a pixel of the picture (its middle). */
const at = (x: number, y: number): [number, number] => [100 + (40 + ((x + 0.5) * 560) / 320) / 2, 50 + (30 + ((y + 0.5) * 420) / 224) / 2];

test('a mouse is there while it is on the picture, and its main button presses', () => {
  const { canvas, m } = attached();
  canvas.send('pointermove', ...at(0, 0), { button: -1 });
  assert.deepEqual(m.sample().pointer, [0, 0, there]);
  canvas.send('pointermove', ...at(319, 223), { button: -1 });
  assert.deepEqual(m.sample().pointer, [319, 223, there]);
  canvas.send('pointermove', 101, 51, { button: -1 });
  assert.deepEqual(m.sample().pointer, [0, 0, gone], 'on the bars it is not on the picture');
  canvas.send('pointerdown', ...at(100, 60), { button: 2, buttons: 2 });
  assert.equal(m.sample().pointer?.[2], gone, 'the right button does not press');
  canvas.send('pointerdown', ...at(100, 60), { buttons: 1 });
  assert.deepEqual(m.sample().pointer, [100, 60, pressed]);
  assert.deepEqual([canvas.captured, canvas.focused], [[1], 1]);
  canvas.send('pointermove', ...at(110, 60), { button: -1, buttons: 1 });
  assert.deepEqual(m.sample().pointer, [110, 60, pressed]);
  canvas.send('pointermove', 900, 90, { button: -1, buttons: 1 });
  assert.equal(m.sample().pointer?.[0], 319, 'outside, the nearest pixel');
  canvas.send('pointerup', ...at(120, 60));
  assert.deepEqual(m.sample().pointer, [120, 60, there], 'a mouse stays');
  canvas.send('pointerleave', 90, 40);
  assert.deepEqual(m.sample().pointer, [120, 60, gone]);
});

test('the main button counts too when another one is held already', () => {
  const { canvas, m } = attached();
  canvas.send('pointerdown', ...at(5, 5), { button: 2, buttons: 2 });
  canvas.send('pointermove', ...at(5, 5), { button: 0, buttons: 3 });
  assert.deepEqual(m.sample().pointer, [5, 5, pressed]);
  canvas.send('pointermove', ...at(6, 5), { button: 0, buttons: 2 });
  assert.deepEqual(m.sample().pointer, [6, 5, there]);
});

test('a finger is there only while it touches, and one beside the picture counts at the edge', () => {
  const { canvas, m } = attached();
  const finger = (id: number) => ({ pointerId: id, pointerType: 'touch', buttons: 1 });
  canvas.send('pointerdown', 105, 170, finger(2));
  assert.deepEqual(m.sample().pointer?.[2], pressed);
  assert.equal(m.sample().pointer?.[0], 0);
  canvas.send('pointerup', 105, 170, finger(2));
  assert.equal(m.sample().pointer?.[2], gone);
  // A second finger takes over, and the game sees two presses.
  canvas.send('pointerdown', ...at(10, 10), finger(3));
  assert.deepEqual(m.sample().pointer, [10, 10, pressed]);
  canvas.send('pointerdown', ...at(200, 10), finger(99));
  canvas.send('pointermove', ...at(11, 11), { ...finger(3), button: -1 });
  canvas.send('pointerup', ...at(11, 11), finger(3));
  assert.deepEqual(m.sample().pointer, [10, 10, gone]);
  assert.deepEqual(m.sample().pointer, [200, 10, pressed], 'the first finger no longer matters');
  canvas.send('pointercancel', ...at(200, 10), finger(99));
  assert.equal(m.sample().pointer?.[2], gone);
  // A long touch does not open a menu; the right button of a mouse still does.
  assert.equal(canvas.send('contextmenu', 0, 0, finger(3)).defaultPrevented, true);
  assert.equal(canvas.send('contextmenu', 0, 0).defaultPrevented, false);
});

test('after the page lost the focus a press begins anew, and detaching leaves nothing behind', () => {
  const { canvas, page, m, detach } = attached();
  canvas.send('pointerdown', ...at(5, 5), { buttons: 1 });
  m.sample();
  page.dispatchEvent(new Event('blur'));
  m.releaseAll();
  canvas.send('pointermove', ...at(6, 6), { button: -1, buttons: 1 });
  assert.deepEqual(m.sample().pointer, [6, 6, there], 'a button that is still down does not press again');
  assert.equal(canvas.style.touchAction, 'none');
  canvas.send('pointerdown', ...at(5, 5), { buttons: 1 });
  detach();
  assert.equal(canvas.style.touchAction, 'pan-x');
  m.sample();
  assert.deepEqual(m.sample().pointer, [5, 5, gone]);
  canvas.send('pointerdown', ...at(9, 9), { buttons: 1 });
  assert.deepEqual(m.sample().pointer, [5, 5, gone]);
});

test('the picture is as large as the settings say, or as large as the core takes it to be', () => {
  const project = (render2d?: object) =>
    ({ settings: { simulation: { fixedStepHz: 60, seed: 1 }, ...(render2d ? { render2d } : {}) } }) as unknown as ProjectFile;
  assert.deepEqual(pictureSize(project({ virtualWidth: 256, virtualHeight: 192 })), [256, 192]);
  assert.deepEqual(pictureSize(project()), [320, 240]);
});
