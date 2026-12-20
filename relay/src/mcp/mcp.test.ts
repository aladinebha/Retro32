import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';
import type { JsonObject, RpcResponse } from '../protocol.ts';
import { type HostLink, type LinkInfo, McpServer, MODERN } from './server.ts';
import { serveStdio } from './stdio.ts';

const META = {
  'io.modelcontextprotocol/protocolVersion': MODERN,
  'io.modelcontextprotocol/clientCapabilities': {},
  'io.modelcontextprotocol/clientInfo': { name: 'test', version: '1' },
};

const COMMANDS = [
  {
    name: 'api.describe',
    title: 'Describe',
    description: 'Lists commands.',
    scope: 'read',
    mutates: false,
    needsApproval: false,
    params: { type: 'object', properties: {} },
  },
  {
    name: 'entity.create',
    title: 'Create an entity',
    description: 'Creates an entity in a scene.',
    scope: 'edit',
    mutates: true,
    needsApproval: false,
    params: { type: 'object', properties: { scene: { type: 'string' }, name: { type: 'string' } }, required: ['scene', 'name'], additionalProperties: false },
  },
  {
    name: 'project.save',
    title: 'Save',
    description: 'Saves the project.',
    scope: 'edit',
    mutates: true,
    needsApproval: true,
    params: { type: 'object', properties: {} },
  },
  {
    name: 'runtime.screenshot',
    title: 'Screenshot',
    description: 'A PNG.',
    scope: 'read',
    mutates: false,
    needsApproval: false,
    params: { type: 'object', properties: {} },
  },
  {
    name: 'runtime.step',
    title: 'Step',
    description: 'Steps the game.',
    scope: 'run',
    mutates: false,
    needsApproval: false,
    params: { type: 'object', properties: {} },
  },
  {
    name: 'bad name!',
    title: 'x',
    description: 'invalid name is skipped',
    scope: 'read',
    mutates: false,
    needsApproval: false,
    params: { type: 'object', properties: {} },
  },
  { description: 'no name', params: {} },
];

class FakeLink implements HostLink {
  state: LinkInfo | undefined;
  calls: { method: string; params: JsonObject }[] = [];
  listeners = new Set<() => void>();
  handler: (method: string, params: JsonObject) => Promise<RpcResponse> | RpcResponse = (method) => ({
    jsonrpc: '2.0',
    id: 'x',
    result: { echo: method, revision: 3 },
  });
  pairWith: ((code: string) => Promise<LinkInfo>) | undefined;
  constructor(paired = true, canPair = false) {
    if (paired) this.state = { scopes: ['read', 'edit'], host: 'test host', expiresAt: 123 };
    if (canPair) {
      this.pairWith = async (code) => {
        if (code !== 'GOOD-CODE') throw new Error('the pairing code is not valid: it may be wrong, already used or expired');
        this.state = { scopes: ['read', 'edit'], host: 'test host', expiresAt: 123 };
        for (const l of this.listeners) l();
        return this.state;
      };
    }
  }
  info(): LinkInfo | undefined {
    return this.state;
  }
  async call(method: string, params: JsonObject): Promise<RpcResponse> {
    this.calls.push({ method, params });
    if (method === 'api.describe') return { jsonrpc: '2.0', id: 'd', result: { protocol: 'x', commandsInFull: COMMANDS as never } };
    return this.handler(method, params);
  }
  get pair(): HostLink['pair'] {
    return this.pairWith;
  }
  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
}

const modern = (id: number, method: string, params: JsonObject = {}): JsonObject => ({ jsonrpc: '2.0', id, method, params: { ...params, _meta: META } });
const result = (r: JsonObject | undefined): JsonObject => {
  assert.ok(r && 'result' in r, `expected a result: ${JSON.stringify(r)}`);
  return r.result as JsonObject;
};
const failure = (r: JsonObject | undefined): { code: number; message: string; data?: JsonObject } => {
  assert.ok(r && 'error' in r, `expected an error: ${JSON.stringify(r)}`);
  return r.error as { code: number; message: string; data?: JsonObject };
};

