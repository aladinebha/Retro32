import assert from 'node:assert/strict';
import net from 'node:net';
import { afterEach, test } from 'node:test';
import WebSocket from 'ws';
import { connectAgent } from './agent-client.ts';
import { connectHost, type HostConnection, type HostSession } from './host-client.ts';
import { RelayLink } from './mcp/relay-link.ts';
import { CODE_LENGTH, normalizeCode, PairingBook } from './pairing.ts';
import { PROTOCOL, parseFrame, type RpcRequest, type RpcResponse } from './protocol.ts';
import { type AuditEvent, type RelayLimits, RelayServer } from './server.ts';

const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const c of cleanups.splice(0).reverse()) await c();
});

interface Rig {
  relay: RelayServer;
  clock: { t: number };
  audit: AuditEvent[];
  seen: { session: HostSession; request: RpcRequest }[];
  ended: { id: string; reason: string }[];
  host: HostConnection;
  /** What the host answers; replace to change it. */
  answer: { fn: (session: HostSession, request: RpcRequest) => Promise<RpcResponse> | RpcResponse };
}

async function rig(limits: Partial<RelayLimits> = {}, options: { origins?: string[] } = {}): Promise<Rig> {
  const clock = { t: 1_700_000_000_000 };
  const audit: AuditEvent[] = [];
  const faults: unknown[] = [];
  const relay = await RelayServer.start({
    limits,
    now: () => clock.t,
    audit: (e) => audit.push(e),
    onError: (e) => faults.push(e),
    sweepSeconds: 0,
    ...(options.origins ? { allowedOrigins: options.origins } : {}),
  });
  cleanups.push(async () => {
    await relay.close();
    assert.deepEqual(faults, [], 'the relay reported internal errors');
  });
  const seen: Rig['seen'] = [];
  const ended: Rig['ended'] = [];
  const answer: Rig['answer'] = { fn: (_s, r) => ({ jsonrpc: '2.0', id: r.id, result: { echo: r.method, params: r.params ?? {}, revision: 1 } }) };
  const host = await connectHost({
    url: relay.url,
    label: 'test host',
    handle: async (session, request) => {
      seen.push({ session, request });
      return answer.fn(session, request);
    },
    onEnded: (id, reason) => ended.push({ id, reason }),
  });
  cleanups.push(() => host.close());
  return { relay, clock, audit, seen, ended, host, answer };
}

const pairAgent = async (r: Rig, scopes: ('read' | 'edit' | 'run' | 'export')[] = ['read', 'edit'], minutes?: number) => {
  const { code } = await r.host.pair({ scopes, ...(minutes ? { sessionMinutes: minutes } : {}) });
  const agent = await connectAgent({ url: r.relay.url, code, label: 'test agent' });
  cleanups.push(() => agent.close());
  return { agent, code };
};

const until = async (cond: () => boolean, what: string, ms = 3000): Promise<void> => {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) assert.fail(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 10));
  }
};

const resultOf = (r: RpcResponse): Record<string, unknown> => {
  assert.ok('result' in r, `expected a result, got ${JSON.stringify(r)}`);
  return r.result;
};
const errorOf = (r: RpcResponse): { code: number; message: string; data?: Record<string, unknown> } => {
  assert.ok('error' in r, `expected an error, got ${JSON.stringify(r)}`);
  return r.error as { code: number; message: string; data?: Record<string, unknown> };
};

test('a host pairs an agent with a code and requests and answers cross the relay', async () => {
  const r = await rig();
  const { code } = await r.host.pair({ scopes: ['edit'] });
  assert.match(code, /^[0-9A-Z]{4}-[0-9A-Z]{4}$/);
  const lower = code.toLowerCase().replace('-', ' ');
  const agent = await connectAgent({ url: r.relay.url, code: lower, label: 'my agent' });
  cleanups.push(() => agent.close());
  assert.deepEqual([...agent.session.scopes].sort(), ['edit', 'read'], 'edit includes read');
  assert.equal(agent.session.host.label, 'test host');
  await until(() => r.host.sessions().length === 1, 'the host to hear about the session');
  assert.equal(r.host.sessions()[0]?.label, 'my agent');
  const res = await agent.call('entity.create', { scene: 'main', name: 'x' });
  assert.equal(resultOf(res).echo, 'entity.create');
  assert.deepEqual((resultOf(res).params as Record<string, unknown>).name, 'x');
  assert.equal(r.seen.length, 1);
  assert.equal(r.seen[0]?.session.id, agent.session.id);
});

