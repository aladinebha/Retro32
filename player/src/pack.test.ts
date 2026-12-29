import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import type { ProjectFile } from '@retro32/runtime';
import type { GameInfo } from './info.ts';
import type { LanguageFile } from './language.ts';
import { type GameParts, type PageParts, packAsOneFile, packForWebsite } from './pack.ts';

const page: PageParts = {
  script: 'let a = 1;',
  style: 'a{}',
  worker: 'let w;',
  jolt: 'let j;',
  effekseer: 'let e;',
  core: new Uint8Array([0, 97, 115, 109]),
  licences: 'MIT -- yours',
};
const game = (name = 'My game'): GameParts => ({
  project: {
    schemaVersion: 2,
    id: 'my-game',
    name,
    kind: '2d',
    settings: { simulation: { fixedStepHz: 60, seed: 1 } },
    entryScene: 'a',
    publish: { key: 'k' },
  } as unknown as ProjectFile,
  scripts: [{ id: 'hero', code: 'export default 1' }],
  files: new Map([['assets/a.png', new Uint8Array([1, 2, 3])]]),
  about: { key: 'k', by: '<b>me</b>', about: '"quoted" & more' },
  cover: { width: 4, height: 2, data: new Uint8Array(32).fill(200) },
});
const text = (b: Uint8Array | undefined): string => new TextDecoder().decode(b);
const infoOf = (html: string): GameInfo => JSON.parse(/id="game">(.*?)<\/script>/s.exec(html)?.[1] ?? '') as GameInfo;

test('the files for a website', async () => {
  const files = await packForWebsite(game(), page);
  assert.deepEqual([...files.keys()].sort(), [
    'LICENSES.txt',
    'assets/a.png',
    'core.wasm',
    'cover.png',
    'game.json',
    'icon.png',
    'index.html',
    'player.css',
    'player.js',
    'scripts/hero.js',
    'worker.js',
  ]);
  assert.equal(JSON.parse(text(files.get('game.json'))).publish, undefined);
  const html = text(files.get('index.html'));
  const info = infoOf(html);
  assert.deepEqual(Object.keys(info.files).sort(), ['assets/a.png', 'core.wasm', 'game.json', 'scripts/hero.js', 'worker.js']);
  for (const [path, size] of Object.entries(info.files)) assert.equal(files.get(path)?.length, size);
  for (const [, address] of html.matchAll(/(?:src|href)="([^"]*)"/g)) assert.ok(files.has((address ?? '').split('?')[0] ?? ''), address);
});

test('the page knows which pictures it needs before anything can be seen', async () => {
  const g = game();
  const sheet = (id: string) => ({ id, kind: 'atlas', source: `assets/${id}.png` });
  g.project = {
    ...g.project,
    assets: [
      sheet('a'),
      sheet('b'),
      sheet('c'),
      { id: 'song', kind: 'sound', source: 'assets/song.ogg' },
      { id: 'hero', kind: 'script', source: 'scripts/hero.ts' },
    ],
    scenes: [
      { id: 'a-room', entities: [{ atlas: 'a' }, { script: 'hero', sound: 'song' }] },
      { id: 'b-room', entities: [{ atlas: 'b' }] },
    ],
  } as unknown as ProjectFile;
  g.project.entryScene = 'a-room';
  g.scripts = [{ id: 'hero', code: `change('c');world.loadScene("b-room")` }];
  assert.deepEqual(infoOf(text((await packForWebsite(g, page)).get('index.html'))).first, ['assets/a.png', 'assets/c.png']);
});

test('another content is another version', async () => {
  const build = async (g: GameParts): Promise<string> => infoOf(text((await packForWebsite(g, page)).get('index.html'))).build;
  assert.equal(await build(game()), await build(game()));
  assert.notEqual(await build(game()), await build({ ...game(), scripts: [{ id: 'hero', code: 'export default 2' }] }));
});

test('what an author writes stays text', async () => {
  const name = '</title><script>alert(1)</script>';
  for (const html of [text((await packForWebsite(game(name), page)).get('index.html')), await packAsOneFile(game(name), page)]) {
    assert.ok(!html.includes('<script>alert') && !html.includes('<b>me'));
    assert.ok(html.includes('&#60;b&#62;me'));
  }
});

