import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FACE_NAMES, faceAtlas, faceOf } from './faces.ts';
import { cutProblem } from './sheet.ts';

test('each face has a cell and a width for every character, and no letter leaves its cell', () => {
  for (const name of FACE_NAMES) {
    const { grid, font } = faceOf(name);
    const chars = [...font.chars];
    assert.equal(new Set(chars).size, chars.length);
    assert.equal(grid.frames, chars.length);
    assert.equal(font.widths.length, chars.length);
    assert.ok(font.widths.every((w) => w >= 0 && w <= grid.cell[0]));
    // As in the fonts that have this measure: a digit is as wide as every other one.
    const digits = [...'0123456789'].map((c) => font.widths[chars.indexOf(c)]);
    assert.equal(new Set(digits).size, 1, name);
    for (const c of 'AZaz09 éüçœŁşğı’“”–…→€') assert.ok(chars.includes(c), `${name} has no "${c}"`);
  }
});

test('without a browser the small letters take their place, white and as large', () => {
  const picture = faceAtlas('sans');
  const { grid, font } = faceOf('sans');
  assert.equal(cutProblem({ grid }, picture), undefined);
  /** The rows and columns of a letter that something is drawn in. */
  const drawn = (c: string): { rows: number[]; columns: number[] } => {
    const i = [...font.chars].indexOf(c);
    const [w, h] = grid.cell;
    const rows = new Set<number>();
    const columns = new Set<number>();
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const at = ((Math.floor(i / grid.columns) * h + y) * picture.width + (i % grid.columns) * w + x) * 4;
        assert.equal(picture.data[at], 255);
        if (picture.data[at + 3]! > 0) {
          rows.add(y);
          columns.add(x);
        }
      }
    return { rows: [...rows], columns: [...columns] };
  };
  const { rows, columns } = drawn('H');
  assert.equal(rows.length, 28);
  assert.ok(columns.length > 10 && columns.length <= font.widths[[...font.chars].indexOf('H')]!);
  assert.deepEqual(drawn(' ').rows, []);
  assert.ok(drawn('g').rows.at(-1)! > rows.at(-1)!, 'a tail hangs below the line');
});
