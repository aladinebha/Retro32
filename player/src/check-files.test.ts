import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ProjectFile } from '@retro32/runtime';
import { checkFiles, checkPage } from './check-files.ts';
import { type GameParts, type PageParts, packAsOneFile, packForWebsite } from './pack.ts';

const page: PageParts = {
  script: 'let a = "http://www.w3.org/2000/svg";',
  style: 'a{}',
  worker: 'let w;',
  jolt: 'let j;',
  effekseer: 'let e;',
  core: new Uint8Array([0, 97, 115, 109]),
  licences: 'See https://example.org',
};
const game: GameParts = {
  project: { id: 'my-game', name: 'My game', assets: [{ id: 'a', kind: 'atlas', source: 'assets/a.png' }], settings: {} } as unknown as ProjectFile,
  scripts: [{ id: 'hero', code: '// a comment\nexport default 1' }],
  files: new Map([['assets/a.png', new Uint8Array([1, 2, 3])]]),
  about: { key: 'k' },
  cover: { width: 4, height: 2, data: new Uint8Array(32).fill(200) },
};
const bytes = (text: string): Uint8Array => new TextEncoder().encode(text);
const codes = async (change: (files: Map<string, Uint8Array>) => void = () => undefined): Promise<string[]> => {
  const files = await packForWebsite(game, page);
  change(files);
  return checkFiles(files).map((f) => `${f.level} ${f.code}${f.where ? ` ${f.where}` : ''}`);
};

test('a game as it is packed is good', async () => {
  assert.deepEqual(await codes(), ['good FILES']);
  assert.deepEqual(checkPage(await packAsOneFile(game, page)), []);
});

test('something is missing or another file than the page expects', async () => {
  for (const path of ['assets/a.png', 'core.wasm', 'player.js', 'cover.png', 'scripts/hero.js', 'game.json'])
    assert.deepEqual(await codes((f) => void f.delete(path)), [`stop MISSING ${path}`], path);
  assert.deepEqual(await codes((f) => void f.set('worker.js', bytes('let wx;'))), ['stop CHANGED worker.js']);
  assert.ok((await codes((f) => void f.delete('index.html'))).includes('stop NO_PAGE index.html'));
  const one = await packAsOneFile(game, page);
  assert.deepEqual(
    checkPage(one.replace('data-file="core.wasm"', '')).map((f) => f.where),
    ['core.wasm'],
  );
});

test('keys that do nothing are told', async () => {
  const project = { ...game.project, settings: { input: { actions: { move: { keys: ['WASD', 'Arrows'] } } } } } as unknown as ProjectFile;
  const found = checkFiles(await packForWebsite({ ...game, project }, page));
  assert.deepEqual(
    found.map((f) => `${f.level} ${f.code}`),
    ['look KEYS', 'good FILES'],
  );
});

test('something has no business there', async () => {
  assert.deepEqual(await codes((f) => void f.set('player.js.map', bytes('{}'))), ['stop SOURCE_MAP player.js.map']);
  for (const [text, code] of [
    ['//# sourceMappingURL=a.map', 'SOURCE_MAP'],
    ['window.retro32Play = 1', 'TEST_SWITCH'],
    ['fetch("https://evil.example/x")', 'OUTSIDE'],
    ['import("//cdn.example.com/x.js")', 'OUTSIDE'],
    ['new WebSocket(`wss://live.example.com`)', 'OUTSIDE'],
  ] as const)
    assert.deepEqual(await codes((f) => void f.set('more.js', bytes(text))), [`stop ${code} more.js`], text);
  // A script of the game cannot reach it anyway, so its author only hears of it.
  const files = await packForWebsite({ ...game, scripts: [{ id: 'hero', code: 'let a = "https://example.com"' }] }, page);
  assert.deepEqual(
    checkFiles(files).map((f) => `${f.level} ${f.code} ${f.where ?? ''}`.trim()),
    ['look OUTSIDE script:hero', 'good FILES'],
  );
});

test('what itch.io does not take', async () => {
  const many = (n: number) => (f: Map<string, Uint8Array>) => {
    for (let i = f.size; i < n; i++) f.set(`x/${i}`, new Uint8Array(1));
  };
  assert.deepEqual(await codes(many(1000)), ['good FILES']);
  assert.deepEqual(await codes(many(1001)), ['stop TOO_MANY']);
  const long = `x/${'y'.repeat(239)}`;
  assert.deepEqual(await codes((f) => void f.set(long, new Uint8Array(1))), [`stop LONG_NAME ${long}`]);
  // The size is all that is read of a file like this, so it need not exist.
  const large = (mb: number): Uint8Array => ({ length: mb * 1024 * 1024 }) as unknown as Uint8Array;
  assert.deepEqual(await codes((f) => void f.set('a.ogg', large(5))), ['look HEAVY a.ogg', 'good FILES']);
  assert.deepEqual(await codes((f) => void f.set('a.ogg', large(201))), ['stop TOO_LARGE a.ogg', 'look HEAVY']);
  assert.deepEqual(await codes((f) => void ['a', 'b', 'c'].map((n) => f.set(n, large(190)))), [
    'stop TOO_LARGE',
    'look HEAVY a',
    'look HEAVY b',
    'look HEAVY c',
  ]);
});
