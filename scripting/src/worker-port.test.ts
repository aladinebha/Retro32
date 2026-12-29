/** The page's side of the Worker, against a stand-in Worker that misbehaves in every way a hostile one could. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Diagnostic } from './errors.ts';
import type { LogEntry, ToWorker } from './messages.ts';
import { WorkerFailure, type WorkerLike, WorkerPort, type WorkerPortOptions } from './worker-port.ts';

class FakeWorker implements WorkerLike {
  sent: ToWorker[] = [];
  terminated = 0;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onerror: ((event: { message?: string; preventDefault?: () => void }) => void) | null = null;
  onmessageerror: ((event: unknown) => void) | null = null;
  postMessage(message: unknown): void {
    this.sent.push(message as ToWorker);
  }
  terminate(): void {
    this.terminated++;
  }
  /** What the Worker says to the page. */
  say(data: unknown): void {
    this.onmessage?.({ data });
  }
  last(): ToWorker {
    return this.sent.at(-1) as ToWorker;
  }
}

const READY = { type: 'ready', stepHz: 60, maxSteps: 5, abi: 3, packetVersion: '1.0', scripts: 1, warnings: [] };

async function open(extra: Partial<WorkerPortOptions> = {}) {
  const worker = new FakeWorker();
  const failures: [Diagnostic, boolean][] = [];
  const logs: [LogEntry[], number][] = [];
  const pending = WorkerPort.create({
    spawn: () => worker,
    wasm: new ArrayBuffer(8),
    project: '{}',
    scripts: [],
    watchdogMs: 40,
    initWatchdogMs: 60,
    onFailure: (d, t) => failures.push([d, t]),
    onLog: (l, d) => logs.push([l, d]),
    ...extra,
  });
  worker.say(READY);
  const port = await pending;
  return { worker, port, failures, logs };
}

const frameAnswer = (seq: number, extra: Record<string, unknown> = {}) => ({
  type: 'frame',
  seq,
  tick: 1,
  stepMs: 0.1,
  packetMs: 0.1,
  logs: [],
  droppedLogs: 0,
  ...extra,
});
const idle = { buttons: 0, move: [0, 0] as [number, number], look: [0, 0] as [number, number] };

test('the handshake loads the game and takes the step rate from the Worker', async () => {
  const { worker, port } = await open();
  assert.equal(worker.sent[0]?.type, 'init');
  assert.equal(port.stepHz, 60);
  assert.equal(port.maxStepsPerFrame, 5);
  assert.deepEqual(port.info?.scripts, 1);
  port.dispose();
});

test('a frame request is answered by its sequence number, and the packet arrives as bytes', async () => {
  const { worker, port } = await open();
  const p = port.advance([idle, { buttons: 5, move: [127, -127], look: [1, 2], pointer: [300, 200, 2], device: 'touch' }], 0.25);
  const m = worker.last();
  assert.equal(m.type, 'frame');
  assert.deepEqual(m.type === 'frame' ? m.inputs : [], [0, 0, 0, 0, 0, 0, 0, 0, 0, 5, 127, -127, 1, 2, 300, 200, 2, 2]);
  assert.equal(m.type === 'frame' ? m.alpha : -1, 0.25);
  worker.say(frameAnswer(m.type === 'frame' ? m.seq : 0, { packet: new Uint8Array([1, 2, 3]).buffer, tick: 9 }));
  const f = await p;
  assert.equal(f.tick, 9);
  assert.deepEqual([...(f.packet ?? [])], [1, 2, 3]);
  port.dispose();
});

