/**
 * The parts of the headless runners that need no browser: the trusted runner
 * against the sample games' recorded playthroughs, the runner server's rules,
 * and the small helpers. The sandbox runner itself is checked against real
 * Chrome by `pnpm runner:check`.
 */
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { type RunFiles, RunnerError, toSegments } from '@retro32/commands/runner';
import { buttonActions, expandInputs, parseProject, type ReplayFile } from '@retro32/runtime';
import { compileOrThrow, compileProject } from '../script-runner.ts';
import { miniProject, scripted } from '../script-test-kit.ts';
import { startRunnerServer } from './runner-server.ts';
import { chromeArgs } from './sandbox-runner.ts';
import { TrustedRunner } from './trusted-runner.ts';

const root = new URL('../../../', import.meta.url).pathname;

async function coinRun(): Promise<RunFiles> {
  const path = `${root}examples/coin-run/project.json`;
  return { project: readFileSync(path, 'utf8'), scripts: await compileProject(path) };
}

test('equal consecutive steps become one segment, and the segments expand to the same steps', () => {
  const a = { buttons: 0, move: [0, 0] as [number, number], look: [0, 0] as [number, number] };
  const b = { buttons: 3, move: [127, 0] as [number, number], look: [0, 0] as [number, number] };
  const segments = toSegments([a, a, a, b, b, a]);
  assert.deepEqual(
    segments.map((s) => [s.steps, s.buttons]),
    [
      [3, 0],
      [2, 3],
      [1, 0],
    ],
  );
  assert.deepEqual(toSegments([]), []);
  const replay = JSON.parse(readFileSync(`${root}tests/replays/coin-run-clear.json`, 'utf8')) as ReplayFile;
  const inputs = expandInputs(replay, buttonActions(parseProject(readFileSync(`${root}examples/coin-run/project.json`, 'utf8')).settings.input));
  const back = toSegments(inputs).flatMap((s) => Array.from({ length: s.steps }, () => ({ buttons: s.buttons, move: s.move, look: s.look })));
  assert.deepEqual(back, inputs);
  assert.ok(toSegments(inputs).length < inputs.length / 10, 'a replay is a few dozen runs of equal steps');
});

test('Chrome starts with the network block, the heap cap, and its own sandbox unless told otherwise', () => {
  const args = chromeArgs(4321, { maxHeapMb: 200, noSandbox: false });
  assert.ok(args.includes('--proxy-server=socks5://127.0.0.1:1'));
  assert.ok(args.includes('--proxy-bypass-list=<-loopback>;127.0.0.1:4321'));
  assert.ok(args.includes('--js-flags=--max-old-space-size=200'));
  assert.ok(!args.includes('--no-sandbox'));
  assert.ok(chromeArgs(1, { maxHeapMb: 1, noSandbox: true, extra: ['--x'] }).includes('--no-sandbox'));
  assert.ok(chromeArgs(1, { maxHeapMb: 1, noSandbox: true, extra: ['--x'] }).includes('--x'));
  assert.ok(!args.some((a) => a.startsWith('--remote-debugging-port')), 'no debugging port: the driver talks to Chrome through a pipe');
});

test('the trusted runner plays a recorded playthrough to the recorded hash, reads its state and closes', async () => {
  const files = await coinRun();
  const replay = JSON.parse(readFileSync(`${root}tests/replays/coin-run-clear.json`, 'utf8')) as ReplayFile;
  const inputs = expandInputs(replay, buttonActions(parseProject(files.project).settings.input));
  const runner = new TrustedRunner();
  const s = await runner.open(files);
  try {
    assert.equal(s.info.runner, 'trusted');
    assert.equal(s.info.stepHz, 60);
    assert.equal(s.info.scripts, 2);
    const out = await s.step(toSegments(inputs));
    assert.deepEqual([out.tick, out.steps, out.complete, out.failure], [inputs.length, inputs.length, true, undefined]);
    assert.equal(await s.hash(), replay.scripted?.hashes.at(-1)?.hash);
    assert.equal(JSON.parse(await s.status()).tick, inputs.length);
    const insp = JSON.parse(await s.inspect({ entities: false, vars: true })) as { tick: number; vars: Record<string, unknown> };
    assert.equal(insp.tick, inputs.length);
    assert.equal(typeof insp.vars.total, 'number');
    assert.deepEqual(await s.logs(), { logs: [], dropped: 0 });
    await assert.rejects(s.screenshot(), (e: unknown) => e instanceof RunnerError && e.code === 'NOT_SUPPORTED');
    await assert.rejects(s.inspect({ has: 'Teleporter' } as never), (e: unknown) => e instanceof RunnerError && e.code === 'INVALID');
    assert.equal(await s.failure(), undefined);
    await assert.rejects(runner.open(files), (e: unknown) => e instanceof RunnerError && /one at a time/.test(e.message), 'one game at a time');
  } finally {
    await s.close();
  }
  await assert.rejects(s.hash(), (e: unknown) => e instanceof RunnerError && e.code === 'CLOSED');
  const again = await runner.open(files);
  assert.match(await again.hash(), /^[0-9a-f]{16}$/, 'a closed game can be followed by a new one');
  assert.equal(JSON.parse(await again.status()).tick, 0, 'and it starts from the beginning');
  await again.close();
});

