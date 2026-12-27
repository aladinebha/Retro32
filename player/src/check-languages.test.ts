/** What is said before a game in several languages is published. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import type { RObject } from '@retro32/commands';
import { checkLanguages } from './check-languages.ts';

const project = JSON.parse(readFileSync(new URL('../../tests/fixtures/valid-projects/languages.json', import.meta.url), 'utf8')) as RObject;

test('texts that are not translated are counted for each language, and a game without others says nothing', () => {
  assert.deepEqual(
    checkLanguages(project).map((f) => [f.code, f.where, f.text]),
    [
      ['TRANSLATION', 'fr', 'French (fr): 3 of 7 texts are still shown as the game is written.'],
      ['TRANSLATION', 'pt-br', 'Brazilian Portuguese (pt-br): 7 of 7 texts are still shown as the game is written.'],
    ],
  );
  const { translations: _, ...alone } = project;
  assert.deepEqual(checkLanguages(alone), []);
});

test('a line that says something else now, letters that nobody can read, and a game that does not say its language', () => {
  const { language: _, ...rest } = project;
  const story = JSON.parse(JSON.stringify(project.story).replace('Hello, {hero}!', 'Good evening, {hero}!'));
  const assets = [{ id: 'font', kind: 'atlas', source: 'x.png', font: { chars: 'abcdefghijklmnopqrstuvwxyz' } }];
  const translations = [{ id: 'ru', lines: { 'hello.1': { of: 'Hello, {hero}!', text: 'Да' } } }];
  const found = checkLanguages({ ...rest, story, assets, translations } as unknown as RObject);
  assert.deepEqual(
    found.map((f) => f.code),
    ['LANGUAGE', 'TRANSLATION'],
  );
  assert.equal(
    found[1]?.text,
    'Russian (ru): 6 of 7 texts are still shown as the game is written, and 1 was translated from other words than the game has now, and no font of the game has the letters Д а.',
  );
});