test('a code works once: the same code does not open a second session', async () => {
  const r = await rig();
  const { agent, code } = await pairAgent(r);
  assert.ok(agent.isOpen);
  await assert.rejects(connectAgent({ url: r.relay.url, code }), /not valid/);
});

test('a new code replaces the one before it', async () => {
  const r = await rig();
  const first = await r.host.pair({ scopes: ['read'] });
  const second = await r.host.pair({ scopes: ['read'] });
  assert.notEqual(first.code, second.code);
  await assert.rejects(connectAgent({ url: r.relay.url, code: first.code }), /not valid/);
  const agent = await connectAgent({ url: r.relay.url, code: second.code });
  agent.close();
});

test('a code expires', async () => {
  const r = await rig({ pairingSeconds: 60 });
  const { code } = await r.host.pair({ scopes: ['read'] });
  r.clock.t += 61_000;
  await assert.rejects(connectAgent({ url: r.relay.url, code }), /not valid/);
});

test('wrong codes are limited per address; a blocked address learns nothing even from a right code', async () => {
  const r = await rig({ wrongCodesPerMinute: 3, wrongCodesPerMinuteTotal: 100 });
  const { code } = await r.host.pair({ scopes: ['read'] });
  for (let i = 0; i < 3; i++) await assert.rejects(connectAgent({ url: r.relay.url, code: `ABCD-EFG${i}` }), /not valid/);
  await assert.rejects(connectAgent({ url: r.relay.url, code }), /too many wrong pairing codes/);
  assert.ok(r.audit.some((e) => e.event === 'pair.blocked'));
  r.clock.t += 61_000;
  const agent = await connectAgent({ url: r.relay.url, code });
  assert.ok(agent.isOpen, 'after a minute the right code works');
  agent.close();
});

test('a code that cannot be a code is refused and counted', async () => {
  const r = await rig();
  for (const bad of ['', 'hello', 'ABCD-EFGU', 'ABCDEFGHJ']) await assert.rejects(connectAgent({ url: r.relay.url, code: bad }), /not valid/);
  assert.equal(normalizeCode('abcd-efgh'), 'ABCDEFGH');
  assert.equal(normalizeCode('0OIL 0123'), '00110123', 'look-alikes are mapped');
  assert.equal(normalizeCode('ABCD-EFGU'), undefined, 'U is not in the alphabet');
  assert.equal(CODE_LENGTH, 8);
});

test('scopes are enforced by the relay before the host sees a request', async () => {
  const r = await rig();
  const { agent } = await pairAgent(r, ['read']);
  const denied = errorOf(await agent.call('entity.create', { scene: 'main', name: 'x' }));
  assert.equal(denied.code, -32001);
  assert.equal(denied.data?.code, 'PERMISSION_DENIED');
  assert.equal(denied.data?.by, 'relay');
  assert.equal(denied.data?.required, 'edit');
  const run = errorOf(await agent.call('runtime.run', {}));
  assert.equal(run.data?.required, 'run');
  const unknown = errorOf(await agent.call('system.exec', { cmd: 'x' }));
  assert.equal(unknown.data?.code, 'METHOD_NOT_FOUND');
  const proto = errorOf(await agent.call('__proto__', {}));
  assert.equal(proto.data?.code, 'METHOD_NOT_FOUND');
  const ctor = errorOf(await agent.call('constructor', {}));
  assert.equal(ctor.data?.code, 'METHOD_NOT_FOUND');
  assert.equal(r.seen.length, 0, 'the host saw nothing');
  assert.ok('result' in (await agent.call('scene.list', {})), 'reads go through');
  assert.equal(r.seen.length, 1);
});

