import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compareValue, describeCondition, evaluate, parseCondition } from './conditions.ts';
import { CommandError } from './errors.ts';
import { parseReplay, parseTest } from './formats.ts';
import type { JsonObject, RObject } from './json.ts';
import {
  type Failure,
  type InputSegment,
  type RunFiles,
  type RunInfo,
  type Runner,
  RunnerError,
  type RunSession,
  type Screenshot,
  type StepOutcome,
} from './runner.ts';
import { diffSnapshots, HASH_EVERY, type Run, RuntimeController } from './runtime.ts';

/** What a game has kept that was saved in a scene, so many steps into it. */
const kept = (scene: string, steps: number): string => JSON.stringify({ format: 1, game: 'fake', saved: { scene, point: 'Lantern', variables: {}, steps } });

/** A tiny game: `x` moves with the first axis, button 0 collects a coin and saves, a script "fails" at a chosen tick. */
class FakeSession implements RunSession {
  readonly info: RunInfo = { runner: 'trusted', stepHz: 60, abi: 3, packetVersion: 'fake', scripts: 0, warnings: [] };
  tick = 0;
  x = 0;
  coins = 0;
  failAt = Number.POSITIVE_INFINITY;
  failed: Failure | undefined;
  closed = false;
  delayMs = 0;
  throwOnStep: RunnerError | undefined;
  readonly chunks: number[] = [];
  readonly events: { tick: number; kind: string; a: number; b?: number | string }[] = [];

  async step(segments: readonly InputSegment[], opts: { maxWallMs?: number } = {}): Promise<StepOutcome> {
    if (this.throwOnStep) throw this.throwOnStep;
    if (this.delayMs > 0) await new Promise((r) => setTimeout(r, this.delayMs));
    let steps = 0;
    let record: string | undefined;
    const started = performance.now();
    for (const seg of segments) {
      this.chunks.push(seg.steps);
      for (let i = 0; i < seg.steps; i++) {
        if (this.failed) break;
        this.tick++;
        steps++;
        this.x += seg.move[0] / 127;
        if ((seg.buttons & 1) !== 0) {
          this.coins++;
          this.events.push({ tick: this.tick, kind: 'enter', a: 1, b: 2 });
          record = kept('main', this.tick);
        }
        if (this.tick >= this.failAt)
          this.failed = { diagnostic: { kind: 'script', message: 'boom', script: 'hero', file: 'scripts/hero.ts', line: 3 }, terminated: false };
      }
    }
    const wall = performance.now() - started;
    void opts;
    return {
      tick: this.tick,
      steps,
      complete: !this.failed,
      stepMs: wall,
      wallMs: wall,
      ...(record ? { record } : {}),
      ...(this.failed ? { failure: this.failed } : {}),
    };
  }
  async hash(): Promise<string> {
    return this.worldHash().then((w) => w.slice(0, 8) + this.coins.toString(16).padStart(8, '0'));
  }
  async worldHash(): Promise<string> {
    const n = Math.round(this.x * 1000) + this.tick * 7;
    return (n >>> 0).toString(16).padStart(8, '0') + ((n * 31) >>> 0).toString(16).padStart(8, '0');
  }
  async status(): Promise<string> {
    return JSON.stringify({ tick: this.tick, scene: 'main', coins: this.coins });
  }
  async inspect(q: {
    entities?: boolean;
    ids?: number[];
    name?: string;
    tag?: string;
    status?: boolean;
    vars?: boolean;
    events?: { since: number; limit?: number };
  }): Promise<string> {
    const all = [
      { id: 1, name: 'Hero', tags: ['player'], components: { Transform2D: { position: [this.x, 10], rotation: 0, scale: [1, 1] } } },
      { id: 2, name: 'Coin', tags: ['coin'], components: { Transform2D: { position: [100, 10], rotation: 0, scale: [1, 1] } } },
      ...(this.coins >= 3 ? [] : [{ id: 3, name: 'Coin', tags: ['coin'], components: { Transform2D: { position: [200, 10], rotation: 0, scale: [1, 1] } } }]),
    ];
    const picked = all.filter(
      (e) => (q.ids === undefined || q.ids.includes(e.id)) && (q.name === undefined || e.name === q.name) && (q.tag === undefined || e.tags.includes(q.tag)),
    );
    const out: JsonObject = { tick: this.tick, hash: await this.hash(), worldHash: await this.worldHash(), memoryBytes: 1024 };
    if (q.entities !== false) {
      out.scene = 'main';
      out.total = picked.length;
      out.entities = picked as unknown as JsonObject[];
    }
    if (q.status) out.status = { tick: this.tick, scene: 'main', coins: this.coins };
    if (q.vars) out.vars = { coins: this.coins, x: this.x };
    if (q.events) out.events = this.events.filter((e) => e.tick >= (q.events as { since: number }).since) as unknown as JsonObject[];
    return JSON.stringify(out);
  }
  async logs(): Promise<{ logs: { level: 'info' | 'warn' | 'error'; text: string; tick?: number }[]; dropped: number }> {
    return { logs: [], dropped: 0 };
  }
  async failure(): Promise<Failure | undefined> {
    return this.failed;
  }
  async screenshot(): Promise<Screenshot> {
    throw new RunnerError('NOT_SUPPORTED', 'no screenshots');
  }
  blocked(): string[] {
    return [];
  }
  async close(): Promise<void> {
    this.closed = true;
  }
}