test('the trusted runner reports a script failure as a result, keeps the game readable, and a game that cannot start as START_FAILED', async () => {
  const build = async (source: string): Promise<RunFiles> => {
    const scripts = await compileOrThrow([{ id: 'boom', file: 'scripts/boom.ts', text: source }]);
    return { project: miniProject({ scripts: ['boom'], entities: [scripted(1, 'Boom', 'boom')] }), scripts };
  };
  const runner = new TrustedRunner();
  const s = await runner.open(
    await build(`import { Behavior, log, time, vars } from 'retro32';
export default class Boom extends Behavior {
  onUpdate() { vars.set('t', time.tick); log.info('tick ' + time.tick); if (time.tick === 5) throw new Error('boom at five'); }
}`),
  );
  const out = await s.step([{ steps: 100, buttons: 0, move: [0, 0], look: [0, 0] }]);
  assert.equal(out.complete, false);
  assert.equal(out.failure?.diagnostic.kind, 'script');
  assert.match(out.failure?.diagnostic.message ?? '', /boom at five/);
  assert.equal(out.failure?.diagnostic.file, 'scripts/boom.ts');
  assert.equal(out.failure?.terminated, false);
  assert.equal(out.tick, 6, 'the failing step is counted: the game stopped during step five');
  assert.equal(out.steps, 6);
  const logs = await s.logs();
  assert.deepEqual(
    logs.logs.map((l) => l.text),
    ['tick 0', 'tick 1', 'tick 2', 'tick 3', 'tick 4', 'tick 5'],
    'the lines written before the failure are kept',
  );
  assert.equal(JSON.parse(await s.inspect({ entities: false, vars: true })).vars.t, 5);
  const again = await s.step([{ steps: 10, buttons: 0, move: [0, 0], look: [0, 0] }]);
  assert.deepEqual([again.steps, again.complete, again.failure?.diagnostic.message], [0, false, out.failure?.diagnostic.message]);
  await s.close();

  await assert.rejects(
    runner.open(await build(`import { Behavior } from 'retro32';\nexport default class Boom extends Behavior { onStart() { throw new Error('no start'); } }`)),
    (e: unknown) => e instanceof RunnerError && e.code === 'START_FAILED' && /no start/.test(e.message) && e.diagnostic?.kind === 'script',
  );
  await assert.rejects(runner.open({ project: '{"not":"a project"}', scripts: [] }), (e: unknown) => e instanceof RunnerError && e.code === 'START_FAILED');
  // After a game that failed to start, the next one starts.
  const ok = await runner.open(await coinRun());
  await ok.close();
});

test('the trusted runner refuses calls that ask for more steps than allowed and stops a long call at its time limit', async () => {
  const runner = new TrustedRunner();
  const s = await runner.open(await coinRun());
  await assert.rejects(
    s.step([{ steps: 5_000_001, buttons: 0, move: [0, 0], look: [0, 0] }]),
    (e: unknown) => e instanceof RunnerError && e.code === 'INVALID',
  );
  const out = await s.step([{ steps: 5_000_000, buttons: 0, move: [0, 0], look: [0, 0] }], { maxWallMs: 50 });
  assert.equal(out.complete, false);
  assert.ok(out.steps > 0 && out.steps < 5_000_000, `${out.steps} steps ran before the limit`);
  assert.equal(out.failure, undefined);
  await s.close();
});

// -- The runner's server -------------------------------------------------------------------------------------