test('server/discover describes the server, with what to cache and how to start', async () => {
  const s = new McpServer({ link: new FakeLink(true), version: '9.9.9' });
  const r = result(await s.handle({ jsonrpc: '2.0', id: 1, method: 'server/discover', params: {} }));
  assert.equal(r.resultType, 'complete');
  assert.deepEqual(r.supportedVersions, [MODERN, '2025-11-25', '2025-06-18']);
  const info = (r._meta as JsonObject)['io.modelcontextprotocol/serverInfo'] as JsonObject;
  assert.equal(info.name, 'retro32');
  assert.equal(info.version, '9.9.9');
  assert.equal(r.ttlMs, 300_000);
  assert.equal(r.cacheScope, 'private');
  assert.match(String(r.instructions), /project\.open/);
  assert.match(String(r.instructions), /CONFIRMATION_REQUIRED/);
  assert.doesNotMatch(String(r.instructions), /relay\.pair/, 'paired: no pairing talk');
  const unpaired = new McpServer({ link: new FakeLink(false, true), version: '1' });
  const u = result(await unpaired.handle({ jsonrpc: '2.0', id: 1, method: 'server/discover' }));
  assert.match(String(u.instructions), /relay\.pair/);
  assert.equal(u.ttlMs, 0, 'an unpaired list must not be cached');
});

test('tools/list: every command is a tool with its schema, annotations say what it does, unusable entries are left out', async () => {
  const link = new FakeLink(true);
  const s = new McpServer({ link, version: '1' });
  const r = result(await s.handle(modern(1, 'tools/list')));
  assert.equal(r.resultType, 'complete');
  assert.equal(r.ttlMs, 300_000);
  assert.equal(r.cacheScope, 'private');
  const tools = r.tools as { name: string; title: string; description: string; inputSchema: JsonObject; annotations: JsonObject }[];
  assert.deepEqual(
    tools.map((t) => t.name),
    ['api.describe', 'entity.create', 'project.save', 'runtime.screenshot', 'runtime.step'],
  );
  for (const t of tools) {
    assert.match(t.name, /^[A-Za-z0-9_.-]{1,128}$/);
    assert.equal(t.inputSchema.type, 'object');
    assert.ok(t.description.length > 5);
  }
  const by = Object.fromEntries(tools.map((t) => [t.name, t]));
  assert.equal(by['api.describe']?.annotations.readOnlyHint, true);
  assert.equal(by['entity.create']?.annotations.readOnlyHint, false);
  assert.equal(by['entity.create']?.annotations.destructiveHint, false);
  assert.equal(by['project.save']?.annotations.destructiveHint, true, 'a tool that may need approval is marked destructive');
  assert.equal(by['runtime.step']?.annotations.readOnlyHint, false, 'running the game is not read only');
  assert.equal(by['entity.create']?.annotations.openWorldHint, false);
  assert.deepEqual(by['entity.create']?.inputSchema.required, ['scene', 'name']);
  // asked once, served from the cache the second time
  await s.handle(modern(2, 'tools/list'));
  assert.equal(link.calls.filter((c) => c.method === 'api.describe').length, 1);
  assert.deepEqual(link.calls[0]?.params, { full: true });
});

test('tools/call returns the result as text and as structured content, and passes the arguments through', async () => {
  const link = new FakeLink(true);
  link.handler = (method, params) => ({ jsonrpc: '2.0', id: 'x', result: { echo: method, params, revision: 4 } });
  const s = new McpServer({ link, version: '1' });
  const r = result(await s.handle(modern(1, 'tools/call', { name: 'entity.create', arguments: { scene: 'main', name: 'Hero' } })));
  assert.equal(r.resultType, 'complete');
  assert.equal(r.isError, false);
  const sc = r.structuredContent as JsonObject;
  assert.equal(sc.echo, 'entity.create');
  assert.deepEqual(sc.params, { scene: 'main', name: 'Hero' });
  const content = r.content as { type: string; text: string }[];
  assert.equal(content.length, 1);
  assert.equal(content[0]?.type, 'text');
  assert.deepEqual(JSON.parse(content[0]?.text ?? ''), sc, 'the text is the same JSON');
  assert.ok(!(content[0]?.text ?? '').includes('\n'), 'compact');
  const none = result(await s.handle(modern(2, 'tools/call', { name: 'api.describe' })));
  assert.equal(none.isError, false, 'arguments are optional');
});