class FakeRunner implements Runner {
  readonly kind = 'trusted' as const;
  readonly sessions: FakeSession[] = [];
  opened: RunFiles[] = [];
  /** What the next games say to the save that they are given. */
  news: RunInfo['save'];
  async open(files: RunFiles): Promise<RunSession> {
    this.opened.push(files);
    const s = new FakeSession();
    if (this.news) s.info.save = this.news;
    this.sessions.push(s);
    return s;
  }
  async close(): Promise<void> {}
}

const project: RObject = {
  id: 'fake',
  settings: {
    simulation: { fixedStepHz: 60, seed: 5 },
    input: {
      actions: {
        jump: { keys: ['Space'] },
        move: { keys: ['KeyA', 'KeyD', 'KeyW', 'KeyS'] },
        pause: { keys: ['Escape'] },
      },
    },
  },
  assets: [{ id: 'hero', kind: 'script', source: 'scripts/hero.ts' }],
};
const files = new Map([['scripts/hero.ts', 'export default class Hero {}']]);

function controller(over: { diagnostics?: { code: string; file: string; line: number; column: number; message: string }[] } = {}): {
  rt: RuntimeController;
  runner: FakeRunner;
} {
  const runner = new FakeRunner();
  const rt = new RuntimeController({
    runner: () => runner,
    compile: async (sources) => ({ scripts: sources.map((s) => ({ id: s.id, code: `// ${s.file}`, map: '' })), diagnostics: over.diagnostics ?? [] }),
    allowTrusted: true,
  });
  return { rt, runner };
}

async function started(): Promise<{ rt: RuntimeController; runner: FakeRunner; run: Run; game: FakeSession }> {
  const { rt, runner } = controller();
  const run = await rt.start(project, files, 3, { runner: 'trusted' });
  return { rt, runner, run, game: runner.sessions[0] as FakeSession };
}

test('start compiles the scripts, applies the seed and reads the button actions', async () => {
  const { rt, runner } = controller();
  const run = await rt.start(project, files, 3, { runner: 'trusted', seed: 99 });
  assert.equal(run.seed, 99);
  assert.equal(run.seedOverridden, true);
  assert.deepEqual([...run.buttons], ['jump', 'pause']);
  assert.equal(run.projectRevision, 3);
  const opened = runner.opened[0] as RunFiles;
  assert.equal((JSON.parse(opened.project) as { settings: { simulation: { seed: number } } }).settings.simulation.seed, 99);
  assert.deepEqual(opened.scripts, [{ id: 'hero', code: '// scripts/hero.ts', map: '' }]);
  const again = await rt.start(project, files, 3, { runner: 'trusted' });
  assert.equal(again.seed, 5);
  assert.equal(again.seedOverridden, false);
  assert.equal((runner.sessions[0] as FakeSession).closed, true, 'starting a game ends the one before');
  assert.equal(rt.current, again);
});

