import assert from 'node:assert/strict';
import { test } from 'node:test';
import { latency, latencyByTool, Report } from './report.ts';

test('latency reports the median, the 95th percentile and the extremes of the round trips', () => {
  assert.deepEqual(latency([5, 1, 3, 100, 2]), { count: 5, minMs: 1, medianMs: 3, p95Ms: 100, maxMs: 100 });
  assert.deepEqual(latency([7]), { count: 1, minMs: 7, medianMs: 7, p95Ms: 7, maxMs: 7 });
  assert.equal(latency([]).count, 0);
  const byTool = latencyByTool([
    { tool: 'a', ms: 10 },
    { tool: 'b', ms: 30 },
    { tool: 'a', ms: 20 },
  ]);
  assert.equal(byTool.all?.count, 3);
  assert.equal(byTool.a?.count, 2);
  assert.equal(byTool.b?.maxMs, 30);
});

test('a report shows each check as it is made and lists the failures', () => {
  const lines: string[] = [];
  const report = new Report((l) => lines.push(l));
  assert.equal(report.check('2d', 'wins', true, '432 ticks'), true);
  assert.equal(report.check('2d', 'saves', false, 'nothing written'), false);
  assert.deepEqual(lines, ['pass  [2d] wins: 432 ticks', 'FAIL  [2d] saves: nothing written']);
  assert.deepEqual(
    report.failures.map((f) => f.name),
    ['saves'],
  );
});