test('one file: everything is in it, and only its own script and style may run', async () => {
  const html = await packAsOneFile(game(), page);
  const rules = /Security-Policy" content="([^"]*)"/.exec(html)?.[1]?.replaceAll('&#39;', "'") ?? '';
  const hash = (t: string | undefined): string =>
    createHash('sha256')
      .update(t ?? '')
      .digest('base64');
  assert.ok(rules.includes(`'sha256-${hash(/<script>(.*?)<\/script>/s.exec(html)?.[1])}'`));
  assert.ok(rules.includes(`'sha256-${hash(/<style>(.*?)<\/style>/s.exec(html)?.[1])}'`));
  assert.ok(rules.includes("connect-src 'none'") && !rules.includes('unsafe-inline'));
  assert.equal(infoOf(html).inPage, true);
  assert.ok(html.includes('data-file="assets/a.png">AQID</script>'));
  assert.ok(!/(?:src|href)="(?!data:)/.test(html));
});

test('a game in several languages brings a file for each, and the page knows them before it reads anything', async () => {
  const g = game('Hill');
  g.project = {
    ...g.project,
    language: 'en',
    texts: { found: 'You found it!' },
    scenes: [{ id: 'a', name: 'The old mill', entities: [] }],
    translations: [
      {
        id: 'fr',
        lines: {
          '@game': { of: 'Hill', text: 'Colline' },
          '@scene/a': { of: 'Old mill', text: 'Le vieux moulin' },
          '@text/found': { of: 'You found it!', text: 'x'.repeat(2001) },
          '@scene/gone': { of: 'Gone', text: 'Parti' },
        },
      },
      { id: 'xh', lines: {} },
    ],
  } as unknown as ProjectFile;
  const files = await packForWebsite(g, page);
  const { languages, by } = infoOf(text(files.get('index.html')));
  assert.equal(by, '<b>me</b>');
  assert.deepEqual(languages, [
    { id: 'en', title: 'Hill', about: '"quoted" & more' },
    { id: 'fr', title: 'Colline', about: '"quoted" & more', file: 'texts/fr.json' },
    { id: 'xh', title: 'Hill', about: '"quoted" & more' },
  ]);
  const french = JSON.parse(text(files.get('texts/fr.json'))) as LanguageFile;
  assert.deepEqual(
    french.lines,
    { '@game': { text: 'Colline' }, '@scene/a': { text: 'Le vieux moulin' } },
    'nothing that has no room, and nothing that belongs to no text',
  );
  assert.equal(french.page?.words.play, 'Jouer');
  assert.equal(JSON.parse(text(files.get('game.json'))).translations, undefined);
  assert.ok((await packAsOneFile(g, page)).includes('data-file="texts/fr.json"'));
});

test('a game that is written in French has a French page, with nothing to choose', async () => {
  const g = game();
  g.project = { ...g.project, language: 'fr' } as ProjectFile;
  const files = await packForWebsite(g, page);
  const html = text(files.get('index.html'));
  assert.match(html, /<html lang="fr">/);
  assert.match(html, /<p id="by">par &#60;b&#62;me/);
  assert.match(html, /Ce jeu a besoin de JavaScript/);
  assert.deepEqual(
    infoOf(html).languages?.map((l) => l.file),
    ['texts/fr.json'],
  );
});

test('the page is told with which picture the game begins', async () => {
  const of = async (picture?: 'low'): Promise<(string | undefined)[]> => {
    const g = game();
    const parts = { ...g, about: { ...g.about, ...(picture ? { picture } : {}) } };
    const pages = [new TextDecoder().decode((await packForWebsite(parts, page)).get('index.html')), await packAsOneFile(parts, page)];
    return pages.map((text) => (JSON.parse(/id="game"[^>]*>([^<]*)</.exec(text)?.[1] ?? '') as GameInfo).picture);
  };
  assert.deepEqual(await of('low'), ['low', 'low']);
  assert.deepEqual(await of(), [undefined, undefined]);
});
