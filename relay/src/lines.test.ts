import assert from 'node:assert/strict';
import { PassThrough, Readable } from 'node:stream';
import { test } from 'node:test';
import { boundedLines, type Line } from './lines.ts';

async function collect(input: Readable, max: number): Promise<Line[]> {
  const out: Line[] = [];
  for await (const l of boundedLines(input, max)) out.push(l);
  return out;
}

test('lines are split on newlines, with or without a carriage return, and the last line need not end with one', async () => {
  const r = await collect(Readable.from(['one\ntwo\r\nth', 'ree\n\nfour']), 100);
  assert.deepEqual(r, [{ line: 'one' }, { line: 'two' }, { line: 'three' }, { line: '' }, { line: 'four' }]);
});

test('a multi-byte character split across two chunks arrives whole', async () => {
  const bytes = Buffer.from('héllo → ✓\n', 'utf8');
  const input = new PassThrough();
  const done = collect(input, 100);
  input.write(bytes.subarray(0, 2)); // the é is cut in two
  input.write(bytes.subarray(2, 12)); // and so is the arrow
  input.end(bytes.subarray(12));
  assert.deepEqual(await done, [{ line: 'héllo → ✓' }]);
});

test('a line over the limit is dropped as it arrives, reported once, and the next line is read normally', async () => {
  const input = new PassThrough();
  const done = collect(input, 10);
  for (let i = 0; i < 50; i++) input.write('x'.repeat(100)); // 5,000 characters, no newline
  input.write('\nok\n');
  input.end();
  assert.deepEqual(await done, [{ tooLong: true }, { line: 'ok' }]);
});

test('memory stays bounded while a line that never ends keeps coming', async () => {
  const limit = 1000;
  const input = new PassThrough();
  let held = 0;
  const reader = (async () => {
    const seen: Line[] = [];
    for await (const l of boundedLines(input, limit)) seen.push(l);
    return seen;
  })();
  for (let i = 0; i < 200; i++) {
    input.write('y'.repeat(10_000));
    held = Math.max(held, input.readableLength);
  }
  input.end();
  assert.deepEqual(await reader, [{ tooLong: true }]);
  assert.ok(held < 64 * 1024 * 16, 'the reader keeps up with the writer');
});

test('a final line that is too long is reported too', async () => {
  assert.deepEqual(await collect(Readable.from(['z'.repeat(50)]), 10), [{ tooLong: true }]);
});

test('a line of exactly the limit is accepted', async () => {
  assert.deepEqual(await collect(Readable.from([`${'a'.repeat(10)}\n`]), 10), [{ line: 'a'.repeat(10) }]);
});
