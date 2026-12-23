import assert from 'node:assert/strict';
import test from 'node:test';
import { findFrames } from './find-frames.ts';

/** A picture from text: every character but a dot or a space is a visible pixel. */
function picture(text: string) {
  const rows = text
    .split('\n')
    .filter((r) => r !== '')
    .map((r) => r.trimStart());
  const width = Math.max(...rows.map((r) => r.length));
  const data = new Uint8Array(width * rows.length * 4);
  rows.forEach((r, y) => {
    for (let x = 0; x < r.length; x++) if (r[x] !== '.') data.fill(255, (y * width + x) * 4, (y * width + x) * 4 + 4);
  });
  return { width, height: rows.length, data };
}

test('pictures of different sizes are found row by row, from left to right', () => {
  const sheet = picture(`
    ..............
    .###....#.....
    .###...###..##
    .###...###..##
    ..............
    ..............
    .....##.......
    .##..##..####.
    .##..##.......`);
  assert.deepEqual(findFrames(sheet), [
    [1, 1, 3, 3],
    [7, 1, 3, 3],
    [12, 2, 2, 2],
    [1, 7, 2, 2],
    [5, 6, 2, 3],
    [9, 7, 4, 1],
  ]);
});

test('parts that are near each other are one picture; how near can be said', () => {
  const sheet = picture(`
    ..#......#..
    ............
    ..#......#..
    ..#...#..#..
    ............
    ............
    ..#.........`);
  assert.deepEqual(findFrames(sheet, { gap: 0 })?.length, 6, 'with no gap the dots over the lines are pictures of their own');
  const one = [
    [2, 0, 1, 4],
    [6, 3, 1, 1],
    [9, 0, 1, 4],
    [2, 6, 1, 1],
  ];
  assert.deepEqual(findFrames(sheet, { gap: 1 }), one);
  assert.deepEqual(findFrames(sheet), one, 'one pixel is what is used when nothing is said');
  assert.deepEqual(
    findFrames(sheet, { gap: 2 }),
    [
      [2, 0, 1, 7],
      [6, 0, 4, 4],
    ],
    'two transparent pixels are between the dot below and the line, and between the two on the right; three on the left',
  );
});

test('corners touch, and a part inside the bounds of another belongs to it', () => {
  assert.deepEqual(findFrames(picture('#...\n.#..\n..#.\n....'), { gap: 0 }), [[0, 0, 3, 3]]);
  const ring = picture(`
    #######..
    #.....#..
    #..#..#..
    #.....#..
    #######..`);
  assert.deepEqual(findFrames(ring, { gap: 0 }), [[0, 0, 7, 5]]);
  // Two shapes that lie in each other's bounds without touching.
  const hook = picture(`
    ####....
    #.......
    #..###..
    #....#..
    .....#..`);
  assert.deepEqual(findFrames(hook, { gap: 0 }), [[0, 0, 6, 5]]);
});

test('a picture without a transparent pixel has nothing to go by, an empty one has no pictures, and thousands of specks are no sheet', () => {
  assert.equal(findFrames(picture('##\n##')), undefined);
  assert.deepEqual(findFrames(picture('....\n....')), []);
  const specks = { width: 300, height: 300, data: new Uint8Array(300 * 300 * 4) };
  for (let y = 0; y < 300; y += 3) for (let x = 0; x < 300; x += 3) specks.data[(y * 300 + x) * 4 + 3] = 255;
  assert.equal(findFrames(specks), undefined);
});
