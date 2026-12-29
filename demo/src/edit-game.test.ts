import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LIMITS } from '@retro32/scripting/limits';
import { runtimeCommonHeaders, workerCsp } from '@retro32/scripting/policy';
import { answerEdit, EDIT_PATH_PREFIX, type EditCache, editHeaders, editKey, parseEditPath } from './edit-game.ts';
import { type PutGame, problemWithGame } from './edit-store.ts';

const ORIGIN = 'http://localhost:8033';

test('the paths of an edited game: the project, compiled scripts and their maps, and nothing else', () => {
  assert.deepEqual(parseEditPath('/game/edit-a/project.json'), { id: 'edit-a', name: 'project.json', contentType: 'application/json' });
  assert.deepEqual(parseEditPath('/game/edit-a1-b/scripts/Player_2.js'), {
    id: 'edit-a1-b',
    name: 'scripts/Player_2.js',
    contentType: 'text/javascript; charset=utf-8',
  });
  assert.deepEqual(parseEditPath('/game/edit-a/scripts/x-y.js.map'), { id: 'edit-a', name: 'scripts/x-y.js.map', contentType: 'application/json' });
  assert.deepEqual(parseEditPath('/game/edit-a/assets/hero.png'), { id: 'edit-a', name: 'assets/hero.png', contentType: 'image/png' });
  assert.deepEqual(parseEditPath('/game/edit-a/assets/ui/heart_2.png'), { id: 'edit-a', name: 'assets/ui/heart_2.png', contentType: 'image/png' });

  const refused = [
    '/',
    '/game',
    '/game/',
    '/game/edit-a',
    '/game/edit-a/',
    '/game/coin-run/project.json', // a game that ships with the build is not served from here
    '/game/edit-/project.json',
    '/game/edit-A/project.json',
    '/Game/edit-a/project.json',
    '/GAME/EDIT-a/project.json',
    '/game/edit-a/Project.json',
    '/game/edit-a/project.json/',
    '/game/edit-a/project.json/x',
    '/game/edit-a/scripts',
    '/game/edit-a/scripts/',
    '/game/edit-a/scripts/.js',
    '/game/edit-a/scripts/a.ts',
    '/game/edit-a/scripts/a.js.map.map',
    '/game/edit-a/scripts/a.b.js',
    '/game/edit-a/scripts/a/b.js',
    '/game/edit-a/other/a.js',
    '/game/edit-a/assets',
    '/game/edit-a/assets/',
    '/game/edit-a/assets/.png',
    '/game/edit-a/assets/a.svg',
    '/game/edit-a/assets/a.flac',
    '/game/edit-a/assets/a.ogg.js',
    '/game/edit-a/assets/a.png.js',
    '/game/edit-a/assets/A.png',
    '/game/edit-a/assets/../project.json',
    '/game/edit-a/assets/..%2fproject.png',
    '/game/edit-a/assets//a.png',
    '/game/edit-a/assets/a.png/',
    `/game/edit-a/assets/${'a/'.repeat(6)}b.png`,
    '/game/edit-a/../worker.js',
    '/game/edit-a/./project.json',
    '/game/edit-a/%2e%2e/worker.js',
    '/game/edit-a/..%2fworker.js',
    '/game/edit-a/scripts/..%2f..%2fproject.json',
    '/game/edit-a%2f..%2fx/project.json',
    '/game/edit-a/%70roject.json', // percent-encoded letters are another spelling of the same file
    '/game/edit-a/scripts/a%2ejs',
    '/game/edit-a\\project.json',
    '//game/edit-a/project.json',
    '/game//edit-a/project.json',
    '/game/edit-a/project.json\0',
    '/game/edit-a/scripts/a.js\n',
    `/game/edit-${'a'.repeat(60)}/project.json`,
    `/game/edit-a/scripts/${'a'.repeat(65)}.js`,
  ];
  for (const p of refused) assert.equal(parseEditPath(p), undefined, JSON.stringify(p));
});

/** A cache that holds what a runtime page stored, by key. */
function fakeCache(files: Record<string, string>): EditCache & { asked: string[] } {
  const asked: string[] = [];
  return {
    asked,
    async match(key: string) {
      asked.push(key);
      const body = files[key];
      return body === undefined ? undefined : new Response(body, { headers: { 'content-type': 'text/plain' } });
    },
  };
}

test('the service worker answers from the cache with the headers of a file under /game/, and never from the network', async () => {
  const cache = fakeCache({
    [editKey(ORIGIN, 'edit-a', 'project.json')]: '{"name":"A"}',
    [editKey(ORIGIN, 'edit-a', 'scripts/p.js')]: 'export default class {}',
  });
  const project = await answerEdit('GET', '/game/edit-a/project.json', ORIGIN, cache);
  assert.equal(project.status, 200);
  assert.equal(await project.text(), '{"name":"A"}');
  assert.equal(project.headers.get('content-type'), 'application/json');

  const script = await answerEdit('GET', '/game/edit-a/scripts/p.js', ORIGIN, cache);
  assert.equal(script.status, 200);
  assert.equal(script.headers.get('content-type'), 'text/javascript; charset=utf-8', 'a module script needs a JavaScript type');
  for (const [name, value] of Object.entries(editHeaders(ORIGIN, 'text/javascript; charset=utf-8'))) assert.equal(script.headers.get(name), value, name);
  assert.equal(script.headers.get('content-security-policy'), workerCsp(ORIGIN), 'the Worker policy, as for the files a server sends');
  assert.equal(script.headers.get('cache-control'), 'no-store');
  assert.equal(script.headers.get('cross-origin-resource-policy'), 'same-origin');
  assert.equal(script.headers.get('x-content-type-options'), 'nosniff');
  for (const [name, value] of Object.entries(runtimeCommonHeaders())) assert.equal(script.headers.get(name), value, name);

  const head = await answerEdit('HEAD', '/game/edit-a/scripts/p.js', ORIGIN, cache);
  assert.equal(head.status, 200);
  assert.equal(await head.text(), '', 'HEAD has no body');
});

