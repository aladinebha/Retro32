import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ProgressNode } from '@retro32/protocol/progress';
import { comesAfter, familySize, layout, placeForNew, type Sizes, spotOf, spotText, statesIn, touches } from './map-model.ts';

const WIDE: Sizes = { card: 200, head: 50, row: 30, gapX: 50, gapY: 20, pad: 10, across: true };
const done = (node: string) => ({ node, is: 'done' as const });
const NODES: ProgressNode[] = [
  { id: 'gate', kind: 'chapter' },
  { id: 'key', kind: 'quest', in: 'gate' },
  { id: 'shelf', kind: 'quest', in: 'key' },
  { id: 'hill', kind: 'chapter', needs: done('gate') },
  { id: 'lost', kind: 'quest', in: 'hill', needs: done('key') },
  { id: 'good', kind: 'ending', needs: done('lost') },
  { id: 'bad', kind: 'ending', done: { all: [done('hill'), { not: done('lost') }] } },
];
const at = (nodes: ProgressNode[], id: string, s = WIDE) => {
  const b = layout(nodes, s).boxes.find((x) => x.node.id === id);
  assert.ok(b, id);
  return b;
};

test('what waits for another one stands behind it, and its parts are the lines of its card', () => {
  assert.deepEqual([at(NODES, 'gate').x, at(NODES, 'hill').x, at(NODES, 'good').x, at(NODES, 'bad').x], [10, 260, 510, 510]);
  assert.deepEqual([at(NODES, 'gate').whole, at(NODES, 'key').y, at(NODES, 'shelf').y, at(NODES, 'shelf').depth], [110, 60, 90, 1]);
  assert.equal(at(NODES, 'bad').y, at(NODES, 'good').y + 50 + 20, 'two of the same column stand below each other');
});

test('arrows go between cards only: a quest inside is meant by its chapter, and one inside the same card has none', () => {
  const pairs = (nodes: ProgressNode[]): string[] => layout(nodes, WIDE).arrows.map((a) => `${a.from}>${a.to}`);
  assert.deepEqual(pairs(NODES), ['gate>hill', 'hill>good', 'hill>bad']);
  assert.deepEqual(layout(NODES, { ...WIDE, across: false }).arrows, [], 'below each other, words take their place');
});

test('acts are bands from the top to the bottom, as wide as the widest, and an arrow goes from one to the next', () => {
  const nodes: ProgressNode[] = [
    { id: 'one', kind: 'act' },
    { id: 'a', kind: 'chapter', in: 'one' },
    { id: 'b', kind: 'chapter', in: 'one', needs: done('a') },
    { id: 'two', kind: 'act' },
    { id: 'c', kind: 'chapter', in: 'two', needs: done('b') },
    { id: 'end', kind: 'ending', needs: done('two') },
  ];
  const [one, two, end] = [at(nodes, 'one'), at(nodes, 'two'), at(nodes, 'end')];
  assert.ok(two.y >= one.y + one.whole && end.y >= two.y + two.whole);
  assert.equal(one.w, two.w);
  assert.ok(at(nodes, 'b').x + 200 <= one.x + one.w && at(nodes, 'a').y >= one.y + 50, 'the cards are inside');
  assert.deepEqual(
    layout(nodes, WIDE).arrows.map((a) => `${a.from}>${a.to}`),
    ['a>b', 'b>c', 'two>end'],
  );
});