test('scripts that do not compile are a validation failure with the diagnostics, and no game starts', async () => {
  const { rt, runner } = controller({ diagnostics: [{ code: 'TS2304', file: 'scripts/hero.ts', line: 4, column: 7, message: 'Cannot find name' }] });
  await assert.rejects(rt.start(project, files, 1, { runner: 'trusted' }), (e: unknown) => {
    assert.ok(e instanceof CommandError);
    assert.equal(e.code, 'VALIDATION_FAILED');
    assert.match(e.message, /scripts\/hero\.ts:4:7 TS2304: Cannot find name/);
    assert.equal(((e.data?.diagnostics as unknown[]) ?? []).length, 1);
    return true;
  });
  assert.equal(runner.sessions.length, 0);
  assert.equal(rt.current, undefined);
});

test('steps run in chunks that end at multiples of 60 and a hash is recorded at each', async () => {
  const { rt, run, game } = await started();
  const r = await rt.step(run, [{ ticks: 130, move: [127, 0] }], { maxWallMs: 10_000 });
  assert.equal(r.tick, 130);
  assert.equal(r.steps, 130);
  assert.equal(r.complete, true);
  assert.equal(r.stoppedBecause, 'ticks');
  assert.deepEqual(game.chunks, [60, 60, 10]);
  assert.deepEqual(
    run.hashes.map((h) => h.step),
    [60, 120],
  );
  assert.equal(run.hashes[0]?.hash, (await game.hash()).replace(/.*/, run.hashes[0]?.hash ?? ''));
  // continuing from the middle of a block ends the first chunk at the next multiple
  await rt.step(run, [{ ticks: 100 }], { maxWallMs: 10_000 });
  assert.deepEqual(game.chunks.slice(3), [50, 50]);
  assert.deepEqual(
    run.hashes.map((h) => h.step),
    [60, 120, 180],
  );
  assert.equal(HASH_EVERY, 60);
});

test('inputs are logged in runs of equal input, with button names and without what is at rest', async () => {
  const { rt, run } = await started();
  await rt.step(run, [{ ticks: 50, move: [127, 0] }, { ticks: 30, move: [127, 0] }, { ticks: 10, move: [127, 0], buttons: ['jump'] }, { ticks: 20 }], {
    maxWallMs: 10_000,
  });
  assert.deepEqual(run.inputs, [{ steps: 80, move: [127, 0] }, { steps: 10, move: [127, 0], buttons: ['jump'] }, { steps: 20 }]);
  assert.equal(
    run.inputs.reduce((n, i) => n + i.steps, 0),
    run.tick,
  );
});

test('an unknown button name is refused before the game moves', async () => {
  const { rt, run } = await started();
  await assert.rejects(rt.step(run, [{ ticks: 10 }, { ticks: 10, buttons: ['fly'] }], { maxWallMs: 1000 }), (e: unknown) => {
    assert.ok(e instanceof CommandError);
    assert.equal(e.code, 'INVALID_PARAMS');
    assert.match(e.message, /"fly" is not a button action .* jump, pause/);
    return true;
  });
  assert.equal(run.tick, 0);
});

test('until stops at the first check where all conditions hold', async () => {
  const { rt, run } = await started();
  const until = [parseCondition({ var: 'x', gte: 10 })];
  const r = await rt.step(run, [{ ticks: 1000, move: [127, 0] }], { until, every: 4, maxWallMs: 10_000 });
  assert.equal(r.stoppedBecause, 'condition');
  assert.equal(r.complete, true);
  assert.equal(r.tick, 12, 'x is 10 at tick 10; checks are every 4 ticks, so the first check that holds is tick 12');
  assert.equal(
    r.until?.every((u) => u.passed),
    true,
  );
  const never = await rt.step(run, [{ ticks: 20 }], { until: [parseCondition({ var: 'x', gte: 1e9 })], every: 10, maxWallMs: 10_000 });
  assert.equal(never.stoppedBecause, 'ticks');
  assert.equal(never.until?.[0]?.passed, false);
});

