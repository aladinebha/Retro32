import assert from 'node:assert/strict';
import test from 'node:test';
import type { ScriptDiagnostic, ScriptService } from '@retro32/commands';
import { ScriptBuffer } from './script-buffer.ts';
import { scriptTemplate } from './script-model.ts';
import { memoryLibrary, newHost } from './test-kit.ts';

const sleep = (ms: number): Promise<void> => new Promise((ok) => setTimeout(ok, ms));

/** A checker that finds "BAD" wherever it is written, and can be made slow. */
function checker(): { service: ScriptService; asked: string[]; hold: { ms: number } } {
  const asked: string[] = [];
  const hold = { ms: 0 };
  const service: ScriptService = {
    check: async (sources) => {
      asked.push(sources.map((s) => s.file).join(','));
      if (hold.ms > 0) await sleep(hold.ms);
      const out: ScriptDiagnostic[] = [];
      for (const s of sources)
        s.text.split('\n').forEach((line, i) => {
          const at = line.indexOf('BAD');
          if (at >= 0) out.push({ code: 'TS9999', file: s.file, line: i + 1, column: at + 1, message: 'BAD is not allowed' });
        });
      return out;
    },
  };
  return { service, asked, hold };
}

async function rig(debounceMs = 20) {
  const c = checker();
  const { host } = await newHost(memoryLibrary(), { scripts: c.service });
  await host.call('project.create', { id: 'buffer-test', name: 'Buffer test', kind: '2d' });
  await host.call('script.write', { path: 'scripts/a.ts', source: 'let a = 1;\nlet b = BAD;\n', asset: 'a-script' });
  await host.call('script.write', { path: 'scripts/b.ts', source: scriptTemplate('B') });
  const buffer = new ScriptBuffer(host, { debounceMs });
  const writes = () => host.log.filter((l) => l.method === 'script.write').length;
  const settled = async () => {
    for (let i = 0; i < 50 && (buffer.state.get().checking || buffer.pending); i++) await sleep(5);
  };
  return { host, buffer, writes, settled, ...c };
}

test('opening a script shows its text and the compiler’s problems with it, by position', async () => {
  const { buffer, settled, host } = await rig();
  const before = host.log.length;
  assert.equal(await buffer.open('scripts/a.ts'), true);
  assert.equal(buffer.state.get().text, 'let a = 1;\nlet b = BAD;\n');
  assert.equal(buffer.state.get().checking, true);
  await settled();
  const s = buffer.state.get();
  assert.deepEqual(s.problems, [{ code: 'TS9999', line: 2, column: 9, message: 'BAD is not allowed' }]);
  assert.equal(s.checked, s.text, 'the problems are about this very text');
  assert.equal(s.dirty, false);
  assert.equal(host.log.slice(before).filter((l) => l.method === 'script.write').length, 0, 'looking is not writing');
  assert.equal(await buffer.open('scripts/none.ts'), false, 'a script that does not exist cannot be opened');
  assert.equal(buffer.path, 'scripts/a.ts');
});

test('a burst of typing is one write, a moment after the last key, and the write brings the problems back', async () => {
  const { buffer, writes, settled, host } = await rig(40);
  await buffer.open('scripts/b.ts');
  await settled();
  const start = writes();
  let text = buffer.state.get().text;
  for (const ch of 'let x = BAD;') {
    text += ch;
    buffer.type(text);
  }
  assert.equal(buffer.state.get().dirty, true);
  assert.equal(writes(), start, 'nothing is sent while the person is typing');
  await sleep(120);
  await settled();
  assert.equal(writes(), start + 1, 'the burst was one write');
  const s = buffer.state.get();
  assert.equal(s.dirty, false);
  assert.equal(host.files.get('scripts/b.ts'), text);
  assert.deepEqual(
    s.problems.map((p) => [p.line, p.message]),
    [[s.text.split('\n').length, 'BAD is not allowed']],
  );
  assert.equal(s.checked, text);
  // undoing the burst is one step of the project's history
  await host.call('history.undo');
  assert.equal(host.files.get('scripts/b.ts'), scriptTemplate('B'));
});

test('flush sends at once, and waits for a write that is under way and for what was typed meanwhile', async () => {
  const { buffer, writes, hold, host } = await rig(10_000);
  await buffer.open('scripts/b.ts');
  const start = writes();
  buffer.type('one');
  await buffer.flush();
  assert.equal(writes(), start + 1);
  assert.equal(host.files.get('scripts/b.ts'), 'one');
  hold.ms = 60;
  buffer.type('two');
  const first = buffer.flush();
  await sleep(10);
  assert.equal(buffer.state.get().saving, true, 'the write is under way');
  buffer.type('three');
  await first;
  await buffer.flush();
  assert.equal(host.files.get('scripts/b.ts'), 'three', 'what was typed while the write ran was sent too');
  assert.equal(buffer.pending, false);
  assert.equal(writes(), start + 3);
});

test('an undo from outside shows the project’s text; typing that was not sent is not thrown away by it', async () => {
  const { buffer, settled, host } = await rig(10_000);
  await buffer.open('scripts/b.ts');
  await settled();
  buffer.type('first');
  await buffer.flush();
  const epoch = buffer.state.get().epoch;
  await host.call('history.undo');
  const s = buffer.state.get();
  assert.equal(s.text, scriptTemplate('B'));
  assert.equal(s.epoch, epoch + 1, 'the editor is told to show the new text');
  assert.equal(s.dirty, false);
  await settled();
  assert.equal(buffer.state.get().checked, scriptTemplate('B'));
  // typed text wins over a change that arrives before it is sent
  buffer.type('typing');
  await host.call('history.redo');
  assert.equal(buffer.state.get().text, 'typing');
  assert.equal(buffer.state.get().epoch, epoch + 1);
  await buffer.flush();
  assert.equal(host.files.get('scripts/b.ts'), 'typing');
});