test('a batch is checked command by command', async () => {
  const r = await rig();
  const { agent } = await pairAgent(r, ['edit']);
  const ok = await agent.call('commands.batch', { commands: [{ method: 'scene.create', params: { id: 'a', name: 'A' } }, { method: 'scene.list' }] });
  assert.ok('result' in ok);
  const bad = errorOf(await agent.call('commands.batch', { commands: [{ method: 'scene.create', params: {} }, { method: 'runtime.run' }] }));
  assert.equal(bad.data?.code, 'PERMISSION_DENIED');
  assert.equal(bad.data?.index, 1);
  const unknown = errorOf(await agent.call('commands.batch', { commands: [{ method: 'nope.nope' }] }));
  assert.equal(unknown.data?.code, 'METHOD_NOT_FOUND');
  assert.equal(r.seen.length, 1, 'only the allowed batch reached the host');
});

test('requests per second are limited per session, in flight too', async () => {
  const r = await rig({ requestsPerSecond: 1, burst: 5, maxInFlight: 3 });
  const { agent } = await pairAgent(r, ['read']);
  const results = await Promise.all(Array.from({ length: 12 }, () => agent.call('scene.list', {})));
  const limited = results.filter((x) => 'error' in x && x.error.data?.code === 'LIMIT_EXCEEDED');
  assert.ok(limited.length >= 6, `expected most of 12 requests to be limited, ${limited.length} were`);
  assert.ok(
    'retryAfterMs' in ((limited[0] as { error: { data: object } }).error.data ?? {}) || (limited[0] as { error: { message: string } }).error.message.length > 0,
  );
  // in flight: the host does not answer, the fourth request is refused at once
  r.clock.t += 60_000;
  const gate: { open: () => void } = { open: () => {} };
  const held = new Promise<void>((resolve) => {
    gate.open = resolve;
  });
  r.answer.fn = async (_s, q) => {
    await held;
    return { jsonrpc: '2.0', id: q.id, result: { ok: true } };
  };
  const before = r.seen.length;
  const wait = [agent.call('scene.list'), agent.call('scene.list'), agent.call('scene.list')];
  await until(() => r.seen.length >= before + 3, 'three held requests');
  const fourth = errorOf(await agent.call('scene.list'));
  assert.equal(fourth.data?.code, 'LIMIT_EXCEEDED');
  assert.equal(fourth.data?.maxInFlight, 3);
  gate.open();
  for (const w of await Promise.all(wait)) assert.ok('result' in w);
});

test('a request larger than the relay allows is refused by the client; a frame that is too large closes the connection', async () => {
  const r = await rig({ maxFrameBytes: 4096 });
  const { agent } = await pairAgent(r, ['edit']);
  const big = errorOf(await agent.call('script.write', { path: 'scripts/a.ts', source: 'x'.repeat(5000) }));
  assert.equal(big.data?.code, 'LIMIT_EXCEEDED');
  assert.equal(r.seen.length, 0);
  // someone who does not use the client and sends it anyway
  const { code } = await r.host.pair({ scopes: ['edit'] });
  const raw = new WebSocket(`${r.relay.url}/agent`);
  await new Promise((resolve) => raw.once('open', resolve));
  const closed = new Promise<number>((resolve) => raw.once('close', (c) => resolve(c)));
  raw.send(JSON.stringify({ t: 'hello', protocol: PROTOCOL, code }));
  await new Promise((resolve) => raw.once('message', resolve));
  raw.send(JSON.stringify({ t: 'request', rpc: { jsonrpc: '2.0', id: 1, method: 'script.write', params: { source: 'x'.repeat(5000) } } }));
  assert.equal(await closed, 1009, 'the connection is closed for a frame over the limit');
  assert.equal(r.seen.length, 0);
});