test('a command error is a tool error that says what happened, with its code and data', async () => {
  const link = new FakeLink(true);
  link.handler = () => ({
    jsonrpc: '2.0',
    id: 'x',
    error: {
      code: -32002,
      message: 'a person has to approve this first: save 3 files. The request is c-1.',
      data: { code: 'CONFIRMATION_REQUIRED', confirmation: { id: 'c-1' } },
    },
  });
  const s = new McpServer({ link, version: '1' });
  const r = result(await s.handle(modern(1, 'tools/call', { name: 'project.save', arguments: {} })));
  assert.equal(r.isError, true);
  assert.match(((r.content as { text: string }[])[0] as { text: string }).text, /^CONFIRMATION_REQUIRED: a person has to approve/);
  const e = (r.structuredContent as JsonObject).error as JsonObject;
  assert.equal(e.code, 'CONFIRMATION_REQUIRED');
  assert.deepEqual((e.data as JsonObject).confirmation, { id: 'c-1' });
  link.handler = () => ({ jsonrpc: '2.0', id: 'x', error: { code: -32011, message: 'gone', data: { code: 'HOST_UNAVAILABLE', by: 'relay' } } });
  const gone = result(await s.handle(modern(2, 'tools/call', { name: 'entity.create', arguments: {} })));
  assert.equal(((gone.structuredContent as JsonObject).error as JsonObject).code, 'HOST_UNAVAILABLE');
  link.handler = () => ({ jsonrpc: '2.0', id: 'x', error: { code: -32001, message: 'no' } });
  const bare = result(await s.handle(modern(3, 'tools/call', { name: 'entity.create', arguments: {} })));
  assert.equal(((bare.structuredContent as JsonObject).error as JsonObject).code, '-32001', 'without a symbolic code the number is used');
});

test('a screenshot comes back as an image and the text leaves the picture out', async () => {
  const link = new FakeLink(true);
  link.handler = () => ({ jsonrpc: '2.0', id: 'x', result: { width: 2, height: 2, backend: 'webgpu', png: 'AAAA', bytes: 3, revision: 1 } });
  const s = new McpServer({ link, version: '1' });
  const r = result(await s.handle(modern(1, 'tools/call', { name: 'runtime.screenshot', arguments: {} })));
  const content = r.content as JsonObject[];
  assert.deepEqual(content[0], { type: 'image', data: 'AAAA', mimeType: 'image/png' });
  assert.equal(content[1]?.type, 'text');
  assert.ok(!String(content[1]?.text).includes('AAAA'));
  assert.equal((r.structuredContent as JsonObject).width, 2);
});

test('requests that are not valid are answered with JSON-RPC errors', async () => {
  const s = new McpServer({ link: new FakeLink(true), version: '1' });
  assert.equal(failure(await s.handle([])).code, -32600, 'no batches');
  assert.equal(failure(await s.handle({ jsonrpc: '1.0', id: 1, method: 'ping' })).code, -32600);
  assert.equal(failure(await s.handle({ jsonrpc: '2.0', id: 1 })).code, -32600);
  assert.equal(failure(await s.handle({ jsonrpc: '2.0', id: { a: 1 }, method: 'ping' })).code, -32600);
  assert.equal(failure(await s.handle(modern(1, 'nope/nothing'))).code, -32601);
  assert.equal(failure(await s.handle({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: 5 })).code, -32602);
  assert.equal(failure(await s.handle(modern(1, 'tools/call', { arguments: {} }))).code, -32602);
  assert.equal(failure(await s.handle(modern(1, 'tools/call', { name: 'entity.create', arguments: [] }))).code, -32602);
  const unknown = failure(await s.handle(modern(1, 'tools/call', { name: 'rm.rf', arguments: {} })));
  assert.equal(unknown.code, -32602);
  assert.match(unknown.message, /unknown tool/);
  // the modern era needs its metadata
  const noCaps = failure(
    await s.handle({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: { _meta: { 'io.modelcontextprotocol/protocolVersion': MODERN } } }),
  );
  assert.equal(noCaps.code, -32602);
  const wrong = failure(
    await s.handle({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/list',
      params: { _meta: { 'io.modelcontextprotocol/protocolVersion': '2099-01-01', 'io.modelcontextprotocol/clientCapabilities': {} } },
    }),
  );
  assert.equal(wrong.code, -32022);
  assert.deepEqual(wrong.data?.supported, [MODERN, '2025-11-25', '2025-06-18']);
  assert.equal(wrong.data?.requested, '2099-01-01');
  // notifications get no answer, even invalid ones
  assert.equal(await s.handle({ jsonrpc: '2.0', method: 'notifications/initialized' }), undefined);
  assert.equal(await s.handle({ jsonrpc: '2.0', method: 'whatever' }), undefined);
});

