/** Replays and tests: the project files that prove a game still behaves the way it did. */

import { evaluate } from '../conditions.ts';
import { defineCommand } from '../define.ts';
import { S } from '../dsl.ts';
import { CommandError } from '../errors.ts';
import { textFiles, textOf } from '../files.ts';
import { formatJson } from '../format.ts';
import { formatReplay, parseReplay, parseTest, REPLAY_SCHEMA, type ReplayFile, type ReplayInput, TEST_SCHEMA, type TestFile } from '../formats.ts';
import type { Json, JsonObject } from '../json.ts';
import type { Failure } from '../runner.ts';
import { HASH_EVERY, heldOf, type Run, type RunnerKind, type RuntimeController, type StepItem } from '../runtime.ts';
import type { Context } from '../types.ts';
import { CONDITION_RESULT, FAILURE, failureJson, runtimeOf } from './runtime.ts';
import { needTx } from './util.ts';

const NAME = S.str({
  pattern: '^[a-z0-9][a-z0-9_-]{0,63}$',
  description: 'A name: lower-case letters, digits, "-" and "_" (at most 64), starting with a letter or digit.',
});
const RUNNER = S.enums(
  ['sandbox', 'trusted'],
  '"sandbox" (default): headless Chrome with the network blocked. "trusted": in the host process with no protection, only if the person who started the host allowed it.',
);
const DEFAULT_TEST_MS = 60_000;

const replayPath = (name: string): string => `replays/${name}.json`;
const testPath = (name: string): string => `tests/${name}.test.json`;