function get(
  origin: string,
  path: string,
  opts: { method?: string; host?: string } = {},
): Promise<{ status: number; headers: Record<string, string | string[] | undefined>; body: string }> {
  const url = new URL(origin);
  return new Promise((ok, fail) => {
    const req = request({ host: url.hostname, port: url.port, path, method: opts.method ?? 'GET', headers: { host: opts.host ?? url.host } }, (res) => {
      let body = '';
      res.on('data', (c) => {
        body += c;
      });
      res.on('end', () => ok({ status: res.statusCode ?? 0, headers: res.headers, body }));
    });
    req.on('error', fail);
    req.end();
  });
}

test("the runner server gives its own files from disk and each run's files from memory, and nothing else", async () => {
  const dir = mkdtempSync(join(tmpdir(), 'retro32-runner-test-'));
  writeFileSync(join(dir, 'runner.html'), '<!doctype html><title>r</title>');
  writeFileSync(join(dir, 'worker.js'), 'export {}');
  writeFileSync(join(dir, 'secret.txt'), 'on disk');
  const server = await startRunnerServer(dir);
  try {
    const files: RunFiles = { project: '{"p":1}', scripts: [{ id: 'a-1', code: 'export default 1', map: '{"m":1}' }] };
    const id = server.add(files);
    assert.match(id, /^run-[0-9a-f]{16}$/);
    const page = await get(server.origin, '/runner.html');
    assert.equal(page.status, 200);
    assert.match(String(page.headers['content-security-policy']), /frame-ancestors 'none'/);
    assert.match(String(page.headers['content-security-policy']), /connect-src 'self'/);
    const project = await get(server.origin, `/game/${id}/project.json`);
    assert.deepEqual([project.status, project.body, project.headers['content-type']], [200, '{"p":1}', 'application/json']);
    assert.match(String(project.headers['content-security-policy']), /connect-src 'none'/, 'game files get the Worker policy');
    const script = await get(server.origin, `/game/${id}/scripts/a-1.js?v=1`);
    assert.deepEqual([script.status, script.body], [200, 'export default 1']);
    assert.equal((await get(server.origin, `/game/${id}/scripts/a-1.js.map`)).body, '{"m":1}');
    const worker = await get(server.origin, '/worker.js');
    assert.match(String(worker.headers['content-security-policy']), /script-src http:\/\/127\.0\.0\.1:\d+\/game\/ 'wasm-unsafe-eval'/);
    for (const [path, status] of [
      [`/game/${id}/scripts/nope.js`, 404],
      [`/game/${id}/secret.txt`, 404],
      [`/game/${id}/scripts/a-1.js/extra`, 404],
      ['/game/other/project.json', 404],
      [`/game/${id}`, 404],
      ['/game/', 404],
      ['/game/..%2fsecret.txt', 400],
      [`/game/${id}/scripts/..%2f..%2fsecret.txt`, 400],
      ['/../secret.txt', 400],
      ['//secret.txt', 400],
      ['/nothing-here', 404],
    ] as const) {
      assert.equal((await get(server.origin, path)).status, status, path);
    }
    assert.equal((await get(server.origin, '/secret.txt')).status, 200, 'files of the runner directory are its own');
    assert.equal((await get(server.origin, '/runner.html', { method: 'POST' })).status, 405);
    assert.equal((await get(server.origin, '/runner.html', { host: 'example.com' })).status, 421);
    assert.equal((await get(server.origin, '/runner.html', { host: `localhost:${server.port}` })).status, 421);
    assert.equal((await get(server.origin, '/runner.html', { host: `127.0.0.1:${server.port + 1}` })).status, 421);
    server.remove(id);
    assert.equal((await get(server.origin, `/game/${id}/project.json`)).status, 404);
    assert.ok(server.requests.length > 10 && server.requests.every((r) => typeof r === 'string'));
  } finally {
    await server.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('run ids: a chosen id must be a plain name and unused, and only a few runs fit at once', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'retro32-runner-test-'));
  const server = await startRunnerServer(dir);
  try {
    const files: RunFiles = { project: '{}', scripts: [] };
    assert.equal(server.add(files, 'my-run'), 'my-run');
    assert.throws(() => server.add(files, 'my-run'), /already registered/);
    for (const bad of ['../x', 'A', 'a/b', '', 'x'.repeat(65), 'a b']) assert.throws(() => server.add(files, bad), /not a run id/, bad);
    for (let i = 0; i < 7; i++) server.add(files);
    assert.throws(() => server.add(files), /at most 8 runs/);
    server.remove('my-run');
    server.add(files);
  } finally {
    await server.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
