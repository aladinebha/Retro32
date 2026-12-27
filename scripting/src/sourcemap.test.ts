import assert from 'node:assert/strict';
import { test } from 'node:test';
import { transformSync } from 'esbuild';
import { joinMaps, parseStack, SourceMap } from './sourcemap.ts';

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

test('the maps of files that were put below each other become one, and every position still leads to its own file', () => {
  const part = (name: string, text: string) => {
    const out = transformSync(text, { loader: 'ts', sourcemap: 'external', sourcefile: name, format: 'esm', target: 'es2022' });
    return { code: out.code.trimEnd().split('\n'), map: JSON.parse(out.map) };
  };
  const a = part('scripts/a.ts', `\n\ntype T = number;\nexport const one: T = 1;\n${'console.log(one);\n'.repeat(40)}`);
  const b = part('scripts/sub/b.ts', 'export function two(): number {\n\n\n  return 2;\n}\n');
  const lines = ['// made of two', ...a.code, '// and', '// the other', ...b.code];
  const joined = new SourceMap(
    joinMaps([
      { at: 1, map: a.map },
      { at: a.code.length + 3, map: b.map },
    ]),
  );
  const where = (what: string) => {
    const line = lines.findIndex((l) => l.includes(what));
    return joined.originalPosition(line + 1, (lines[line] as string).indexOf(what) + 1);
  };
  assert.deepEqual(where('one ='), { source: 'scripts/a.ts', line: 4, column: 14 });
  assert.deepEqual(where('return 2'), { source: 'scripts/sub/b.ts', line: 4, column: 3 });
  assert.equal(joined.originalPosition(1, 5), undefined, 'what no part has leads nowhere');
  assert.equal(joined.originalPosition(a.code.length + 2, 3), undefined);
});

test('source maps that are not valid are refused', () => {
  assert.throws(() => new SourceMap({ version: 2, sources: [], mappings: '' }), /version 3/);
  assert.throws(() => new SourceMap({ version: 3, sources: ['a'], mappings: 'AA$A' }), /invalid source map mappings/);
  assert.throws(() => new SourceMap({ version: 3, sources: ['a'], mappings: 'ggggggggggg' }), /invalid source map mappings/);
  assert.throws(() => new SourceMap({ version: 3, sources: ['a'], mappings: 'A'.repeat(5 * 1024 * 1024) }), /too large/);
  assert.throws(() => new SourceMap({ version: 3, sources: 'a' as unknown as string[], mappings: '' }), /version 3/);
});