/** The project files of one kind, by name. */
function filesOf(ctx: Context, dir: 'replays' | 'tests'): { name: string; path: string; text: string }[] {
  const suffix = dir === 'replays' ? '.json' : '.test.json';
  const out: { name: string; path: string; text: string }[] = [];
  for (const [path, text] of textFiles(ctx.files)) {
    if (path.startsWith(`${dir}/`) && path.endsWith(suffix)) out.push({ name: path.slice(dir.length + 1, path.length - suffix.length), path, text });
  }
  return out.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

function readFile(ctx: Context, dir: 'replays' | 'tests', name: string): { path: string; text: string } {
  const path = dir === 'replays' ? replayPath(name) : testPath(name);
  const text = textOf(ctx.files, path);
  if (text === undefined) {
    const names = filesOf(ctx, dir).map((f) => f.name);
    const what = dir === 'replays' ? 'replay' : 'test';
    throw new CommandError(
      'NOT_FOUND',
      `there is no ${what} "${name}"; the ${dir} are: ${names.join(', ') || 'none'} (${dir === 'replays' ? 'replay.save' : 'test.write'} makes one)`,
    );
  }
  return { path, text };
}

function checkRunnable(ctx: Context, what: string): void {
  const issues = ctx.doc.validate();
  if (issues.length > 0) {
    throw new CommandError(
      'VALIDATION_FAILED',
      `the project is not valid, so ${what} cannot run it: ${issues.slice(0, 3).join('; ')}${issues.length > 3 ? ` (and ${issues.length - 3} more)` : ''}`,
      {
        issues: issues.slice(0, 20),
      },
    );
  }
}

function allowRunner(ctx: Context, rt: RuntimeController, kind: RunnerKind): void {
  if (kind === 'trusted' && !(ctx.session.allowTrusted && rt.allowTrusted)) {
    throw new CommandError(
      'PERMISSION_DENIED',
      'the trusted runner runs the scripts in the host process with no protection; the person who starts the host has to allow it (retro32 host --allow-trusted) and this session needs to be allowed too. Use the default sandboxed runner.',
    );
  }
}

const stepHzOf = (ctx: Context): number => {
  const settings = ctx.project.settings as { simulation?: { fixedStepHz?: number } } | undefined;
  return settings?.simulation?.fixedStepHz ?? 60;
};

// ---------------------------------------------------------------------------------------------------------------------------------------
// Replays

export const replaySave = defineCommand<{ name: string; description?: string }>({
  name: 'replay.save',
  title: 'Save the run as a replay',
  description:
    'Saves what the running game has been given so far as the replay replays/<name>.json: the inputs of every runtime.step since runtime.run, and the state hash every 60 ticks and at the end. ' +
    'A run that began from a saved game takes that save with it, so a mistake far into a game is played again without everything before it. ' +
    'replay.play runs it again and says whether the game still reaches the same states, so a replay is a check that nothing changed how the game behaves. ' +
    'Refused when no game is running, when it has not run yet, when a script failed, and when the project or its scripts changed since the game started (start it again first).',
  scope: 'edit',
  transactional: true,
  params: S.obj({ name: NAME }, { description: S.str({ max: 500, description: 'What the replay shows.' }) }),
  result: S.obj({ path: S.str(), steps: S.int(1), inputRuns: S.int(1), hashes: S.int(1), replaced: S.bool() }),
  examples: [{ title: 'Save the run that cleared the level', params: { name: 'clear', description: 'Collects every coin and reaches the flag.' } }],
  handler: async (ctx, p) => {
    const tx = needTx(ctx);
    const rt = runtimeOf(ctx);
    const run = rt.need();
    if (run.failure)
      throw new CommandError('INVALID_STATE', 'a script failed in this game, so it is not saved as a replay; fix the script and run the game again');
    if (run.tick === 0) throw new CommandError('INVALID_STATE', 'the game has not run yet: advance it with runtime.step, then save the replay');
    if (run.language !== undefined)
      throw new CommandError(
        'INVALID_STATE',
        `this game is in the language "${run.language}", and a replay is played in the one of the project: start it again without \`language\``,
      );
    if (rt.stale(run, ctx.project, ctx.files))
      throw new CommandError(
        'INVALID_STATE',
        'the project or its scripts changed since the game was started, so this run is not a run of the project as it is: start it again with runtime.run, repeat the inputs and save',
      );
    const hashes = [...run.hashes];
    if (run.tick % HASH_EVERY !== 0) hashes.push({ step: run.tick, hash: await rt.guard(run, () => run.session.hash()) });
    const inputs: ReplayInput[] = run.inputs.map((i) => ({ steps: i.steps, ...heldOf(i) }));
    const total = inputs.reduce((n, i) => n + i.steps, 0);
    if (total !== run.tick) throw new CommandError('INTERNAL', `the recorded inputs cover ${total} steps but the game is at tick ${run.tick}`);
    const file: ReplayFile = {
      ...(p.description ? { description: p.description } : {}),
      simulation: { fixedStepHz: run.stepHz, seed: run.seed },
      ...(run.save ? { save: run.save } : {}),
      inputs,
      hashes,
    };
    const path = replayPath(p.name);
    const text = formatReplay(file);
    parseReplay(path, text);
    const replaced = ctx.files.has(path);
    tx.writeFile(path, text);
    ctx.describe(`${replaced ? 'replace' : 'save'} replay ${p.name} (${run.tick} steps)`);
    return { path, steps: run.tick, inputRuns: inputs.length, hashes: hashes.length, replaced };
  },
});

export const replayList = defineCommand({
  name: 'replay.list',
  title: 'List replays',
  description: 'Lists the replays of the project (replays/*.json): how many steps each runs and whether the file is valid.',
  scope: 'read',
  params: S.obj({}),
  result: S.obj({
    replays: S.arr(
      S.obj({ name: S.str(), path: S.str(), valid: S.bool() }, { steps: S.int(0), hashes: S.int(0), seed: S.int(0), description: S.str(), problem: S.str() }),
    ),
  }),
  handler: (ctx): JsonObject => ({
    replays: filesOf(ctx, 'replays').map((f): JsonObject => {
      try {
        const r = parseReplay(f.path, f.text);
        const steps = r.inputs.reduce((n, i) => n + i.steps, 0);
        return {
          name: f.name,
          path: f.path,
          valid: true,
          steps,
          hashes: r.hashes.length,
          seed: r.simulation.seed,
          ...(r.description ? { description: r.description } : {}),
        };
      } catch (e) {
        if (!(e instanceof CommandError)) throw e;
        return { name: f.name, path: f.path, valid: false, problem: e.message };
      }
    }),
  }),
});

export const replayGet = defineCommand<{ name: string }>({
  name: 'replay.get',
  title: 'Get a replay',
  description:
    'Returns the content of a replay file: the simulation settings, the save it begins from (if it does not begin from the start), the inputs in runs of equal steps, and the state hashes.',
  scope: 'read',
  params: S.obj({ name: NAME }),
  result: S.obj({ name: S.str(), path: S.str(), replay: REPLAY_SCHEMA }),
  handler: (ctx, p) => {
    const f = readFile(ctx, 'replays', p.name);
    return { name: p.name, path: f.path, replay: parseReplay(f.path, f.text) as unknown as JsonObject };
  },
});

export const replayDelete = defineCommand<{ name: string }>({
  name: 'replay.delete',
  title: 'Delete a replay',
  description: 'Deletes a replay file from the project (undo brings it back).',
  scope: 'edit',
  transactional: true,
  params: S.obj({ name: NAME }),
  result: S.obj({ path: S.str() }),
  handler: (ctx, p) => {
    const tx = needTx(ctx);
    const f = readFile(ctx, 'replays', p.name);
    tx.deleteFile(f.path);
    ctx.describe(`delete replay ${p.name}`);
    return { path: f.path };
  },
});

const MISMATCH = S.obj({ step: S.int(1), expected: S.str() }, { actual: S.str(), reason: S.str() });

export const replayPlay = defineCommand<{ name: string; runner?: RunnerKind; maxMs?: number }>({
  name: 'replay.play',
  title: 'Play a replay',
  description:
    'Starts the game fresh (ending the running one) with the seed and the save of the replay, gives it the recorded inputs, and compares the state hash at every recorded step. ' +
    'A game that still behaves the same passes. The hashes were taken every 60 steps and after the last step, so the first hash that differs shows that behaviour changed somewhere before that step (and after the one before it), and a deviation that is gone again before the next hash is not seen. The game stays running at the end, so you can read its state. ' +
    '`maxMs` limits the wall-clock time (default 60000); a replay that does not finish in time is not passed.',
  scope: 'run',
  params: S.obj({ name: NAME }, { runner: RUNNER, maxMs: S.int(100, 600_000) }),
  result: S.obj(
    {
      name: S.str(),
      passed: S.bool(),
      tick: S.int(0),
      expectedSteps: S.int(0),
      complete: S.bool('True if all the recorded inputs were played.'),
      checked: S.int(0, undefined, 'How many recorded hashes were compared.'),
      mismatches: S.arr(MISMATCH, { description: 'The hashes that differ (at most 10).' }),
    },
    { failure: FAILURE, stoppedBecause: S.str(), wallMs: S.num(0) },
  ),
  handler: async (ctx, p) => {
    const rt = runtimeOf(ctx);
    const kind = p.runner ?? 'sandbox';
    allowRunner(ctx, rt, kind);
    const f = readFile(ctx, 'replays', p.name);
    const file = parseReplay(f.path, f.text);
    const hz = stepHzOf(ctx);
    if (file.simulation.fixedStepHz !== hz)
      throw new CommandError(
        'INVALID_STATE',
        `${f.path} was recorded at ${file.simulation.fixedStepHz} steps per second but the project runs at ${hz}; the replay cannot reproduce the game, record it again`,
      );
    checkRunnable(ctx, 'a replay');
    const run = await rt.start(ctx.project, ctx.files, ctx.doc.revision, { runner: kind, seed: file.simulation.seed, save: file.save });
    const items: StepItem[] = file.inputs.map((i) => ({ ticks: i.steps, ...heldOf(i) }));
    const expectedSteps = items.reduce((n, i) => n + i.ticks, 0);
    const r = await rt.step(run, items, { maxWallMs: p.maxMs ?? DEFAULT_TEST_MS });
    const mismatches: JsonObject[] = [];
    let checked = 0;
    for (const h of file.hashes) {
      let got = run.hashes.find((x) => x.step === h.step)?.hash;
      if (got === undefined && h.step === run.tick && !run.failure) got = await rt.guard(run, () => run.session.hash());
      if (got === undefined) {
        if (mismatches.length < 10)
          mismatches.push({ step: h.step, expected: h.hash, reason: `the game never reached step ${h.step} (it stopped at ${run.tick})` });
        continue;
      }
      checked++;
      if (got !== h.hash && mismatches.length < 10) mismatches.push({ step: h.step, expected: h.hash, actual: got });
    }
    return {
      name: p.name,
      passed: r.complete && mismatches.length === 0 && !run.failure,
      tick: run.tick,
      expectedSteps,
      complete: r.complete,
      checked,
      mismatches: mismatches as unknown as Json[],
      stoppedBecause: r.stoppedBecause,
      wallMs: r.wallMs,
      ...(run.failure ? { failure: failureJson(run.failure) } : {}),
    };
  },
});

// ---------------------------------------------------------------------------------------------------------------------------------------
// Tests

export const testWrite = defineCommand<{ name: string; test: JsonObject }>({
  name: 'test.write',
  title: 'Write a test',
  description:
    'Creates or replaces the test tests/<name>.test.json. A test starts the game fresh, or from a `save` (see runtime.saved), and runs its `steps` in order; a step holds inputs for some ticks (`ticks` with `move`, `look`, `buttons`, `press` or `pointer`, or a `sequence`), may wait `until` conditions hold within those ticks, and then checks its `assert` conditions. ' +
    'The first condition that does not hold fails the test, with what was found. The test is checked when written: the shape, the conditions, and the button names against the project. test.run runs it.',
  scope: 'edit',
  transactional: true,
  params: S.obj({ name: NAME, test: TEST_SCHEMA }),
  result: S.obj(
    { path: S.str(), steps: S.int(1), replaced: S.bool(), checks: S.int(0, undefined, 'How many conditions (assert and until) the test holds.') },
    { warning: S.str() },
  ),
  examples: [
    {
      title: 'Walk right and expect to have moved',
      params: {
        name: 'walk',
        test: {
          description: 'The hero walks to the right.',
          steps: [
            { name: 'starts at the left', assert: [{ entity: { name: 'Hero' }, component: 'Transform2D', path: '/position/0', lt: 40 }] },
            {
              name: 'walk for a second',
              ticks: 60,
              move: [127, 0],
              assert: [{ entity: { name: 'Hero' }, component: 'Transform2D', path: '/position/0', gt: 60 }],
            },
          ],
        },
      },
    },
  ],
  handler: (ctx, p) => {
    const tx = needTx(ctx);
    const rt = runtimeOf(ctx);
    const path = testPath(p.name);
    const text = formatJson(p.test);
    const parsed = parseTest(path, text, rt.playedWith(ctx.project));
    const replaced = ctx.files.has(path);
    tx.writeFile(path, text);
    ctx.describe(`${replaced ? 'replace' : 'write'} test ${p.name}`);
    const checks = checksOf(parsed);
    return { path, steps: parsed.steps.length, replaced, checks, ...(checks === 0 ? { warning: `the test was written, but ${UNCHECKED}` } : {}) };
  },
});

export const testList = defineCommand({
  name: 'test.list',
  title: 'List tests',
  description: 'Lists the tests of the project (tests/*.test.json) with the number of steps and whether the file is valid.',
  scope: 'read',
  params: S.obj({}),
  result: S.obj({ tests: S.arr(S.obj({ name: S.str(), path: S.str(), valid: S.bool() }, { steps: S.int(0), description: S.str(), problem: S.str() })) }),
  handler: (ctx): JsonObject => {
    const rt = runtimeOf(ctx);
    const game = rt.playedWith(ctx.project);
    return {
      tests: filesOf(ctx, 'tests').map((f): JsonObject => {
        try {
          const t = parseTest(f.path, f.text, game);
          return { name: f.name, path: f.path, valid: true, steps: t.steps.length, ...(t.description ? { description: t.description } : {}) };
        } catch (e) {
          if (!(e instanceof CommandError)) throw e;
          return { name: f.name, path: f.path, valid: false, problem: e.message };
        }
      }),
    };
  },
});

export const testGet = defineCommand<{ name: string }>({
  name: 'test.get',
  title: 'Get a test',
  description: 'Returns the content of a test file: its description, seed, save and steps, exactly as test.write took them.',
  scope: 'read',
  params: S.obj({ name: NAME }),
  result: S.obj({ name: S.str(), path: S.str(), test: TEST_SCHEMA }),
  handler: (ctx, p) => {
    const f = readFile(ctx, 'tests', p.name);
    return { name: p.name, path: f.path, test: JSON.parse(f.text) as JsonObject };
  },
});

export const testDelete = defineCommand<{ name: string }>({
  name: 'test.delete',
  title: 'Delete a test',
  description: 'Deletes a test file from the project (undo brings it back).',
  scope: 'edit',
  transactional: true,
  params: S.obj({ name: NAME }),
  result: S.obj({ path: S.str() }),
  handler: (ctx, p) => {
    const tx = needTx(ctx);
    const f = readFile(ctx, 'tests', p.name);
    tx.deleteFile(f.path);
    ctx.describe(`delete test ${p.name}`);
    return { path: f.path };
  },
});

const TEST_FAILURE = S.obj(
  {
    step: S.int(0, undefined, 'The step (1-based) that failed; 0 if the test could not start.'),
    tick: S.int(0),
    kind: S.enums(['assert', 'until', 'game', 'time', 'start', 'invalid']),
    message: S.str(),
  },
  {
    stepName: S.str(),
    results: S.arr(CONDITION_RESULT, { description: 'The conditions of the step that did not hold, with what was found.' }),
    failure: FAILURE,
    status: S.free('The game status when the test failed.'),
    logs: S.arr(S.str(), { description: 'The last lines the game logged.' }),
  },
);

const TEST_RESULT = S.obj(
  { name: S.str(), passed: S.bool(), ticks: S.int(0), steps: S.int(0, undefined, 'Steps that passed.'), ms: S.num(0) },
  {
    checks: S.int(0, undefined, 'How many conditions (assert and until) the test holds; 0 means that it passes whatever the game does.'),
    skipped: S.bool('Not run because the time budget of the call ran out.'),
    failure: TEST_FAILURE,
  },
);

interface TestOutcome {
  passed: boolean;
  ticks: number;
  steps: number;
  failure?: JsonObject;
}

/** How many conditions a test holds (`assert` and `until`): a test with none passes whatever the game does. */
function checksOf(test: TestFile): number {
  return test.steps.reduce((n, step) => n + step.assert.length + step.until.length, 0);
}

const UNCHECKED = 'it has no conditions to check (no "assert" and no "until" in any step), so it passes whatever the game does: add an assert';

async function runOneTest(rt: RuntimeController, run: Run, test: TestFile, deadline: number): Promise<TestOutcome> {
  const lastLines = async (): Promise<string[]> => {
    try {
      await rt.collectLogs(run);
      return run.logs.slice(-10).map((l) => `${l.level}${l.tick !== undefined ? ` @${l.tick}` : ''}: ${l.text}`);
    } catch {
      return [];
    }
  };
  const fail = async (index: number, name: string | undefined, kind: string, message: string, extra: JsonObject = {}): Promise<TestOutcome> => {
    let status: JsonObject | undefined;
    try {
      status = ((await rt.glance(run)).status ?? undefined) as JsonObject | undefined;
    } catch {
      // the game cannot be read any more: report without it
    }
    const logs = await lastLines();
    return {
      passed: false,
      ticks: run.tick,
      steps: Math.max(0, index - 1),
      failure: {
        step: index,
        tick: run.tick,
        kind,
        message,
        ...(name ? { stepName: name } : {}),
        ...(status && JSON.stringify(status).length < 2000 ? { status } : {}),
        ...(logs.length > 0 ? { logs } : {}),
        ...extra,
      },
    };
  };
  for (let i = 0; i < test.steps.length; i++) {
    const step = test.steps[i];
    if (!step) continue;
    const index = i + 1;
    if (step.items.length > 0) {
      const left = deadline - performance.now();
      if (left <= 0) return fail(index, step.name, 'time', 'the time budget of this call ran out (run the tests again with a larger maxMs)');
      const r = await rt.step(run, step.items, { ...(step.until.length > 0 ? { until: step.until } : {}), every: step.every ?? 10, maxWallMs: left });
      if (r.failure) return fail(index, step.name, 'game', `the game failed: ${r.failure.diagnostic.message}`, { failure: failureJson(r.failure) });
      if (r.stoppedBecause === 'time') return fail(index, step.name, 'time', 'the time budget of this call ran out (run the tests again with a larger maxMs)');
      if (step.until.length > 0 && r.stoppedBecause !== 'condition') {
        const bad = (r.until ?? []).filter((x) => !x.passed);
        return fail(
          index,
          step.name,
          'until',
          `the conditions did not hold within ${step.items.reduce((n, x) => n + x.ticks, 0)} ticks: ${bad.map((x) => x.message).join('; ') || 'not checked'}`,
          {
            results: bad as unknown as Json[],
          },
        );
      }
    }
    if (step.assert.length > 0) {
      const view = rt.view(run);
      const results = [];
      for (const c of step.assert) results.push(await evaluate(c, view));
      const bad = results.filter((x) => !x.passed);
      if (bad.length > 0) return fail(index, step.name, 'assert', bad.map((x) => x.message).join('; '), { results: bad as unknown as Json[] });
    }
  }
  return { passed: true, ticks: run.tick, steps: test.steps.length };
}

export const testRun = defineCommand<{ name?: string; runner?: RunnerKind; maxMs?: number }>({
  name: 'test.run',
  title: 'Run tests',
  description:
    'Runs one test (`name`) or all tests of the project. Every test starts its own fresh game from the project as it is now, so tests do not affect each other or the game you are running (with the trusted runner, the running game is ended first). ' +
    'A test fails at its first condition that does not hold, and the report says the step, the tick, the condition and what was found, with the game status and the last log lines. ' +
    '`maxMs` is the wall-clock budget of the whole call (default 60000); tests that did not get their turn are reported as skipped.',
  scope: 'run',
  params: S.obj({}, { name: NAME, runner: RUNNER, maxMs: S.int(100, 600_000) }),
  result: S.obj(
    {
      passed: S.bool('True if tests ran, all passed and none was skipped.'),
      ran: S.int(0),
      failed: S.int(0),
      skipped: S.int(0),
      tests: S.arr(TEST_RESULT),
      runner: S.str(),
      ms: S.num(0),
    },
    { note: S.str() },
  ),
  examples: [{ title: 'Run all tests', params: {} }],
  handler: async (ctx, p): Promise<JsonObject> => {
    const rt = runtimeOf(ctx);
    const kind = p.runner ?? 'sandbox';
    allowRunner(ctx, rt, kind);
    const files = filesOf(ctx, 'tests').filter((f) => p.name === undefined || f.name === p.name);
    if (p.name !== undefined && files.length === 0) readFile(ctx, 'tests', p.name);
    if (files.length === 0)
      return { passed: true, ran: 0, failed: 0, skipped: 0, tests: [], runner: kind, ms: 0, note: 'the project has no tests: write some with test.write' };
    checkRunnable(ctx, 'tests');
    const started = performance.now();
    const deadline = started + (p.maxMs ?? DEFAULT_TEST_MS);
    const prepared = await rt.prepare(ctx.project, ctx.files);
    const game = rt.playedWith(ctx.project);
    if (kind === 'trusted' && rt.current?.kind === 'trusted') await rt.stop();
    const tests: JsonObject[] = [];
    const unchecked: string[] = [];
    let failed = 0;
    let skipped = 0;
    for (const f of files) {
      const t0 = performance.now();
      if (t0 >= deadline) {
        skipped++;
        tests.push({ name: f.name, passed: false, skipped: true, ticks: 0, steps: 0, ms: 0 });
        continue;
      }
      let test: TestFile;
      try {
        test = parseTest(f.path, f.text, game);
      } catch (e) {
        if (!(e instanceof CommandError)) throw e;
        failed++;
        tests.push({ name: f.name, passed: false, ticks: 0, steps: 0, ms: 0, failure: { step: 0, tick: 0, kind: 'invalid', message: e.message } });
        continue;
      }
      let outcome: TestOutcome;
      let run: Run | undefined;
      try {
        run = await rt.launch(prepared, ctx.doc.revision, { runner: kind, save: test.save, ...(test.seed !== undefined ? { seed: test.seed } : {}) });
      } catch (e) {
        // Its game does not start, or not from the save that it holds: this test has failed, and the others go on.
        if (e instanceof CommandError && ((e.code === 'RUNNER_FAILED' && /could not start/.test(e.message)) || (e.code === 'VALIDATION_FAILED' && test.save))) {
          failed++;
          const diagnostic = e.data?.diagnostic as Failure['diagnostic'] | undefined;
          tests.push({
            name: f.name,
            passed: false,
            ticks: 0,
            steps: 0,
            ms: Math.round(performance.now() - t0),
            failure: {
              step: 0,
              tick: 0,
              kind: 'start',
              message: e.message,
              ...(diagnostic ? { failure: failureJson({ diagnostic, terminated: true }) } : {}),
            },
          });
          continue;
        }
        throw e;
      }
      try {
        outcome = await runOneTest(rt, run, test, deadline);
      } finally {
        await rt.release(run);
      }
      if (!outcome.passed) failed++;
      const checks = checksOf(test);
      if (outcome.passed && checks === 0) unchecked.push(f.name);
      tests.push({
        name: f.name,
        passed: outcome.passed,
        ticks: outcome.ticks,
        steps: outcome.steps,
        checks,
        ms: Math.round((performance.now() - t0) * 10) / 10,
        ...(outcome.failure ? { failure: outcome.failure } : {}),
      });
    }
    return {
      passed: failed === 0 && skipped === 0,
      ran: files.length - skipped,
      failed,
      skipped,
      tests: tests as unknown as Json[],
      runner: kind,
      ms: Math.round((performance.now() - started) * 10) / 10,
      ...(unchecked.length > 0
        ? {
            note: `${unchecked.length === 1 ? 'the test' : 'the tests'} ${unchecked.map((n) => `"${n}"`).join(', ')} passed without checking anything: ${UNCHECKED}`,
          }
        : {}),
    };
  },
});

export const testingCommands = [replaySave, replayList, replayGet, replayDelete, replayPlay, testWrite, testList, testGet, testDelete, testRun];