test('a session ends when its time is up, and when it is idle', async () => {
  const r = await rig({ idleMinutes: 10 });
  const { agent } = await pairAgent(r, ['read'], 5);
  assert.ok('result' in (await agent.call('scene.list')));
  r.clock.t += 4 * 60_000;
  r.relay.sweep();
  assert.ok(agent.isOpen, 'not yet');
  r.clock.t += 61_000;
  r.relay.sweep();
  assert.match(await agent.ended, /expired/);
  await until(() => r.ended.length === 1, 'the host to be told');
  assert.match(r.ended[0]?.reason ?? '', /expired/);
  assert.equal(r.relay.stats().sessions, 0);
  const after = errorOf(await agent.call('scene.list'));
  assert.equal(after.data?.code, 'HOST_UNAVAILABLE');
  // idle
  const second = await pairAgent(r, ['read'], 120);
  r.clock.t += 11 * 60_000;
  r.relay.sweep();
  assert.match(await second.agent.ended, /idle/);
});

test('a request on an expired session is not passed on even before the sweep runs', async () => {
  const r = await rig();
  const { agent } = await pairAgent(r, ['read'], 1);
  r.clock.t += 61_000;
  const res = await agent.call('scene.list');
  assert.equal(errorOf(res).data?.code, 'HOST_UNAVAILABLE');
  assert.equal(r.seen.length, 0);
});

test('the host revokes a session', async () => {
  const r = await rig();
  const { agent } = await pairAgent(r, ['edit']);
  await until(() => r.host.sessions().length === 1, 'the session');
  r.host.revoke(agent.session.id, 'revoked at the console');
  assert.match(await agent.ended, /revoked at the console/);
  assert.equal(r.host.sessions().length, 0);
  assert.equal(errorOf(await agent.call('scene.list')).data?.code, 'HOST_UNAVAILABLE');
});

test('the host cannot revoke or answer for a session that is not its own', async () => {
  const a = await rig();
  const { agent } = await pairAgent(a, ['read']);
  const other = await connectHost({ url: a.relay.url, label: 'other host', handle: async (_s, q) => ({ jsonrpc: '2.0', id: q.id, result: {} }) });
  cleanups.push(() => other.close());
  other.revoke(agent.session.id);
  await new Promise((r) => setTimeout(r, 100));
  assert.ok(agent.isOpen, 'a host cannot end the sessions of another host');
  assert.ok('result' in (await agent.call('scene.list')));
});

test('when the host leaves, its sessions end; when the agent leaves, the host is told', async () => {
  const r = await rig();
  const { agent } = await pairAgent(r, ['read']);
  const second = await pairAgent(r, ['read']);
  await until(() => r.host.sessions().length === 2, 'two sessions');
  second.agent.close();
  await until(() => r.host.sessions().length === 1, 'the host to hear that an agent left');
  assert.ok(r.ended.some((e) => /left|disconnected/.test(e.reason)));
  r.host.close();
  assert.match(await agent.ended, /host disconnected/);
  assert.equal(r.relay.stats().sessions, 0);
  assert.equal(r.relay.stats().hosts, 0);
});

test('a host holds only so many sessions', async () => {
  const r = await rig({ sessionsPerHost: 2 });
  await pairAgent(r, ['read']);
  await pairAgent(r, ['read']);
  const { code } = await r.host.pair({ scopes: ['read'] });
  await assert.rejects(connectAgent({ url: r.relay.url, code }), /already has 2 sessions/);
});

test('a request the host never answers gets an error after the time allowed, and a late answer is dropped', async () => {
  const r = await rig({ requestTimeoutSeconds: 1 });
  const { agent } = await pairAgent(r, ['read']);
  let late: (() => void) | undefined;
  r.answer.fn = (_s, q) =>
    new Promise((resolve) => {
      late = () => resolve({ jsonrpc: '2.0', id: q.id, result: { late: true } });
    });
  const res = await agent.call('scene.list');
  assert.equal(errorOf(res).data?.code, 'HOST_UNAVAILABLE');
  assert.equal(errorOf(res).data?.reason, 'timeout');
  late?.();
  await new Promise((resolve) => setTimeout(resolve, 100));
  r.answer.fn = (_s, q) => ({ jsonrpc: '2.0', id: q.id, result: { fine: true } });
  assert.equal(resultOf(await agent.call('scene.list')).fine, true, 'the session goes on, and the late answer did not answer this request');
});

