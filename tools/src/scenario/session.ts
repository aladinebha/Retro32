/**
 * One game, built and verified by an agent that only has the MCP tools: the same steps for the 2D and the 3D game.
 * The game itself (its scripts, entities, playing style and tests) comes from a `GameDef`.
 */
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { readAsOneFile } from '../one-file.ts';
import type { Report } from './report.ts';
import { type Agent, type JsonObject, runCli, Stack } from './stack.ts';

export interface Command {
  method: string;
  params: JsonObject;
}

export interface PlayResult {
  /** The status the game reported when the agent stopped playing. */
  status: JsonObject;
  /** How many times the agent looked at the game (runtime.state) before it decided what to do. */
  decisions: number;
  /** What the agent did, in a line. */
  summary: string;
}

/** What a recorded replay holds, as the agent turns it into the steps of a test. */
export interface ReplayInputs {
  ticks: number;
  sequence: JsonObject[];
}

export interface GameDef {
  /** The project id; also the folder under examples/ that holds what the agent saved. */
  readonly id: string;
  readonly name: string;
  readonly kind: '2d' | '3d';
  /** The script files the agent writes (names inside scripts/) and the asset id each one gets. */
  readonly scripts: readonly { file: string; asset: string }[];
  /** The game variables that the scripts keep, each declared once. */
  readonly variables: Readonly<Record<string, 'int' | 'bool' | 'list'>>;
  /** The commands that create the assets, the scene and the entities. They run as one batch, so as one change. */
  build(): Command[];
  /** What the replay of the winning playthrough shows. */
  readonly winDescription: string;
  /** The agent plays the game, using only runtime.state and runtime.step, until it is won. */
  play(agent: Agent): Promise<PlayResult>;
  /** The tests the agent writes after its playthrough, from the inputs of the replay it recorded. */
  tests(replay: ReplayInputs): { name: string; test: JsonObject }[];
  /** A bug the agent introduces on purpose, to see the tests notice: a script text that is replaced. */
  readonly bug: { script: string; from: string; to: string; failing: string };
  /** Checks only this game has; the session is open and the project not yet saved. */
  extra?(ctx: SessionContext): Promise<void>;
}

export interface SessionContext {
  readonly report: Report;
  readonly stack: Stack;
  readonly agent: Agent;
  readonly folder: string;
  readonly section: string;
  readonly game: GameDef;
}

export interface Environment {
  readonly report: Report;
  /** A new folder for this run. */
  readonly work: string;
  /** The repository root. */
  readonly repo: string;
  /** Replace the examples/ folder of the game by what the agent saved. */
  readonly update: boolean;
}

const PNG_SIGNATURE = '89504e470d0a1a0a';

const REQUIRED_TOOLS = [
  'project.create',
  'project.schema',
  'script.getApi',
  'script.write',
  'script.read',
  'commands.batch',
  'project.validate',
  'runtime.run',
  'runtime.state',
  'runtime.step',
  'runtime.screenshot',
  'replay.save',
  'replay.get',
  'replay.play',
  'test.write',
  'test.run',
  'history.undo',
  'project.save',
];

function sha(data: Buffer | string): string {
  return createHash('sha256').update(data).digest('hex').slice(0, 16);
}

/** Every file below a folder, with its path relative to it. */
export function filesOf(dir: string): string[] {
  const out: string[] = [];
  const walk = (d: string): void => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (e.isDirectory()) walk(p);
      else out.push(relative(dir, p).split('\\').join('/'));
    }
  };
  walk(dir);
  return out.sort();
}

function num(v: unknown): number {
  return typeof v === 'number' ? v : Number.NaN;
}

export interface SessionStats {
  game: string;
  calls: number;
  /** Calls the relay's rate limit turned away; the agent waited and asked again. */
  limited: number;
  timings: { tool: string; ms: number }[];
}

