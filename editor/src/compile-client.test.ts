import assert from 'node:assert/strict';
import test from 'node:test';
import { CompileClient } from './compile-client.ts';

type Message = { id: number; type: string; sources: { id: string; file: string; text: string }[] };

/** A Worker that answers each message with what `reply` makes of it (nothing: it stays silent). */
function fake(reply: (m: Message) => unknown): { client: CompileClient; started: () => number } {
  let started = 0;
  const client = new CompileClient({
    timeoutMs: 40,
    spawn: () => {
      started++;
      const w = {
        onmessage: null as ((ev: { data: unknown }) => void) | null,
        onerror: null as unknown,
        postMessage(m: Message) {
          const r = reply(m);
          if (r !== undefined) queueMicrotask(() => w.onmessage?.({ data: r }));
        },
        terminate() {},
      };
      return w as unknown as Worker;
    },
  });
  return { client, started: () => started };
}

const sources = [
  { id: 'a-script', file: 'scripts/a.ts', text: 'x' },
  { id: 'b-script', file: 'scripts/b.ts', text: 'y' },
];

test('a check returns what the Worker found', async () => {
  const d = { code: 'TS2304', file: 'scripts/a.ts', line: 1, column: 2, message: 'Cannot find name' };
  const { client } = fake((m) => ({ id: m.id, ok: true, diagnostics: [d], scripts: [] }));
  assert.deepEqual(await client.check(sources), [d]);
});

test('a checker that fails or does not answer is a diagnostic for each script, so that writing the script still works', async () => {
  const failing = fake((m) => ({ id: m.id, ok: false, error: 'the checker broke' }));
  const out = await failing.client.check(sources);
  assert.deepEqual(
    out.map((d) => [d.code, d.file, d.line, d.column]),
    [
      ['RETRO32-1040', 'scripts/a.ts', 0, 0],
      ['RETRO32-1040', 'scripts/b.ts', 0, 0],
    ],
  );
  assert.match(out[0]?.message ?? '', /was not checked: the checker broke/);

  const silent = fake(() => undefined);
  const late = await silent.client.check(sources);
  assert.equal(late.length, 2);
  assert.match(late[0]?.message ?? '', /did not answer/);
  // the next request starts a new Worker
  await silent.client.check(sources);
  assert.equal(silent.started(), 2);
});

test('a compile that fails is still an error: playing cannot go on without scripts', async () => {
  const { client } = fake((m) => ({ id: m.id, ok: false, error: 'the checker broke' }));
  await assert.rejects(client.compile(sources), /the checker broke/);
});

test('the Worker gets everything about a script that the answer depends on, also the variables that the project declares and whether it is there only for others', async () => {
  const seen: Message[] = [];
  const { client } = fake((m) => {
    seen.push(m);
    return { id: m.id, ok: true, diagnostics: [], scripts: [] };
  });
  const given = sources.map((s) => ({ ...s, declared: { names: ['coins'], begins: ['door_'] }, helper: true }));
  await client.compile(given);
  await client.check(given);
  assert.deepEqual(
    seen.map((m) => [m.type, m.sources]),
    [
      ['compile', given],
      ['check', given],
    ],
  );
});