test('the audit log has calls, results and sessions, and never what the parameters said', async () => {
  const r = await rig();
  const { agent } = await pairAgent(r, ['edit']);
  const secret = 'CANARY-do-not-log-8f3a91';
  await agent.call('script.write', { path: 'scripts/a.ts', source: `// ${secret}` });
  await agent.call('scene.list');
  await agent.call('runtime.run');
  agent.close();
  await until(() => r.audit.some((e) => e.event === 'session.ended'), 'the session end');
  const text = JSON.stringify(r.audit);
  assert.ok(!text.includes(secret), 'the audit log has no content of a request');
  const calls = r.audit.filter((e) => e.event === 'call');
  assert.equal(calls.length, 2);
  const write = calls.find((c) => c.method === 'script.write');
  assert.equal(write?.mutates, true);
  assert.equal(write?.scope, 'edit');
  assert.match(String(write?.paramsHash), /^[0-9a-f]{16}$/);
  assert.equal(calls.find((c) => c.method === 'scene.list')?.mutates, false);
  assert.ok(r.audit.some((e) => e.event === 'denied' && e.method === 'runtime.run'));
  const results = r.audit.filter((e) => e.event === 'result');
  assert.equal(results.length, 2);
  assert.ok(results.every((e) => e.ok === true && typeof e.ms === 'number'));
  const opened = r.audit.find((e) => e.event === 'session.opened');
  assert.deepEqual(opened?.scopes, ['read', 'edit']);
  const ended = r.audit.find((e) => e.event === 'session.ended');
  assert.equal(ended?.requests, 2);
  assert.equal(ended?.mutations, 1);
  const issued = r.audit.find((e) => e.event === 'pair.issued');
  assert.ok(issued && !('code' in issued), 'the code itself is not logged');
  assert.ok(r.audit.every((e) => typeof e.at === 'number' && typeof e.event === 'string'));
});

test('the relay keeps nothing between sessions: no codes, hosts or sessions once everyone has left', async () => {
  const r = await rig();
  const { agent } = await pairAgent(r, ['read']);
  agent.close();
  r.host.close();
  await until(() => r.relay.stats().hosts === 0 && r.relay.stats().sessions === 0 && r.relay.stats().connections === 0, 'the relay to be empty');
  assert.equal(r.relay.stats().pairings, 0);
});

test('a connection from a browser page is refused unless its origin is allowed', async () => {
  const r = await rig({}, { origins: ['https://editor.example'] });
  const refused = new WebSocket(`${r.relay.url}/agent`, { headers: { Origin: 'https://evil.example' } });
  const outcome = await new Promise<string>((resolve) => {
    refused.once('open', () => resolve('open'));
    refused.once('unexpected-response', (_q, res) => resolve(`http ${res.statusCode}`));
    refused.once('error', () => resolve('error'));
  });
  assert.equal(outcome, 'http 403');
  const nullOrigin = new WebSocket(`${r.relay.url}/agent`, { headers: { Origin: 'null' } });
  assert.equal(
    await new Promise<string>((resolve) => {
      nullOrigin.once('open', () => resolve('open'));
      nullOrigin.once('unexpected-response', (_q, res) => resolve(`http ${res.statusCode}`));
      nullOrigin.once('error', () => resolve('error'));
    }),
    'http 403',
  );
  const allowed = new WebSocket(`${r.relay.url}/host`, { headers: { Origin: 'https://editor.example' } });
  await new Promise<void>((resolve, reject) => {
    allowed.once('open', () => resolve());
    allowed.once('error', reject);
  });
  allowed.close();
  assert.ok(r.audit.some((e) => e.event === 'connection.refused' && e.reason === 'origin'));
  const missing = new WebSocket(`${r.relay.url}/nowhere`);
  assert.equal(
    await new Promise<string>((resolve) => {
      missing.once('open', () => resolve('open'));
      missing.once('unexpected-response', (_q, res) => resolve(`http ${res.statusCode}`));
      missing.once('error', () => resolve('error'));
    }),
    'http 404',
  );
});