test('the older protocol opens with initialize and has no stateless extras', async () => {
  const link = new FakeLink(false, true);
  const sent: JsonObject[] = [];
  const s = new McpServer({ link, version: '1.2.3', notify: (m) => sent.push(m) });
  const init = result(
    await s.handle({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'c', version: '1' } },
    }),
  );
  assert.equal(init.protocolVersion, '2025-06-18', 'the version the client asked for, when known');
  assert.deepEqual((init.serverInfo as JsonObject).version, '1.2.3');
  assert.deepEqual(init.capabilities, { tools: { listChanged: true } });
  assert.ok(!('resultType' in init));
  assert.match(String(init.instructions), /relay\.pair/);
  const other = result(await s.handle({ jsonrpc: '2.0', id: 2, method: 'initialize', params: { protocolVersion: '2099-01-01' } }));
  assert.equal(other.protocolVersion, '2025-11-25', 'otherwise the newest of the older versions');
  assert.equal(await s.handle({ jsonrpc: '2.0', method: 'notifications/initialized' }), undefined);
  assert.deepEqual(result(await s.handle({ jsonrpc: '2.0', id: 3, method: 'ping' })), {});
  // not paired: only relay.pair is there; pairing changes the list and says so
  const before = result(await s.handle({ jsonrpc: '2.0', id: 4, method: 'tools/list' }));
  assert.ok(!('resultType' in before) && !('ttlMs' in before));
  assert.deepEqual(
    (before.tools as { name: string }[]).map((t) => t.name),
    ['relay.pair'],
  );
  const hint = failure(await s.handle({ jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'entity.create', arguments: {} } }));
  assert.match(hint.message, /not paired.*relay\.pair/);
  const bad = result(await s.handle({ jsonrpc: '2.0', id: 6, method: 'tools/call', params: { name: 'relay.pair', arguments: { code: 'WRONG' } } }));
  assert.equal(bad.isError, true);
  assert.match(String((bad.structuredContent as { error: { code: string } }).error.code), /PAIRING_FAILED/);
  assert.equal(sent.length, 0);
  const good = result(await s.handle({ jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'relay.pair', arguments: { code: 'GOOD-CODE' } } }));
  assert.equal(good.isError, false);
  assert.equal((good.structuredContent as JsonObject).host, 'test host');
  assert.deepEqual(sent, [{ jsonrpc: '2.0', method: 'notifications/tools/list_changed' }]);
  const after = result(await s.handle({ jsonrpc: '2.0', id: 8, method: 'tools/list' }));
  assert.deepEqual(
    (after.tools as { name: string }[]).map((t) => t.name),
    ['relay.pair', 'api.describe', 'entity.create', 'project.save', 'runtime.screenshot', 'runtime.step'],
  );
  const ran = result(await s.handle({ jsonrpc: '2.0', id: 9, method: 'tools/call', params: { name: 'entity.create', arguments: { scene: 'a', name: 'b' } } }));
  assert.equal(ran.isError, false);
  assert.ok(!('resultType' in ran));
});

