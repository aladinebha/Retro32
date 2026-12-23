import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { isWorkerPath, serveSite, workerCsp } from './site.ts';
import { cleanPath } from './static-server.ts';

test('cleanPath: accepts what a browser sends, refuses every second name for a file', () => {
  const ok: [string, string][] = [
    ['/', '/'],
    ['/play.html', '/play.html'],
    ['/play.html?game=coin-run&hooks=1', '/play.html'],
    ['/game/coin-run/scripts/player.js#x', '/game/coin-run/scripts/player.js'],
    ['/game/', '/game/'],
    ['/a%20b/%C3%A9.js', '/a b/é.js'],
    ['/%252e%252e/x', '/%2e%2e/x'], // a literal name: "%2e%2e", not a dot segment
    ['/a..b/c.js', '/a..b/c.js'],
    ['/.well-known/x', '/.well-known/x'],
  ];
  for (const [target, expected] of ok) assert.equal(cleanPath(target), expected, target);
  const refused = [
    '',
    'play.html',
    '//play.html',
    '//evil.example/x',
    'http://localhost/x',
    '/game/..%2fworker.js',
    '/game/..%2Fworker.js',
    '/game/%2e%2e%2fworker.js',
    '/game/coin-run/..%2f..%2fworker.js',
    '/game/..%5cworker.js',
    '/game/..%5Cworker.js',
    '/game\\..\\worker.js',
    '/a%2fb',
    '/a%2Fb',
    '/a%5cb',
    '/game/../worker.js',
    '/game/./x.js',
    '/game/..',
    '/game//x.js',
    '/game/x.js//',
    '/a%00b',
    '/%E0%A4%A',
    '/%',
  ];
  for (const target of refused) assert.equal(cleanPath(target), undefined, JSON.stringify(target));
});

test('isWorkerPath: the Worker file, the service worker and /game/, however the case', () => {
  for (const p of ['/worker.js', '/Worker.js', '/WORKER.JS', '/sw.js', '/SW.JS', '/game/', '/game/coin-run/scripts/a.js', '/GAME/x.js', '/Game/x']) {
    assert.equal(isWorkerPath(p), true, p);
  }
  for (const p of ['/', '/index.html', '/run.js', '/gamex/a.js', '/worker.js.map', '/sw.js.map', '/sub/worker.js', '/sub/sw.js', '/games/x']) {
    assert.equal(isWorkerPath(p), false, p);
  }
});

test('the runtime origin serves each file with its own policy and has no second name for a file', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'r32-site-'));
  const shellDir = join(dir, 'shell');
  const runtimeDir = join(dir, 'runtime');
  mkdirSync(join(runtimeDir, 'game', 'coin-run', 'scripts'), { recursive: true });
  mkdirSync(shellDir);
  writeFileSync(join(shellDir, 'index.html'), 'shell');
  writeFileSync(join(runtimeDir, 'index.html'), 'runtime');
  writeFileSync(join(runtimeDir, 'run.js'), 'run');
  writeFileSync(join(runtimeDir, 'worker.js'), 'worker');
  writeFileSync(join(runtimeDir, 'game', 'coin-run', 'scripts', 'player.js'), 'script');
  // A game of the tests' own, which the built site does not have.
  const ownDir = join(dir, 'own');
  mkdirSync(ownDir);
  writeFileSync(join(ownDir, 'project.json'), 'own');
  const site = await serveSite({ shellDir, runtimeDir, games: { own: ownDir } });
  try {
    const get = async (path: string) => {
      const r = await fetch(`${site.runtimeOrigin.replace('localhost', '127.0.0.1')}${path}`);
      return { status: r.status, csp: r.headers.get('content-security-policy'), text: await r.text() };
    };
    const strict = workerCsp(site.runtimeOrigin);
    assert.deepEqual(await get('/worker.js'), { status: 200, csp: strict, text: 'worker' });
    assert.deepEqual(await get('/game/coin-run/scripts/player.js'), { status: 200, csp: strict, text: 'script' });
    assert.deepEqual(await get('/game/own/project.json'), { status: 200, csp: strict, text: 'own' }, 'it is served as a built game is');
    assert.equal((await get('/game/own/../coin-run/scripts/player.js')).text, 'script', 'the address is worked out before it is sent');
    assert.equal((await get('/game/own/%2e%2e%2fworker.js')).status, 400);
    assert.equal((await get('/game/own/none.json')).status, 404);
    const page = await get('/run.js');
    assert.equal(page.status, 200);
    assert.notEqual(page.csp, strict);
    assert.match(page.csp ?? '', /^default-src 'none'; script-src 'self'/);
    // Every way of naming the Worker file or the page's script from under /game/ is refused.
    for (const alias of [
      '/game/..%2fworker.js',
      '/game/..%2Frun.js',
      '/game/%2e%2e%2fworker.js',
      '/game/coin-run/..%2f..%2fworker.js',
      '/game/coin-run/scripts/..%2f..%2f..%2frun.js',
      '/game/..%5cworker.js',
    ]) {
      const r = await get(alias);
      assert.equal(r.status, 400, alias);
      assert.equal(r.text, 'bad request', alias);
      assert.equal(r.csp, null, alias);
    }
  } finally {
    await site.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('`node tools/src/serve.ts` starts the shell and the runtime origins', async () => {
  // The command that the README gives, run as a person would run it. It once never
  // finished starting (an entry module awaiting an import of a module that imports
  // it), which no other test noticed because they call `serveSite` themselves.
  const root = fileURLToPath(new URL('../../', import.meta.url));
  const child = spawn(process.execPath, ['tools/src/serve.ts'], {
    cwd: root,
    env: { ...process.env, PORT: '0', RUNTIME_PORT: '0' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let out = '';
  let err = '';
  child.stdout.on('data', (d) => {
    out += d;
  });
  child.stderr.on('data', (d) => {
    err += d;
  });
  let exited: number | null | undefined;
  child.on('exit', (code) => {
    exited = code;
  });
  try {
    const started = /shell: +(http:\/\/127\.0\.0\.1:\d+)\/play\.html[^\n]*\nruntime: +(http:\/\/localhost:\d+)\//;
    const deadline = Date.now() + 15_000;
    while (!started.test(out) && exited === undefined && Date.now() < deadline) await new Promise((r) => setTimeout(r, 50));
    const m = started.exec(out);
    assert.ok(m, `it did not print its two origins (exit ${exited}); stdout: ${out}; stderr: ${err}`);
    assert.doesNotMatch(err, /unsettled|Error/, err);
    // The build output may not exist yet when the unit tests run: any HTTP answer shows the server is listening.
    for (const origin of [m[1], m[2]]) {
      const r = await fetch(`${origin?.replace('localhost', '127.0.0.1')}/play.html`);
      assert.ok(r.status === 200 || r.status === 404, `${origin} answered ${r.status}`);
      await r.arrayBuffer();
    }
  } finally {
    child.kill();
  }
});