test('malformed frames are refused and a connection that keeps sending them is closed', async () => {
  const r = await rig();
  const talk = async (frames: string[]): Promise<{ replies: string[]; code: number }> => {
    const ws = new WebSocket(`${r.relay.url}/agent`);
    await new Promise((resolve) => ws.once('open', resolve));
    const replies: string[] = [];
    ws.on('message', (d) => replies.push(String(d)));
    const code = new Promise<number>((resolve) => ws.once('close', (c) => resolve(c)));
    for (const f of frames) ws.send(f);
    return { replies, code: await code };
  };
  for (const bad of [
    'not json',
    '[]',
    '{"t":5}',
    '{"t":"nope"}',
    '{"t":"request","rpc":{"jsonrpc":"2.0","id":1,"method":"scene.list"}}',
    '{"t":"hello","protocol":"x","code":"y","extra":1}',
  ]) {
    const out = await talk([bad]);
    assert.equal(out.code, 1008, `${bad} closes an unauthenticated connection`);
    assert.match(out.replies[0] ?? '', /BAD_FRAME/);
  }
  // after pairing, a stream of junk ends the connection after a few
  const { code } = await r.host.pair({ scopes: ['read'] });
  const ws = new WebSocket(`${r.relay.url}/agent`);
  await new Promise((resolve) => ws.once('open', resolve));
  const closed = new Promise<number>((resolve) => ws.once('close', (c) => resolve(c)));
  ws.send(JSON.stringify({ t: 'hello', protocol: PROTOCOL, code }));
  await new Promise((resolve) => ws.once('message', resolve));
  for (let i = 0; i < 6; i++) ws.send('{"t":"junk"}');
  assert.equal(await closed, 1008);
  // binary frames are not part of the protocol
  const bin = new WebSocket(`${r.relay.url}/agent`);
  await new Promise((resolve) => bin.once('open', resolve));
  const binClosed = new Promise<number>((resolve) => bin.once('close', (c) => resolve(c)));
  bin.send(Buffer.from([1, 2, 3]));
  assert.equal(await binClosed, 1003);
});

test('a connection that never says hello is dropped', async () => {
  const r = await rig({ helloSeconds: 1 });
  const ws = new WebSocket(`${r.relay.url}/host`);
  await new Promise((resolve) => ws.once('open', resolve));
  const code = await new Promise<number>((resolve) => ws.once('close', (c) => resolve(c)));
  assert.equal(code, 1008);
});

test('a host cannot send requests or answers before hello, and the relay speaks one protocol version', async () => {
  const r = await rig();
  const ws = new WebSocket(`${r.relay.url}/host`);
  await new Promise((resolve) => ws.once('open', resolve));
  const msgs: string[] = [];
  ws.on('message', (d) => msgs.push(String(d)));
  const closed = new Promise<number>((resolve) => ws.once('close', (c) => resolve(c)));
  ws.send(JSON.stringify({ t: 'hello', protocol: 'retro32-relay/99' }));
  assert.equal(await closed, 1002);
  assert.match(msgs[0] ?? '', /PROTOCOL/);
});

test('the relay answers plain HTTP with a hint and a health check', async () => {
  const r = await rig();
  const http = r.relay.url.replace('ws://', 'http://');
  const root = await fetch(`${http}/`);
  assert.equal(root.status, 426);
  assert.match(await root.text(), /WebSocket/);
  const health = await fetch(`${http}/healthz`);
  assert.deepEqual(await health.json(), { ok: true });
});

test('closing the relay ends every session and the clients see it', async () => {
  const r = await rig();
  const { agent } = await pairAgent(r, ['read']);
  const hostClosed = r.host.closed;
  await r.relay.close();
  assert.match(await agent.ended, /shutting down/);
  assert.match(await hostClosed, /.+/);
  assert.equal(errorOf(await agent.call('scene.list')).data?.code, 'HOST_UNAVAILABLE');
});

