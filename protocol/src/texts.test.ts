/** The texts of a game, where they are found, and what is put in their places in another language. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { inLanguage, isWords, stateOf, type Translation, textsOf } from './texts.ts';

const fixture = (): Record<string, unknown> =>
  JSON.parse(readFileSync(new URL('../../tests/fixtures/valid-projects/languages.json', import.meta.url), 'utf8')) as Record<string, unknown>;
const withLines = (lines: Translation['lines']): Record<string, unknown> => ({ ...fixture(), translations: [{ id: 'fr', lines }] });

test('texts are what somebody reads: names, lines, choices, signs and the texts of scripts, but no numbers and no names of things', () => {
  for (const words of ['Yes', 'Ночь', '{n} coins', '夜']) assert.equal(isWords(words), true, words);
  for (const none of ['', '...', '{coins}', '12:30', '{name}!', '- 3 -']) assert.equal(isWords(none), false, none);

  const project = {
    name: 'Hill',
    publish: { about: 'A small game.' },
    scenes: [
      {
        id: 'main',
        name: 'The hill',
        entities: [
          { id: 1, name: 'Sign', components: { Text2D: { text: 'Shop' } } },
          { id: 2, name: 'Score', components: { Text2D: { text: '{coins}' } } },
          {
            id: 3,
            name: 'Guard',
            components: { Script: { script: 'guard', props: { clip: 'idle', says: 'Who goes there?', pages: ['One page', 'two'], speed: 3 } } },
          },
        ],
      },
    ],
  };
  assert.deepEqual(
    textsOf(project).map((t) => [t.key, t.text]),
    [
      ['@game', 'Hill'],
      ['@game/about', 'A small game.'],
      ['@scene/main', 'The hill'],
      ['@scene/main/1', 'Shop'],
      ['@scene/main/3/says', 'Who goes there?'],
      ['@scene/main/3/pages/0', 'One page'],
    ],
  );
});

test('a game in another language has its texts in their places, and the original where one is missing or has no room', () => {
  const french = inLanguage(fixture(), 'fr') as ReturnType<typeof fixture>;
  assert.equal('translations' in french, false);
  assert.deepEqual(french.texts, { found: '{n} pièces, {hero} !' });
  const story = JSON.stringify(french.story);
  for (const there of ['"text":"Bonjour, {hero} !"', '"voice":"hello-fr"', '"text":"Oui"', '"text":"No"', '"name":"Mia"'])
    assert.ok(story.includes(there), there);
  // What nobody translated is the same object, so that nothing is copied for it.
  const project = fixture();
  assert.equal((inLanguage(project, 'pt-br') as typeof project).story, project.story);

  const long = inLanguage(withLines({ 'hello.2': { of: 'Yes', text: 'O'.repeat(201) } }), 'fr') as typeof project;
  assert.ok(JSON.stringify(long.story).includes('"text":"Yes"'));
  // A translation without a recording keeps the one there is, and one with only a recording keeps the words.
  const spoken = inLanguage(withLines({ 'hello.1': { of: 'Hello, {hero}!', voice: 'hello-fr' } }), 'fr') as typeof project;
  assert.ok(JSON.stringify(spoken.story).includes('"text":"Hello, {hero}!","voice":"hello-fr"'));
  const words = inLanguage(withLines({ 'hello.1': { of: 'Hello, {hero}!', text: 'Salut !' } }), 'fr') as typeof project;
  assert.ok(JSON.stringify(words.story).includes('"text":"Salut !","voice":"hello-en"'));
});

test('a translation is missing, made from other words, too long, or done', () => {
  const text = { key: 'a', text: 'Yes', where: '', most: 5 };
  assert.equal(stateOf(text, undefined), 'missing');
  assert.equal(stateOf(text, { of: 'Yes', voice: 'yes-fr' }), 'missing');
  assert.equal(stateOf(text, { of: 'Yes!', text: 'Oui' }), 'changed');
  assert.equal(stateOf(text, { of: 'Yes', text: 'Oui, bien' }), 'long');
  assert.equal(stateOf(text, { of: 'Yes', text: 'Oui' }), 'done');
});

test('in its own language and in one that it does not have, a game is as it was written', () => {
  for (const language of ['en', 'xx', undefined]) {
    const { translations: _, ...rest } = fixture();
    assert.deepEqual(inLanguage(fixture(), language), rest);
  }
});
