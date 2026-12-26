import assert from 'node:assert/strict';
import test from 'node:test';
import type { ImageData8 } from '@retro32/renderer/resources';
import { type Rect4, type Sheet, type SheetClip, seenPart } from '@retro32/runtime';
import {
  beside,
  clipBox,
  clipFrames,
  colliderOf,
  eventsMoved,
  eventsSet,
  eventText,
  frameAt,
  frameMoved,
  framesAdded,
  frameTaken,
  freeSheetName,
  nextFrameTime,
  pick,
  pivotSteps,
  previewAt,
  rectBetween,
  type Stay,
  seenTogether,
  stayMoved,
  stayOf,
  staysOf,
  tilesMovingWith,
  withFrame,
  withFrameMoved,
  withFrameRect,
  withoutFrames,
} from './sheet-model.ts';

const grid: Sheet = { grid: { cell: [16, 8], origin: [4, 2], columns: 3, frames: 5 } };
const hand: Sheet = {
  rects: [
    [0, 0, 40, 40],
    [10, 10, 8, 8],
    [60, 0, 10, 20],
  ],
};

test('the frame under a point: by arithmetic in a grid, the smallest one where frames cut by hand overlap', () => {
  assert.equal(frameAt(grid, 4, 2), 0);
  assert.equal(frameAt(grid, 51.9, 9.9), 2);
  assert.equal(frameAt(grid, 52, 5), undefined, 'right of the last column');
  assert.equal(frameAt(grid, 3, 5), undefined, 'in the border');
  assert.equal(frameAt(grid, 21, 11), 4);
  assert.equal(frameAt(grid, 40, 11), undefined, 'the last row has only two');
  assert.equal(frameAt(hand, 12, 12), 1);
  assert.equal(frameAt(hand, 30, 30), 0);
  assert.equal(frameAt(hand, 50, 5), undefined);
});

test('a drag is whole pixels, inside the picture, in any direction', () => {
  const all: Rect4 = [0, 0, 100, 50];
  assert.deepEqual(rectBetween([10.4, 5.2], [19.1, 8.9], all), [10, 5, 10, 4]);
  assert.deepEqual(rectBetween([19.1, 8.9], [10.4, 5.2], all), [10, 5, 10, 4]);
  assert.deepEqual(rectBetween([-20, 40], [500, 90], all), [0, 40, 100, 10]);
  assert.deepEqual(rectBetween([7.2, 7.2], [7.2, 7.2], all), [7, 7, 1, 1]);
  assert.deepEqual(rectBetween([200, 200], [300, 300], all), [99, 49, 1, 1], 'outside: the nearest pixel');
  assert.deepEqual(rectBetween([20, 5], [60, 30], [16, 8, 32, 16]), [20, 8, 28, 16], 'inside a frame');
});

test('the part of a frame that can be seen, alone and over several frames', () => {
  const image: ImageData8 = { width: 8, height: 4, data: new Uint8Array(8 * 4 * 4) };
  const dot = (x: number, y: number) => image.data.set([1, 2, 3, 255], (y * 8 + x) * 4);
  dot(1, 1);
  dot(2, 3);
  dot(7, 0);
  assert.deepEqual(seenPart(image, [0, 0, 4, 4]), [1, 1, 2, 3]);
  assert.deepEqual(seenPart(image, [4, 0, 4, 4]), [3, 0, 1, 1]);
  assert.equal(seenPart(image, [4, 1, 3, 3]), undefined);
  assert.deepEqual(seenTogether(image, { grid: { cell: [4, 4], columns: 2, frames: 2 } }, [0, 1]), [1, 0, 3, 4]);
});

test('changing frames by hand keeps track of which frame each one was', () => {
  assert.deepEqual(withFrame(hand, [1, 1, 2, 2])?.was, [0, 1, 2, null]);
  assert.deepEqual(withoutFrames(hand, new Set([1])), {
    rects: [
      [0, 0, 40, 40],
      [60, 0, 10, 20],
    ],
    was: [0, 2],
  });
  assert.equal(withoutFrames(hand, new Set([0, 1, 2])), undefined);
  assert.deepEqual(withFrameMoved(hand, 1, 1)?.was, [0, 2, 1]);
  assert.equal(withFrameMoved(hand, 0, -1), undefined);
  assert.deepEqual(withFrameRect(grid, 4, [0, 0, 9, 9]).rects.at(-1), [0, 0, 9, 9]);
  assert.deepEqual(withFrameRect(grid, 4, [0, 0, 9, 9]).rects[0], [4, 2, 16, 8], 'a grid becomes a list');
});