test('a call that runs out of time stops and says so', async () => {
  const { rt, run, game } = await started();
  game.delayMs = 25;
  const r = await rt.step(run, [{ ticks: 600 }], { maxWallMs: 40 });
  assert.equal(r.stoppedBecause, 'time');
  assert.equal(r.complete, false);
  assert.ok(r.steps > 0 && r.steps < 600, `ran ${r.steps}`);
  assert.equal(run.tick, r.steps);
});

test('a script failure ends the call, is remembered, and the game can still be read', async () => {
  const { rt, run, game } = await started();
  game.failAt = 70;
  const r = await rt.step(run, [{ ticks: 200 }], { maxWallMs: 10_000 });
  assert.equal(r.stoppedBecause, 'failure');
  assert.equal(r.complete, false);
  assert.equal(r.tick, 70);
  assert.equal(r.failure?.diagnostic.message, 'boom');
  const again = await rt.step(run, [{ ticks: 10 }], { maxWallMs: 1000 });
  assert.equal(again.steps, 0);
  assert.equal(again.stoppedBecause, 'failure');
  const view = rt.view(run);
  assert.equal(view.failed(), true);
  assert.equal(((await view.status()) as { tick: number }).tick, 70);
});

test('a runner that breaks becomes a command error and the game is dropped', async () => {
  const { rt, run, game } = await started();
  game.throwOnStep = new RunnerError('RUNNER_FAILED', 'the browser crashed');
  await assert.rejects(rt.step(run, [{ ticks: 10 }], { maxWallMs: 1000 }), (e: unknown) => e instanceof CommandError && e.code === 'RUNNER_FAILED');
  assert.equal(rt.current, undefined);
  assert.throws(() => rt.need(), /no game is running/);
});

test('stop ends the game, keeps the snapshots, and release ends a launched game without touching the current one', async () => {
  const { rt, runner, run, game } = await started();
  rt.remember(await rt.capture(run, 'a'));
  const prepared = await rt.prepare(project, files);
  const other = await rt.launch(prepared, 3, { runner: 'trusted' });
  assert.equal(rt.current, run, 'a launched game is not the current one');
  await rt.release(other);
  assert.equal((runner.sessions[1] as FakeSession).closed, true);
  assert.equal(game.closed, false);
  assert.equal((await rt.stop())?.id, run.id);
  assert.equal(game.closed, true);
  assert.equal(rt.current, undefined);
  assert.deepEqual([...rt.snapshots.keys()], ['a']);
  assert.equal(await rt.stop(), undefined);
});

test('what a game keeps is there when it has ended, and a step says where the game was saved', async () => {
  const { rt, run } = await started();
  assert.equal(rt.kept?.record, undefined);
  assert.equal((await rt.step(run, [{ ticks: 5 }], { maxWallMs: 1000 })).saved, undefined);
  const saved = await rt.step(run, [{ ticks: 1, buttons: ['jump'] }, { ticks: 3 }], { maxWallMs: 1000 });
  assert.deepEqual(saved.saved, { scene: 'main', point: 'Lantern', steps: 6 });
  assert.equal((await rt.step(run, [{ ticks: 5 }], { maxWallMs: 1000 })).saved, undefined, 'nothing was saved during this one');
  await rt.stop();
  assert.deepEqual(rt.kept, { place: { scene: 'main', point: 'Lantern', steps: 6 }, record: JSON.parse(kept('main', 6)) });
  // A game of a test, beside the current one, has a record of its own.
  const beside = await rt.launch(await rt.prepare(project, files), 1, { runner: 'trusted' });
  await rt.step(beside, [{ ticks: 9, buttons: ['jump'] }], { maxWallMs: 1000 });
  assert.equal(beside.record, kept('main', 9));
  assert.equal(rt.kept?.place?.steps, 6);
  // A game that begins from the start knows nothing of it.
  const fresh = await rt.start(project, files, 1, { runner: 'trusted' });
  assert.deepEqual([fresh.save, fresh.record, rt.kept], [undefined, undefined, undefined]);
});

