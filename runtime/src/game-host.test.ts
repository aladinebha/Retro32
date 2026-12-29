import assert from 'node:assert/strict';
import { test } from 'node:test';
import { attachKeyboard, GameHost, type Shows } from './game-host.ts';
import { InputMapper, type StepInput } from './input.ts';
import type { SimulationPort } from './sim-port.ts';

// Browser globals the host's loop uses, replaced by a manual frame queue.
const frames: ((now: number) => void)[] = [];
const listeners = { addEventListener() {}, removeEventListener() {} };
Object.assign(globalThis, {
  requestAnimationFrame: (cb: (now: number) => void) => frames.push(cb),
  cancelAnimationFrame: () => {},
  document: listeners,
  window: listeners,
});

/** Runs the queued animation-frame callbacks at time `now` and lets their promises settle. */
async function runFrames(now: number): Promise<void> {
  for (const cb of frames.splice(0)) cb(now);
  for (let i = 0; i < 10; i++) await Promise.resolve();
}

function fakeCore() {
  const steps: StepInput[] = [];
  const core: SimulationPort = {
    stepHz: 60,
    maxStepsPerFrame: 5,
    advance(inputs, alpha) {
      steps.push(...inputs);
      return Promise.resolve({ tick: steps.length, packet: alpha === undefined ? undefined : new Uint8Array(8), stepMs: 0, packetMs: 0 });
    },
  };
  return { core, steps };
}

function fakeRenderer(render: () => Promise<unknown>) {
  return { render } as unknown as Shows;
}

const ok = () => Promise.resolve({ ok: true, stats: {} });

test('a frame runs the steps the clock allows, then renders once', async () => {
  const { core, steps } = fakeCore();
  let renders = 0;
  const host = new GameHost(
    core,
    fakeRenderer(() => {
      renders++;
      return ok();
    }),
    new InputMapper(undefined, { gamepads: () => [] }),
  );
  await host.frame(1000); // first frame only sets the time base
  const info = await host.frame(1000 + 50); // 3 steps of 16.7 ms
  assert.equal(info.steps, 3);
  assert.equal(steps.length, 3);
  assert.equal(renders, 2);
  host.setPaused(true);
  const paused = await host.frame(1100);
  assert.equal(paused.steps, 0);
  assert.equal(paused.stats, undefined, 'a paused frame with nothing new is not redrawn');
  host.stepOnce();
  assert.equal((await host.frame(1200)).steps, 1);
});

test('without a picture the game waits, and goes on with the step that comes next', async () => {
  const { core, steps } = fakeCore();
  const input = new InputMapper(undefined, { gamepads: () => [] });
  const paused: boolean[] = [];
  const errors: string[] = [];
  let lost = false;
  const host = new GameHost(
    core,
    fakeRenderer(() => (lost ? Promise.resolve({ ok: false, error: 'taken away', lost: true }) : ok())),
    input,
    {
      sound: { hear() {}, setPaused: (p) => paused.push(p) },
      onError: (e) => errors.push(e.message),
    },
  );
  host.start();
  await runFrames(0);
  await runFrames(17);
  assert.equal(steps.length, 1);
  // The frame in which it happens: the step is made, only the picture is missing.
  lost = true;
  await runFrames(34);
  assert.equal(steps.length, 2);
  host.hold(true);
  assert.equal(paused.at(-1), true, 'its sounds wait too');
  input.keyDown('Enter');
  input.keyUp('Enter');
  for (let t = 50; t < 5000; t += 50) await runFrames(t);
  assert.equal(steps.length, 2, 'nothing happens to a player who sees nothing');
  lost = false;
  host.hold(false);
  assert.equal(paused.at(-1), false);
  assert.equal(host.paused, false);
  await runFrames(5000);
  await runFrames(5017);
  assert.equal(steps.length, 3, 'the time without a picture is not made up for');
  assert.equal(steps[2]?.buttons, 0, 'nor is what was pressed in it');
  assert.deepEqual(errors, []);
  host.stop();
  frames.length = 0;
});