test('frames are parsed strictly', () => {
  const ok = parseFrame('agent', JSON.stringify({ t: 'request', rpc: { jsonrpc: '2.0', id: 'a', method: 'scene.list', params: {} } }));
  assert.ok(ok.ok);
  for (const bad of [
    { t: 'request', rpc: { jsonrpc: '2.0', id: 1.5, method: 'x' } },
    { t: 'request', rpc: { jsonrpc: '2.0', id: 1, method: 'x', params: [] } },
    { t: 'request', rpc: { jsonrpc: '2.0', id: 1, method: 'x', extra: true } },
    { t: 'request', rpc: { jsonrpc: '1.0', id: 1, method: 'x' } },
    { t: 'bye', more: 1 },
  ]) {
    assert.ok(!parseFrame('agent', JSON.stringify(bad)).ok, JSON.stringify(bad));
  }
  assert.ok(!parseFrame('host', JSON.stringify({ t: 'pair', ref: 'a', scopes: ['root'] })).ok);
  assert.ok(!parseFrame('host', JSON.stringify({ t: 'pair', ref: 'a', scopes: [] })).ok);
  assert.ok(!parseFrame('host', JSON.stringify({ t: 'pair', ref: 'a', scopes: ['read', 'read'] })).ok);
  assert.ok(!parseFrame('host', JSON.stringify({ t: 'response', session: 's', rpc: { jsonrpc: '2.0', id: 1 } })).ok, 'a response needs a result or an error');
  assert.ok(parseFrame('host', JSON.stringify({ t: 'response', session: 's', rpc: { jsonrpc: '2.0', id: 1, result: {} } })).ok);
});

test('pairing codes: 40 random bits in an alphabet without look-alikes; used or expired codes are gone', () => {
  let now = 0;
  const book = new PairingBook(() => now);
  const { code, pairing } = book.issue('h1', ['read'], 10, 60);
  assert.equal(code.length, CODE_LENGTH);
  assert.match(code, /^[0-9ABCDEFGHJKMNPQRSTVWXYZ]+$/);
  assert.equal(pairing.expiresAt, 60_000);
  assert.ok(book.redeem(code));
  assert.equal(book.redeem(code), undefined, 'single use');
  const again = book.issue('h1', ['read'], 10, 60);
  now = 61_000;
  assert.equal(book.redeem(again.code), undefined, 'expired');
  const codes = new Set<string>();
  for (let i = 0; i < 2000; i++) codes.add(book.issue(`h${i}`, ['read'], 10, 60).code);
  assert.equal(codes.size, 2000, 'no repeats in 2000 codes');
});

test('a host that is full does not use the pairing code up: the same code works once a session has ended', async () => {
  const r = await rig({ sessionsPerHost: 2 });
  const first = await pairAgent(r, ['read']);
  await pairAgent(r, ['read']);
  const { code } = await r.host.pair({ scopes: ['read'] });
  await assert.rejects(connectAgent({ url: r.relay.url, code }), /already has 2 sessions/);
  first.agent.close();
  await until(() => r.relay.stats().sessions === 1, 'the first session to end');
  const third = await connectAgent({ url: r.relay.url, code });
  cleanups.push(() => third.close());
  assert.ok(third.isOpen, 'the code that was turned away is still good');
});

test('sockets that say nothing are counted from the start and dropped: a flood of them cannot use up the relay', async () => {
  const r = await rig({ connectionsPerAddress: 2, preUpgradeSeconds: 1 });
  let closed = 0;
  const sockets = Array.from({ length: 14 }, () => {
    const s = net.connect(r.relay.port, '127.0.0.1');
    s.on('error', () => {});
    s.on('close', () => closed++);
    return s;
  });
  cleanups.push(() => sockets.forEach((s) => void s.destroy()));
  // the host already holds one; the limit is the allowance for connections that are WebSockets (2) plus 8 for requests still arriving
  await until(() => closed >= 5, 'the sockets over the limit to be refused at once', 1500);
  assert.equal(r.audit.filter((e) => e.event === 'connection.refused').length, 1, 'one audit line for the whole flood');
  await until(() => closed === 14, 'the silent sockets to be dropped', 5000);
  // and the relay serves a real agent as before
  const { agent } = await pairAgent(r, ['read']);
  assert.ok('result' in (await agent.call('scene.list')));
});

