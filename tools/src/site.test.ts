import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { cleanPath } from './serve.ts';
import { isWorkerPath, serveSite, workerCsp } from './site.ts';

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

test('isWorkerPath: the Worker file and /game/, however the case', () => {
  for (const p of ['/worker.js', '/Worker.js', '/WORKER.JS', '/game/', '/game/coin-run/scripts/a.js', '/GAME/x.js', '/Game/x']) {
    assert.equal(isWorkerPath(p), true, p);
  }
  for (const p of ['/', '/index.html', '/run.js', '/gamex/a.js', '/worker.js.map', '/sub/worker.js', '/games/x']) {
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
  const site = await serveSite({ shellDir, runtimeDir });
  try {
    const get = async (path: string) => {
      const r = await fetch(`${site.runtimeOrigin.replace('localhost', '127.0.0.1')}${path}`);
      return { status: r.status, csp: r.headers.get('content-security-policy'), text: await r.text() };
    };
    const strict = workerCsp(site.runtimeOrigin);
    assert.deepEqual(await get('/worker.js'), { status: 200, csp: strict, text: 'worker' });
    assert.deepEqual(await get('/game/coin-run/scripts/player.js'), { status: 200, csp: strict, text: 'script' });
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
