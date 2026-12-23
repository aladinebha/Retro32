import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LETTERS_FONT, LETTERS_GRID, lettersAtlas } from './letters.ts';
import { cutProblem, drawnWidths } from './sheet.ts';

const chars = [...LETTERS_FONT.chars];
const picture = lettersAtlas();

/** The rows of a character's frame, as text. */
function rows(c: string): string[] {
  const i = chars.indexOf(c);
  const [w, h] = LETTERS_GRID.cell;
  const [x0, y0] = [(i % LETTERS_GRID.columns) * w, Math.floor(i / LETTERS_GRID.columns) * h];
  return Array.from({ length: h }, (_, y) =>
    Array.from({ length: w }, (_, x) => (picture.data[((y0 + y) * picture.width + x0 + x) * 4 + 3] ? '#' : '.')).join(''),
  );
}

test('the frames keep their places: a project holds its own copy of the characters', () => {
  const printable = Array.from({ length: 95 }, (_, i) => String.fromCharCode(32 + i)).join('');
  assert.equal(
    LETTERS_FONT.chars,
    `${printable}¡£©ª«°·º»¿ÀÁÂÃÄÅÆÇÈÉÊËÌÍÎÏÐÑÒÓÔÕÖ×ØÙÚÛÜÝÞßàáâãäåæçèéêëìíîïðñòóôõö÷øùúûüýþÿĄąĆćČčĎďĐđĘęĚěĞğİıŁłŃńŇňŐőŒœŘřŚśŞşŠšŤťŮůŰűŹźŻżŽžȘșȚț–—‘’‚“”„•…€←↑→↓▲▶▼◀★♥♪✓`,
    'a new character goes behind the others, and this list says so',
  );
  assert.equal(new Set(chars).size, chars.length);
  assert.equal(LETTERS_GRID.frames, chars.length);
  assert.equal(cutProblem({ grid: LETTERS_GRID }, picture), undefined);
});

test('every character but the space is drawn, and is as wide as its drawing; digits are all as wide, so that a score does not move', () => {
  assert.equal(LETTERS_FONT.widths.length, chars.length);
  const drawn = drawnWidths({ grid: LETTERS_GRID }, chars.length, picture);
  chars.forEach((c, i) => {
    if (c === ' ') assert.equal(LETTERS_FONT.widths[i], 3);
    else if (c >= '0' && c <= '9') assert.equal(LETTERS_FONT.widths[i], 5, c);
    else assert.equal(LETTERS_FONT.widths[i], drawn[i], `"${c}"`);
  });
  const pictures = new Map<string, string>();
  for (const c of chars) {
    const text = rows(c).join('\n');
    if (c !== ' ') assert.ok(text.includes('#'), `"${c}" is empty`);
    // These two letters look the same in every font.
    if (c !== 'Đ') assert.equal(pictures.get(text), undefined, `"${c}" looks like "${pictures.get(text)}"`);
    pictures.set(text, c);
  }
});

test('capitals, small letters and their accents stand on one line', () => {
  const inked = (c: string): [number, number] => {
    const r = rows(c).map((row) => row.includes('#'));
    return [r.indexOf(true), r.lastIndexOf(true)];
  };
  for (const c of 'ABCDEFGHIJKLMNOPRSTUVWXYZ0123456789') assert.deepEqual(inked(c), [3, 9], c);
  for (const c of 'acemnorsuvwxz') assert.deepEqual(inked(c), [5, 9], c);
  for (const c of 'gpqy') assert.deepEqual(inked(c), [5, 11], c);
  for (const c of 'ÁÀÂÃÄÅÉÑÖÜŽ') assert.equal(inked(c)[1], 9, c);
  assert.deepEqual(inked('Ç'), [3, 11]);
  assert.deepEqual(rows('é').slice(2, 10), ['..#....', '.#.....', '.......', '.##....', '#..#...', '####...', '#......', '.###...']);
});
