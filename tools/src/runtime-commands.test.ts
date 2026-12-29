/**
 * The runtime, replay and test commands against the real host: a real project
 * folder, the real script compiler and the real game core. Most tests use the
 * trusted runner (fast, in this process); the ones that matter for what the
 * sandbox promises use headless Chrome.
 */
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { CommandError, type JsonObject, makeSession, type Session } from '@retro32/commands';
import { createHost, type Host } from './headless/host.ts';
import { miniProject, scripted } from './script-test-kit.ts';

const root = new URL('../../', import.meta.url).pathname;

const full = makeSession('full', ['read', 'edit', 'run'], { allowTrusted: true });

interface Rig extends Host {
  dir: string;
  prompts: string[];
  call(method: string, params?: unknown, session?: Session): Promise<JsonObject>;
  fail(method: string, params?: unknown, session?: Session): Promise<CommandError>;
}

/** A host whose project folder is a copy of an example project. */
function rig(t: { after(fn: () => void | Promise<void>): void }, o: { example?: string; allowTrusted?: boolean } = {}): Rig {
  const dir = mkdtempSync(join(tmpdir(), 'r32-rt-'));
  if (o.example !== 'none') {
    // the example's own tests and replays are left behind: these tests write their own
    const from = `${root}examples/${o.example ?? 'coin-run'}`;
    cpSync(from, dir, { recursive: true, filter: (path) => !/^\/(tests|replays)(\/|$)/.test(path.slice(from.length)) });
  }
  const prompts: string[] = [];
  const host = createHost({
    folder: dir,
    validateResults: true,
    allowTrusted: o.allowTrusted ?? true,
    onConfirmation: (p) => prompts.push(p.summary),
    rate: { perSecond: 100000, burst: 100000 },
  });
  t.after(async () => {
    await host.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const call = (method: string, params: unknown = {}, session: Session = full) => host.dispatcher.execute(method, params, session);
  const fail = async (method: string, params: unknown = {}, session: Session = full): Promise<CommandError> => {
    try {
      await call(method, params, session);
    } catch (e) {
      assert.ok(e instanceof CommandError, `a CommandError was expected, got ${String(e)}`);
      return e;
    }
    assert.fail(`${method} should have failed`);
  };
  return { ...host, dir, prompts, call, fail };
}

const hero = (extra: JsonObject = {}): JsonObject => ({ entity: { name: 'Player' }, component: 'Transform2D', path: '/position/0', ...extra });

test('a game is started, stepped and read through commands (trusted runner)', async (t) => {
  const r = rig(t);
  await r.call('project.open');
  assert.deepEqual(await r.call('runtime.status'), { running: false, snapshots: [], revision: 1 });
  await r.fail('runtime.step', { ticks: 1 }).then((e) => assert.match(e.message, /no game is running: start one with runtime.run/));

  const started = await r.call('runtime.run', { runner: 'trusted' });
  assert.equal(started.runner, 'trusted');
  assert.equal(started.tick, 0);
  assert.equal(started.scene, 'level-1');
  assert.deepEqual(started.buttons, ['jump', 'confirm', 'pause']);
  assert.match(String(started.hash), /^[0-9a-f]{16}$/);

  const step = await r.call('runtime.step', { ticks: 83, move: [127, 0] });
  assert.equal(step.tick, 83);
  assert.equal(step.stoppedBecause, 'ticks');
  assert.equal(step.complete, true);
  assert.equal((step.status as JsonObject).collected, 1);

  const asserted = await r.call('runtime.assert', {
    conditions: [{ var: 'collected', equals: 1 }, hero({ gt: 100 }), { tick: 83 }, { var: 'collected', gte: 5, message: 'five coins' }],
  });
  assert.equal(asserted.passed, false);
  const results = asserted.results as { passed: boolean; message: string }[];
  assert.deepEqual(
    results.map((x) => x.passed),
    [true, true, true, false],
  );
  assert.match(results[3]?.message ?? '', /^five coins: variable "collected" is at least 5, but it is 1$/);

  const state = await r.call('runtime.state', { name: 'Player', fields: ['Transform2D'] });
  assert.equal(state.total, 1);
  const player = (state.entities as { components: { Transform2D: { position: number[] } } }[])[0];
  assert.ok((player?.components.Transform2D.position[0] ?? 0) > 100);
  assert.equal(state.tick, 83);
  assert.equal(state.scene, 'level-1');
  const head = await r.call('runtime.state', { entities: false, vars: false });
  assert.equal(head.scene, 'level-1', 'the scene is named even when no entities are asked for');
  assert.equal('entities' in head, false);

  await r.call('runtime.snapshot', { name: 'at83' });
  await r.call('runtime.step', { ticks: 60, move: [127, 0] });
  const diff = await r.call('runtime.diff', { from: 'at83' });
  assert.equal(diff.identical, false);
  assert.ok((diff.vars as { name: string }[]).some((v) => v.name === 'player'));
  assert.ok((diff.changed as { name: string }[]).some((c) => c.name === 'Player'));
  assert.equal((await r.call('runtime.diff', { from: 'at83', to: 'at83' })).identical, true);
  assert.match((await r.fail('runtime.diff', { from: 'nope' })).message, /there is no snapshot "nope"; the snapshots are: at83/);

  const status = await r.call('runtime.status');
  assert.equal(status.tick, 143);
  assert.equal(status.stale, false);
  assert.deepEqual(status.recorded, { inputRuns: 1, hashes: 2 });
  assert.deepEqual(await r.call('runtime.logs'), { lines: [], total: 0, dropped: 0, revision: 1 });
  assert.equal((await r.fail('runtime.screenshot')).code, 'NOT_SUPPORTED');
  assert.deepEqual(await r.call('runtime.stop'), { stopped: true, tick: 143, revision: 1 });
  assert.deepEqual(await r.call('runtime.stop'), { stopped: false, revision: 1 });
});

test('a game is played in one of its languages, and only one in its own can become a replay', async (t) => {
  const r = rig(t);
  await r.call('project.open');
  await r.call('text.set', { name: 'found', text: 'You found {n}!' });
  await r.call('variable.set', { id: 'said', start: '' });
  const source = `import { Behavior, texts, vars } from 'retro32';\nexport default class S extends Behavior {\n  onStart() {\n    vars.set('said', texts.get('found', { n: 3 }));\n  }\n}\n`;
  await r.call('script.write', { path: 'scripts/sign.ts', asset: 'sign', source });
  await r.call('entity.create', { scene: 'level-1', name: 'Sign', components: { Transform2D: {}, Script: { script: 'sign' } } });
  await r.call('language.add', { id: 'fr' });
  await r.call('language.translate', { id: 'fr', lines: { '@text/found': '{n} pièces !' } });
  const said = async (): Promise<unknown> => ((await r.call('runtime.state', { entities: false })).vars as JsonObject).said;

  await r.call('runtime.run', { runner: 'trusted', language: 'fr' });
  assert.equal((await r.call('runtime.status')).language, 'fr');
  await r.call('runtime.step', { ticks: 10 });
  assert.equal(await said(), '3 pièces !');
  assert.match((await r.fail('replay.save', { name: 'walk' })).message, /in the language "fr"/);

  await r.call('runtime.stop');
  await r.call('runtime.run', { runner: 'trusted' });
  assert.equal('language' in (await r.call('runtime.status')), false);
  await r.call('runtime.step', { ticks: 10 });
  assert.equal(await said(), 'You found 3!');
  assert.equal((await r.fail('runtime.run', { runner: 'trusted', language: 'de' })).code, 'NOT_FOUND');
});

test('the same inputs give the same game on every start, and the seed can be changed', async (t) => {
  const r = rig(t);
  await r.call('project.open');
  const run = async (seed?: number): Promise<string> => {
    await r.call('runtime.run', { runner: 'trusted', ...(seed !== undefined ? { seed } : {}) });
    const s = await r.call('runtime.step', {
      sequence: [
        { ticks: 83, move: [127, 0] },
        { ticks: 25, move: [127, 0], buttons: ['jump'] },
      ],
    });
    return String(s.hash);
  };
  const a = await run();
  assert.equal(await run(), a);
  assert.equal(await run(20261219), a, 'the project seed given explicitly is the same game');
  const status = await r.call('runtime.status');
  assert.equal(status.seed, 20261219);
});

test('what runtime.step takes is checked', async (t) => {
  const r = rig(t);
  await r.call('project.open');
  await r.call('runtime.run', { runner: 'trusted' });
  const bad = async (params: JsonObject, code: string, pattern: RegExp): Promise<void> => {
    const e = await r.fail('runtime.step', params);
    assert.equal(e.code, code, e.message);
    assert.match(e.message, pattern);
  };
  await bad({}, 'INVALID_PARAMS', /give "ticks" \(how many ticks to run\) or a "sequence"/);
  await bad({ ticks: 5, sequence: [{ ticks: 1 }] }, 'INVALID_PARAMS', /not both/);
  await bad({ move: [1, 0] }, 'INVALID_PARAMS', /need "ticks"/);
  await bad({ ticks: 5, buttons: ['fly'] }, 'INVALID_PARAMS', /"fly" is not a button action of this project; the actions are: jump, confirm, pause/);
  await bad({ ticks: 5, move: [200, 0] }, 'INVALID_PARAMS', /move/);
  await bad({ ticks: 0 }, 'INVALID_PARAMS', /ticks/);
  await bad({ ticks: 5, every: 3 }, 'INVALID_PARAMS', /"every" goes with "until"/);
  await bad({ ticks: 5, until: [{ var: 'collected' }] }, 'INVALID_PARAMS', /until\[0\]: add a comparison/);
  await bad({ ticks: 5, until: [{ var: 'x', equals: 1 }], nope: 1 }, 'INVALID_PARAMS', /nope/);
  assert.equal((await r.call('runtime.status')).tick, 0, 'nothing ran for any of them');
});

test('until stops the call when the game reaches the state, and says when it did not', async (t) => {
  const r = rig(t);
  await r.call('project.open');
  await r.call('runtime.run', { runner: 'trusted' });
  const hit = await r.call('runtime.step', { ticks: 600, move: [127, 0], until: [{ var: 'collected', gte: 1 }], every: 1 });
  assert.equal(hit.stoppedBecause, 'condition');
  assert.equal(hit.tick, 49, 'the first coin is touched at tick 49 when running right');
  const miss = await r.call('runtime.step', { ticks: 20, until: [{ var: 'collected', gte: 8 }] });
  assert.equal(miss.stoppedBecause, 'ticks');
  assert.equal(miss.complete, true);
  assert.equal(((miss.until as { passed: boolean }[])[0] as { passed: boolean }).passed, false);
});

test('a replay recorded from a run plays again to the same hashes, and notices when the game changed', async (t) => {
  const r = rig(t);
  await r.call('project.open');
  await r.fail('replay.save', { name: 'one' }).then((e) => assert.match(e.message, /no game is running/));
  await r.call('runtime.run', { runner: 'trusted' });
  await r.fail('replay.save', { name: 'one' }).then((e) => assert.match(e.message, /has not run yet/));
  await r.call('runtime.step', {
    sequence: [
      { ticks: 83, move: [127, 0] },
      { ticks: 25, move: [127, 0], buttons: ['jump'] },
      { ticks: 100, move: [127, 0] },
    ],
  });
  const revisionBefore = (await r.call('runtime.status')).revision as number;
  const saved = await r.call('replay.save', { name: 'one', description: 'runs right' });
  assert.deepEqual(
    { path: saved.path, steps: saved.steps, inputRuns: saved.inputRuns, hashes: saved.hashes, replaced: saved.replaced },
    { path: 'replays/one.json', steps: 208, inputRuns: 3, hashes: 4, replaced: false },
  );
  assert.equal(saved.revision, revisionBefore + 1);
  assert.equal((await r.call('runtime.status')).stale, false, 'saving a replay does not make the game stale: the project did not change');

  const file = (await r.call('replay.get', { name: 'one' })).replay as JsonObject;
  assert.deepEqual(file.simulation, { fixedStepHz: 60, seed: 20261219 });
  assert.deepEqual(file.inputs, [
    { steps: 83, move: [127, 0] },
    { steps: 25, move: [127, 0], buttons: ['jump'] },
    { steps: 100, move: [127, 0] },
  ]);
  assert.deepEqual(
    (file.hashes as { step: number }[]).map((h) => h.step),
    [60, 120, 180, 208],
  );
  assert.equal(file.description, 'runs right');
  const list = (await r.call('replay.list')).replays as JsonObject[];
  assert.deepEqual(list, [{ name: 'one', path: 'replays/one.json', valid: true, steps: 208, hashes: 4, seed: 20261219, description: 'runs right' }]);

  const played = await r.call('replay.play', { name: 'one', runner: 'trusted' });
  assert.deepEqual(
    { passed: played.passed, tick: played.tick, checked: played.checked, mismatches: played.mismatches, complete: played.complete },
    { passed: true, tick: 208, checked: 4, mismatches: [], complete: true },
  );
  assert.equal((await r.call('runtime.status')).tick, 208, 'the game stays running after a replay');

  // The game changes: the hero is slower. The replay must say where it parted.
  await r.call('component.set', { scene: 'level-1', entity: 2, name: 'CharacterController2D', value: { speed: 40 } });
  assert.equal((await r.call('runtime.status')).stale, true, 'the game that is running is not the project any more');
  await r.fail('replay.save', { name: 'two' }).then((e) => assert.match(e.message, /changed since the game was started/));
  const broken = await r.call('replay.play', { name: 'one', runner: 'trusted' });
  assert.equal(broken.passed, false);
  assert.equal(broken.complete, true);
  const mismatches = broken.mismatches as { step: number; expected: string; actual: string }[];
  assert.ok(mismatches.length > 0);
  assert.equal(mismatches[0]?.step, 60, 'the first hash already differs');
  assert.match(mismatches[0]?.actual ?? '', /^[0-9a-f]{16}$/);

  // undo restores the game, and the replay passes again
  await r.call('history.undo');
  assert.equal((await r.call('replay.play', { name: 'one', runner: 'trusted' })).passed, true);

  assert.equal((await r.call('replay.delete', { name: 'one' })).path, 'replays/one.json');
  assert.equal((await r.fail('replay.get', { name: 'one' })).code, 'NOT_FOUND');
  await r.call('history.undo');
  assert.equal(((await r.call('replay.list')).replays as unknown[]).length, 1);
});

/** A yard and a cave. Every jump is a coin; the third one leads into the cave, where the hero saves when they come in and with every coin. */
function twoScenes(dir: string): void {
  const at = (x: number, y: number) => ({ Transform2D: { position: [x, y] } });
  const heroAt = (x: number, y: number) => scripted(1, 'Hero', 'hero', { ...at(x, y), Tags: ['player'] });
  mkdirSync(join(dir, 'scripts'), { recursive: true });
  writeFileSync(
    join(dir, 'scripts/hero.ts'),
    `import { Behavior, input, saves, vars, world } from 'retro32';
export default class Hero extends Behavior {
  onStart(): void {
    if (world.entered !== '') saves.save();
  }
  onUpdate(): void {
    if (!input.pressed('jump')) return;
    const coins = (vars.get('coins') as number) + 1;
    vars.set('coins', coins);
    vars.set('best', Math.max(coins, vars.get('best') as number));
    if (coins === 3) world.loadScene('cave', 'Way in');
    else if (world.scene === 'cave') saves.save();
  }
}
`,
  );
  const text = miniProject({
    scripts: ['hero'],
    variables: [
      { id: 'coins', type: 'int', start: 0 },
      { id: 'best', type: 'int', start: 0, keep: 'always' },
    ],
    scenes: [
      { id: 'yard', name: 'Yard', entities: [heroAt(10, 20)] },
      { id: 'cave', name: 'Cave', entities: [heroAt(5, 5), { id: 2, name: 'Way in', components: at(300, 80) }] },
    ],
  });
  writeFileSync(join(dir, 'project.json'), text);
}
const JUMP = [{ ticks: 2, buttons: ['jump'] }, { ticks: 3 }];

test('a game goes on where the last one was saved, and a replay and a test begin there', async (t) => {
  const r = rig(t, { example: 'none' });
  twoScenes(r.dir);
  await r.call('project.open');
  assert.equal((await r.fail('runtime.run', { runner: 'trusted', goOn: true })).code, 'INVALID_STATE', 'nothing was saved yet');
  await r.call('runtime.run', { runner: 'trusted' });
  const { revision: _none, ...nothing } = await r.call('runtime.saved');
  assert.deepEqual(nothing, {});
  const first = await r.call('runtime.step', { sequence: [...JUMP, ...JUMP] });
  assert.equal(first.saved, undefined);
  assert.equal((await r.call('runtime.saved')).place, undefined, 'the best score is kept, and nothing is saved');
  const saved = await r.call('runtime.step', { sequence: JUMP });
  assert.deepEqual(saved.saved, { scene: 'cave', point: 'Way in', steps: 12 });
  await r.call('runtime.stop');
  const { place, record } = await r.call('runtime.saved');
  assert.deepEqual(place, saved.saved, 'it outlives the game');
  const { checksum, ...rest } = record as JsonObject;
  assert.match(String(checksum), /^[0-9a-f]{16}$/);
  assert.deepEqual(rest, {
    format: 1,
    game: 'mini',
    kept: { best: 3 },
    saved: { scene: 'cave', point: 'Way in', variables: { coins: 3 }, steps: 12 },
  });

  const went = await r.call('runtime.run', { runner: 'trusted', goOn: true });
  assert.deepEqual([went.tick, went.scene, went.from, went.warnings], [0, 'cave', place, []]);
  const { entities, vars } = await r.call('runtime.state', { name: 'Hero', fields: ['Transform2D'] });
  assert.deepEqual((entities as { components: { Transform2D: { position: number[] } } }[])[0]?.components.Transform2D.position, [300, 80]);
  assert.deepEqual(vars, { best: 3, coins: 3 });
  await r.call('runtime.step', { sequence: [...JUMP, ...JUMP, { ticks: 60 }] });
  await r.call('replay.save', { name: 'from-the-cave' });
  const file = (await r.call('replay.get', { name: 'from-the-cave' })).replay as JsonObject;
  assert.deepEqual(file.save, record);
  assert.deepEqual(((await r.call('runtime.saved')).record as { saved: JsonObject }).saved.variables, { coins: 5 }, 'it has saved again since');
  for (const runner of ['trusted', 'sandbox'] as const) {
    const played = await r.call('replay.play', { name: 'from-the-cave', runner });
    assert.deepEqual([played.passed, played.tick, played.checked], [true, 70, 2], `${runner}: ${JSON.stringify(played)}`);
  }
  // Both ways to begin there, in the sandbox.
  const again = await r.call('runtime.run', { save: record });
  assert.deepEqual([again.runner, again.scene, again.from], ['sandbox', 'cave', place]);
  assert.deepEqual((await r.call('runtime.step', { sequence: JUMP })).saved, { scene: 'cave', point: 'Way in', steps: 13 });
  assert.deepEqual((await r.call('runtime.run', { goOn: true })).from, { scene: 'cave', point: 'Way in', steps: 13 });

  const inCave = { steps: [{ assert: [{ var: 'coins', equals: 3 }] }, { sequence: JUMP, assert: [{ var: 'coins', equals: 4 }] }] };
  await r.call('test.write', { name: 'in-the-cave', test: { ...inCave, save: record } });
  await r.call('test.write', { name: 'from-elsewhere', test: { ...inCave, save: { ...rest, game: 'another' } } });
  await r.call('test.write', {
    name: 'only-the-best-score',
    test: {
      save: { format: 1, game: 'mini', kept: { best: 7 } },
      steps: [
        {
          assert: [
            { var: 'best', equals: 7 },
            { status: 'scene', equals: 'yard' },
          ],
        },
      ],
    },
  });
  const ran = await r.call('test.run', { runner: 'trusted' });
  const byName = Object.fromEntries((ran.tests as JsonObject[]).map((x) => [x.name, x]));
  assert.deepEqual([byName['in-the-cave']?.passed, byName['only-the-best-score']?.passed, byName['from-elsewhere']?.passed], [true, true, false]);
  const { kind, message } = byName['from-elsewhere']?.failure as { kind: string; message: string };
  assert.equal(kind, 'start');
  assert.match(message, /the game cannot begin from this save: this saved game belongs to another game \("another"\)/);
  await r.call('script.write', {
    path: 'scripts/hero.ts',
    source: "import { Behavior } from 'retro32';\nexport default class Hero extends Behavior { onStart(): void { throw new Error('no start'); } }\n",
  });
  const stuck = ((await r.call('test.run', { name: 'in-the-cave', runner: 'trusted' })).tests as JsonObject[])[0]?.failure as JsonObject;
  assert.deepEqual([stuck.kind, (stuck.failure as JsonObject).kind, (stuck.failure as JsonObject).file], ['start', 'script', 'scripts/hero.ts']);
  await r.call('history.undo');

  assert.equal((await r.fail('runtime.run', { runner: 'trusted', goOn: true, save: record })).code, 'INVALID_PARAMS');
  const damaged = await r.fail('runtime.run', { runner: 'trusted', save: { ...(record as JsonObject), kept: { best: 1000 } } });
  assert.deepEqual([damaged.code, damaged.data], ['VALIDATION_FAILED', { problem: 'damaged' }]);
  const older = await r.call('runtime.run', {
    runner: 'trusted',
    save: { ...rest, saved: { ...(rest.saved as JsonObject), variables: { coins: 3, keys: 2 } } },
  });
  assert.equal((older.warnings as string[]).length, 1);
  assert.match(String((older.warnings as string[])[0]), /^in the save: .*keys/);
});

test('replays and tests are files of the project and are saved with it', async (t) => {
  const r = rig(t);
  await r.call('project.open');
  await r.call('runtime.run', { runner: 'trusted' });
  await r.call('runtime.step', { ticks: 90, move: [127, 0] });
  await r.call('replay.save', { name: 'walk' });
  await r.call('test.write', { name: 'coin', test: { steps: [{ ticks: 90, move: [127, 0], assert: [{ var: 'collected', equals: 1 }] }] } });
  await r.call('project.save');
  assert.deepEqual(readdirSync(join(r.dir, 'replays')), ['walk.json']);
  assert.deepEqual(readdirSync(join(r.dir, 'tests')), ['coin.test.json']);
  const text = readFileSync(join(r.dir, 'replays/walk.json'), 'utf8');
  assert.ok(text.endsWith('\n'));
  assert.deepEqual(Object.keys(JSON.parse(text) as JsonObject), ['simulation', 'inputs', 'hashes']);
  // a new host on the same folder reads them and passes both
  const again = createHost({ folder: r.dir, validateResults: true, allowTrusted: true });
  try {
    await again.dispatcher.execute('project.open', {}, full);
    assert.equal(((await again.dispatcher.execute('replay.list', {}, full)).replays as unknown[]).length, 1);
    const ran = await again.dispatcher.execute('test.run', { runner: 'trusted' }, full);
    assert.equal(ran.passed, true, JSON.stringify(ran));
    assert.equal((await again.dispatcher.execute('replay.play', { name: 'walk', runner: 'trusted' }, full)).passed, true);
  } finally {
    await again.close();
  }
});

test('a test with no conditions says so when it is written and when it is run, because it passes whatever the game does', async (t) => {
  const r = rig(t);
  await r.call('project.open');
  const empty = await r.call('test.write', { name: 'idle', test: { steps: [{ name: 'wait', ticks: 30 }] } });
  assert.equal(empty.checks, 0);
  assert.match(
    String(empty.warning),
    /^the test was written, but it has no conditions to check \(no "assert" and no "until" in any step\), so it passes whatever the game does: add an assert$/,
  );
  await r.call('test.write', { name: 'real', test: { steps: [{ ticks: 30, assert: [{ tick: 30 }] }] } });
  const ran = await r.call('test.run', { runner: 'trusted' });
  assert.equal(ran.passed, true, 'it still passes: the report says what it is worth');
  assert.match(String(ran.note), /^the test "idle" passed without checking anything: it has no conditions/);
  const checks = Object.fromEntries((ran.tests as { name: string; checks: number }[]).map((x) => [x.name, x.checks]));
  assert.deepEqual(checks, { idle: 0, real: 1 });
  const onlyReal = await r.call('test.run', { name: 'real', runner: 'trusted' });
  assert.equal(onlyReal.note, undefined);
});

test('tests pass, fail with a report that names the step, the tick and what was found, and are checked when written', async (t) => {
  const r = rig(t);
  await r.call('project.open');
  assert.deepEqual(await r.call('test.run', { runner: 'trusted' }), {
    passed: true,
    ran: 0,
    failed: 0,
    skipped: 0,
    tests: [],
    runner: 'trusted',
    ms: 0,
    note: 'the project has no tests: write some with test.write',
    revision: 1,
  });
  const written = await r.call('test.write', {
    name: 'first-coin',
    test: {
      description: 'The player runs right and takes the first coin.',
      steps: [
        { name: 'at the start', assert: [{ tick: 0 }, { var: 'collected', equals: 0 }, hero({ approx: 48, tolerance: 0.5 })] },
        { name: 'run right', ticks: 600, move: [127, 0], until: [{ var: 'collected', gte: 1 }], every: 1, assert: [{ tick: 49 }] },
      ],
    },
  });
  assert.deepEqual({ path: written.path, steps: written.steps, replaced: written.replaced }, { path: 'tests/first-coin.test.json', steps: 2, replaced: false });
  assert.equal(written.checks, 5, 'three asserts in step one, one until and one assert in step two');
  assert.equal(written.warning, undefined);
  await r.call('test.write', {
    name: 'too-many',
    test: { steps: [{ name: 'impossible', ticks: 30, assert: [{ var: 'collected', gte: 99, message: 'collect everything' }] }] },
  });
  await r.call('test.write', { name: 'never', test: { steps: [{ name: 'wait', ticks: 40, until: [{ status: 'won', equals: true }] }] } });
  await r.call('test.write', { name: 'unknown-var', test: { steps: [{ assert: [{ var: 'lives', equals: 3 }] }] } });

  const ran = await r.call('test.run', { runner: 'trusted' });
  assert.equal(ran.passed, false);
  assert.equal(ran.ran, 4);
  assert.equal(ran.failed, 3);
  const byName = Object.fromEntries((ran.tests as { name: string }[]).map((x) => [x.name, x as JsonObject]));
  assert.equal((byName['first-coin'] as JsonObject).passed, true);
  assert.equal((byName['first-coin'] as JsonObject).steps, 2);
  const tooMany = (byName['too-many'] as JsonObject).failure as JsonObject;
  assert.deepEqual(
    { step: tooMany.step, stepName: tooMany.stepName, tick: tooMany.tick, kind: tooMany.kind },
    { step: 1, stepName: 'impossible', tick: 30, kind: 'assert' },
  );
  assert.equal(tooMany.message, 'collect everything: variable "collected" is at least 99, but it is 0');
  assert.deepEqual(((tooMany.results as JsonObject[])[0] as JsonObject).actual, 0);
  assert.equal((tooMany.status as JsonObject).tick, 30);
  const never = (byName.never as JsonObject).failure as JsonObject;
  assert.equal(never.kind, 'until');
  assert.match(String(never.message), /did not hold within 40 ticks: status "won" equals true, but it is false/);
  assert.match(String(((byName['unknown-var'] as JsonObject).failure as JsonObject).message), /there is no variable "lives"/);

  const only = await r.call('test.run', { name: 'first-coin', runner: 'trusted' });
  assert.equal(only.passed, true);
  assert.equal(only.ran, 1);
  assert.equal((await r.fail('test.run', { name: 'nope', runner: 'trusted' })).code, 'NOT_FOUND');

  // writing checks the test
  const bad = async (name: string, test: JsonObject, pattern: RegExp): Promise<void> => {
    const e = await r.fail('test.write', { name, test });
    assert.match(e.message, pattern);
    assert.ok(e.code === 'INVALID_PARAMS' || e.code === 'VALIDATION_FAILED', e.message);
  };
  await bad('b1', { steps: [{ ticks: 5, buttons: ['fly'], assert: [{ tick: 5 }] }] }, /"fly" is not a button action of this project \(jump, confirm, pause\)/);
  await bad('b2', { steps: [{ assert: [{ var: 'x' }] }] }, /assert\[0\]: add a comparison/);
  await bad('b3', { steps: [] }, /steps/);
  await bad('b4', { steps: [{ ticks: 5 }], extra: 1 }, /extra/);
  assert.equal((await r.fail('test.write', { name: 'Bad Name', test: { steps: [{ assert: [{ tick: 0 }] }] } })).code, 'INVALID_PARAMS');

  // get, list, delete, and undo of a write
  assert.deepEqual(
    ((await r.call('test.list')).tests as { name: string; valid: boolean }[]).map((x) => [x.name, x.valid]),
    [
      ['first-coin', true],
      ['never', true],
      ['too-many', true],
      ['unknown-var', true],
    ],
  );
  assert.equal(Array.isArray(((await r.call('test.get', { name: 'never' })).test as JsonObject).steps), true);
  await r.call('test.delete', { name: 'never' });
  assert.equal((await r.fail('test.get', { name: 'never' })).code, 'NOT_FOUND');
  await r.call('history.undo');
  assert.equal(((await r.call('test.list')).tests as unknown[]).length, 4);
});

test('a test file that was edited by hand and is wrong is reported as a failed test, not a crash', async (t) => {
  const r = rig(t);
  await r.call('project.open');
  await r.call('test.write', { name: 'ok', test: { steps: [{ assert: [{ tick: 0 }] }] } });
  await r.call('project.save');
  // edit the file on disk, then read the project with another host
  writeFileSync(join(r.dir, 'tests/broken.test.json'), JSON.stringify({ steps: [{ ticks: 5, assert: [{ var: 'x' }] }] }));
  const fresh = createHost({ folder: r.dir, allowTrusted: true });
  try {
    await fresh.dispatcher.execute('project.open', {}, full);
    const ran = await fresh.dispatcher.execute('test.run', { runner: 'trusted' }, full);
    assert.equal(ran.passed, false);
    const tests = ran.tests as { name: string; passed: boolean; failure?: { kind: string; message: string } }[];
    assert.deepEqual(
      tests.map((x) => [x.name, x.passed]),
      [
        ['broken', false],
        ['ok', true],
      ],
    );
    assert.equal(tests[0]?.failure?.kind, 'invalid');
    assert.match(tests[0]?.failure?.message ?? '', /add a comparison/);
    const list = (await fresh.dispatcher.execute('test.list', {}, full)).tests as { name: string; valid: boolean; problem?: string }[];
    assert.equal(list[0]?.valid, false);
    assert.match(list[0]?.problem ?? '', /add a comparison/);
  } finally {
    await fresh.close();
  }
});

test('scripts that do not compile stop the game from starting, and a script that fails mid-game is reported and leaves the game readable', async (t) => {
  const r = rig(t);
  await r.call('project.open');
  await r.call('script.write', {
    path: 'scripts/player.ts',
    source: "import { Behavior } from 'retro32';\nexport default class Player extends Behavior { onUpdate() { Date.now(); } }\n",
  });
  const e = await r.fail('runtime.run', { runner: 'trusted' });
  assert.equal(e.code, 'VALIDATION_FAILED');
  assert.match(e.message, /the scripts do not compile .* scripts\/player\.ts:\d+:\d+ RETRO32-1\d+/);
  assert.ok(Array.isArray(e.data?.diagnostics));
  assert.equal((await r.call('runtime.status')).running, false);

  await r.call('variable.set', { id: 'seen', type: 'int' });
  const source = [
    "import { Behavior, time, vars } from 'retro32';",
    'export default class Player extends Behavior {',
    '  onUpdate() {',
    "    vars.set('seen', time.tick);",
    "    if (time.tick === 30) throw new Error('the hero tripped');",
    '  }',
    '}',
    '',
  ].join('\n');
  await r.call('script.write', { path: 'scripts/player.ts', source });
  await r.call('runtime.run', { runner: 'trusted' });
  const step = await r.call('runtime.step', { ticks: 100 });
  assert.equal(step.stoppedBecause, 'failure');
  assert.equal(step.complete, false);
  assert.match(String((step.failure as JsonObject).message), /the hero tripped/);
  assert.equal((step.failure as JsonObject).kind, 'script');
  assert.equal((step.failure as JsonObject).file, 'scripts/player.ts');
  const tick = step.tick as number;
  assert.ok(tick >= 30 && tick < 100, `stopped at ${tick}`);
  const state = await r.call('runtime.state', { entities: false });
  assert.equal(state.tick, tick);
  assert.equal(((state.vars as JsonObject).seen as number) >= 30, true);
  assert.equal((await r.call('runtime.status')).failure !== undefined, true);
  await r.fail('replay.save', { name: 'bad' }).then((x) => assert.match(x.message, /a script failed in this game/));
  const again = await r.call('runtime.step', { ticks: 10 });
  assert.equal(again.steps, 0);
  assert.equal(again.stoppedBecause, 'failure');
  assert.equal(((await r.call('runtime.assert', { conditions: [{ failed: true }] })).results as { passed: boolean }[])[0]?.passed, true);
  // a test sees the same failure, with the game status and the step
  await r.call('test.write', { name: 'long', test: { steps: [{ name: 'play on', ticks: 100, assert: [{ tick: 100 }] }] } });
  const ran = await r.call('test.run', { runner: 'trusted' });
  const failure = ((ran.tests as JsonObject[])[0] as JsonObject).failure as JsonObject;
  assert.equal(failure.kind, 'game');
  assert.equal(failure.stepName, 'play on');
  assert.match(String(failure.message), /the game failed: the hero tripped/);
});

test('project.open and project.create end the running game', async (t) => {
  const r = rig(t);
  await r.call('project.open');
  await r.call('runtime.run', { runner: 'trusted' });
  await r.call('project.open');
  assert.equal((await r.call('runtime.status')).running, false);
  await r.call('runtime.run', { runner: 'trusted' });
  await r.call('project.create', { id: 'fresh', name: 'Fresh', kind: '2d' });
  assert.equal((await r.call('runtime.status')).running, false);
});

test('the scopes decide who may start, step and read a game', async (t) => {
  const r = rig(t);
  await r.call('project.open');
  const reader = makeSession('reader', ['read']);
  const editor = makeSession('editor', ['read', 'edit']);
  const runner = makeSession('runner', ['run'], { allowTrusted: true });
  for (const method of ['runtime.run', 'runtime.stop', 'runtime.step', 'replay.play', 'test.run']) {
    for (const s of [reader, editor]) {
      const e = await r.fail(method, method === 'runtime.step' ? { ticks: 1 } : method === 'replay.play' ? { name: 'x' } : {}, s);
      assert.equal(e.code, 'PERMISSION_DENIED', `${method} for ${s.id}`);
      assert.match(e.message, /needs the "run" scope/);
    }
  }
  for (const method of ['replay.save', 'replay.delete', 'test.write', 'test.delete']) {
    const e = await r.fail(method, { name: 'x', test: { steps: [{ assert: [{ tick: 0 }] }] } }, runner);
    assert.equal(e.code, 'PERMISSION_DENIED', `${method} for the run-only session`);
    assert.match(e.message, /needs the "edit" scope/);
  }
  await r.call('runtime.run', { runner: 'trusted' }, runner);
  await r.call('runtime.step', { ticks: 5 }, runner);
  // what is kept on the host (a snapshot) and what other readers would lose (the log) needs the run scope; looking does not
  const kept = await r.fail('runtime.snapshot', { name: 'a' }, reader);
  assert.equal(kept.code, 'PERMISSION_DENIED');
  assert.match(kept.message, /needs the "run" scope/);
  const cleared = await r.fail('runtime.logs', { clear: true }, reader);
  assert.equal(cleared.code, 'PERMISSION_DENIED');
  assert.match(cleared.message, /may read the log but not clear it/);
  await r.call('runtime.snapshot', { name: 'a' }, runner);
  await r.call('runtime.logs', { clear: true }, makeSession('operator', ['read', 'run'], { allowTrusted: true }));
  // read is enough to look
  for (const [method, params] of [
    ['runtime.status', {}],
    ['runtime.state', {}],
    ['runtime.logs', {}],
    ['runtime.diff', { from: 'a' }],
    ['runtime.assert', { conditions: [{ tick: 5 }] }],
    ['replay.list', {}],
    ['test.list', {}],
  ] as [string, JsonObject][]) {
    await r.call(method, params, reader);
  }
  // an edit scope session can save what a run session produced
  assert.equal((await r.call('replay.save', { name: 'from-edit' }, editor)).path, 'replays/from-edit.json');
});

test('the trusted runner needs the host and the session to allow it', async (t) => {
  const closed = rig(t, { allowTrusted: false });
  await closed.call('project.open');
  for (const call of [
    () => closed.call('runtime.run', { runner: 'trusted' }),
    () => closed.call('test.run', { runner: 'trusted' }),
    () => closed.call('replay.play', { name: 'x', runner: 'trusted' }),
  ]) {
    await assert.rejects(
      call,
      (e: unknown) =>
        e instanceof CommandError &&
        e.code === 'PERMISSION_DENIED' &&
        /the trusted runner runs the scripts in the host process with no protection/.test(e.message),
    );
  }
  const open = rig(t, { allowTrusted: true });
  await open.call('project.open');
  const notAllowed = makeSession('plain', ['read', 'edit', 'run']);
  const e = await open.fail('runtime.run', { runner: 'trusted' }, notAllowed);
  assert.equal(e.code, 'PERMISSION_DENIED');
});

test('an invalid project does not run', async (t) => {
  const r = rig(t, { example: 'none' });
  const e = await r.fail('runtime.run', { runner: 'trusted' });
  assert.equal(e.code, 'INVALID_STATE');
  await r.call('project.create', { id: 'empty', name: 'Empty', kind: '2d' });
  await r.call('runtime.run', { runner: 'trusted' });
  const step = await r.call('runtime.step', { ticks: 70 });
  assert.equal(step.tick, 70);
  assert.equal(existsSync(join(r.dir, 'project.json')), false, 'running does not write anything to disk');
});

// ---------------------------------------------------------------------------------------------------------------------------------------
// The sandboxed runner (headless Chrome)

test('the default runner is the sandbox: same hashes as the trusted runner, a picture, no network', async (t) => {
  const r = rig(t);
  await r.call('project.open');
  const inputs = {
    sequence: [
      { ticks: 83, move: [127, 0] },
      { ticks: 25, move: [127, 0], buttons: ['jump'] },
    ],
  };
  await r.call('runtime.run', { runner: 'trusted' });
  const trusted = await r.call('runtime.step', inputs);
  await r.call('replay.save', { name: 'cross' });

  const started = await r.call('runtime.run');
  assert.equal(started.runner, 'sandbox');
  const sandboxed = await r.call('runtime.step', inputs);
  assert.equal(sandboxed.hash, trusted.hash, 'the sandbox and the trusted runner simulate the same game');
  const status = await r.call('runtime.status');
  assert.deepEqual(status.blocked, []);

  const shot = await r.call('runtime.screenshot');
  assert.ok((shot.width as number) > 0 && (shot.height as number) > 0);
  const png = Buffer.from(String(shot.png), 'base64');
  assert.equal(png.subarray(1, 4).toString('latin1'), 'PNG');
  assert.equal(png.length, shot.bytes);

  // a replay recorded by the trusted runner passes in the sandbox
  const played = await r.call('replay.play', { name: 'cross' });
  assert.equal(played.passed, true, JSON.stringify(played));
  assert.equal((await r.call('runtime.status')).runner, 'sandbox');
});

test('tests run in their own games and leave the game you are running alone', async (t) => {
  const r = rig(t);
  await r.call('project.open');
  await r.call('test.write', { name: 'coin', test: { steps: [{ ticks: 90, move: [127, 0], assert: [{ var: 'collected', equals: 1 }] }] } });
  await r.call('test.write', { name: 'idle', test: { steps: [{ ticks: 10, assert: [{ var: 'collected', equals: 0 }] }] } });
  await r.call('runtime.run');
  await r.call('runtime.step', { ticks: 17 });
  const before = await r.call('runtime.status');
  const ran = await r.call('test.run');
  assert.equal(ran.passed, true, JSON.stringify(ran));
  assert.equal(ran.ran, 2);
  assert.equal(ran.runner, 'sandbox');
  const after = await r.call('runtime.status');
  assert.equal(after.tick, 17);
  assert.equal(after.hash, before.hash);
  assert.equal(after.runId, before.runId);
  await r.call('runtime.step', { ticks: 3 });
  assert.equal((await r.call('runtime.status')).tick, 20);
});

test('a game that never ends is cut off and reported, and the host stays usable', async (t) => {
  const r = rig(t);
  await r.call('project.open');
  const source = [
    "import { Behavior } from 'retro32';",
    'export default class Player extends Behavior {',
    '  onUpdate() {',
    '    for (;;) {}',
    '  }',
    '}',
    '',
  ].join('\n');
  await r.call('script.write', { path: 'scripts/player.ts', source });
  await r.call('runtime.run');
  const step = await r.call('runtime.step', { ticks: 10, maxMs: 20000 });
  assert.equal(step.stoppedBecause, 'failure');
  assert.equal((step.failure as JsonObject).terminated, true);
  assert.match(String((step.failure as JsonObject).message), /time|ended|terminated/i);
  const e = await r.fail('runtime.state', {});
  assert.match(e.message, /was ended|no longer running|cannot be read/);
  // fix the script and go on
  await r.call('script.write', { path: 'scripts/player.ts', source: "import { Behavior } from 'retro32';\nexport default class Player extends Behavior {}\n" });
  await r.call('runtime.run');
  assert.equal((await r.call('runtime.step', { ticks: 30 })).tick, 30);
});

/** A game with one button on the screen: a tap on it counts, a tap beside it does not. */
async function tapGame(t: { after(fn: () => void | Promise<void>): void }): Promise<Rig> {
  const r = rig(t, { example: 'none' });
  await r.call('project.create', { id: 'taps', name: 'Taps', kind: '2d' });
  for (const id of ['taps', 'jumps', 'hover']) await r.call('variable.set', { id, type: id === 'hover' ? 'bool' : 'int' });
  await r.call('project.update', { settings: { input: { pointer: true, actions: { jump: { keys: ['Space'], pointer: true } } } } });
  await r.call('asset.add', { id: 'letters', kind: 'atlas', source: 'builtin:letters' });
  await r.call('script.write', {
    path: 'scripts/button.ts',
    asset: 'button',
    source: `import { Behavior, input, vars } from 'retro32';
export default class Button extends Behavior {
  onStart() { vars.set('taps', 0); vars.set('jumps', 0); vars.set('hover', false); }
  onUpdate() {
    const { pointer } = input;
    vars.set('hover', pointer.over(this.entity));
    if (pointer.pressed && pointer.over(this.entity)) vars.set('taps', (vars.get('taps') as number) + 1);
    if (input.pressed('jump')) vars.set('jumps', (vars.get('jumps') as number) + 1);
  }
}
`,
  });
  const components = { Transform2D: { position: [100, 40] }, Text2D: { atlas: 'letters', text: 'Tap me', space: 'screen' }, Script: { script: 'button' } };
  await r.call('entity.create', { scene: 'main', name: 'Button', components });
  return r;
}

test('a game that is tapped can be played, recorded, replayed and tested without a mouse', async (t) => {
  const r = await tapGame(t);
  await r.call('runtime.run', { runner: 'trusted' });
  const vars = async (): Promise<unknown> => ((await r.call('runtime.state', { entities: false, vars: true })) as { vars: unknown }).vars;
  await r.call('runtime.step', { ticks: 2 });
  await r.call('runtime.step', { ticks: 1, pointer: [105, 45] });
  assert.deepEqual(await vars(), { hover: true, jumps: 0, taps: 0 });
  await r.call('runtime.step', { sequence: [{ ticks: 3, press: [105, 45] }, { ticks: 1 }, { ticks: 2, press: [10, 200] }, { ticks: 1 }] });
  assert.deepEqual(await vars(), { hover: false, jumps: 2, taps: 1 }, 'a tap anywhere is also the button that is bound to it');
  await r.call('replay.save', { name: 'taps' });
  const saved = (await r.call('replay.get', { name: 'taps' })).replay as unknown as { inputs: JsonObject[] };
  assert.deepEqual(saved.inputs, [
    { steps: 2 },
    { steps: 1, pointer: [105, 45] },
    { steps: 3, press: [105, 45] },
    { steps: 1 },
    { steps: 2, press: [10, 200] },
    { steps: 1 },
  ]);
  const played = await r.call('replay.play', { name: 'taps', runner: 'trusted' });
  assert.deepEqual([played.passed, played.tick], [true, 10]);
  const steps = [
    { name: 'Tap the button', sequence: [{ ticks: 1, press: [105, 45] }, { ticks: 1 }], assert: [{ var: 'taps', equals: 1 }] },
    {
      name: 'Tap beside it',
      ticks: 1,
      press: [105, 80],
      assert: [
        { var: 'taps', equals: 1 },
        { var: 'jumps', equals: 2 },
      ],
    },
  ];
  await r.call('test.write', { name: 'tap', test: { steps } });
  assert.equal((await r.call('test.run', { runner: 'trusted' })).passed, true);
});

test('a game that names the buttons is told what the player uses, also when it is recorded and played again', async (t) => {
  const r = await tapGame(t);
  await r.call('variable.set', { id: 'names', type: 'text' });
  await r.call('script.write', {
    path: 'scripts/button.ts',
    source: `import { Behavior, input, vars } from 'retro32';
export default class Button extends Behavior {
  onStart() { vars.set('names', ''); }
  onUpdate() { if (input.pressed('jump')) vars.set('names', vars.get('names') + input.device + ' '); }
}
`,
  });
  await r.call('runtime.run', { runner: 'trusted' });
  const jump = { ticks: 1, buttons: ['jump'] };
  await r.call('runtime.step', {
    sequence: [jump, { ticks: 1 }, { ...jump, device: 'gamepad' }, { ticks: 1 }, { ...jump, device: 'touch' }, { ticks: 1, device: 'touch' }],
  });
  const names = async (): Promise<unknown> => ((await r.call('runtime.state', { entities: false, vars: true })) as { vars: { names: unknown } }).vars.names;
  assert.equal(await names(), 'keyboard gamepad touch ');
  await r.call('replay.save', { name: 'names' });
  const { inputs } = (await r.call('replay.get', { name: 'names' })).replay as unknown as { inputs: JsonObject[] };
  assert.deepEqual(
    inputs.map((i) => i.device),
    [undefined, undefined, 'gamepad', undefined, 'touch', 'touch'],
    'the keyboard is left out',
  );
  assert.equal((await r.call('replay.play', { name: 'names', runner: 'trusted' })).passed, true);
  assert.match((await r.fail('runtime.step', { ticks: 1, device: 'piano' })).message, /device/);
});

test('press and pointer are refused where they mean nothing, before the game moves', async (t) => {
  const r = await tapGame(t);
  await r.call('runtime.run', { runner: 'trusted' });
  assert.match(
    (await r.fail('runtime.step', { ticks: 1, press: [1, 1], pointer: [2, 2] })).message,
    /give "press" \(held down there\) or "pointer" \(only there\), not both/,
  );
  assert.match((await r.fail('runtime.step', { press: [1, 1] })).message, /"pointer" and "device" need "ticks"/);
  await r.call('project.update', { settings: { input: { pointer: false, actions: { jump: { keys: ['Space'], pointer: false } } } } });
  await r.call('runtime.run', { runner: 'trusted' });
  const e = await r.fail('runtime.step', { sequence: [{ ticks: 5 }, { ticks: 1, press: [1, 1] }] });
  assert.match(e.message, /`press` and `pointer` are for games that use the mouse and fingers: set settings\.input\.pointer to true/);
  assert.equal((await r.call('runtime.status')).tick, 0);
});
