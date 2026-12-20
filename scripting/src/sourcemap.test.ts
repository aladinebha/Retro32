import assert from 'node:assert/strict';
import { test } from 'node:test';
import { transformSync } from 'esbuild';
import { parseStack, SourceMap } from './sourcemap.ts';

test('V8 stack frames are parsed with and without function names, ports and query strings', () => {
  const stack = `RangeError: boom
    at helper (http://localhost:8033/game/coin-run/scripts/player-script.js?v=2:10:9)
    at Player.onUpdate (file:///tmp/x/player.js:5:7)
    at new Foo (http://localhost:8033/game/g/scripts/a.js:1:2)
    at file:///tmp/x/top.js:3:4
    at async Promise.all (index 0)
    at eval (eval at <anonymous> (file:///tmp/x/y.js:1:1), <anonymous>:1:1)`;
  const frames = parseStack(stack);
  assert.deepEqual(
    frames.slice(0, 4).map((f) => [f.fn, f.url, f.line, f.column]),
    [
      ['helper', 'http://localhost:8033/game/coin-run/scripts/player-script.js?v=2', 10, 9],
      ['Player.onUpdate', 'file:///tmp/x/player.js', 5, 7],
      ['new Foo', 'http://localhost:8033/game/g/scripts/a.js', 1, 2],
      [undefined, 'file:///tmp/x/top.js', 3, 4],
    ],
  );
  assert.deepEqual(parseStack('no frames here\nat nothing'), []);
});

test('positions in compiled code map back to the TypeScript source', () => {
  const source = `export class A {
  run(n: number): number {
    if (n > 1) {
      throw new Error('x');
    }
    return n;
  }
}
`;
  const out = transformSync(source, { loader: 'ts', sourcemap: 'external', sourcefile: 'scripts/a.ts', format: 'esm', target: 'es2022' });
  const map = new SourceMap(JSON.parse(out.map));
  const lines = out.code.split('\n');
  const throwLine = lines.findIndex((l) => l.includes('throw new Error'));
  const col = (lines[throwLine] as string).indexOf('throw') + 1;
  assert.deepEqual(map.originalPosition(throwLine + 1, col), { source: 'scripts/a.ts', line: 4, column: 7 });
  assert.equal(map.originalPosition(9999, 1), undefined);
  assert.equal(map.originalPosition(1, 0), undefined, 'before the first mapped column');
});

test('source maps that are not valid are refused', () => {
  assert.throws(() => new SourceMap({ version: 2, sources: [], mappings: '' }), /version 3/);
  assert.throws(() => new SourceMap({ version: 3, sources: ['a'], mappings: 'AA$A' }), /invalid source map mappings/);
  assert.throws(() => new SourceMap({ version: 3, sources: ['a'], mappings: 'ggggggggggg' }), /invalid source map mappings/);
  assert.throws(() => new SourceMap({ version: 3, sources: ['a'], mappings: 'A'.repeat(5 * 1024 * 1024) }), /too large/);
  assert.throws(() => new SourceMap({ version: 3, sources: 'a' as unknown as string[], mappings: '' }), /version 3/);
});