test('a place for the pivot: once for the sheet when the frames are of one size, else for each size', () => {
  assert.deepEqual(
    pivotSteps(
      's',
      {
        ...grid,
        frameData: [
          { frame: 1, pivot: [0, 0] },
          { frame: 2, bounds: [0, 0, 1, 1] },
        ],
      },
      undefined,
      'feet',
    ).map((s) => s.params),
    [
      { id: 's', frames: [1], pivot: null },
      { id: 's', pivot: [8, 8] },
    ],
  );
  assert.deepEqual(
    pivotSteps('s', hand, undefined, 'middle').map((s) => s.params),
    [
      { id: 's', frames: [0], pivot: [20, 20] },
      { id: 's', frames: [1], pivot: [4, 4] },
      { id: 's', frames: [2], pivot: [5, 10] },
    ],
  );
  assert.deepEqual(
    pivotSteps('s', grid, [3], 'corner').map((s) => s.params),
    [{ id: 's', frames: [3], pivot: [0, 0] }],
  );
});

test('the collision shape of a solid part is seen from the pivot', () => {
  assert.deepEqual(colliderOf({ ...grid, bounds: [2, 1, 10, 7] }, 0, 'bottom-center'), { shape: 'rect', size: [10, 7], offset: [-1, -3.5] });
  assert.equal(colliderOf(grid, 0, 'center'), undefined);
});

test('events stay with their frames when frames are added, moved and taken out', () => {
  const c: SheetClip = {
    frames: [5, 6, 7],
    fps: 8,
    events: [
      { frame: 1, name: 'step' },
      { frame: 1, name: 'dust' },
      { frame: 2, name: 'land' },
    ],
  };
  assert.deepEqual(framesAdded(c, [9], 1), {
    frames: [5, 9, 6, 7],
    events: [
      { frame: 2, name: 'step' },
      { frame: 2, name: 'dust' },
      { frame: 3, name: 'land' },
    ],
  });
  assert.deepEqual(framesAdded(c, [9])?.frames, [5, 6, 7, 9]);
  assert.deepEqual(frameMoved(c, 1, 1), {
    frames: [5, 7, 6],
    events: [
      { frame: 1, name: 'land' },
      { frame: 2, name: 'step' },
      { frame: 2, name: 'dust' },
    ],
  });
  assert.equal(frameMoved(c, 2, 1), undefined);
  assert.deepEqual(frameTaken(c, 1), { frames: [5, 7], events: [{ frame: 1, name: 'land' }] });
  assert.equal(frameTaken({ frames: [1], fps: 1 }, 0), undefined);
  assert.equal(framesAdded({ frames: new Array(256).fill(0), fps: 1 }, [0]), undefined);
  assert.equal(eventText(c, 1), 'step, dust');
  assert.deepEqual(eventsSet(c, 0, ' go ,, go').events[0], { frame: 0, name: 'go' });
  assert.deepEqual(eventsSet(c, 1, '').events, [{ frame: 2, name: 'land' }]);
});

test('names for clips and palettes are free ones', () => {
  assert.equal(freeSheetName({ walk: {} }, 'Walk', 'clip'), 'walk-2');
  assert.equal(freeSheetName({}, '  Big Jump! ', 'clip'), 'big-jump');
  assert.equal(freeSheetName(undefined, '???', 'palette'), 'palette');
});

test('the preview: a loop goes round, a clip that plays once holds or goes on with the next, then it starts again', () => {
  const s: Sheet = {
    ...grid,
    clips: {
      walk: { frames: [0, 1], fps: 2, events: [{ frame: 1, name: 'step' }] },
      jump: { frames: [2, 3], fps: 4, loop: false, next: 'walk' },
      hit: { frames: [4], fps: 4, loop: false },
    },
  };
  assert.deepEqual(previewAt(s, 'walk', 0.6), { clip: 'walk', index: 1, frame: 1, events: ['step'] });
  assert.deepEqual(
    [0, 0.3, 0.6, 1.1, 1.6].map((t) => previewAt(s, 'jump', t)?.frame),
    [2, 3, 0, 1, 2],
    'jump, once through walk, jump again',
  );
  assert.equal(previewAt(s, 'jump', 0.6)?.clip, 'walk');
  assert.deepEqual(
    [0, 0.5, 0.9].map((t) => previewAt(s, 'hit', t)?.frame),
    [4, 4, 4],
  );
  assert.equal(previewAt(s, 'none', 0), undefined);
  assert.deepEqual(
    clipBox({ ...hand, clips: { a: { frames: [0, 2], fps: 1 } } }, 'a', 'bottom-center'),
    { x: -20, y: -40, w: 40, h: 40 },
    'the box holds every frame, standing on its pivot',
  );
});

