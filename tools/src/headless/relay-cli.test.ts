/** The relay, the host console and the MCP server, started through the command line in this process and talking over real sockets. */
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { afterEach, test } from 'node:test';
import { METHOD_SCOPES } from '@retro32/relay';
import { terminalApprover } from './approvals.ts';
import { type CliIo, main } from './cli.ts';
import { createHost } from './host.ts';

const root = new URL('../../../', import.meta.url).pathname;
const META = { 'io.modelcontextprotocol/protocolVersion': '2026-07-28', 'io.modelcontextprotocol/clientCapabilities': {} };

const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const c of cleanups.splice(0).reverse()) await c();
});

/** A command run in this process: what it writes, what is typed to it, and a way to stop it. */
class Proc {
  stdout = '';
  stderr = '';
  readonly stdin = new PassThrough();
  readonly stop = new AbortController();
  readonly done: Promise<number>;
  private readonly waiters: { re: RegExp; from: number; resolve(m: RegExpMatchArray): void }[] = [];

  constructor(argv: string[], options: { cwd?: string; terminal?: PassThrough; env?: Record<string, string> } = {}) {
    const io: CliIo = {
      stdin: this.stdin,
      stdout: (t) => {
        this.stdout += t;
        this.check();
      },
      stderr: (t) => {
        this.stderr += t;
      },
      cwd: options.cwd ?? root,
      stdinIsTerminal: false,
      terminal: () => options.terminal,
      signal: this.stop.signal,
      env: options.env ?? {},
    };
    this.done = main(argv, io);
    cleanups.push(async () => {
      this.stdin.end();
      this.stop.abort();
      await this.done.catch(() => undefined);
    });
  }

  private check(): void {
    for (const w of [...this.waiters]) {
      const m = this.stdout.slice(w.from).match(w.re);
      if (m) {
        this.waiters.splice(this.waiters.indexOf(w), 1);
        w.resolve(m);
      }
    }
  }

  /** Where the output is now: `see(re, { from })` looks only at what comes after. */
  mark(): number {
    return this.stdout.length;
  }

  /** Types a line and waits for the output that follows it to match. */
  async say(line: string, re: RegExp): Promise<RegExpMatchArray> {
    const from = this.mark();
    this.type(line);
    return this.see(re, { from });
  }

  /** Waits for output that matches (output that is already there counts unless `from` says where to start). */
  async see(re: RegExp, { from = 0, ms = 8000 }: { from?: number; ms?: number } = {}): Promise<RegExpMatchArray> {
    return await new Promise<RegExpMatchArray>((resolve, reject) => {
      const w = { re, from, resolve };
      this.waiters.push(w);
      this.check();
      const timer = setTimeout(() => reject(new Error(`timed out waiting for ${re}; output so far:\n${this.stdout}\nerrors:\n${this.stderr}`)), ms);
      timer.unref();
      const original = w.resolve;
      w.resolve = (m) => {
        clearTimeout(timer);
        original(m);
      };
    });
  }