test('a modern client is not told about changes it cannot receive', async () => {
  const link = new FakeLink(false, true);
  const sent: JsonObject[] = [];
  const s = new McpServer({ link, version: '1', notify: (m) => sent.push(m) });
  await s.handle(modern(1, 'tools/call', { name: 'relay.pair', arguments: { code: 'GOOD-CODE' } }));
  assert.deepEqual(sent, []);
  const tools = result(await s.handle(modern(2, 'tools/list'))).tools as { name: string }[];
  assert.ok(
    tools.some((t) => t.name === 'entity.create'),
    'but the next list has the commands',
  );
});

test('a request the client cancels gets no answer', async () => {
  const link = new FakeLink(true);
  let release: () => void = () => {};
  link.handler = (_m, _p) =>
    new Promise((resolve) => {
      release = () => resolve({ jsonrpc: '2.0', id: 'x', result: { late: true } });
    });
  const s = new McpServer({ link, version: '1' });
  const pending = s.handle(modern(7, 'tools/call', { name: 'entity.create', arguments: {} }));
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(await s.handle({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: 7, reason: 'user' } }), undefined);
  release();
  assert.equal(await pending, undefined);
  // a cancellation for something that is not running is ignored, and does not swallow a later request with that id
  await s.handle({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: 8 } });
  const later = result(await s.handle(modern(8, 'tools/list')));
  assert.ok(Array.isArray(later.tools));
});

test('if the host cannot describe itself, listing fails with a clear error and the next try asks again', async () => {
  const link = new FakeLink(true);
  let fail = true;
  const original = link.call.bind(link);
  link.call = async (method, params) => {
    if (method === 'api.describe' && fail)
      return { jsonrpc: '2.0', id: 'd', error: { code: -32011, message: 'the host is busy', data: { code: 'HOST_UNAVAILABLE' } } };
    return original(method, params);
  };
  const s = new McpServer({ link, version: '1' });
  const bad = failure(await s.handle(modern(1, 'tools/list')));
  assert.match(bad.message, /could not describe its commands: the host is busy/);
  fail = false;
  assert.ok(Array.isArray(result(await s.handle(modern(2, 'tools/list'))).tools));
});

test('stdio: one message per line in, one per line out, nothing else; slow calls do not block fast ones; it ends with its input', async () => {
  const link = new FakeLink(true);
  let release: () => void = () => {};
  link.handler = (method) =>
    method === 'entity.create'
      ? new Promise((resolve) => {
          release = () => resolve({ jsonrpc: '2.0', id: 'x', result: { slow: true } });
        })
      : { jsonrpc: '2.0', id: 'x', result: { fast: true } };
  const s = new McpServer({ link, version: '1' });
  const input = new PassThrough();
  const out: string[] = [];
  const done = serveStdio({ input, output: (line) => out.push(line), server: s, maxLine: 2000, maxConcurrent: 4 });
  const line = (m: unknown): void => void input.write(`${JSON.stringify(m)}\n`);
  line(modern(1, 'tools/call', { name: 'entity.create', arguments: {} }));
  line(modern(2, 'tools/call', { name: 'api.describe', arguments: {} }));
  input.write('this is not json\n');
  input.write('\n');
  input.write(`${'x'.repeat(2500)}\n`);
  await new Promise((r) => setTimeout(r, 100));
  const parsed = out.map((l) => JSON.parse(l) as JsonObject);
  assert.deepEqual(parsed.map((m) => m.id ?? 'null').sort(), [2, 'null', 'null'].sort(), 'the fast call is answered while the slow one is still running');
  const errors = parsed.filter((m) => 'error' in m).map((m) => (m.error as JsonObject).code);
  assert.deepEqual(errors.sort(), [-32700, -32600].sort(), 'a line that is not JSON and a line that is too long each get an error');
  release();
  input.end();
  await done;
  assert.equal(out.length, 4);
  assert.equal((JSON.parse(out[3] as string) as JsonObject).id, 1, 'the slow call is answered last');
  for (const l of out) assert.ok(!l.includes('\n') && l.startsWith('{"jsonrpc":"2.0"'), 'only protocol messages, one per line');
});
