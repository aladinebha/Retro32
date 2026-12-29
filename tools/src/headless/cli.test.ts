/** The command line, run in this process with its streams replaced. */
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';
import { type JsonObject, makeSession } from '@retro32/commands';
import { type CliIo, main } from './cli.ts';
import { createHost } from './host.ts';

const root = new URL('../../../', import.meta.url).pathname;

interface Out {
  code: number;
  stdout: string;
  stderr: string;
}

function io(cwd: string, o: { stdin?: PassThrough; terminal?: PassThrough } = {}): { io: CliIo; out: { stdout: string; stderr: string } } {
  const out = { stdout: '', stderr: '' };
  return {
    out,
    io: {
      stdin: o.stdin ?? new PassThrough(),
      stdout: (t) => {
        out.stdout += t;
      },
      stderr: (t) => {
        out.stderr += t;
      },
      cwd,
      stdinIsTerminal: false,
      terminal: () => o.terminal,
    },
  };
}

async function run(argv: string[], cwd = root, o: { stdin?: PassThrough; terminal?: PassThrough } = {}): Promise<Out> {
  const r = io(cwd, o);
  const code = await main(argv, r.io);
  return { code, ...r.out };
}

function copyExample(t: { after(fn: () => void): void }, name = 'coin-run'): string {
  const dir = mkdtempSync(join(tmpdir(), 'r32-cli-'));
  const from = `${root}examples/${name}`;
  // the example's own tests and replays are left behind: these tests write their own
  cpSync(from, dir, { recursive: true, filter: (path) => !/^\/(tests|replays)(\/|$)/.test(path.slice(from.length)) });
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** Records a playthrough and a test in the folder, the way an agent would, so the command line has something to run. */
async function addTests(dir: string): Promise<void> {
  const host = createHost({ folder: dir, allowTrusted: true });
  const s = makeSession('setup', ['read', 'edit', 'run'], { allowTrusted: true });
  try {
    await host.dispatcher.execute('project.open', {}, s);
    await host.dispatcher.execute('runtime.run', { runner: 'trusted' }, s);
    await host.dispatcher.execute(
      'runtime.step',
      {
        sequence: [
          { ticks: 83, move: [127, 0] },
          { ticks: 25, move: [127, 0], buttons: ['jump'] },
        ],
      },
      s,
    );
    await host.dispatcher.execute('replay.save', { name: 'first-jump' }, s);
    await host.dispatcher.execute(
      'test.write',
      { name: 'coin', test: { steps: [{ name: 'run', ticks: 83, move: [127, 0], assert: [{ var: 'collected', gte: 1 }] }] } },
      s,
    );
    await host.dispatcher.execute('project.save', {}, s);
  } finally {
    await host.close();
  }
}

test('usage: help, unknown commands and bad options', async () => {
  const help = await run(['--help']);
  assert.equal(help.code, 0);
  assert.match(help.stdout, /retro32 test \[folder\]/);
  assert.equal((await run([])).code, 2);
  const unknown = await run(['frobnicate']);
  assert.equal(unknown.code, 2);
  assert.match(unknown.stderr, /unknown command "frobnicate"/);
  assert.equal((await run(['test', '--nope'])).code, 2);
  const scopes = await run(['describe', '--scopes', 'admin']);
  assert.equal(scopes.code, 0, 'describe takes no session scopes');
  const badScopes = await run(['check', '.', '--scopes', 'admin']);
  assert.equal(badScopes.code, 2);
  assert.match(badScopes.stderr, /"admin" is not a scope/);
  const noFolder = await run(['check', '/this/folder/does/not/exist']);
  assert.equal(noFolder.code, 2);
  assert.match(noFolder.stderr, /is not a folder/);
});

test('--allow-trusted is refused for relay, host and mcp: an agent that arrives through them never gets the unprotected runner', async () => {
  for (const command of ['relay', 'host', 'mcp']) {
    const r = await run([command, '.', '--allow-trusted']);
    assert.equal(r.code, 2, `${command}: usage error`);
    assert.match(r.stderr, new RegExp(`--allow-trusted does not apply to \`retro32 ${command}\``));
    assert.match(r.stderr, /always gets the sandboxed runner/);
  }
});

test('describe lists the commands and shows one in full', async () => {
  const list = await run(['describe']);
  assert.equal(list.code, 0);
  assert.match(list.stdout, /retro32 commands \(retro32-commands\/1\), \d+ in all/);
  assert.match(list.stdout, /runtime\.step\s+run\s+/);
  assert.match(list.stdout, /entity\.create\s+edit\s+changes/);
  const one = await run(['describe', 'runtime.step']);
  assert.equal(one.code, 0);
  const command = JSON.parse(one.stdout) as JsonObject;
  assert.equal(command.name, 'runtime.step');
  assert.equal(((command.params as JsonObject).properties as JsonObject).ticks !== undefined, true);
  const missing = await run(['describe', 'nope.nothing']);
  assert.equal(missing.code, 2);
  assert.match(missing.stderr, /METHOD_NOT_FOUND/);
});

test('call runs one command on the project folder', async (t) => {
  const dir = copyExample(t);
  const r = await run(['call', 'scene.list', '--folder', dir]);
  assert.equal(r.code, 0, r.stderr);
  assert.equal(((JSON.parse(r.stdout) as JsonObject).scenes as unknown[]).length, 1);
  const withParams = await run(['call', 'entity.get', '{"scene":"level-1","id":2}', '--folder', dir]);
  assert.equal(withParams.code, 0, withParams.stderr);
  assert.equal(((JSON.parse(withParams.stdout) as JsonObject).entity as JsonObject).name, 'Player');
  const fromStdin = new PassThrough();
  fromStdin.end('{"scene":"level-1","id":2}');
  assert.equal((await run(['call', 'entity.get', '-', '--folder', dir], root, { stdin: fromStdin })).code, 0);
  const notFound = await run(['call', 'entity.get', '{"scene":"level-1","id":999}', '--folder', dir]);
  assert.equal(notFound.code, 1);
  assert.match(notFound.stderr, /^NOT_FOUND: /);
  const badJson = await run(['call', 'scene.list', '{nope', '--folder', dir]);
  assert.equal(badJson.code, 2);
  assert.match(badJson.stderr, /not valid JSON/);
  const denied = await run(['call', 'entity.delete', '{"scene":"level-1","id":2}', '--folder', dir, '--scopes', 'read']);
  assert.equal(denied.code, 1);
  assert.match(denied.stderr, /PERMISSION_DENIED: .*needs the "edit" scope/);
  const noProject = mkdtempSync(join(tmpdir(), 'r32-cli-empty-'));
  t.after(() => rmSync(noProject, { recursive: true, force: true }));
  const created = await run(['call', 'project.create', '{"id":"fresh","name":"Fresh","kind":"2d"}', '--folder', noProject]);
  assert.equal(created.code, 0, created.stderr);
  assert.equal(existsSync(join(noProject, 'project.json')), false, 'a call that is not saved leaves the folder alone');
});

test('check reports the problems of a project and the diagnostics of its scripts', async (t) => {
  const dir = copyExample(t);
  const ok = await run(['check', dir]);
  assert.equal(ok.code, 0, ok.stdout + ok.stderr);
  assert.match(ok.stdout, /project coin-run "Coin Run": 1 scene\(s\), \d+ file\(s\), 2 script\(s\) checked\nok\n/);
  const json = await run(['check', dir, '--json']);
  assert.equal((JSON.parse(json.stdout) as JsonObject).ok, true);

  const settings = JSON.parse(readFileSync(join(dir, 'project.json'), 'utf8')) as { settings: { input: { actions: Record<string, { gamepad?: string[] }> } } };
  settings.settings.input.actions.jump = { gamepad: ['Back'] };
  writeFileSync(join(dir, 'project.json'), JSON.stringify(settings, null, 2));
  const dead = await run(['check', dir]);
  assert.equal(dead.code, 0);
  assert.match(dead.stdout, /note: a key or button does nothing\. jump: gamepad "Back" is not a standard gamepad button and was ignored\nok\n/);

  writeFileSync(
    join(dir, 'scripts/sparkle.ts'),
    "import { Behavior } from 'retro32';\nexport default class Sparkle extends Behavior { onUpdate() { Date.now(); } }\n",
  );
  const bad = await run(['check', dir]);
  assert.equal(bad.code, 1);
  assert.match(bad.stdout, /scripts\/sparkle\.ts:2:\d+ RETRO32-1\d+: /);
  assert.match(bad.stdout, /not ok/);

  const text = readFileSync(join(dir, 'project.json'), 'utf8').replace('"scripts/player.ts"', '"scripts/missing.ts"');
  writeFileSync(join(dir, 'project.json'), text);
  const missing = await run(['check', dir]);
  assert.equal(missing.code, 1);
  assert.match(missing.stdout, /problem: .*scripts\/missing\.ts/);
});

test('test runs the tests and the replays of a project and says which failed and why', async (t) => {
  const dir = copyExample(t);
  const none = await run(['test', dir, '--runner', 'trusted', '--allow-trusted']);
  assert.equal(none.code, 1);
  assert.match(none.stdout, /there are no tests or replays/);
  assert.equal((await run(['test', dir, '--runner', 'trusted', '--allow-trusted', '--allow-empty'])).code, 0);

  await addTests(dir);
  const passed = await run(['test', dir, '--runner', 'trusted', '--allow-trusted']);
  assert.equal(passed.code, 0, passed.stdout + passed.stderr);
  assert.match(passed.stdout, /pass {2}test coin \(.*\): 1 step\(s\), 83 ticks/);
  assert.match(passed.stdout, /pass {2}replay first-jump \(.*\): 108 steps, 2 state hashes match/);
  assert.match(passed.stdout, /2 passed, 0 failed/);
  const json = JSON.parse((await run(['test', dir, '--runner', 'trusted', '--allow-trusted', '--json'])).stdout) as { passed: boolean; results: unknown[] };
  assert.equal(json.passed, true);
  assert.equal(json.results.length, 2);

  // the game changes: a slower player still runs, but not like the recording
  const level = join(dir, 'scenes/level-1.json');
  const text = readFileSync(level, 'utf8').replace('"speed": 110', '"speed": 60');
  assert.notEqual(text, readFileSync(level, 'utf8'));
  writeFileSync(level, text);
  const failed = await run(['test', dir, '--runner', 'trusted', '--allow-trusted']);
  assert.equal(failed.code, 1);
  assert.match(failed.stdout, /FAIL {2}replay first-jump .*the game no longer reaches the recorded state: step 60 expected [0-9a-f]{16}, got [0-9a-f]{16}/);
  assert.match(failed.stdout, /FAIL {2}test coin .*assert in step 1 "run" at tick 83: variable "collected" is at least 1, but it is 0/);
  assert.match(failed.stdout, /0 passed, 2 failed/);
});

test('test with the sandboxed runner, and what happens without permission for the trusted one', async (t) => {
  const dir = copyExample(t);
  await addTests(dir);
  const sandboxed = await run(['test', dir]);
  assert.equal(sandboxed.code, 0, sandboxed.stdout + sandboxed.stderr);
  assert.match(sandboxed.stdout, /runner sandbox/);
  assert.match(sandboxed.stdout, /2 passed, 0 failed/);
  const refused = await run(['test', dir, '--runner', 'trusted']);
  assert.equal(refused.code, 2);
  assert.match(refused.stderr, /with no protection: add --allow-trusted if you trust them/);
  assert.equal((await run(['test', dir, '--runner', 'turbo'])).code, 2);
  assert.equal((await run(['test', dir, '--max-ms', '5'])).code, 2);
});

test('the audit log records every call with hashes of the parameters', async (t) => {
  const dir = copyExample(t);
  const log = join(mkdtempSync(join(tmpdir(), 'r32-audit-')), 'audit.jsonl');
  t.after(() => rmSync(join(log, '..'), { recursive: true, force: true }));
  const r = await run(['call', 'entity.update', '{"scene":"level-1","id":2,"name":"Hero"}', '--folder', dir, '--audit-log', log]);
  assert.equal(r.code, 0, r.stderr);
  const lines = readFileSync(log, 'utf8')
    .trim()
    .split('\n')
    .map((l) => JSON.parse(l) as JsonObject);
  const update = lines.find((l) => l.method === 'entity.update');
  assert.ok(update);
  assert.equal(update.ok, true);
  assert.equal(update.mutates, true);
  assert.match(String(update.paramsHash), /^[0-9a-f]{16}$/);
  assert.equal(JSON.stringify(update).includes('Hero'), false, 'the content of the call is not in the log');
});

test('serve speaks JSON-RPC line by line, and a person approves on the terminal, not through the protocol', async (t) => {
  const dir = copyExample(t);
  const stdin = new PassThrough();
  const terminal = new PassThrough();
  const r = io(dir, { stdin, terminal });
  const done = main(['serve', dir], r.io);
  const send = (message: unknown): void => void stdin.write(`${typeof message === 'string' ? message : JSON.stringify(message)}\n`);
  const lines = (): JsonObject[] =>
    r.out.stdout
      .split('\n')
      .filter(Boolean)
      .map((l) => JSON.parse(l) as JsonObject);
  const waitFor = async (n: number): Promise<JsonObject[]> => {
    for (let i = 0; i < 400 && lines().length < n; i++) await new Promise((x) => setTimeout(x, 10));
    assert.ok(lines().length >= n, `expected ${n} responses, got ${lines().length}: ${r.out.stdout}`);
    return lines();
  };

  send({ jsonrpc: '2.0', id: 1, method: 'project.open', params: {} });
  send('{not json');
  send({ jsonrpc: '2.0', id: 2, method: 'entity.update', params: { scene: 'level-1', id: 2, name: 'Hero' } });
  send({ jsonrpc: '2.0', id: 3, method: 'nope.nothing' });
  send({ jsonrpc: '2.0', id: 4, method: 'project.save', params: {} });
  const first = await waitFor(5);
  assert.equal((first[0]?.result as JsonObject).id, 'coin-run');
  assert.equal((first[1]?.error as JsonObject).code, -32700);
  assert.equal((first[2]?.result as JsonObject).changed, true);
  assert.equal(((first[3]?.error as JsonObject).data as JsonObject).code, 'METHOD_NOT_FOUND');
  // the folder holds the project this session read, so saving it overwrites nothing that changed: no approval needed
  assert.equal((first[4]?.result as JsonObject).saved, true);
  assert.equal(JSON.parse(readFileSync(join(dir, 'scenes/level-1.json'), 'utf8')).entities[1].name, 'Hero');

  // someone else changes the project on disk; saving now overwrites their change, so a person has to say yes
  writeFileSync(join(dir, 'project.json'), readFileSync(join(dir, 'project.json'), 'utf8').replace('"Coin Run"', '"Coin Run (edited elsewhere)"'));
  send({ jsonrpc: '2.0', id: 5, method: 'entity.update', params: { scene: 'level-1', id: 2, name: 'Hero Two' } });
  send({ jsonrpc: '2.0', id: 6, method: 'project.save', params: {} });
  const second = await waitFor(7);
  const required = second[6]?.error as JsonObject;
  assert.equal((required.data as JsonObject).code, 'CONFIRMATION_REQUIRED');
  const id = String(((required.data as JsonObject).confirmation as JsonObject).id);
  assert.match(id, /^c-[0-9a-f]{12}$/);
  assert.match(
    r.out.stderr,
    /retro32 asks for approval \[c-[0-9a-f]{12}\] \(project\.save, session cli\):\n {2}overwrite changes made in .* since this project was opened or last saved\n {2}call: \{\}\nApprove\? \[y\/N\] /,
  );
  // asking again without approval does not get through
  send({ jsonrpc: '2.0', id: 7, method: 'project.save', params: { confirmation: id } });
  const third = await waitFor(8);
  assert.match(String((third[7]?.error as JsonObject).message), /not approved yet|approval/);
  assert.equal(JSON.parse(readFileSync(join(dir, 'project.json'), 'utf8')).name, 'Coin Run (edited elsewhere)');
  // the person answers on the terminal
  terminal.write('y\n');
  for (let i = 0; i < 200 && !/approved\n/.test(r.out.stderr); i++) await new Promise((x) => setTimeout(x, 10));
  send({ jsonrpc: '2.0', id: 8, method: 'project.save', params: { confirmation: id } });
  const fourth = await waitFor(9);
  assert.equal((fourth[8]?.result as JsonObject).saved, true);
  assert.equal(JSON.parse(readFileSync(join(dir, 'project.json'), 'utf8')).name, 'Coin Run');
  stdin.end();
  assert.equal(await done, 0);
});

test('serve without a terminal never approves, and --yes is the person saying yes to everything', async (t) => {
  for (const yes of [false, true]) {
    const dir = copyExample(t);
    const stdin = new PassThrough();
    const r = io(dir, { stdin });
    const done = main(yes ? ['serve', dir, '--yes'] : ['serve', dir], r.io);
    const send = (message: unknown): void => void stdin.write(`${JSON.stringify(message)}\n`);
    const lines = (): JsonObject[] =>
      r.out.stdout
        .split('\n')
        .filter(Boolean)
        .map((l) => JSON.parse(l) as JsonObject);
    const waitFor = async (n: number): Promise<void> => {
      for (let i = 0; i < 400 && lines().length < n; i++) await new Promise((x) => setTimeout(x, 10));
    };
    // create a different project and save it over the one in the folder: that overwrites a project this session never read
    send({ jsonrpc: '2.0', id: 1, method: 'project.create', params: { id: 'other', name: 'Other', kind: '2d' } });
    send({ jsonrpc: '2.0', id: 2, method: 'project.save', params: {} });
    await waitFor(2);
    const required = (lines()[1]?.error as JsonObject).data as JsonObject;
    assert.equal(required.code, 'CONFIRMATION_REQUIRED');
    await new Promise((x) => setTimeout(x, 50));
    send({ jsonrpc: '2.0', id: 3, method: 'project.save', params: { confirmation: (required.confirmation as JsonObject).id } });
    await waitFor(3);
    const third = lines()[2] as JsonObject;
    if (yes) {
      assert.equal((third.result as JsonObject).saved, true);
      assert.equal(JSON.parse(readFileSync(join(dir, 'project.json'), 'utf8')).id, 'other');
    } else {
      assert.ok(third.error, 'without a person, the request is not approved');
      assert.equal(JSON.parse(readFileSync(join(dir, 'project.json'), 'utf8')).id, 'coin-run');
      assert.match(r.out.stderr, /needs a person's approval .* there is no terminal to ask on; it will not be approved/);
    }
    stdin.end();
    assert.equal(await done, 0);
  }
});

test('the example projects ship tests and replays that pass', async () => {
  for (const example of ['coin-run', 'gem-garden']) {
    const r = await run(['test', `examples/${example}`, '--runner', 'trusted', '--allow-trusted']);
    assert.equal(r.code, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /4 passed, 0 failed/);
  }
});

const published = existsSync(`${root}dist/player/player.js`) && existsSync(`${root}dist/headless/runner.js`);

test('publish: plays the game, writes the files, and keeps the key for the next time', { skip: !published && 'needs pnpm build' }, async (t) => {
  const dir = copyExample(t);
  const out = await run(['publish', '.', '--by', 'Somebody', '--page', 'out/game.html', '--cover', 'out/cover.png', '--json'], dir);
  assert.equal(out.code, 0, out.stdout + out.stderr);
  const said = JSON.parse(out.stdout) as { broken: boolean; findings: { code: string }[]; written: { path: string; bytes: number }[] };
  assert.deepEqual(
    said.findings.map((f) => f.code),
    ['PLAYED', 'FILES'],
  );
  assert.deepEqual(
    said.written.map((w) => w.path.slice(dir.length + 1)),
    ['coin-run.zip', 'out/game.html', 'out/cover.png'],
  );
  const key = (): string => (JSON.parse(readFileSync(join(dir, 'project.json'), 'utf8')) as { publish: { key: string } }).publish.key;
  const first = key();
  assert.match(first, /^[a-z0-9]{12}$/);

  // The next version breaks.
  writeFileSync(
    join(dir, 'scripts/player.ts'),
    "import { Behavior, time } from 'retro32';\nexport default class Player extends Behavior {\n  override onUpdate(): void {\n    if (time.tick === 90) throw new Error('the bridge is out');\n  }\n}\n",
  );
  const again = await run(['publish', '.', '--zip', 'next.zip'], dir);
  assert.equal(again.code, 1, again.stdout + again.stderr);
  assert.match(again.stdout, /BROKEN {2}The game breaks after 1\.5 seconds, .*the bridge is out/);
  assert.equal(existsSync(join(dir, 'next.zip')), false);
  assert.equal(key(), first);
});