test('no two cards cover each other, and everything is inside the map, for many random stories', () => {
  let seed = 7;
  const random = (n: number): number => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return Math.floor((seed / 2147483648) * n);
  };
  for (let run = 0; run < 200; run++) {
    const nodes: ProgressNode[] = [];
    for (let i = 0; i < 1 + random(40); i++) {
      const kind = (['act', 'chapter', 'quest', 'quest', 'ending'] as const)[random(5)] ?? 'quest';
      const parent = nodes[random(nodes.length * 2)];
      const other = random(40);
      nodes.push({ id: `n${i}`, kind, ...(parent && kind !== 'act' ? { in: parent.id } : {}), ...(other < 20 ? { needs: done(`n${other}`) } : {}) });
    }
    for (const across of [true, false]) {
      const map = layout(nodes, { ...WIDE, across });
      assert.equal(map.boxes.length, nodes.length, 'everything is drawn once');
      assert.equal(new Set(map.boxes.map((b) => b.node.id)).size, nodes.length);
      const cards = map.boxes.filter((b) => b.shape === 'card').map((b) => ({ x: b.x, y: b.y, w: b.w, h: b.whole }));
      for (const [i, a] of cards.entries()) {
        assert.ok(a.x >= 0 && a.y >= 0 && a.x + a.w <= map.w && a.y + a.h <= map.h, `run ${run}: inside`);
        for (const b of cards.slice(i + 1)) assert.ok(!touches(a, b), `run ${run}: apart`);
      }
    }
  }
});

test('three hundred parts are laid out fast enough for every change', () => {
  const nodes: ProgressNode[] = [];
  for (let c = 0; c < 30; c++) {
    nodes.push({ id: `c${c}`, kind: 'chapter', ...(c > 0 ? { needs: done(`c${c - 1}`) } : {}) });
    for (let q = 0; q < 9; q++) nodes.push({ id: `q${c}-${q}`, kind: 'quest', in: `c${c}` });
  }
  const begun = performance.now();
  for (let i = 0; i < 20; i++) layout(nodes, WIDE);
  assert.ok((performance.now() - begun) / 20 < 50);
});

test('the places that commands name can be gone to, and are named as the editor does', () => {
  const nodes: ProgressNode[] = [{ id: 'gate', kind: 'chapter', label: 'The gate' }];
  assert.deepEqual(spotOf('dialogue "intro", passage "start"', nodes), { dialogue: 'intro', passage: 'start' });
  assert.deepEqual(spotOf('"start" of dialogue "intro"', nodes), { dialogue: 'intro', passage: 'start' });
  assert.deepEqual(spotOf('scripts/hero.ts', nodes), { script: 'scripts/hero.ts' });
  assert.deepEqual([spotOf('the chapter "gate"', nodes), spotOf('the chapter "The gate"', nodes)], [{ node: 'gate' }, { node: 'gate' }]);
  assert.deepEqual(spotOf('entity 7 "The "old" door" of scene "cave"', nodes), { scene: 'cave', entity: 7, name: 'The "old" door' });
  assert.deepEqual(spotOf('prefab "key"', nodes), { prefab: 'key' });
  assert.equal(spotOf('somewhere else', nodes), undefined);
  assert.deepEqual(
    ['dialogue "intro", passage "start"', 'scripts/hero.ts', 'the chapter "gate"', 'entity 7 "Door" of scene "cave"', 'prefab "key"', 'somewhere else'].map(
      (w) => spotText(w, nodes),
    ),
    ['Dialogue intro, start', 'Script hero.ts', 'Chapter The gate', 'Door, in the scene cave', 'Prefab key', 'somewhere else'],
  );
});

test('the states come from what the game reports, and from nothing else', () => {
  assert.deepEqual([...statesIn('{"progress:gate":"done","progress:hill":"nonsense","coins":3}')], [['gate', 'done']]);
  assert.equal(statesIn('{"progress:gate":').size, 0);
  assert.equal(statesIn(undefined).size, 0);
});

test('a new part belongs where the person is', () => {
  assert.equal(placeForNew('quest', NODES, 'shelf'), 'gate');
  assert.equal(placeForNew('quest', NODES, undefined), 'hill', 'else to the last chapter');
  assert.equal(placeForNew('chapter', NODES, 'gate'), undefined);
  assert.equal(placeForNew('ending', NODES, 'gate'), undefined);
  assert.deepEqual([familySize(NODES, NODES[0] as ProgressNode), comesAfter(NODES[6] as ProgressNode)], [2, ['hill', 'lost']]);
});