test('picking frames: one alone, or more', () => {
  assert.deepEqual([...pick(new Set([1, 2]), 3, false)], [3]);
  assert.deepEqual([...pick(new Set([3]), 3, false)], []);
  assert.deepEqual([...pick(new Set([1]), 3, true)], [1, 3]);
  assert.deepEqual([...pick(new Set([1, 3]), 3, true)], [1]);
  assert.deepEqual([...pick(new Set([1]), undefined, false)], []);
});

test('one step of the preview always shows another frame, also in the clip that follows, whose speed is its own', () => {
  const s: Sheet = {
    grid: { cell: [8, 8], columns: 8, frames: 8 },
    clips: {
      walk: { frames: [0, 1, 2, 3], fps: 10, loop: 'pingpong' },
      jump: { frames: [4], fps: 8, loop: false, next: 'walk' },
      hit: { frames: [5, 6], fps: 7, loop: false },
    },
  } as unknown as Sheet;
  for (const name of ['walk', 'jump', 'hit']) {
    for (let i = 0; i < 300; i++) {
      const from = i * 0.0137;
      const to = nextFrameTime(s, name, from);
      const [a, b] = [previewAt(s, name, from), previewAt(s, name, to)];
      assert.ok(to > from && a && b, `${name} at ${from}`);
      assert.notDeepEqual([a.clip, a.index], [b.clip, b.index], `${name}: a step at ${from} goes to ${to} and stays on ${a.clip} ${a.frame}`);
      // It is the next one and not the one after it: half way there it still shows this one or that one.
      const half = previewAt(s, name, (from + to) / 2);
      assert.ok(half && [a, b].some((x) => x.clip === half.clip && x.index === half.index));
    }
  }
});

test('a clip on the timeline: a frame is seen for as long as its places, and is made longer, shorter and moved as one', () => {
  const clip: SheetClip = {
    fps: 10,
    frames: [4, 4, 4, 7, 4, 9],
    events: [
      { frame: 1, name: 'step' },
      { frame: 3, name: 'dust' },
    ],
  };
  const stays = staysOf(clip);
  assert.deepEqual(stays, [
    { at: 0, places: 3, frame: 4 },
    { at: 3, places: 1, frame: 7 },
    { at: 4, places: 1, frame: 4 },
    { at: 5, places: 1, frame: 9 },
  ]);
  const [first, second] = stays as [Stay, Stay];
  assert.deepEqual(stayOf(clip, second, 3), {
    frames: [4, 4, 4, 7, 7, 7, 4, 9],
    events: [
      { frame: 1, name: 'step' },
      { frame: 3, name: 'dust' },
    ],
  });
  // What was sent at a place that is gone is gone too, and one place always stays.
  assert.deepEqual(stayOf(clip, first, 0), { frames: [4, 7, 4, 9], events: [{ frame: 1, name: 'dust' }] });
  assert.equal(stayOf(clip, first, 300), undefined);
  // It never comes to stand inside another one: the nearest border counts.
  assert.deepEqual(stayMoved(clip, second, 1), {
    at: 0,
    clip: {
      frames: [7, 4, 4, 4, 4, 9],
      events: [
        { frame: 0, name: 'dust' },
        { frame: 2, name: 'step' },
      ],
    },
  });
  assert.deepEqual(stayMoved(clip, first, 3), {
    at: 3,
    clip: {
      frames: [7, 4, 9, 4, 4, 4],
      events: [
        { frame: 0, name: 'dust' },
        { frame: 4, name: 'step' },
      ],
    },
  });
  assert.deepEqual(stayMoved(clip, second, 3).clip, clipFrames(clip), 'let go where it was');
  assert.deepEqual(eventsMoved(clip, 3, 1), {
    frames: clip.frames,
    events: [
      { frame: 1, name: 'step' },
      { frame: 1, name: 'dust' },
    ],
  });
});

test('before and after a frame: a clip that goes round has its end before its beginning, and a frame that stays is no neighbour', () => {
  const c = { frames: [4, 5, 6], fps: 8 };
  assert.deepEqual(beside(c, 0), { before: 6, after: 5 });
  assert.deepEqual(beside(c, 2), { before: 5, after: 4 });
  assert.deepEqual(beside({ ...c, loop: false }, 0), { after: 5 });
  assert.deepEqual(beside({ ...c, loop: 'pingpong' }, 2), { before: 5 });
  assert.deepEqual(beside({ frames: [4, 4, 5], fps: 8 }, 0), { before: 5 });
  assert.deepEqual(beside({ frames: [4], fps: 8 }, 0), {});
});

test('the tiles that move with a clip', () => {
  assert.deepEqual(
    tilesMovingWith(
      {
        frameData: [
          { frame: 1, clip: 'water' },
          { frame: 3, pivot: [0, 0] },
          { frame: 5, clip: 'fire' },
        ],
      },
      'water',
    ),
    [1],
  );
  assert.deepEqual(tilesMovingWith({}, 'water'), []);
});