test('one address may have only so many hosts on the relay', async () => {
  const r = await rig({ hostsPerAddress: 2 });
  const handle = async (_s: HostSession, q: RpcRequest): Promise<RpcResponse> => ({ jsonrpc: '2.0', id: q.id, result: {} });
  const second = await connectHost({ url: r.relay.url, label: 'second', handle });
  cleanups.push(() => second.close());
  await assert.rejects(connectHost({ url: r.relay.url, label: 'third', handle }), /already has 2 hosts/);
  assert.equal(r.relay.stats().hosts, 2);
});

test('a flood of attempts from a blocked address writes one audit line, then one more that says how many it left out', async () => {
  const r = await rig({ wrongCodesPerMinute: 2, wrongCodesPerMinuteTotal: 100 });
  for (let i = 0; i < 2; i++) await assert.rejects(connectAgent({ url: r.relay.url, code: 'AAAA-AAAA' }), /not valid/);
  for (let i = 0; i < 30; i++) await assert.rejects(connectAgent({ url: r.relay.url, code: 'AAAA-AAAA' }), /too many wrong/);
  assert.equal(r.audit.filter((e) => e.event === 'pair.blocked').length, 1);
  r.clock.t += 11_000;
  await assert.rejects(connectAgent({ url: r.relay.url, code: 'AAAA-AAAA' }), /too many wrong/);
  const lines = r.audit.filter((e) => e.event === 'pair.blocked');
  assert.equal(lines.length, 2);
  assert.equal(lines[1]?.suppressed, 29);
});

test('parameters nested thousands of levels deep are answered with an error, not passed on, and the session goes on', async () => {
  const r = await rig({ maxFrameBytes: 1024 * 1024 });
  const { code } = await r.host.pair({ scopes: ['read'] });
  const raw = new WebSocket(`${r.relay.url}/agent`);
  await new Promise((resolve) => raw.once('open', resolve));
  cleanups.push(() => raw.close());
  const next = (): Promise<Record<string, unknown>> =>
    new Promise((resolve) => raw.once('message', (d) => resolve(JSON.parse(String(d)) as Record<string, unknown>)));
  const paired = next();
  raw.send(JSON.stringify({ t: 'hello', protocol: PROTOCOL, code }));
  assert.equal((await paired).t, 'paired');
  const deep = `${'['.repeat(6000)}${']'.repeat(6000)}`;
  const answer = next();
  raw.send(`{"t":"request","rpc":{"jsonrpc":"2.0","id":1,"method":"scene.list","params":{"x":${deep}}}}`);
  const bad = (await answer).rpc as { error: { data: { code: string } } };
  assert.equal(bad.error.data.code, 'INVALID_PARAMS');
  assert.equal(r.seen.length, 0, 'the host never saw it');
  const again = next();
  raw.send(JSON.stringify({ t: 'request', rpc: { jsonrpc: '2.0', id: 2, method: 'scene.list', params: {} } }));
  assert.ok('result' in ((await again).rpc as object), 'the same session still works');
});

test('a wrong code given to a link that is paired leaves the working session as it was; a good one replaces it', async () => {
  const r = await rig();
  const { code } = await r.host.pair({ scopes: ['read'] });
  const link = new RelayLink({ url: r.relay.url, label: 'link' });
  cleanups.push(() => link.close());
  await link.pair(code);
  assert.ok(link.info());
  await assert.rejects(link.pair('AAAA-AAAA'), /not valid/);
  assert.ok(link.info(), 'still paired');
  assert.ok('result' in (await link.call('scene.list', {})), 'and the session works');
  const second = await r.host.pair({ scopes: ['read'] });
  await link.pair(second.code);
  await until(() => r.relay.stats().sessions === 1, 'the first session to end');
  assert.ok('result' in (await link.call('scene.list', {})));
});