test('a rejected frame stops the loop and is reported once', async () => {
  const { core } = fakeCore();
  const errors: string[] = [];
  const host = new GameHost(
    core,
    fakeRenderer(() => Promise.resolve({ ok: false, error: 'bad packet' })),
    new InputMapper(undefined, { gamepads: () => [] }),
    {
      onError: (e) => errors.push(e.message),
    },
  );
  host.start();
  await runFrames(0);
  await runFrames(16);
  assert.deepEqual(errors, ['frame rejected: bad packet']);
  assert.equal(frames.length, 0, 'no further frames are scheduled');
});

test('stopping and restarting during a frame leaves one loop, and frames do not overlap', async () => {
  const { core } = fakeCore();
  let release: () => void = () => {};
  let inFlight = 0;
  let maxInFlight = 0;
  const host = new GameHost(
    core,
    fakeRenderer(async () => {
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise<void>((r) => {
        release = r;
      });
      inFlight--;
      return { ok: true, stats: {} };
    }),
    new InputMapper(undefined, { gamepads: () => [] }),
  );
  host.start();
  await runFrames(0); // frame of the first loop is now waiting on the renderer
  host.stop();
  host.start();
  await runFrames(16); // the second loop's first frame waits for the first one
  release();
  for (let i = 0; i < 10; i++) await Promise.resolve();
  release();
  for (let i = 0; i < 10; i++) await Promise.resolve();
  assert.equal(frames.length, 1, 'exactly one loop schedules the next frame');
  assert.equal(maxInFlight, 1);
  host.stop();
  frames.length = 0;
});

test('a picture that takes longer than the screen gives it is followed at once by one more, with all the time that has passed', async () => {
  const { core, steps } = fakeCore();
  const waiting: (() => void)[] = [];
  const host = new GameHost(
    core,
    fakeRenderer(() => new Promise((ok) => waiting.push(() => ok({ ok: true, stats: {} })))),
    new InputMapper(undefined, { gamepads: () => [] }),
  );
  const done = async (): Promise<void> => {
    waiting.shift()?.();
    for (let i = 0; i < 12; i++) await Promise.resolve();
  };
  host.start();
  await runFrames(1000);
  assert.equal(waiting.length, 1);
  await done();
  assert.equal(waiting.length, 0, 'one that is in time is followed by the next at the beat of the screen');
  await runFrames(1017);
  assert.equal(steps.length, 1);
  // Now the screen shows three pictures while one is made.
  await runFrames(1034);
  await runFrames(1050);
  await runFrames(1067);
  assert.equal(waiting.length, 1, 'only one picture is made at a time');
  assert.equal(steps.length, 1);
  await done();
  assert.equal(waiting.length, 1, 'the next one does not wait for the screen');
  assert.equal(steps.length, 4, 'and only one is made for all the time that has passed');
  await done();
  assert.equal(waiting.length, 0);
  await runFrames(1084);
  assert.equal(steps.length, 5);
  await done();
  host.stop();
  frames.length = 0;
});

test('presses made around a pause do not reach the game after it', async () => {
  const { core, steps } = fakeCore();
  const input = new InputMapper(undefined, { gamepads: () => [] });
  const host = new GameHost(core, fakeRenderer(ok), input);
  await host.frame(0);
  host.setPaused(true);
  input.keyDown('Enter'); // confirm, tapped while paused
  input.keyUp('Enter');
  host.setPaused(false);
  await host.frame(17);
  assert.equal(steps.length, 1);
  assert.equal(steps[0]!.buttons, 0);
});

