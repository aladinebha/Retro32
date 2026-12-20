import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatBytes, formatWhen, projectIdFor } from './format.ts';

const ID = /^[a-z0-9][a-z0-9-]{2,63}$/;

test('a project id from a name follows the schema and does not depend on case, accents or symbols', () => {
  assert.equal(projectIdFor('Coin Run'), 'coin-run');
  assert.equal(projectIdFor('  Ça va?! Été  '), 'ca-va-ete');
  assert.equal(projectIdFor('Star—Catcher 2'), 'star-catcher-2');
  for (const name of ['', 'a', 'Ab', '!!!', '日本語のゲーム', 'x'.repeat(300), '---a---'])
    assert.match(
      projectIdFor(name, () => 'beef'),
      ID,
      name,
    );
});

test('a name too short for an id gets a suffix, and a long one is cut without a trailing dash', () => {
  assert.equal(
    projectIdFor('A', () => 'beef'),
    'a-beef',
  );
  assert.equal(
    projectIdFor('', () => 'beef'),
    'game-beef',
  );
  const long = projectIdFor(`${'word '.repeat(30)}`);
  assert.ok(long.length <= 64 && !long.endsWith('-'), long);
});

test('sizes and times read well', () => {
  assert.equal(formatBytes(900), '900 B');
  assert.equal(formatBytes(2048), '2.0 KiB');
  assert.equal(formatBytes(3 * 1024 * 1024), '3.0 MiB');
  const now = Date.UTC(2026, 11, 20, 12, 0, 0);
  assert.equal(formatWhen(now - 10_000, now), 'just now');
  assert.equal(formatWhen(now - 5 * 60_000, now), '5 min ago');
  assert.equal(formatWhen(now - 3 * 3_600_000, now), '3 h ago');
  assert.match(formatWhen(now - 3 * 86_400_000, now), /2026/);
});