test('a script that is deleted or whose creation is undone closes by itself', async () => {
  const { buffer, host, settled } = await rig();
  await host.call('script.write', { path: 'scripts/c.ts', source: 'x' });
  await buffer.open('scripts/c.ts');
  await settled();
  const epoch = buffer.state.get().epoch;
  await host.call('history.undo');
  assert.equal(host.files.has('scripts/c.ts'), false);
  assert.equal(buffer.path, undefined);
  assert.equal(buffer.state.get().text, '');
  assert.equal(buffer.state.get().epoch, epoch + 1);
});

test('a write that fails keeps the text and says why; the script cannot be left until it is sent; fixing the text sends it', async () => {
  const { buffer, host, settled } = await rig(5);
  await buffer.open('scripts/a.ts');
  await settled();
  const huge = 'x'.repeat(262_144 + 1);
  buffer.type(huge);
  await sleep(60);
  let s = buffer.state.get();
  assert.equal(s.dirty, true);
  assert.match(s.error ?? '', /at most 262144 characters/);
  assert.equal(host.files.get('scripts/a.ts'), 'let a = 1;\nlet b = BAD;\n', 'the project still has the last text that was accepted');
  assert.equal(await buffer.open('scripts/b.ts'), false, 'what is typed is not abandoned');
  assert.equal(await buffer.close(), false);
  assert.equal(buffer.path, 'scripts/a.ts');
  buffer.type('let ok = 1;\n');
  await buffer.flush();
  s = buffer.state.get();
  assert.equal(s.dirty, false);
  assert.equal(s.error, undefined);
  assert.equal(host.files.get('scripts/a.ts'), 'let ok = 1;\n');
  assert.equal(await buffer.open('scripts/b.ts'), true);
  assert.equal(buffer.state.get().text, scriptTemplate('B'));
});

test('switching scripts and closing send what was typed first; a place to look at can be asked for again', async () => {
  const { buffer, host, settled } = await rig(10_000);
  await buffer.open('scripts/a.ts');
  buffer.type('typed in a');
  assert.equal(await buffer.open('scripts/b.ts'), true);
  assert.equal(host.files.get('scripts/a.ts'), 'typed in a');
  assert.equal(buffer.state.get().text, scriptTemplate('B'));
  await settled();
  assert.equal(await buffer.open('scripts/b.ts', { line: 3, column: 4 }), true);
  const first = buffer.state.get().at;
  assert.equal(await buffer.open('scripts/b.ts', { line: 3, column: 4 }), true);
  const second = buffer.state.get().at;
  assert.deepEqual([first?.line, first?.column], [3, 4]);
  assert.notEqual(first?.nonce, second?.nonce, 'the same place asked for twice is two requests');
  buffer.type('typed in b');
  assert.equal(await buffer.close(), true);
  assert.equal(host.files.get('scripts/b.ts'), 'typed in b');
  assert.equal(buffer.path, undefined);
});

test('text with Windows line ends is shown with plain ones, and is not a change until it is edited', async () => {
  const { buffer, host, settled, writes } = await rig();
  await host.call('script.write', { path: 'scripts/win.ts', source: 'a\r\nBAD\r\n' });
  const start = writes();
  await buffer.open('scripts/win.ts');
  await settled();
  assert.equal(buffer.state.get().text, 'a\nBAD\n');
  assert.equal(buffer.state.get().dirty, false);
  assert.equal(buffer.state.get().problems[0]?.line, 2);
  buffer.type('a\nBAD\n');
  await sleep(50);
  assert.equal(writes(), start, 'the same text is not written');
  buffer.type('a\nBAD!\n');
  await buffer.flush();
  assert.equal(host.files.get('scripts/win.ts'), 'a\nBAD!\n');
});

test('a checker that fails is reported, and the text is kept until it can be saved', async () => {
  const c = checker();
  let broken = false;
  const service: ScriptService = {
    check: async (sources) => {
      if (broken) throw new Error('the script checker did not answer within 90 s');
      return c.service.check(sources);
    },
  };
  const { host } = await newHost(memoryLibrary(), { scripts: service });
  await host.call('project.create', { id: 'fails', name: 'Fails', kind: '2d' });
  await host.call('script.write', { path: 'scripts/a.ts', source: 'x' });
  const buffer = new ScriptBuffer(host, { debounceMs: 5 });
  broken = true;
  await buffer.open('scripts/a.ts');
  await sleep(30);
  assert.match(buffer.state.get().checkError ?? '', /did not answer/);
  assert.equal(buffer.state.get().checking, false);
  buffer.type('y');
  await sleep(40);
  assert.match(buffer.state.get().error ?? '', /did not answer/, 'a write needs the checker, so it fails and says so');
  assert.equal(buffer.state.get().dirty, true);
  assert.equal(host.files.get('scripts/a.ts'), 'x');
  broken = false;
  await buffer.flush();
  assert.equal(host.files.get('scripts/a.ts'), 'y');
  assert.equal(buffer.state.get().error, undefined);
  assert.equal(buffer.state.get().checkError, undefined);
  buffer.dispose();
});
