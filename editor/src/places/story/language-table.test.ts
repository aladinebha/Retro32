import assert from 'node:assert/strict';
import { test } from 'node:test';
import { csvOf, fromTable, lineOfFile, recordingId, rowsOf, separatorFor, tableOf, wordsOf } from './language-table.ts';

const TEXTS = new Map([
  ['hello.a3f2k', { text: 'Hello, {name}!', most: 2000 }],
  ['hello.b7c1d', { text: 'Yes', most: 200 }],
  ['@scene/hill', { text: 'The hill', most: 10 }],
  ['@game', { text: '- A "quiet"; night,\nand more', most: 128 }],
]);

test('a table comes back as it went, whatever stands in its cells', () => {
  const cells = ['=1+1', "'=quoted", '- said', '@scene/hill/3', 'a "b"; c,\nd', 'plain', '', "it's", "'tis", '\tx'];
  for (const separator of [',', ';', '\t']) assert.deepEqual(rowsOf(csvOf([['one', 'two'], cells], separator)), [['one', 'two'], cells]);
  const file = csvOf([['@game', '=HYPERLINK("x")', '-1']], ',');
  assert.equal(file, `\uFEFF'@game,"'=HYPERLINK(""x"")",'-1\r\n`, 'no cell is a formula');
});

test('a table is read with other ends of lines, empty rows and columns in another order', () => {
  assert.deepEqual(rowsOf('b;a\n1;2\n\n;\n3;"4;5"'), [
    ['b', 'a'],
    ['1', '2'],
    ['3', '4;5'],
  ]);
  const { lines } = fromTable(rowsOf('Translation\tNote\tKEY\nOui\tx\thello.b7c1d'), TEXTS, {});
  assert.deepEqual(lines, { 'hello.b7c1d': { text: 'Oui', of: 'Yes' } });
});

test('what stands between the cells is what the spreadsheets of a country expect', () => {
  assert.deepEqual([separatorFor('en-US'), separatorFor('pt-PT'), separatorFor('fr'), separatorFor('de')], [',', ';', ';', ';']);
});

test('letters are read as they were written', () => {
  const bytes = (s: string): Uint8Array => new TextEncoder().encode(s);
  assert.deepEqual(wordsOf(bytes('Où ? Да')), { text: 'Où ? Да', old: false });
  assert.deepEqual(wordsOf(Uint8Array.of(0x4f, 0xf9)), { text: 'Où', old: true });
  assert.deepEqual(wordsOf(Uint8Array.of(0xff, 0xfe, 0x4f, 0, 0xf9, 0)), { text: 'Où', old: false });
});

test('a table brings what is new, says what was made from other words, and leaves out what has no place', () => {
  const rows = rowsOf(
    tableOf(
      [
        { key: 'hello.a3f2k', where: 'x', who: 'Mia', text: 'Hello, {name}!', translation: 'Bonjour, {name} !' },
        { key: 'hello.b7c1d', where: 'x', text: 'Yes, please', translation: 'Oui, merci' },
        { key: '@scene/hill', where: 'x', text: 'The hill', translation: 'La grande colline' },
        { key: '@game', where: 'x', text: '- A "quiet"; night,\nand more', translation: '- Une nuit' },
        { key: 'gone.11111', where: 'x', text: 'Gone', translation: 'Parti' },
        { key: 'hello.empty', where: 'x', text: 'Nothing' },
      ],
      ';',
    ),
  );
  assert.deepEqual(fromTable(rows, TEXTS, { 'hello.a3f2k': { of: 'Hello, {name}!', text: 'Bonjour, {name} !' } }), {
    lines: { 'hello.b7c1d': { text: 'Oui, merci', of: 'Yes, please' }, '@game': { text: '- Une nuit', of: '- A "quiet"; night,\nand more' } },
    changed: 1,
    unknown: ['gone.11111'],
    long: ['@scene/hill'],
  });
  assert.throws(() => fromTable([['a', 'b']], TEXTS, {}), /name the columns "key" and "translation"/);
  assert.throws(() => fromTable([], TEXTS, {}), /first row/);
});

test('a recording says by its name which line it is', () => {
  const lines = new Set(['hello.a3f2k', 'the-hill.00zzz']);
  assert.deepEqual(
    ['hello.a3f2k.wav', 'HELLO.A3F2K.WAV', 'hello.a3f2k (2).mp3', 'hello.a3f2k_final.wav', 'the-hill.00zzz.ogg', 'hello.a3f2kk.wav', 'hello.wav', 'x'].map(
      (f) => lineOfFile(f, lines),
    ),
    ['hello.a3f2k', 'hello.a3f2k', 'hello.a3f2k', 'hello.a3f2k', 'the-hill.00zzz', undefined, undefined, undefined],
  );
});

test('a recording gets a name of its own among the assets', () => {
  assert.equal(recordingId('hello.a3f2k', undefined, new Set()), 'hello-a3f2k');
  assert.equal(recordingId('hello.a3f2k', 'pt-br', new Set(['pt-br-hello-a3f2k'])), 'pt-br-hello-a3f2k-2');
  const long = recordingId(`${'x'.repeat(64)}.a3f2k`, 'fr', new Set());
  assert.ok(long.length <= 62 && long.startsWith('fr-xxx') && long.endsWith('-a3f2k'), long);
});