test('a game that begins from a save hands it to the runner, and one that cannot does not begin', async () => {
  const { rt, runner } = controller();
  const save = JSON.parse(kept('cave', 77)) as JsonObject;
  runner.news = { saved: { scene: 'cave', point: 'Lantern', steps: 77 }, problem: null, notes: ['there is no variable "old"'] };
  const run = await rt.start(project, files, 1, { runner: 'trusted', save });
  assert.equal(runner.opened[0]?.save, kept('cave', 77));
  assert.equal(run.save, save);
  assert.equal(rt.kept?.place?.scene, 'cave', 'as long as it has saved nothing itself, it has what it began from');

  runner.news = { saved: null, problem: { id: 'foreign', message: 'this saved game belongs to another game ("b")' }, notes: [] };
  await assert.rejects(rt.start(project, files, 1, { runner: 'trusted', save }), (e: unknown) => {
    assert.ok(e instanceof CommandError);
    assert.deepEqual([e.code, e.data], ['VALIDATION_FAILED', { problem: 'foreign' }]);
    assert.match(e.message, /the game cannot begin from this save: this saved game belongs to another game/);
    return true;
  });
  assert.equal(runner.sessions[1]?.closed, true, 'the game that began in its place is ended');
  assert.equal(rt.current, undefined);
  const long = { ...save, note: 'x'.repeat(300_000) };
  await assert.rejects(rt.start(project, files, 1, { runner: 'trusted', save: long }), /it is longer than a saved game can be/);
  assert.equal(runner.opened.length, 2, 'one that is too long never reaches the runner');
});

test('stale says whether the project or the scripts it runs changed', async () => {
  const { rt, run } = await started();
  assert.equal(rt.stale(run, project, files), false);
  assert.equal(rt.stale(run, { ...project }, new Map(files).set('replays/x.json', '{}')), false, 'files that are not scripts do not matter');
  assert.equal(rt.stale(run, { ...project, name: 'other' }, files), true);
  assert.equal(rt.stale(run, project, new Map(files).set('scripts/hero.ts', 'changed')), true);
});

test('snapshots hold the world and diff says what changed', async () => {
  const { rt, run } = await started();
  const a = await rt.capture(run, 'before');
  assert.equal(a.entities.length, 3);
  assert.equal(a.scene, 'main');
  await rt.step(
    run,
    [
      { ticks: 5, move: [127, 0], buttons: ['jump'] },
      { ticks: 1, buttons: ['jump'] },
      { ticks: 1, buttons: ['jump'] },
    ],
    { maxWallMs: 1000 },
  );
  const b = await rt.capture(run, 'after');
  const d = diffSnapshots(a, b);
  assert.deepEqual(d.removed, [{ id: 3, name: 'Coin' }]);
  assert.deepEqual(d.added, []);
  assert.deepEqual(
    d.changed.map((c) => c.id),
    [1],
  );
  assert.equal(d.changed[0]?.changes[0]?.path, '/components/Transform2D/position/0');
  assert.deepEqual(
    d.vars.map((v) => v.name),
    ['coins', 'x'],
  );
  assert.deepEqual(
    d.status.map((s) => s.field),
    ['coins'],
  );
  const same = diffSnapshots(b, b);
  assert.deepEqual([same.status, same.vars, same.added, same.removed, same.changed], [[], [], [], [], []]);
  const only = await rt.capture(run, 'coins', { tag: 'coin' });
  assert.equal(only.entities.length, 1);
  assert.deepEqual(only.filter, { tag: 'coin' });
});

test('at most eight snapshots are kept and a name can be reused', async () => {
  const { rt, run } = await started();
  for (let i = 0; i < 8; i++) rt.remember(await rt.capture(run, `s${i}`));
  const extra = await rt.capture(run, 's8');
  assert.throws(
    () => rt.remember(extra),
    (e: unknown) => e instanceof CommandError && e.code === 'LIMIT_EXCEEDED',
  );
  rt.remember(await rt.capture(run, 's3'));
  assert.equal(rt.snapshots.size, 8);
});

// ---------------------------------------------------------------------------------------------------------------------------------------
// Conditions