test('an invalid message ends the Worker and says why', async () => {
  const { worker, port, failures } = await open();
  const p = port.advance([idle], 0);
  worker.say({ type: 'frame', seq: 'one' });
  await assert.rejects(p, (e: unknown) => e instanceof WorkerFailure && /invalid message and was ended \(.*\/seq: must be an integer/.test(e.message));
  assert.equal(worker.terminated, 1);
  assert.equal(port.terminated?.kind, 'worker');
  assert.equal(failures.length, 1);
  assert.equal(failures[0]?.[1], true);
  await assert.rejects(port.advance([idle], 0), WorkerFailure, 'a terminated port refuses new requests');
  worker.say(frameAnswer(1));
  assert.equal(worker.terminated, 1, 'and ignores anything the Worker still says');
});

test('a Worker that sends too many unrequested messages is ended, but answering many requests is fine', async () => {
  const busy = await open();
  for (let i = 0; i < 2000; i++) {
    const p = busy.port.advance([idle], undefined);
    busy.worker.say(frameAnswer((busy.worker.last() as { seq: number }).seq));
    await p;
  }
  assert.equal(busy.port.terminated, undefined, '2000 answered requests are not a flood');
  busy.port.dispose();
  let now = 0;
  const { worker, port } = await open({ now: () => now });
  for (let i = 0; i < 700 && !port.terminated; i++) {
    worker.say({ type: 'log', logs: [], droppedLogs: 0 });
    now += 0.5;
  }
  assert.equal(port.terminated?.kind, 'limit');
  assert.match(port.terminated?.message ?? '', /more than 600 messages in a second that nobody asked for/);
  assert.equal(worker.terminated, 1);
});

test('a Worker that does not answer in time is ended (an endless loop in a script)', async () => {
  const { worker, port, failures } = await open();
  const p = port.advance([idle], 0);
  await assert.rejects(p, (e: unknown) => e instanceof WorkerFailure && e.diagnostic.kind === 'timeout' && /did not answer within 40 ms/.test(e.message));
  assert.equal(worker.terminated, 1);
  assert.equal(failures[0]?.[0].kind, 'timeout');
});

test('a page that slept does not end the Worker: all timers are due at once then, before it could answer', async () => {
  const { worker, port } = await open({ watchdogMs: 200 });
  const p = port.advance([idle], 0);
  const { seq } = worker.last() as { seq: number };
  // Nothing runs for longer than the limit, as when a phone is locked.
  for (const end = performance.now() + 300; performance.now() < end; );
  await new Promise((ok) => setTimeout(ok, 5));
  assert.equal(worker.terminated, 0);
  worker.say(frameAnswer(seq));
  await p;
});

test('loading the game has its own, longer time limit', async () => {
  const worker = new FakeWorker();
  await assert.rejects(
    WorkerPort.create({ spawn: () => worker, wasm: new ArrayBuffer(8), project: '{}', scripts: [], initWatchdogMs: 30 }),
    /did not answer within 30 ms/,
  );
  assert.equal(worker.terminated, 1);
});

test('a game that fails to load leaves no Worker behind', async () => {
  const failed = new FakeWorker();
  const pending = WorkerPort.create({ spawn: () => failed, wasm: new ArrayBuffer(8), project: '{}', scripts: [] });
  failed.say({ type: 'error', seq: 0, diagnostic: { kind: 'load', message: 'script "a" threw while loading: boom' } });
  await assert.rejects(pending, (e: unknown) => e instanceof WorkerFailure && e.diagnostic.kind === 'load');
  assert.equal(failed.terminated, 1, 'the Worker was ended, not just forgotten');
  assert.equal(failed.onmessage, null, 'and it is no longer listened to');

  const wrong = new FakeWorker();
  const other = WorkerPort.create({ spawn: () => wrong, wasm: new ArrayBuffer(8), project: '{}', scripts: [] });
  wrong.say({ type: 'answer', seq: 0, value: 'x' });
  await assert.rejects(other, WorkerFailure);
  assert.equal(wrong.terminated, 1);

  const stuck = new FakeWorker();
  await assert.rejects(WorkerPort.create({ spawn: () => stuck, wasm: new ArrayBuffer(8), project: '{}', scripts: [], initWatchdogMs: 20 }), WorkerFailure);
  assert.equal(stuck.terminated, 1, 'ended once, by the watchdog; ending it again is harmless');

  const broken = new FakeWorker();
  broken.postMessage = () => {
    throw new Error('DataCloneError');
  };
  await assert.rejects(WorkerPort.create({ spawn: () => broken, wasm: new ArrayBuffer(8), project: '{}', scripts: [] }), /could not send to the Worker/);
  assert.equal(broken.terminated, 1);
});

test('answers nobody asked for, and answers to the wrong kind of request, end the Worker', async () => {
  const a = await open();
  for (let i = 0; i < 4; i++) a.worker.say(frameAnswer(500 + i));
  assert.match(a.port.terminated?.message ?? '', /unrequested "frame" messages/);

  const b = await open();
  const p = b.port.advance([idle], 0);
  const seq = b.worker.last().type === 'frame' ? (b.worker.last() as { seq: number }).seq : 0;
  b.worker.say({ type: 'answer', seq, value: 'x' });
  await assert.rejects(p, /answered a frame request with "answer"/);
  assert.equal(b.worker.terminated, 1);
});

test('a script error rejects its request and stops the game, but not the Worker; a reload recovers', async () => {
  const { worker, port, failures } = await open();
  const p = port.advance([idle], 0);
  const seq = (worker.last() as { seq: number }).seq;
  worker.say({ type: 'error', seq, diagnostic: { kind: 'script', message: 'boom', file: 'scripts/a.ts', line: 3, column: 5 } });
  await assert.rejects(p, (e: unknown) => e instanceof WorkerFailure && e.diagnostic.file === 'scripts/a.ts');
  assert.equal(worker.terminated, 0);
  assert.equal(port.failure?.message, 'boom');
  assert.equal(failures.length, 0, 'the caller of the request already heard about it');
  await assert.rejects(port.advance([idle], 0), /boom/);
  const r = port.reload([]);
  worker.say({ type: 'reloaded', seq: (worker.last() as { seq: number }).seq, scripts: 2 });
  assert.equal(await r, 2);
  assert.equal(port.failure, undefined);
  const q = port.advance([idle], 0);
  worker.say(frameAnswer((worker.last() as { seq: number }).seq));
  await q;
  port.dispose();
});

test('a reload that cannot load the new scripts leaves a running game running; one that stops the game does not', async () => {
  const { worker, port } = await open();
  const failureOf = () => port.failure;
  const r1 = port.reload([]);
  const seq1 = (worker.last() as { seq: number }).seq;
  worker.say({ type: 'error', seq: seq1, diagnostic: { kind: 'load', message: 'script "a" failed to load' } });
  await assert.rejects(r1, /failed to load/);
  assert.equal(failureOf(), undefined, 'the old scripts are still running');
  const q = port.advance([idle], 0);
  worker.say(frameAnswer((worker.last() as { seq: number }).seq));
  await q;
  const r2 = port.reload([]);
  worker.say({ type: 'error', seq: (worker.last() as { seq: number }).seq, diagnostic: { kind: 'script', message: 'onStart threw' } });
  await assert.rejects(r2, /onStart threw/);
  assert.equal(failureOf()?.message, 'onStart threw', 'a script that fails to start stops the game');
  port.dispose();
});

test('an inspect request is answered with the text the Worker produced, and sends the query as given', async () => {
  const { worker, port } = await open();
  const query = { limit: 5, fields: ['Transform2D' as const], events: { since: 3 } };
  const p = port.inspect(query);
  const m = worker.last();
  assert.equal(m.type, 'inspect');
  assert.deepEqual(m.type === 'inspect' ? m.query : undefined, query);
  worker.say({ type: 'answer', seq: (m as { seq: number }).seq, value: '{"tick":3}' });
  assert.equal(await p, '{"tick":3}');
  assert.equal(port.failure, undefined);
  port.dispose();
});

test('a question the core refused does not stop the game; any other failure while answering does', async () => {
  const { worker, port } = await open();
  const failureOf = () => port.failure;
  const p = port.inspect({ limit: 5 });
  worker.say({ type: 'error', seq: (worker.last() as { seq: number }).seq, diagnostic: { kind: 'api', message: 'inspect: unknown component' } });
  await assert.rejects(p, /unknown component/);
  assert.equal(failureOf(), undefined, 'the game was not touched');
  assert.equal(worker.terminated, 0);
  const q = port.advance([idle], 0);
  worker.say(frameAnswer((worker.last() as { seq: number }).seq));
  await q;

  const r = port.inspect({});
  worker.say({ type: 'error', seq: (worker.last() as { seq: number }).seq, diagnostic: { kind: 'worker', message: 'RuntimeError: unreachable' } });
  await assert.rejects(r, /unreachable/);
  assert.equal(failureOf()?.message, 'RuntimeError: unreachable', 'a trap in the core while answering stops the game');
  port.dispose();
});

test('a malformed inspect query is refused before it is sent, and the game is not touched', async () => {
  const { worker, port } = await open();
  const failureOf = () => port.failure;
  const sent = worker.sent.length;
  await assert.rejects(
    port.inspect({ has: 'Teleporter' } as never),
    (e: unknown) => e instanceof WorkerFailure && e.diagnostic.kind === 'api' && /\/has: must be one of/.test(e.message),
  );
  await assert.rejects(port.inspect({ limit: 0 }), /limit: must be between 1 and 500/);
  assert.equal(worker.sent.length, sent, 'nothing was sent');
  assert.equal(failureOf(), undefined);
  assert.equal(worker.terminated, 0);
  port.dispose();
});

test('an inspect request answered with something other than an answer ends the Worker', async () => {
  const { worker, port } = await open();
  const p = port.inspect({});
  worker.say(frameAnswer((worker.last() as { seq: number }).seq));
  await assert.rejects(p, /answered an inspect request with "frame"/);
  assert.equal(worker.terminated, 1);
});

test('an error nobody was waiting for is reported to the page', async () => {
  const { worker, failures } = await open();
  worker.say({ type: 'error', seq: 0, diagnostic: { kind: 'script', message: 'late' } });
  assert.deepEqual(
    failures.map(([d, t]) => [d.message, t]),
    [['late', false]],
  );
});

test('log lines are rate limited, and what is dropped is counted', async () => {
  let now = 0;
  const { worker, logs } = await open({ now: () => now });
  const line = { level: 'info', text: 'x' };
  worker.say({ type: 'log', logs: new Array(100).fill(line), droppedLogs: 0 });
  worker.say({ type: 'log', logs: new Array(100).fill(line), droppedLogs: 0 });
  worker.say({ type: 'log', logs: new Array(50).fill(line), droppedLogs: 4 });
  assert.deepEqual(
    logs.map(([l, d]) => [l.length, d]),
    [
      [100, 0],
      [100, 0],
      [0, 54],
    ],
  );
  now = 1500;
  worker.say({ type: 'log', logs: [line], droppedLogs: 0 });
  assert.equal(logs.at(-1)?.[0].length, 1, 'the allowance comes back after a second');
});

test('an error event from the Worker ends it; closing the port ends it quietly', async () => {
  const a = await open();
  a.worker.onerror?.({ message: 'script load failed', preventDefault() {} });
  assert.match(a.port.terminated?.message ?? '', /the script Worker failed: script load failed/);
  const b = await open();
  b.port.dispose();
  b.port.dispose();
  assert.equal(b.worker.terminated, 1);
  assert.equal(b.failures.length, 0);
});

test('a frame may ask for no more steps than the limit', async () => {
  const { port } = await open();
  await assert.rejects(port.advance(new Array(17).fill(idle), 0), /asked for 17 steps/);
  port.dispose();
});

test('what a game kept goes in with the game, and what is to be kept comes out with the frame', async () => {
  const record = { saved: { scene: 'yard', point: 'Door', steps: 40 }, problem: null, notes: [] };
  const worker = new FakeWorker();
  const pending = WorkerPort.create({ spawn: () => worker, wasm: new ArrayBuffer(8), project: '{}', scripts: [], record: 'kept', begin: 'wait' });
  const init = worker.last();
  assert.deepEqual(init.type === 'init' && [init.record, init.begin], ['kept', 'wait']);
  worker.say({ ...READY, record });
  const port = await pending;
  assert.deepEqual(port.info?.record, record);

  const begun = port.begin(true);
  const begin = worker.last();
  assert.ok(begin.type === 'begin' && begin.goOn);
  worker.say({ type: 'begun', seq: begin.seq, goesOn: true });
  assert.equal(await begun, true);

  const frame = port.advance([idle], undefined);
  worker.say(frameAnswer((worker.last() as { seq: number }).seq, { record: 'news' }));
  assert.equal((await frame).record, 'news');
  // A Worker that says it has begun without being asked is one that cannot be trusted.
  for (let i = 0; i < 4; i++) worker.say({ type: 'begun', seq: 900 + i, goesOn: true });
  assert.match(port.terminated?.message ?? '', /sent unrequested "begun" messages/);
});