test('the command key of a Mac lets go of the keys that are held, because their release is never reported', () => {
  const input = new InputMapper(undefined, { gamepads: () => [] });
  const page = new EventTarget();
  const key = (type: 'keydown' | 'keyup', code: string, more: { metaKey?: boolean; ctrlKey?: boolean } = {}) => {
    page.dispatchEvent(Object.assign(new Event(type, { cancelable: true }), { code, metaKey: false, ctrlKey: false, altKey: false, ...more }));
    return input.sample().move[0];
  };
  const detach = attachKeyboard(input, page as Window);
  assert.equal(key('keydown', 'ArrowRight'), 127);
  // Holding Ctrl by mistake stops nothing: every browser reports the release of the arrow.
  assert.equal(key('keydown', 'ControlLeft', { ctrlKey: true }), 127);
  assert.equal(key('keydown', 'MetaLeft', { metaKey: true }), 0);
  assert.equal(key('keyup', 'MetaLeft'), 0);
  assert.equal(key('keydown', 'ArrowRight'), 127, 'a key that is still down is reported again by its repeat');
  detach();
  assert.equal(key('keyup', 'ArrowRight'), 127, 'nothing is listened to any more');
});

test('Enter on a button of the page presses the button and not the game', () => {
  const input = new InputMapper(undefined, { gamepads: () => [] });
  const page = new EventTarget();
  const detach = attachKeyboard(input, page as Window);
  const press = (tagName: string, code: string): boolean => {
    const e = Object.assign(new Event('keydown', { cancelable: true }), { code, metaKey: false, ctrlKey: false, altKey: false });
    Object.defineProperty(e, 'target', { value: { tagName } });
    page.dispatchEvent(e);
    return e.defaultPrevented;
  };
  assert.deepEqual([press('BUTTON', 'Enter'), press('BUTTON', 'ArrowLeft'), press('CANVAS', 'Enter')], [false, true, true]);
  detach();
});

test('what is to be kept is passed on, also when the picture of that frame cannot be drawn', async () => {
  const { core } = fakeCore();
  const saving: SimulationPort = { ...core, advance: async (inputs, alpha) => ({ ...(await core.advance(inputs, alpha)), record: 'kept' }) };
  const kept: string[] = [];
  const broken = fakeRenderer(() => Promise.resolve({ ok: false, error: 'no graphics' }));
  const host = new GameHost(saving, broken, new InputMapper(undefined, { gamepads: () => [] }), { onRecord: (text) => kept.push(text) });
  await assert.rejects(host.frame(1000), /frame rejected: no graphics/);
  assert.deepEqual(kept, ['kept']);
});

test('a game that asks for slow motion gets its steps more slowly, with pictures between them, until it says otherwise', async () => {
  let pace: number | undefined;
  const alphas: (number | undefined)[] = [];
  let run = 0;
  const port: SimulationPort = {
    stepHz: 50,
    maxStepsPerFrame: 5,
    advance(inputs, alpha) {
      run += inputs.length;
      alphas.push(alpha);
      return Promise.resolve({ tick: run, packet: new Uint8Array(8), pace, stepMs: 0, packetMs: 0 });
    },
  };
  const host = new GameHost(port, fakeRenderer(ok), new InputMapper(undefined, { gamepads: () => [] }));
  let now = 1000;
  const frames = async (n: number): Promise<number> => {
    const before = run;
    for (let i = 0; i < n; i++) {
      now += 20;
      await host.frame(now);
    }
    return run - before;
  };
  await frames(1);
  assert.equal(await frames(10), 10);
  pace = 0.25;
  await frames(1);
  alphas.length = 0;
  assert.equal(await frames(8), 2);
  assert.deepEqual(alphas.slice(0, 4), [0.25, 0.5, 0.75, 0], 'four pictures for each step');
  // The speed that somebody has set in the page still counts.
  host.clock.timeScale = 2;
  assert.equal(await frames(8), 4);
  host.clock.timeScale = 1;
  pace = undefined;
  await frames(1);
  assert.equal(await frames(10), 10);
});