test('what is not stored is a 404, a path that names no file is a 400, a method other than GET and HEAD is a 405', async () => {
  const cache = fakeCache({ [editKey(ORIGIN, 'edit-a', 'project.json')]: '{}' });
  const notStored = await answerEdit('GET', '/game/edit-b/project.json', ORIGIN, cache);
  assert.equal(notStored.status, 404);
  assert.equal(notStored.headers.get('content-security-policy'), workerCsp(ORIGIN), 'an error carries the policy too');
  assert.equal((await answerEdit('GET', '/game/edit-a/scripts/missing.js', ORIGIN, cache)).status, 404);
  assert.equal(cache.asked.length, 2, 'only well-formed names were looked up');

  const before = cache.asked.length;
  for (const p of [
    '/game/edit-a/../worker.js',
    '/game/edit-a/..%2fworker.js',
    '/game/edit-a/scripts/x%2fy.js',
    '/game/edit-/project.json',
    '/game/edit-a/%70roject.json',
  ]) {
    assert.equal((await answerEdit('GET', p, ORIGIN, cache)).status, 400, p);
  }
  assert.equal(cache.asked.length, before, 'a path that is not a file name never reaches the cache');

  for (const method of ['POST', 'PUT', 'DELETE', 'PATCH']) {
    const r = await answerEdit(method, '/game/edit-a/project.json', ORIGIN, cache);
    assert.equal(r.status, 405, method);
    assert.equal(r.headers.get('allow'), 'GET, HEAD');
  }
  assert.equal(cache.asked.length, before, 'a refused method never reaches the cache');
});

test('the service worker only claims paths below /game/edit-', () => {
  assert.equal(EDIT_PATH_PREFIX, '/game/edit-');
  for (const p of ['/run.html', '/worker.js', '/sw.js', '/game/coin-run/project.json', '/game/', '/retro32_ffi.wasm', '/config.json'])
    assert.ok(!p.startsWith(EDIT_PATH_PREFIX), p);
});

const put = (over: Partial<PutGame> = {}): PutGame => ({ type: 'putGame', game: 'edit-a', project: '{}', scripts: [], ...over });

test('a game the editor hands over is checked for sizes in bytes and for one script per id', () => {
  assert.equal(problemWithGame(put()), undefined);
  assert.equal(
    problemWithGame(
      put({
        scripts: [
          { id: 'a', code: 'x' },
          { id: 'b', code: 'y', map: '{}' },
        ],
      }),
    ),
    undefined,
  );
  assert.match(
    problemWithGame(
      put({
        scripts: [
          { id: 'a', code: 'x' },
          { id: 'a', code: 'y' },
        ],
      }),
    ) ?? '',
    /"a" was sent twice/,
  );
  // 100,000 characters of three bytes each: within the character limit of the message, over the byte limit of a script.
  assert.match(problemWithGame(put({ scripts: [{ id: 'a', code: '€'.repeat(100_000) }] })) ?? '', /"a" is 300000 bytes; the limit is 262144/);
  const big = 'x'.repeat(LIMITS.scriptBytes);
  assert.match(problemWithGame(put({ scripts: Array.from({ length: 9 }, (_, i) => ({ id: `s${i}`, code: big })) })) ?? '', /scripts total 2359296 bytes/);
  const map = 'm'.repeat(LIMITS.editMapChars);
  assert.match(problemWithGame(put({ scripts: [0, 1, 2, 3, 4].map((i) => ({ id: `s${i}`, code: '', map })) })) ?? '', /source maps total 10485760 characters/);
  const picture = { source: 'assets/a.png', data: new Uint8Array(3) };
  assert.equal(problemWithGame(put({ pictures: [picture] })), undefined);
  assert.match(problemWithGame(put({ pictures: [picture, picture] })) ?? '', /the file "assets\/a\.png" was sent twice/);
  const most = new Uint8Array(LIMITS.editPictureBytes);
  assert.match(
    problemWithGame(put({ pictures: Array.from({ length: 16 }, (_, i) => ({ source: `assets/p${i}.png`, data: most })) })) ?? '',
    /pictures, models and sounds total 285212672 bytes; the limit is 268435456/,
  );
  const sound = { source: 'assets/a.ogg', data: new Uint8Array(3) };
  assert.equal(problemWithGame(put({ pictures: [picture], sounds: [sound] })), undefined);
  assert.match(problemWithGame(put({ sounds: [sound, sound] })) ?? '', /the sound "assets\/a\.ogg" was sent twice/);
});
