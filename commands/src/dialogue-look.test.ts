import assert from 'node:assert/strict';
import { test } from 'node:test';
import { drawDialogueLook, layOutDialogue } from './dialogue-look.ts';

test('a new player fits into a picture of any size, and its letters grow with a large one', () => {
  for (const [width, height] of [
    [320, 240],
    [320, 224],
    [256, 192],
    [160, 144],
    [180, 320],
    [480, 270],
    [640, 480],
    [1280, 720],
    [1920, 1080],
  ] as const)
    for (const character of [undefined, [32, 32], [96, 160], [300, 400]] as const) {
      const at = layOutDialogue({ width, height, lineHeight: 12, character: character && [...character], face: true });
      const about = `${width}x${height}, characters ${character}`;
      const [w, h] = [width / at.unit, height / at.unit];
      const inside = ([x, y]: readonly [number, number], what: string) => assert.ok(x >= 0 && y >= 0 && x <= w && y <= h, `${what} at ${x}, ${y} in ${about}`);
      const [left, top] = at.box.at;
      const [boxWidth, boxHeight] = at.box.size;
      inside(at.box.at, 'the box');
      inside([left + boxWidth, top + boxHeight], 'the end of the box');
      // The words are in the box, in as many lines as fit.
      assert.ok(at.line.at[0] + at.line.width <= left + boxWidth && at.line.at[1] + at.lines * 12 <= top + boxHeight, `the words in ${about}`);
      assert.ok(at.line.width >= 70, `${at.line.width} pixels for words in ${about}`);
      inside(at.mark.at, 'the mark');
      const [choiceWidth, choiceHeight] = at.choices.size;
      for (const [x, y] of at.choices.at) {
        inside([x - choiceWidth / 2, Math.max(0, y - choiceHeight / 2)], 'a choice');
        inside([x + choiceWidth / 2, y + choiceHeight / 2], 'the end of a choice');
      }
      assert.ok((at.choices.at[1]?.[1] ?? 0) - (at.choices.at[0]?.[1] ?? 0) >= choiceHeight, `choices do not overlap in ${about}`);
      for (const place of Object.values(at.stage.at)) inside(place, 'a character');
      if (character) assert.ok(character[1] * at.stage.scale <= Math.max(top, character[1]), `characters are as large as they fit in ${about}`);
      if (at.face) inside(at.face.at, 'the face');
    }
  assert.deepEqual(
    [layOutDialogue({ width: 320, height: 240, lineHeight: 12 }).unit, layOutDialogue({ width: 1280, height: 720, lineHeight: 12 }).unit],
    [1, 3],
  );
  assert.equal(layOutDialogue({ width: 320, height: 240, lineHeight: 12, character: [32, 32] }).stage.scale, 4);
});

test('the box, the button and the mark are drawn next to each other, with an edge all round', () => {
  const { picture, rects } = drawDialogueLook([60, 30], [40, 18]);
  assert.deepEqual([picture.width, picture.height], [60, 49]);
  assert.deepEqual(rects, [
    [0, 0, 60, 30],
    [0, 31, 40, 18],
    [41, 31, 9, 5],
  ]);
  const alpha = (x: number, y: number): number => picture.data[(y * picture.width + x) * 4 + 3] as number;
  assert.deepEqual([alpha(0, 0), alpha(1, 0), alpha(2, 0), alpha(30, 0), alpha(30, 15)], [0, 255, 255, 255, 236]);
  assert.deepEqual([alpha(59, 0), alpha(0, 30), alpha(41, 32), alpha(45, 35)], [0, 0, 0, 255], 'the corners are cut off, and nothing is between the parts');
});