export async function runGame(game: GameDef, env: Environment): Promise<SessionStats> {
  const { report } = env;
  const section = game.kind;
  const folder = join(env.work, game.id);
  mkdirSync(folder, { recursive: true });
  const example = join(env.repo, 'examples', game.id);
  const stack = await Stack.start({ folder, scopes: 'read,edit,run', logDir: env.work, name: game.id });
  const { agent } = stack;
  const ctx: SessionContext = { report, stack, agent, folder, section, game };
  try {
    // 1. What the agent can do.
    const names = agent.tools.map((t) => t.name);
    const missing = REQUIRED_TOOLS.filter((n) => !names.includes(n));
    report.check(
      section,
      'the agent sees the tools it needs',
      missing.length === 0,
      missing.length ? `missing: ${missing.join(', ')}` : `${names.length} tools, over MCP ${agent.era}`,
    );

    // 2. A new project; the agent learns the script API and the component fields from the tools themselves.
    const created = await agent.must('project.create', { kind: game.kind, name: game.name, id: game.id });
    report.check(
      section,
      'project.create makes the project',
      created.id === game.id && created.kind === game.kind,
      `id ${String(created.id)}, revision ${String(created.revision)}`,
    );
    const api = await agent.must('script.getApi', {});
    report.check(
      section,
      'script.getApi describes the script API',
      String(api.declarations).includes("declare module 'retro32'"),
      `${String(api.declarations).length} characters of declarations`,
    );
    const parts = await agent.must('project.schema', { part: 'components' });
    const components = (parts.components as { name: string }[]).map((c) => c.name);
    report.check(
      section,
      'project.schema lists the components',
      components.includes(game.kind === '2d' ? 'SpriteRenderer' : 'MeshRenderer'),
      `${components.length} components`,
    );

    // 3. The variables and the scripts, as one change; the compiler's diagnostics come back with it.
    const read = (file: string): string => readFileSync(join(example, 'scripts', file), 'utf8');
    const scriptBatch = await agent.must('commands.batch', {
      commands: [
        ...Object.entries(game.variables).map(([id, type]) => ({ method: 'variable.set', params: { id, type } })),
        ...game.scripts.map((s) => ({ method: 'script.write', params: { path: `scripts/${s.file}`, source: read(s.file), asset: s.asset } })),
      ],
    });
    const diagnostics = (scriptBatch.results as { diagnostics?: unknown[] }[]).flatMap((r) => r.diagnostics ?? []);
    report.check(section, 'the scripts compile', diagnostics.length === 0, `${game.scripts.length} scripts, ${diagnostics.length} diagnostics`);

    // 4. Assets, scene and entities as one atomic change.
    const before = num(scriptBatch.revision);
    const commands = game.build();
    const built = await agent.must('commands.batch', { ifRevision: before, commands: commands as unknown as JsonObject[] });
    report.check(
      section,
      'one batch builds the whole scene',
      num(built.count) === commands.length && num(built.revision) === before + 1,
      `${String(built.count)} commands, revision ${before} to ${String(built.revision)}`,
    );
    const stale = await agent.call('project.update', { ifRevision: before, name: game.name });
    report.check(
      section,
      'ifRevision refuses a change made on an old revision',
      stale.error?.code === 'REVISION_CONFLICT',
      stale.error?.code ?? 'it was accepted',
    );
    const valid = await agent.must('project.validate', {});
    const scriptsOk = await agent.must('script.validate', {});
    report.check(
      section,
      'the project and its scripts validate',
      valid.valid === true && scriptsOk.ok === true,
      `${String(valid.total)} problems, ${String(scriptsOk.checked)} scripts checked`,
    );

    // 5. Run it, look at it, play it.
    const run = await agent.must('runtime.run', {});
    report.check(
      section,
      'runtime.run starts the game in the sandbox',
      run.runner === 'sandbox' && run.tick === 0,
      `runner ${String(run.runner)}, ${String(run.scripts)} scripts, ${String(run.ms)} ms`,
    );
    const first = await agent.call('runtime.screenshot', {});
    const played = await game.play(agent);
    report.check(section, 'the agent wins the game by playing it', played.status.won === true, `${played.summary}; status ${JSON.stringify(played.status)}`);
    const last = await agent.call('runtime.screenshot', {});
    const shot = (o: typeof first): boolean =>
      o.ok && o.image !== undefined && o.image.subarray(0, 8).toString('hex') === PNG_SIGNATURE && o.image.length > 4000;
    report.check(
      section,
      'screenshots are real pictures and the picture changed',
      shot(first) && shot(last) && sha(first.image ?? '') !== sha(last.image ?? ''),
      `${first.image?.length ?? 0} and ${last.image?.length ?? 0} bytes; what they show is not judged by this script`,
    );
    if (last.image) writeFileSync(join(env.work, `${game.id}-won.png`), last.image);

    // 6. A replay of what it did, and tests written from it.
    const saved = await agent.must('replay.save', { name: 'win', description: game.winDescription });
    report.check(
      section,
      'replay.save records the playthrough',
      num(saved.steps) > 0 && num(saved.hashes) > 1,
      `${String(saved.steps)} steps, ${String(saved.inputRuns)} input runs, ${String(saved.hashes)} state hashes`,
    );
    const got = (await agent.must('replay.get', { name: 'win' })).replay as {
      inputs: { steps: number; move?: number[]; look?: number[]; buttons?: string[] }[];
    };
    const sequence = got.inputs.map((run) => {
      const item: JsonObject = { ticks: run.steps };
      if (run.move && (run.move[0] !== 0 || run.move[1] !== 0)) item.move = run.move;
      if (run.look && (run.look[0] !== 0 || run.look[1] !== 0)) item.look = run.look;
      if (run.buttons?.length) item.buttons = run.buttons;
      return item;
    });
    const tests = game.tests({ ticks: got.inputs.reduce((n, r) => n + r.steps, 0), sequence });
    const written = await agent.must('commands.batch', {
      commands: tests.map((t) => ({ method: 'test.write', params: { name: t.name, test: t.test } })),
    });
    report.check(section, 'test.write stores the tests', num(written.count) === tests.length, tests.map((t) => t.name).join(', '));
    const ran = await agent.must('test.run', {});
    const result = (ran.tests as { name: string; passed: boolean; ticks: number }[])
      .map((t) => `${t.name} ${t.passed ? 'pass' : 'FAIL'} (${t.ticks} ticks)`)
      .join('; ');
    report.check(
      section,
      'test.run: every test passes',
      ran.passed === true && num(ran.ran) === tests.length,
      `${String(ran.ran)} ran, ${String(ran.failed)} failed in ${String(ran.ms)} ms: ${result}`,
    );
    const again = await agent.must('replay.play', { name: 'win' });
    report.check(
      section,
      'replay.play reproduces every recorded state hash',
      again.passed === true && num(again.checked) > 1 && (again.mismatches as unknown[]).length === 0,
      `${String(again.checked)} hashes compared over ${String(again.tick)} ticks`,
    );

    // 7. The tests must be able to fail: a bug is introduced, noticed, and taken back.
    const source = String((await agent.must('script.read', { path: `scripts/${game.bug.script}` })).source);
    const buggy = source.replace(game.bug.from, game.bug.to);
    report.check(
      section,
      'the bug to introduce can be applied to the script',
      buggy !== source,
      `"${game.bug.from}" becomes "${game.bug.to}" in ${game.bug.script}`,
    );
    await agent.must('script.write', { path: `scripts/${game.bug.script}`, source: buggy });
    const broken = await agent.must('test.run', {});
    const failing = (broken.tests as { name: string; passed: boolean; failure?: { message: string; tick: number; step: number } }[]).filter((t) => !t.passed);
    const wanted = failing.find((t) => t.name === game.bug.failing);
    report.check(
      section,
      'with the bug the tests fail and say where',
      broken.passed === false && wanted !== undefined,
      wanted?.failure
        ? `${wanted.name} failed at step ${wanted.failure.step}, tick ${wanted.failure.tick}: ${wanted.failure.message}`
        : `failed: ${failing.map((t) => t.name).join(', ') || 'none'}`,
    );
    const undone = await agent.must('history.undo', {});
    const healed = await agent.must('test.run', {});
    report.check(
      section,
      'history.undo takes the bug back and the tests pass again',
      healed.passed === true && num(healed.ran) === tests.length,
      `undone: ${(undone.undone as string[]).join('; ')}`,
    );

    // 8. What only this game checks (the approval of a deletion), then the save.
    if (game.extra) await game.extra(ctx);
    const final = await agent.must('project.save', {});
    const onDisk = filesOf(folder);
    report.check(
      section,
      'project.save writes the project to its folder',
      final.saved === true && num(final.files) === onDisk.length,
      `${String(final.files)} files, ${String(final.bytes)} bytes (${onDisk.length} files on disk)`,
    );
    await agent.must('runtime.stop', {});

    // 9. The audit logs: calls and decisions, with hashes and no content.
    await stack.stop();
    const relayLog = readFileSync(stack.relayAuditLog, 'utf8');
    const hostLog = readFileSync(stack.hostAuditLog, 'utf8');
    const events = relayLog
      .split('\n')
      .filter(Boolean)
      .map((l) => JSON.parse(l) as { event: string });
    const count = (e: string): number => events.filter((x) => x.event === e).length;
    // Every line of every script that is long enough to be distinctive (30 characters), as it is written and as JSON would escape it.
    let linesChecked = 0;
    const leaked: string[] = [];
    for (const s of game.scripts) {
      for (const line of read(s.file).split('\n')) {
        const plain = line.trim();
        if (plain.length < 30) continue;
        linesChecked++;
        const escaped = JSON.stringify(plain).slice(1, -1);
        if ([relayLog, hostLog].some((log) => log.includes(plain) || log.includes(escaped))) leaked.push(`${s.file}: ${plain.slice(0, 40)}`);
      }
    }
    const hostEntries = hostLog.split('\n').filter(Boolean).length;
    report.check(
      section,
      'the relay and host audit logs record calls without their content',
      count('call') > 20 && count('call') === count('result') && leaked.length === 0 && hostEntries >= count('call'),
      `relay: ${count('call')} calls, ${count('result')} results, ${count('limited')} turned away by the rate limit; host: ${hostEntries} entries; ${linesChecked} script lines of 30 or more characters looked for in both logs, found: ${leaked.length}`,
    );
  } finally {
    await stack.stop();
  }
  const stats: SessionStats = { game: game.id, calls: agent.calls, limited: agent.limited, timings: agent.timings };

  // 10. Without the relay: what a CI job does with the folder the agent saved.
  const check = await runCli(['check', folder]);
  report.check(section, 'retro32 check accepts the saved project', check.code === 0, check.out.trim().split('\n').slice(-2).join(' | '));
  const ci = await runCli(['test', folder]);
  const tail = ci.out.trim().split('\n').pop() ?? '';
  report.check(section, 'retro32 test (no relay, no editor) passes on the saved folder', ci.code === 0 && /\b0 failed/.test(tail), `exit ${ci.code}: ${tail}`);
  const broken = join(env.work, `${game.id}-with-bug`);
  cpSync(folder, broken, { recursive: true });
  const bugFile = join(broken, 'scripts', game.bug.script);
  writeFileSync(bugFile, readFileSync(bugFile, 'utf8').replace(game.bug.from, game.bug.to));
  const red = await runCli(['test', broken]);
  report.check(
    section,
    'the same command fails on a copy with the bug (exit code 1)',
    red.code === 1 && /FAIL\s/.test(red.out),
    `exit ${red.code}: ${red.out.trim().split('\n').pop() ?? ''}`,
  );

  // 11. A repeat of the run saves what examples/ holds. Those files were produced by an earlier run of this same scenario (with --update), so this
  // shows that the run is repeatable and the saved bytes do not drift; it does not show that the games are good (the tests and the replays do).
  // (The scripts the scenario types are read from examples/<id>/scripts, so for them this is a round trip through the whole stack, not a comparison with an independent copy.)
  // The examples are kept with the whole project in one file (`one-file.ts`), so what was saved is put into that form.
  const saved = await readAsOneFile(folder);
  const kept = new Map(existsSync(example) ? filesOf(example).map((f) => [f, readFileSync(join(example, f))]) : []);
  const differs = [...new Set([...saved.keys(), ...kept.keys()])].filter((f) => !kept.get(f)?.equals(saved.get(f) ?? new Uint8Array()));
  if (env.update && differs.length) {
    for (const [f, bytes] of saved) {
      mkdirSync(dirname(join(example, f)), { recursive: true });
      writeFileSync(join(example, f), bytes);
    }
    report.check(section, `examples/${game.id} updated from what the agent saved`, true, `${differs.length} files differed: ${differs.join(', ')}`);
  } else {
    report.check(
      section,
      `a repeat run saves exactly the files kept in examples/${game.id} (repeatability, not quality)`,
      differs.length === 0,
      differs.length
        ? `differs: ${differs.join(', ')} (run with --update to take the new files)`
        : `${saved.size} files, ${[...saved.values()].reduce((n, b) => n + b.length, 0)} bytes`,
    );
  }
  return stats;
}
