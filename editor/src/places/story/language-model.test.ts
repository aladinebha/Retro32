/** What the view of the languages lists, counts and goes to next. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import type { RObject } from '@retro32/commands';
import { translationsOf } from '@retro32/protocol/texts';
import { chosenKeys, countOf, nextKey, offered, shortName, textsFor } from './language-model.ts';

const project = JSON.parse(readFileSync(new URL('../../../../tests/fixtures/valid-projects/languages.json', import.meta.url), 'utf8')) as RObject;
const [french, brazilian] = translationsOf(project);

test('a language has every text, and the one of the game only what is said, with its own recordings', () => {
  const texts = textsFor(project, french);
  assert.deepEqual(
    texts.map((t) => [t.key, t.state, t.who, t.voice]),
    [
      ['@game', 'done', undefined, undefined],
      ['@character/mia', 'missing', undefined, undefined],
      ['hello.1', 'done', 'Mia', 'hello-fr'],
      ['hello.2', 'done', undefined, undefined],
      ['hello.3', 'missing', undefined, undefined],
      ['@text/found', 'done', undefined, undefined],
      ['@scene/main', 'missing', undefined, undefined],
    ],
  );
  assert.deepEqual([countOf(texts, 'open'), countOf(texts, 'silent'), countOf(texts, 'all')], [3, 0, 7]);
  // The recording of the original is not one of the other language.
  assert.equal(countOf(textsFor(project, brazilian), 'silent'), 1);
  assert.deepEqual(
    textsFor(project, undefined).map((t) => [t.key, t.voice, t.said]),
    [['hello.1', 'hello-en', true]],
  );
});

test('words are looked for in the text, its translation, who says it and its key', () => {
  const texts = textsFor(project, french);
  for (const [find, keys] of [
    ['bonjour', ['hello.1']],
    ['mia', ['@character/mia', 'hello.1']],
    ['HELLO.3', ['hello.3']],
    ['  ', texts.map((t) => t.key)],
    ['nothing like it', []],
  ] as const)
    assert.deepEqual(chosenKeys(texts, 'all', find), keys, find);
  assert.deepEqual(chosenKeys(texts, 'open', ''), ['@character/mia', 'hello.3', '@scene/main']);
});

test('the next text is one that is still to be done, from the top again after the last', () => {
  const texts = textsFor(project, french);
  const by = new Map(texts.map((t) => [t.key, t]));
  const all = texts.map((t) => t.key);
  assert.equal(nextKey(all, by, '@game', 'all'), '@character/mia');
  assert.equal(nextKey(all, by, '@character/mia', 'all'), 'hello.3');
  assert.equal(nextKey(all, by, '@scene/main', 'all'), '@character/mia');
  // Nothing is left to do: one after the other.
  const done = ['@game', 'hello.1', 'hello.2'];
  assert.equal(nextKey(done, by, '@game', 'all'), 'hello.1');
  assert.equal(nextKey(done, by, 'hello.2', 'all'), undefined);
});

test('languages are offered by their names, without those that the game has', () => {
  const list = offered(new Set(['en', 'fr']));
  assert.ok(list.length > 30 && list.every((l) => l.id !== 'en' && l.id !== 'fr' && l.name !== l.id));
  assert.deepEqual(
    list.map((l) => l.name),
    list.map((l) => l.name).sort((a, b) => a.localeCompare(b, 'en')),
  );
  assert.deepEqual([shortName('fr'), shortName('pt-br')], ['French', 'Brazilian Portuguese']);
});