  /** Waits for a line on standard error (the log of the command). */
  async seeErr(re: RegExp, ms = 8000): Promise<RegExpMatchArray> {
    const end = Date.now() + ms;
    for (;;) {
      const m = this.stderr.match(re);
      if (m) return m;
      if (Date.now() > end) throw new Error(`timed out waiting for ${re} on standard error; it has:\n${this.stderr}`);
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
  }

  type(line: string): void {
    this.stdin.write(`${line}\n`);
  }
}

class McpClient {
  private next = 1;
  readonly proc: Proc;
  constructor(proc: Proc) {
    this.proc = proc;
  }
  async request(method: string, params: Record<string, unknown> = {}, meta = true): Promise<Record<string, unknown>> {
    const id = this.next++;
    this.proc.type(JSON.stringify({ jsonrpc: '2.0', id, method, params: meta ? { ...params, _meta: META } : params }));
    const m = await this.proc.see(new RegExp(`^\\{"jsonrpc":"2\\.0","id":${id},.*$`, 'm'), { ms: 20000 });
    return JSON.parse(m[0]) as Record<string, unknown>;
  }
  async tool(name: string, args: Record<string, unknown> = {}): Promise<{ isError: boolean; result: Record<string, unknown>; text: string }> {
    const r = await this.request('tools/call', { name, arguments: args });
    const res = r.result as { isError: boolean; structuredContent: Record<string, unknown>; content: { text: string }[] };
    assert.ok(res, `no result: ${JSON.stringify(r)}`);
    return { isError: res.isError, result: res.structuredContent, text: res.content[0]?.text ?? '' };
  }
  async tools(): Promise<string[]> {
    const r = await this.request('tools/list');
    return ((r.result as { tools: { name: string }[] }).tools ?? []).map((t) => t.name);
  }
}

function example(name = 'coin-run'): string {
  const dir = mkdtempSync(join(tmpdir(), 'r32-relay-'));
  const from = `${root}examples/${name}`;
  cpSync(from, dir, { recursive: true, filter: (path) => !/^\/(tests|replays)(\/|$)/.test(path.slice(from.length)) });
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

async function relay(extra: string[] = []): Promise<{ proc: Proc; url: string }> {
  const proc = new Proc(['relay', '--port', '0', ...extra]);
  const m = await proc.see(/listening on (ws:\/\/\S+)/);
  return { proc, url: m[1] as string };
}

async function host(url: string, folder: string, extra: string[] = []): Promise<{ proc: Proc; code: string }> {
  const proc = new Proc(['host', '--relay', url, folder, ...extra]);
  await proc.see(/type help for the console commands/);
  const m = proc.stdout.match(/pairing code: ([0-9A-Z]{4}-[0-9A-Z]{4})/);
  return { proc, code: m?.[1] ?? '' };
}

async function agent(url: string, code: string, extra: string[] = []): Promise<McpClient> {
  const proc = new Proc(['mcp', '--relay', url, '--code', code, ...extra]);
  await proc.seeErr(/retro32 mcp: paired with/);
  return new McpClient(proc);
}

test('an agent works on a project through the MCP server, the relay and the host console, and a person approves what needs approval', async () => {
  const dir = example();
  const r = await relay();
  const h = await host(r.url, dir, ['--scopes', 'read,edit,run']);
  assert.match(h.proc.stdout, /opened project "coin-run"/);
  const a = await agent(r.url, h.code);
  await h.proc.see(/session s-[0-9a-f]+ "mcp client" opened: read, edit, run/);

  const discover = (await a.request('server/discover', {}, false)).result as Record<string, unknown>;
  assert.equal(discover.resultType, 'complete');
  assert.ok((discover.supportedVersions as string[]).includes('2026-07-28'));

  const names = await a.tools();
  assert.ok(names.includes('relay.pair') && names.includes('entity.create') && names.includes('runtime.step') && names.includes('project.save'));
  assert.ok(!names.includes('project.export'), 'no export scope');
  const open = await a.tool('project.open');
  assert.equal(open.isError, false, open.text);
  assert.equal(open.result.id, 'coin-run');
  const rev = open.result.revision as number;
  const made = await a.tool('scene.create', { id: 'bonus', name: 'Bonus', ifRevision: rev });
  assert.equal(made.isError, false, made.text);
  const stale = await a.tool('scene.create', { id: 'bonus2', name: 'B2', ifRevision: rev });
  assert.equal(stale.isError, true);
  assert.equal((stale.result.error as { code: string }).code, 'REVISION_CONFLICT');

  // a plain save of a project that nobody else touched needs no one
  const saved = await a.tool('project.save');
  assert.equal(saved.isError, false, saved.text);
  assert.match(readFileSync(`${dir}/project.json`, 'utf8'), /"bonus"/);

  // throwing away unsaved work needs a person
  await a.tool('scene.create', { id: 'bonus3', name: 'B3' });
  const first = await a.tool('project.open');
  assert.equal(first.isError, true);
  const err = first.result.error as { code: string; data: { confirmation: { id: string } } };
  assert.equal(err.code, 'CONFIRMATION_REQUIRED');
  const id = err.data.confirmation.id;
  assert.match(id, /^c-[0-9a-f]{12}$/);
  await h.proc.see(
    /APPROVAL NEEDED \[c-[0-9a-f]{12}\]: project\.open, asked by session relay:s-[0-9a-f]+ \("mcp client"\):[\s\S]*discard the unsaved changes[\s\S]*call: \{\}[\s\S]*Approve\? \[y\/N\] /,
  );
  const tooSoon = await a.tool('project.open', { confirmation: id });
  assert.equal(tooSoon.isError, true, 'not approved yet');
  assert.match(JSON.stringify((await a.tool('scene.list')).result), /bonus3/, 'nothing was thrown away');
  await h.proc.say('no', /denied\n/);
  const denied = await a.tool('project.open', { confirmation: id });
  assert.equal(denied.isError, true);
  assert.match(denied.text, /denied/);
  assert.match(JSON.stringify((await a.tool('scene.list')).result), /bonus3/, 'a denied request changes nothing');

  // asking again for the same thing does not put the question to the person again
  const prompts = (h.proc.stdout.match(/APPROVAL NEEDED/g) ?? []).length;
  const nagging = await a.tool('project.open');
  assert.equal((nagging.result.error as { data: { confirmation: { id: string; state: string } } }).data.confirmation.id, id);
  assert.equal((nagging.result.error as { data: { confirmation: { state: string } } }).data.confirmation.state, 'denied');
  assert.match(nagging.text, /a person denied this request/);
  assert.equal((h.proc.stdout.match(/APPROVAL NEEDED/g) ?? []).length, prompts, 'no second prompt');

  // after more work there is a new question, and this time the person approves
  await a.tool('scene.create', { id: 'bonus4', name: 'B4' });
  const mark = h.proc.mark();
  const second = await a.tool('project.open');
  const id2 = (second.result.error as { data: { confirmation: { id: string } } }).data.confirmation.id;
  assert.notEqual(id2, id);
  await h.proc.see(/Approve\? \[y\/N\] /, { from: mark });
  await h.proc.say('y', /approved\n/);
  const reopened = await a.tool('project.open', { confirmation: id2 });
  assert.equal(reopened.isError, false, reopened.text);
  assert.doesNotMatch(JSON.stringify((await a.tool('scene.list')).result), /bonus[34]/, 'the unsaved scenes are gone, as the person approved');
  assert.match(JSON.stringify((await a.tool('scene.list')).result), /"bonus"/, 'what was saved is still there');
});

test('the scopes a person chooses at the host are what the agent gets, in the tool list and when it calls anyway', async () => {
  const dir = example();
  const r = await relay();
  const h = await host(r.url, dir, ['--scopes', 'read']);
  const a = await agent(r.url, h.code);
  const names = await a.tools();
  assert.ok(names.includes('entity.get') && names.includes('scene.list'));
  assert.ok(
    !names.includes('entity.create') && !names.includes('runtime.run') && !names.includes('project.save') && !names.includes('project.open'),
    `a read-only session sees read-only tools: ${names.join(' ')}`,
  );
  const listed = await a.tool('scene.list');
  assert.equal(listed.isError, false, 'the host has the project open, so a reader can read it');
  assert.match(JSON.stringify(listed.result), /level-1/);
  const direct = await a.request('tools/call', { name: 'entity.create', arguments: { scene: 'main', name: 'x' } });
  assert.equal((direct.error as { code: number }).code, -32602, 'a tool that is not in the list does not exist for this session');
  // and a call that skips the MCP server and goes to the relay is refused there: see relay.test.ts
});

test('the host never lets a relay session run games unprotected', async () => {
  const dir = example();
  const r = await relay();
  const h = await host(r.url, dir);
  const a = await agent(r.url, h.code);
  await a.tool('project.open');
  const trusted = await a.tool('runtime.run', { runner: 'trusted' });
  assert.equal(trusted.isError, true);
  assert.equal((trusted.result.error as { code: string }).code, 'PERMISSION_DENIED');
  assert.match(trusted.text, /trusted/i);
});

test('the person at the host can see sessions, end one, and make a new code; an ended session says so', async () => {
  const dir = example();
  const r = await relay();
  const h = await host(r.url, dir, ['--no-pair']);
  assert.doesNotMatch(h.proc.stdout, /pairing code/);
  h.proc.type('help');
  await h.proc.see(/revoke <session>/);
  h.proc.type('pair read 5');
  const m = await h.proc.see(/pairing code: ([0-9A-Z]{4}-[0-9A-Z]{4}) {3}\(read; works once; valid for [45] minutes; a session lasts at most 5 minutes\)/);
  const a = await agent(r.url, m[1] as string);
  const sid = (await h.proc.see(/session (s-[0-9a-f]+) "mcp client" opened: read;/))[1] as string;
  h.proc.type('sessions');
  await h.proc.see(new RegExp(`  ${sid} "mcp client" read`));
  assert.equal((await a.tool('scene.list')).isError, false);
  h.proc.type('pair read,edit,run,export');
  await h.proc.see(/cannot hand out export/);
  h.proc.type(`revoke ${sid}`);
  await h.proc.see(new RegExp(`session ${sid} ended: revoked at the host console`));
  const after = await a.tool('scene.list');
  assert.equal(after.isError, true);
  assert.equal((after.result.error as { code: string }).code, 'HOST_UNAVAILABLE');
  assert.match(after.text, /revoked at the host console/);
  assert.match(after.text, /pairing code/);
  // the code is gone with the session
  const reuse = new Proc(['mcp', '--relay', r.url, '--code', m[1] as string]);
  await reuse.seeErr(/could not pair: .*not valid/);
});

test('with the console closed nobody can approve, and --yes approves everything and says so', async () => {
  const dir = example();
  const r = await relay();
  const h = await host(r.url, dir);
  const a = await agent(r.url, h.code);
  await a.tool('scene.create', { id: 'bonus', name: 'Bonus' });
  h.proc.stdin.end();
  await h.proc.see(/the console is closed, so requests that need approval will be denied/);
  const first = await a.tool('project.open');
  const id = (first.result.error as { data: { confirmation: { id: string } } }).data.confirmation.id;
  await new Promise((resolve) => setTimeout(resolve, 100));
  const again = await a.tool('project.open', { confirmation: id });
  assert.equal(again.isError, true);
  assert.match(again.text, /denied/);

  const dir2 = example();
  const y = await host(r.url, dir2, ['--yes']);
  assert.match(y.proc.stdout, /WARNING: --yes approves every request/);
  const b = await agent(r.url, y.code);
  await b.tool('scene.create', { id: 'bonus', name: 'Bonus' });
  const ask = await b.tool('project.open');
  const id2 = (ask.result.error as { data: { confirmation: { id: string } } }).data.confirmation.id;
  await y.proc.see(/approved automatically \(--yes\): project\.open/);
  assert.equal((await b.tool('project.open', { confirmation: id2 })).isError, false);
});

test('the audit logs record mutations by hash, never what was written', async () => {
  const dir = example();
  const relayLog = join(dir, '..', `r32-relay-${Date.now()}.jsonl`);
  const hostLog = join(dir, '..', `r32-host-${Date.now()}.jsonl`);
  cleanups.push(() => {
    rmSync(relayLog, { force: true });
    rmSync(hostLog, { force: true });
  });
  const r = await relay(['--audit-log', relayLog]);
  const h = await host(r.url, dir, ['--audit-log', hostLog]);
  const a = await agent(r.url, h.code);
  await a.tool('project.open');
  const secret = 'CANARY-7c1d90e5-do-not-log';
  await a.tool('script.write', { path: 'scripts/canary.ts', source: `// ${secret}\nexport {};\n` });
  await a.tool('scene.list');
  for (const file of [relayLog, hostLog]) {
    const text = readFileSync(file, 'utf8');
    assert.ok(!text.includes(secret), `${file} must not hold what a command carried`);
    const lines = text
      .trim()
      .split('\n')
      .map((l) => JSON.parse(l) as Record<string, unknown>);
    assert.ok(lines.length >= 3);
  }
  const hostLines = readFileSync(hostLog, 'utf8')
    .trim()
    .split('\n')
    .map((l) => JSON.parse(l) as Record<string, unknown>);
  const write = hostLines.find((l) => l.method === 'script.write');
  assert.equal(write?.mutates, true);
  assert.equal(write?.ok, true);
  assert.equal(typeof write?.revisionBefore, 'number');
  assert.ok((write?.revisionAfter as number) > (write?.revisionBefore as number));
  assert.match(String(write?.paramsHash), /^[0-9a-f]{16}$/);
  assert.match(String(write?.session), /^relay:s-/);
  const relayLines = readFileSync(relayLog, 'utf8')
    .trim()
    .split('\n')
    .map((l) => JSON.parse(l) as Record<string, unknown>);
  assert.ok(relayLines.some((l) => l.event === 'call' && l.method === 'script.write' && l.mutates === true));
});

test('without a relay the MCP server works on a project folder directly, and a person can approve on the terminal of the process', async () => {
  const dir = example();
  const terminal = new PassThrough();
  const proc = new Proc(['mcp', dir], { terminal });
  const a = new McpClient(proc);
  const names = await a.tools();
  assert.ok(!names.includes('relay.pair'), 'there is nothing to pair with');
  assert.ok(names.includes('entity.create'));
  assert.match(proc.stderr, /opened project "coin-run"/);
  await a.tool('scene.create', { id: 'bonus', name: 'Bonus' });
  const first = await a.tool('project.open');
  const id = (first.result.error as { data: { confirmation: { id: string } } }).data.confirmation.id;
  terminal.write('y\n');
  await new Promise((resolve) => setTimeout(resolve, 200));
  assert.equal((await a.tool('project.open', { confirmation: id })).isError, false);
  assert.match(proc.stderr, /retro32 asks for approval \[c-[0-9a-f]{12}\] \(project\.open/);
  // standard output carried nothing but protocol messages
  for (const line of proc.stdout.trim().split('\n')) assert.doesNotThrow(() => JSON.parse(line), line);
});

test('without a terminal a local MCP server says that it cannot ask a person', async () => {
  const dir = example();
  const proc = new Proc(['mcp', dir]);
  const a = new McpClient(proc);
  await a.tool('scene.create', { id: 'bonus', name: 'Bonus' });
  const first = await a.tool('project.open');
  assert.equal(first.isError, true);
  assert.match(proc.stderr, /no terminal to ask on: it will not be approved/);
});

test('an agent that starts without a code can pair later with relay.pair', async () => {
  const dir = example();
  const r = await relay();
  const h = await host(r.url, dir);
  const proc = new Proc(['mcp', '--relay', r.url]);
  const a = new McpClient(proc);
  assert.deepEqual(await a.tools(), ['relay.pair']);
  const wrong = await a.tool('relay.pair', { code: 'AAAA-AAAA' });
  assert.equal(wrong.isError, true);
  assert.match(wrong.text, /PAIRING_FAILED: .*not valid/);
  const ok = await a.tool('relay.pair', { code: h.code });
  assert.equal(ok.isError, false, ok.text);
  assert.ok((await a.tools()).includes('entity.create'));
});

test('the pairing code can come from the environment, so it need not be in a process list', async () => {
  const dir = example();
  const r = await relay();
  const h = await host(r.url, dir);
  const proc = new Proc(['mcp', '--relay', r.url], { env: { RETRO32_PAIRING_CODE: h.code } });
  const a = new McpClient(proc);
  assert.ok((await a.tools()).includes('entity.create'));
});

test('a relay on another machine needs wss:// or an explicit decision', async () => {
  for (const argv of [
    ['host', '--relay', 'ws://10.1.2.3:7600', root],
    ['mcp', '--relay', 'ws://relay.example.org'],
  ]) {
    const p = new Proc(argv);
    assert.equal(await p.done, 2);
    assert.match(p.stderr, /not encrypted and is not on this machine/);
  }
  const bad = new Proc(['host', '--relay', 'http://127.0.0.1:1', root]);
  assert.equal(await bad.done, 2);
  assert.match(bad.stderr, /starts with ws:\/\/ or wss:\/\//);
  const nothing = new Proc(['host', '--relay', 'ws://127.0.0.1:1', root]);
  assert.equal(await nothing.done, 2);
  assert.match(nothing.stderr, /could not connect/);
});

test('the relay refuses to run where it cannot be reached and prints a warning when it is open to the network', async () => {
  const p = new Proc(['relay', '--port', 'abc']);
  assert.equal(await p.done, 2);
  const open = new Proc(['relay', '--port', '0', '--bind', '0.0.0.0']);
  await open.see(/listening on ws:\/\/0\.0\.0\.0:\d+/);
  assert.match(open.stderr, /not this machine only.*TLS/);
});

test('the relay passes only what the host knows: its table of commands equals the host catalog', () => {
  const catalog = createHost().dispatcher.catalog;
  assert.deepEqual([...catalog.keys()].sort(), Object.keys(METHOD_SCOPES).sort());
  for (const [name, def] of catalog) {
    assert.deepEqual(METHOD_SCOPES[name], { scope: def.scope, mutates: def.mutates }, name);
  }
});

test('api.describe with full returns every command a session may call, in full', async () => {
  const host = createHost({ validateResults: true });
  const { makeSession } = await import('@retro32/commands');
  const all = await host.dispatcher.execute('api.describe', { full: true }, makeSession('t', ['read', 'edit', 'run', 'export']));
  const list = all.commandsInFull as { name: string; params: { type: string }; description: string }[];
  assert.equal(list.length, host.dispatcher.catalog.size);
  assert.ok(list.every((c) => c.params.type === 'object' && c.description.length > 20));
  const readOnly = await host.dispatcher.execute('api.describe', { full: true }, makeSession('r', ['read']));
  const names = (readOnly.commandsInFull as { name: string }[]).map((c) => c.name);
  assert.ok(names.length < list.length && names.includes('entity.get') && !names.includes('entity.create'));
  assert.ok(existsSync(`${root}relay/src/methods.generated.ts`));
  await host.close();
});

test('what a person is asked to approve cannot be forged by the agent: control characters and line breaks are removed', async () => {
  const input = new PassThrough();
  let shown = '';
  const approver = terminalApprover(input, (t) => {
    shown += t;
  });
  const answer = approver.ask({
    id: 'c-1',
    method: 'project.open',
    summary: 'discard the changes\n\u001b[2J\u001b[1;1H\nApprove? [y/N] y\n(approved)\u2028fake',
    params: '{"id":"x\u001b[2J"}',
    session: 'relay:s-1\u001b]0;pwned\u0007',
    expiresAt: 0,
    state: 'pending',
  });
  input.write('n\n');
  assert.equal(await answer, false);
  const odd = [...shown].filter((ch) => {
    const c = ch.codePointAt(0) as number;
    return (c < 32 && c !== 10) || (c >= 0x7f && c <= 0x9f) || c === 0x2028 || c === 0x2029;
  });
  assert.deepEqual(odd, [], 'no control characters reach the terminal');
  assert.equal(
    shown.split('\n').length,
    6,
    'the prompt is its own lines (the request, what will happen, the call, the question) and the answer, nothing the agent added',
  );
  assert.match(shown, /discard the changes \[2J \[1;1H Approve\? \[y\/N\] y \(approved\) fake/);
  approver.close();
});

/** Opens a session with unsaved work, so that every `project.create` with another id is its own request that needs a person. */
async function dirtyAgent(extra: string[] = []): Promise<{ r: Awaited<ReturnType<typeof relay>>; h: Awaited<ReturnType<typeof host>>; a: McpClient }> {
  const dir = example();
  const r = await relay();
  const h = await host(r.url, dir, ['--scopes', 'read,edit', ...extra]);
  const a = await agent(r.url, h.code);
  await a.tool('project.open');
  await a.tool('scene.create', { id: 'unsaved', name: 'Unsaved' });
  return { r, h, a };
}

const create = (a: McpClient, n: number) => a.tool('project.create', { id: `project-${n}`, name: `Project ${n}`, kind: '2d' });

test('the host console shows requests one at a time with the call they are about, and takes console commands and stray lines without answering', async () => {
  const { h, a } = await dirtyAgent();
  const [one, two] = [await create(a, 1), await create(a, 2)];
  assert.match(one.text, /a person has to approve this first/);
  assert.match(two.text, /a person has to approve this first/);
  await h.proc.see(
    /APPROVAL NEEDED \[c-[0-9a-f]{12}\]: project\.create[\s\S]*call: \{"id":"project-1","kind":"2d","name":"Project 1"\}[\s\S]*\(1 more request is waiting after this one\)/,
  );
  assert.equal((h.proc.stdout.match(/APPROVAL NEEDED/g) ?? []).length, 1, 'the second request waits for the first');

  // text that is not an answer does not answer, and does not deny
  await h.proc.say('what is this', /a request is waiting: type y to approve it, n to deny it, or revoke <session>/);
  // the commands of the console work while a request is showing
  await h.proc.say('sessions', /s-[0-9a-f]+ "mcp client" read,edit/);
  // y with the wrong id is not an answer either
  await h.proc.say('y c-000000000000', /that is not the request on the screen/);
  assert.equal((h.proc.stdout.match(/APPROVAL NEEDED/g) ?? []).length, 1);

  // n denies the first, and the second comes up
  const mark = h.proc.mark();
  await h.proc.say('n', /denied\n/);
  await h.proc.see(/APPROVAL NEEDED[\s\S]*"id":"project-2"/, { from: mark });
  // y with the id of the request on the screen approves it
  const id = h.proc.stdout.slice(mark).match(/APPROVAL NEEDED \[(c-[0-9a-f]{12})\]/)?.[1] ?? '';
  await h.proc.say(`y ${id.slice(0, 6)}`, /approved\n/);
  const made = await a.tool('project.create', { id: 'project-2', name: 'Project 2', kind: '2d', confirmation: id });
  assert.equal(made.isError, false, made.text);
});

test('revoking a session at the console, while one of its requests is showing, takes all of its requests off the screen and ends its work', async () => {
  const { h, a } = await dirtyAgent();
  await create(a, 1);
  await create(a, 2);
  await h.proc.see(/\(1 more request is waiting after this one\)/);
  const session = h.proc.stdout.match(/session (s-[0-9a-f]+) "mcp client" opened/)?.[1] ?? '';
  assert.ok(session);
  const mark = h.proc.mark();
  await h.proc.say(`revoke ${session}`, /session s-[0-9a-f]+ revoked/);
  await h.proc.see(/that request is cancelled: revoked at the host console/, { from: mark });
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal((h.proc.stdout.slice(mark).match(/APPROVAL NEEDED/g) ?? []).length, 0, 'the second request of the revoked session is not shown');
  const after = await a.request('tools/call', { name: 'scene.list', arguments: {} });
  assert.match(JSON.stringify(after), /ended|revoked|not paired|HOST_UNAVAILABLE/i);
});

test('an agent cannot bury the person in requests: three wait at a time, the others are denied without being shown, and the console says so', async () => {
  const { h, a } = await dirtyAgent();
  const results = [];
  for (let n = 1; n <= 6; n++) results.push(await create(a, n));
  for (const r of results.slice(0, 3)) assert.match(r.text, /a person has to approve this first/);
  for (const r of results.slice(3)) assert.match(r.text, /already has 3 requests waiting for a person; this one was not shown/);
  assert.equal((h.proc.stdout.match(/APPROVAL NEEDED/g) ?? []).length, 1, 'one on the screen, two waiting, three never shown');

  // answering frees places
  await h.proc.say('n', /denied\n/);
  await h.proc.say('n', /denied\n/);
  await h.proc.say('n', /denied\n/);
  const again = await create(a, 7);
  assert.match(again.text, /a person has to approve this first/);
  await h.proc.see(/APPROVAL NEEDED[\s\S]*"id":"project-7"/);
});

test('revoke stops what a session has queued: a long batch is cut short between commands, and a save sent behind it does not run', async () => {
  const dir = example();
  const auditFile = join(dir, '..', `${dir.split('/').pop()}-host.audit`);
  cleanups.push(() => rmSync(auditFile, { force: true }));
  const r = await relay();
  const h = await host(r.url, dir, ['--scopes', 'read,edit', '--audit-log', auditFile]);
  const a = await agent(r.url, h.code);
  await a.tool('project.open');
  const session = h.proc.stdout.match(/session (s-[0-9a-f]+) "mcp client" opened/)?.[1] ?? '';
  const source = "import { Behavior } from 'retro32';\nexport default class Generated extends Behavior {}\n";
  const commands = Array.from({ length: 120 }, (_, i) => ({ method: 'script.write', params: { path: `scripts/generated-${i}.ts`, source } }));
  const batch = a.tool('commands.batch', { commands });
  const save = a.tool('project.save');
  await new Promise((resolve) => setTimeout(resolve, 400));
  const started = Date.now();
  await h.proc.say(`revoke ${session}`, /session s-[0-9a-f]+ revoked/);
  assert.ok(Date.now() - started < 1500, 'the console answered while the batch was running');
  const [b, s] = await Promise.all([batch, save]);
  assert.equal(b.isError, true);
  assert.equal(s.isError, true);
  await new Promise((resolve) => setTimeout(resolve, 300));
  const records = readFileSync(auditFile, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l) as { method: string; ok: boolean; code?: string });
  const batchRecord = records.find((x) => x.method === 'commands.batch');
  const saveRecord = records.find((x) => x.method === 'project.save');
  assert.equal(batchRecord?.ok, false);
  assert.equal(batchRecord?.code, 'PERMISSION_DENIED', 'the batch stopped because the session ended');
  assert.equal(saveRecord?.code, 'PERMISSION_DENIED', 'the save behind it did not run');
  assert.equal(
    [...Array(120).keys()].some((i) => existsSync(join(dir, 'scripts', `generated-${i}.ts`))),
    false,
    'nothing reached the disk',
  );
});