test('conditions are parsed strictly and the messages say what to write', () => {
  const bad = (raw: unknown, pattern: RegExp): void =>
    assert.throws(
      () => parseCondition(raw),
      (e: unknown) => e instanceof CommandError && e.code === 'INVALID_PARAMS' && pattern.test(e.message),
    );
  bad('x', /an object such as/);
  bad({}, /exactly one subject/);
  bad({ var: 'a', status: 'b', equals: 1 }, /exactly one subject .*\(found status, var\)/);
  bad({ var: 'a' }, /add a comparison/);
  bad({ var: 'a', equals: 1, gt: 2 }, /one comparison, not equals and gt/);
  bad({ var: 'a', gt: 'x' }, /"gt" needs a number/);
  bad({ var: 'a', equals: 1, tolerance: 1 }, /"tolerance" goes with "approx"/);
  bad({ var: 'a', approx: 'x' }, /"approx" needs a number or a list of numbers/);
  bad({ var: 'a', approx: 1, tolerance: -1 }, /tolerance/);
  bad({ var: 'a', equals: 1, nope: 1 }, /"nope" does not belong/);
  bad({ var: '', equals: 1 }, /"var" names a game variable/);
  bad({ var: 'a', equals: 1, path: 'x' }, /pointer|JSON Pointer/i);
  bad({ entity: {}, exists: true }, /give at least one of/);
  bad({ entity: { color: 'red' }, exists: true }, /"color" is not a way to pick entities/);
  bad({ entity: { name: 'Hero' } }, /"component" must be one of/);
  bad({ entity: { name: 'Hero' }, component: 'Nope', equals: 1 }, /"component" must be one of/);
  bad({ entity: { name: 'Hero' }, exists: true, component: 'Transform2D' }, /"exists" stands alone/);
  bad({ count: { id: 3 }, equals: 1 }, /"id" is not a way to pick entities/);
  bad({ tick: 'soon' }, /"tick" is a number/);
  bad({ tick: 5, equals: 5 }, /add no comparison/);
  bad({ hash: 'xyz' }, /16 lower-case hexadecimal/);
  bad({ failed: 'no' }, /true or false/);
  bad({ event: { kind: 'jump' } }, /event "kind" must be one of/);
  bad({ event: { kind: 'enter' }, since: -1 }, /"since" is a tick/);
  bad({ event: { kind: 'enter' }, equals: 1 }, /not a comparison/);
  bad({ var: 'a', equals: 1, message: 5 }, /"message" must be a string/);
  assert.throws(() => parseCondition({}, 'until[2]'), /^CommandError: until\[2\]: /);
});

test('conditions are described in words', () => {
  assert.equal(describeCondition(parseCondition({ var: 'score', gte: 3 })), 'variable "score" is at least 3');
  assert.equal(describeCondition(parseCondition({ status: 'state', path: '/mode', equals: 'won' })), 'status "state" at /mode equals "won"');
  assert.match(
    describeCondition(parseCondition({ entity: { name: 'Hero' }, component: 'Transform2D', path: '/position/0', approx: 48, tolerance: 0.5 })),
    /Transform2D at \/position\/0 of the entity \(name "Hero"\) is about 48 \(±0\.5\)/,
  );
  assert.equal(describeCondition(parseCondition({ tick: { gte: 600 } })), 'the tick is at least 600');
  assert.equal(describeCondition(parseCondition({ count: { tag: 'coin' }, equals: 0 })), 'the number of entities (tag "coin") equals 0');
  assert.equal(describeCondition(parseCondition({ failed: false })), 'the game has not failed');
});

test('comparisons', () => {
  const c = (raw: JsonObject) => (v: unknown) => compareValue(v as never, parseCondition({ var: 'a', ...raw }).compare as never);
  assert.equal(c({ equals: [1, 2] })([1, 2]), true);
  assert.equal(c({ equals: [1, 2] })([1, 3]), false);
  assert.equal(c({ notEquals: 'a' })('b'), true);
  assert.equal(c({ gt: 1 })(2), true);
  assert.equal(c({ gt: 1 })(1), false);
  assert.equal(c({ gte: 1 })(1), true);
  assert.equal(c({ lt: 1 })('0'), false, 'a number comparison never holds for something that is not a number');
  assert.equal(c({ lte: 1 })(1), true);
  assert.equal(c({ approx: 1 })(1.0005), true);
  assert.equal(c({ approx: 1 })(1.01), false);
  assert.equal(c({ approx: [1, 2], tolerance: 0.1 })([1.05, 1.95]), true);
  assert.equal(c({ approx: [1, 2], tolerance: 0.1 })([1.05]), false);
});

