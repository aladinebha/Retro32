import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chooseLanguage, ownName } from './language.ts';
import { ENGLISH, type PageWords, playedFor } from './words.ts';
import { PAGE_LANGUAGES, pageWordsIn } from './words-other.ts';

const has: [{ id: string }, ...{ id: string }[]] = [{ id: 'en' }, { id: 'fr' }, { id: 'pt-br' }, { id: 'pt' }];
const get = (chosen: string | undefined, ...wanted: string[]): string => chooseLanguage(has, chosen, wanted).id;

test('a player gets the language that they chose, or else the first of theirs that the game has', () => {
  assert.equal(get('fr', 'de', 'en-US'), 'fr');
  assert.equal(get(undefined, 'de-AT', 'fr-CA', 'en'), 'fr');
  assert.equal(get(undefined, 'pt-BR'), 'pt-br');
  assert.equal(get(undefined, 'pt-PT'), 'pt-br', 'no language of its own for Portugal: the first Portuguese one');
  assert.equal(get(undefined, 'ja', 'ko'), 'en', 'the one that the game was written in');
  assert.equal(get('xx', 'fr'), 'fr', 'one that an older version of the game had');
});

test('a language is called what its speakers call it', () => {
  assert.deepEqual(['en', 'fr', 'de', 'pt-br', 'ja'].map(ownName), ['English', 'Français', 'Deutsch', 'Português (Brasil)', '日本語']);
  assert.equal(ownName('qqx'), 'qqx');
});

test('the page says everything in every language that it has, with the same places for numbers and names', () => {
  const holes = (text: string): string[] => (text.match(/\{\w+\}/g) ?? []).sort();
  const same = (a: unknown, b: unknown, at: string): void => {
    if (typeof a === 'string') {
      assert.ok(typeof b === 'string' && b.trim() !== '', `${at} is there`);
      assert.deepEqual(holes(b), holes(a), at);
      return;
    }
    assert.deepEqual(Object.keys(b as object), Object.keys(a as object), at);
    for (const [key, value] of Object.entries(a as object)) same(value, (b as Record<string, unknown>)[key], `${at}/${key}`);
  };
  for (const id of PAGE_LANGUAGES) same(ENGLISH, pageWordsIn(id), id);
  assert.equal(pageWordsIn('pt-br'), pageWordsIn('pt'));
  assert.equal(pageWordsIn('en'), undefined);
  assert.equal(pageWordsIn('constructor'), undefined);
});

test('how long somebody has played', () => {
  const said = (seconds: number, words?: PageWords): string => playedFor(seconds, words);
  assert.deepEqual(
    [10, 60, 600, 3600, 3660, 7500].map((s) => said(s)),
    ['less than a minute played', '1 minute played', '10 minutes played', '1 hour played', '1 hour and 1 minute played', '2 hours and 5 minutes played'],
  );
  assert.equal(said(7500, pageWordsIn('fr')), '2 heures et 5 minutes de jeu');
});