test('conditions are evaluated against the game and say what was found', async () => {
  const { rt, run, game } = await started();
  await rt.step(run, [{ ticks: 2, move: [127, 0], buttons: ['jump'] }], { maxWallMs: 1000 });
  assert.equal(game.coins, 2);
  const view = rt.view(run);
  const check = async (raw: JsonObject) => evaluate(parseCondition(raw), view);
  assert.deepEqual(await check({ var: 'coins', gte: 2 }), { passed: true, actual: 2, message: 'variable "coins" is at least 2' });
  const missing = await check({ var: 'lives', equals: 3 });
  assert.equal(missing.passed, false);
  assert.match(missing.message, /there is no variable "lives" .*it has: coins, x/);
  assert.equal((await check({ status: 'coins', equals: 2 })).passed, true);
  assert.equal((await check({ tick: 2 })).passed, true);
  assert.equal((await check({ tick: { lt: 1 } })).passed, false);
  assert.equal((await check({ failed: false })).passed, true);
  assert.equal((await check({ entity: { name: 'Hero' }, component: 'Transform2D', path: '/position/0', approx: 2, tolerance: 0.01 })).passed, true);
  assert.equal((await check({ entity: { name: 'Hero' }, exists: true })).passed, true);
  assert.equal((await check({ entity: { name: 'Ghost' }, exists: false })).passed, true);
  const coin = await check({ entity: { name: 'Coin' }, component: 'Transform2D', path: '/position/0', equals: 100 });
  assert.equal(coin.passed, false);
  assert.match(coin.message, /2 entities match; pick one by "id"/);
  assert.equal(
    (await check({ entity: { name: 'Ghost' }, component: 'Transform2D', path: '/position/0', equals: 1 })).message.endsWith('no such entity was found'),
    true,
  );
  assert.equal((await check({ count: { tag: 'coin' }, equals: 2 })).passed, true);
  assert.equal((await check({ event: { kind: 'enter', a: 1 }, atLeast: 2 })).passed, true);
  assert.equal((await check({ event: { kind: 'enter', a: 1 }, atLeast: 3 })).passed, false);
  assert.equal((await check({ event: { kind: 'exit' } })).passed, false);
  assert.equal((await check({ hash: await game.hash() })).passed, true);
  assert.equal((await check({ worldHash: '0000000000000000' })).passed, false);
  const message = await check({ var: 'coins', lt: 1, message: 'no coins yet' });
  assert.match(message.message, /^no coins yet: variable "coins" is less than 1, but it is 2$/);
});

test('answers about the game are reused until it moves', async () => {
  const { rt, run } = await started();
  let asked = 0;
  const original = run.session.inspect.bind(run.session);
  (run.session as { inspect: unknown }).inspect = (q: never) => {
    asked++;
    return original(q);
  };
  const view = rt.view(run);
  await Promise.all([
    evaluate(parseCondition({ var: 'coins', gte: 0 }), view),
    evaluate(parseCondition({ var: 'x', gte: 0 }), view),
    evaluate(parseCondition({ status: 'coins', gte: 0 }), view),
  ]);
  assert.equal(asked, 1, 'three conditions about the status and variables are one question');
  view.invalidate();
  await evaluate(parseCondition({ var: 'coins', gte: 0 }), view);
  assert.equal(asked, 2);
});

// ---------------------------------------------------------------------------------------------------------------------------------------
// File formats

test('replay files are checked', () => {
  const ok = {
    simulation: { fixedStepHz: 60, seed: 1 },
    inputs: [
      { steps: 70, move: [127, 0] },
      { steps: 10, buttons: ['jump'] },
    ],
    hashes: [
      { step: 60, hash: '0123456789abcdef' },
      { step: 80, hash: 'fedcba9876543210' },
    ],
  };
  assert.equal(parseReplay('replays/a.json', JSON.stringify(ok)).hashes.length, 2);
  const bad = (change: (r: typeof ok) => unknown, pattern: RegExp): void => {
    const copy = JSON.parse(JSON.stringify(ok)) as typeof ok;
    assert.throws(
      () => parseReplay('replays/a.json', JSON.stringify(change(copy) ?? copy)),
      (e: unknown) => e instanceof CommandError && pattern.test(e.message),
    );
  };
  assert.throws(() => parseReplay('replays/a.json', '{nope'), /is not valid JSON/);
  assert.throws(() => parseReplay('replays/a.json', '[]'), /must hold a JSON object/);
  bad((r) => {
    r.hashes[0] = { step: 70, hash: '0123456789abcdef' };
  }, /every 60 steps and after the last step \(80\), not at step 70/);
  bad((r) => {
    r.hashes.reverse();
  }, /must be in order of step/);
  bad((r) => {
    r.hashes.push({ step: 120, hash: '0123456789abcdef' });
  }, /inputs cover 80 steps/);
  bad((r) => {
    r.hashes[0] = { step: 60, hash: 'XYZ' };
  }, /hash/);
  bad((r) => {
    (r as unknown as { extra: number }).extra = 1;
  }, /extra/);
  bad((r) => {
    r.inputs[0] = { steps: 0 } as never;
  }, /steps/);
  bad((r) => {
    (r.inputs[0] as { move: number[] }).move = [200, 0];
  }, /move/);
});

test('test files are checked, with what the project can be played with', () => {
  const ok = { description: 'd', seed: 4, steps: [{ name: 'walk', ticks: 10, move: [127, 0], assert: [{ var: 'x', gte: 1 }] }, { assert: [{ tick: 10 }] }] };
  const parsed = parseTest('tests/a.test.json', JSON.stringify(ok), { buttons: ['jump'], pointer: false });
  assert.equal(parsed.steps.length, 2);
  assert.equal(parsed.steps[0]?.items[0]?.ticks, 10);
  assert.equal(parsed.seed, 4);
  const bad = (steps: unknown[], pattern: RegExp, buttons: string[] = ['jump']): void =>
    assert.throws(
      () => parseTest('tests/a.test.json', JSON.stringify({ steps }), { buttons, pointer: false }),
      (e: unknown) => e instanceof CommandError && pattern.test(e.message),
    );
  bad([{ ticks: 5, buttons: ['fly'], assert: [{ tick: 5 }] }], /"fly" is not a button action of this project \(jump\)/);
  bad([{ ticks: 5, buttons: ['jump'], assert: [{ tick: 5 }] }], /"jump" is not a button action of this project \(it has none\)/, []);
  const tap = [{ sequence: [{ ticks: 1, press: [3, 4] }], assert: [{ tick: 1 }] }];
  bad(tap, /step 1: `press` and `pointer` are for games that use the mouse and fingers/);
  const tapped = parseTest('tests/a.test.json', JSON.stringify({ steps: tap }), { buttons: [], pointer: true });
  assert.deepEqual(tapped.steps[0]?.items, [{ ticks: 1, press: [3, 4] }]);
  bad([{}], /a step with no ticks and no "assert" does nothing/);
  bad([{ until: [{ tick: 5 }] }], /"until" needs "ticks" or a "sequence"/);
  bad([{ ticks: 5, every: 2 }], /"every" goes with "until"/);
  bad([{ ticks: 5, sequence: [{ ticks: 1 }] }], /"ticks" \(with inputs\) or "sequence", not both/);
  bad([{ move: [1, 0], assert: [{ tick: 0 }] }], /need "ticks"/);
  bad([{ ticks: 5, assert: [{ var: 'x' }] }], /step 1 assert\[0\]: add a comparison/);
  bad(
    [
      { name: 'second', assert: [{ tick: 0 }] },
      { name: 'oops', assert: [{ failed: 'x' }] },
    ],
    /step 2 \("oops"\) assert\[0\]/,
  );
  assert.throws(() => parseTest('tests/a.test.json', JSON.stringify({ steps: [] })), /steps/);
});
