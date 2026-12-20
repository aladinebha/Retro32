/**
 * Starts the pieces an agent really uses, each as its own operating-system process (`retro32 relay`, `retro32 host`
 * and `retro32 mcp --relay`), and talks to the MCP server the way an agent's client does: JSON-RPC lines on its
 * standard input and output. Nothing in here reaches into the engine. Everything the exit scenario does goes
 * through the MCP tools of a paired session with limited scopes.
 */
import { type ChildProcessWithoutNullStreams, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

/** JSON, where an object member may be left undefined (JSON.stringify leaves it out), so that optional members of literals fit. */
export type Json = null | boolean | number | string | Json[] | { [key: string]: Json | undefined };
export type JsonObject = { [key: string]: Json | undefined };

const CLI = fileURLToPath(new URL('../retro32.ts', import.meta.url));
const REPO = fileURLToPath(new URL('../../../', import.meta.url));

/** The programs this process started and has not seen end; the only ones it ever stops. */
const started = new Set<ChildProcessWithoutNullStreams>();
process.on('exit', () => {
  for (const child of started) child.kill('SIGKILL');
});

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** A `retro32` command running as its own process. */
export class Program {
  readonly name: string;
  readonly child: ChildProcessWithoutNullStreams;
  out = '';
  err = '';
  private readonly watchers = new Set<() => void>();
  private readonly closed: Promise<void>;
  private readonly keepOutput: boolean;

  constructor(name: string, args: string[], keepOutput = true) {
    this.name = name;
    this.keepOutput = keepOutput;
    this.child = spawn(process.execPath, [CLI, ...args], { cwd: REPO, stdio: ['pipe', 'pipe', 'pipe'] });
    started.add(this.child);
    this.child.stdout.setEncoding('utf8');
    this.child.stderr.setEncoding('utf8');
    this.child.stdout.on('data', (text: string) => {
      if (this.keepOutput) this.out += text;
      for (const watcher of [...this.watchers]) watcher();
    });
    this.child.stderr.on('data', (text: string) => {
      this.err += text;
    });
    this.closed = new Promise((resolve) => {
      this.child.once('close', () => {
        started.delete(this.child);
        resolve();
      });
    });
  }

  /** Waits until the program has written something that matches, looking at what it wrote after position `from`. */
  waitFor(re: RegExp, ms = 30000, from = 0): Promise<RegExpMatchArray> {
    return new Promise((resolve, reject) => {
      const look = (): void => {
        const m = this.out.slice(from).match(re);
        if (!m) return;
        this.watchers.delete(look);
        clearTimeout(timer);
        resolve(m);
      };
      const timer = setTimeout(() => {
        this.watchers.delete(look);
        reject(new Error(`${this.name}: nothing matching ${re} within ${ms} ms\nstdout: ${this.out.slice(-600)}\nstderr: ${this.err.slice(-600)}`));
      }, ms);
      this.watchers.add(look);
      look();
    });
  }

  /** Types a line, as a person at a terminal would. */
  type(line: string): void {
    this.child.stdin.write(`${line}\n`);
  }

  /** Asks the program to end (the way Ctrl-C does) and waits for it. */
  async stop(): Promise<void> {
    if (this.child.exitCode === null && this.child.signalCode === null) {
      this.child.kill('SIGINT');
      const killer = setTimeout(() => this.child.kill('SIGKILL'), 8000);
      await this.closed;
      clearTimeout(killer);
    } else await this.closed;
  }

  /** Waits for the program to end by itself and returns its exit code. */
  async exitCode(): Promise<number> {
    await this.closed;
    return this.child.exitCode ?? -1;
  }
}

/** What an MCP server says about one tool. */
export interface McpTool {
  name: string;
  title?: string;
  description?: string;
  inputSchema?: JsonObject;
  annotations?: JsonObject;
}

export interface Outcome {
  ok: boolean;
  /** The result of the command, or `{ error: { code, message, data } }` when it failed. */
  value: JsonObject;
  error?: { code: string; message: string; data?: Json };
  /** Round trip of the answer that counts (not of the attempts the rate limit turned away), in milliseconds. */
  ms: number;
  /** The PNG of a screenshot. */
  image?: Buffer;
}

interface RpcMessage {
  id?: number;
  result?: JsonObject;
  error?: { code: number; message: string };
}

const MODERN_META = { 'io.modelcontextprotocol/protocolVersion': '2026-07-28', 'io.modelcontextprotocol/clientCapabilities': {} };

/** An MCP client on the standard input and output of a `retro32 mcp` process. */
export class Agent {
  readonly program: Program;
  readonly era: 'modern' | 'legacy';
  tools: McpTool[] = [];
  calls = 0;
  /** How often the relay's rate limit turned a call away (the agent waits as long as it is told and asks again). */
  limited = 0;
  readonly timings: { tool: string; ms: number }[] = [];
  private nextId = 1;
  private buffer = '';
  private readonly pending = new Map<number, (m: RpcMessage) => void>();

  constructor(program: Program, era: 'modern' | 'legacy') {
    this.program = program;
    this.era = era;
    program.child.stdout.on('data', (text: string) => {
      this.buffer += text;
      for (let i = this.buffer.indexOf('\n'); i >= 0; i = this.buffer.indexOf('\n')) {
        const line = this.buffer.slice(0, i).trim();
        this.buffer = this.buffer.slice(i + 1);
        if (!line) continue;
        const message = JSON.parse(line) as RpcMessage;
        const waiting = message.id === undefined ? undefined : this.pending.get(message.id);
        if (waiting && message.id !== undefined) {
          this.pending.delete(message.id);
          waiting(message);
        }
      }
    });
  }

  private rpc(method: string, params: JsonObject = {}, timeoutMs = 300000): Promise<RpcMessage> {
    return new Promise((resolve, reject) => {
      const id = this.nextId++;
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`mcp ${method}: no answer within ${timeoutMs} ms`));
      }, timeoutMs);
      this.pending.set(id, (m) => {
        clearTimeout(timer);
        resolve(m);
      });
      const body: JsonObject = this.era === 'modern' ? { ...params, _meta: MODERN_META } : params;
      this.program.child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params: body })}\n`);
    });
  }

  /** Does what an MCP client does first, and learns the tools. */
  async start(): Promise<void> {
    if (this.era === 'legacy') {
      const init = await this.rpc('initialize', {
        protocolVersion: '2025-06-18',
        capabilities: {},
        clientInfo: { name: 'retro32 exit scenario', version: '1' },
      });
      if (init.error) throw new Error(`initialize: ${init.error.message}`);
      this.program.child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);
    }
    const list = await this.rpc('tools/list');
    if (list.error) throw new Error(`tools/list: ${list.error.message}`);
    this.tools = (list.result?.tools ?? []) as unknown as McpTool[];
  }

  /** Calls a tool; when the relay says the agent is too fast it waits for the time it names and asks again. */
  async call(tool: string, args: JsonObject = {}): Promise<Outcome> {
    for (let attempt = 0; attempt < 400; attempt++) {
      const t0 = performance.now();
      const answer = await this.rpc('tools/call', { name: tool, arguments: args });
      const ms = performance.now() - t0;
      if (answer.error) {
        this.calls++;
        return {
          ok: false,
          value: { error: { code: String(answer.error.code), message: answer.error.message } },
          error: { code: String(answer.error.code), message: answer.error.message },
          ms,
        };
      }
      const result = (answer.result ?? {}) as {
        isError?: boolean;
        structuredContent?: JsonObject;
        content?: { type: string; data?: string }[];
      };
      const value = result.structuredContent ?? {};
      const image = result.content?.find((c) => c.type === 'image')?.data;
      if (result.isError) {
        const e = value.error as { code: string; message: string; data?: Json } | undefined;
        const error = e ?? { code: 'UNKNOWN', message: 'the tool failed without saying why' };
        if (error.code === 'LIMIT_EXCEEDED') {
          this.limited++;
          const wait = (error.data as { retryAfterMs?: number } | undefined)?.retryAfterMs;
          await sleep(typeof wait === 'number' ? wait : 100);
          continue;
        }
        this.calls++;
        this.timings.push({ tool, ms });
        return { ok: false, value, error, ms };
      }
      this.calls++;
      this.timings.push({ tool, ms });
      return { ok: true, value, ms, ...(image ? { image: Buffer.from(image, 'base64') } : {}) };
    }
    throw new Error(`${tool}: the relay kept turning the call away`);
  }

  /** Calls a tool and returns its result; stops the scenario with the error if the tool failed. */
  async must(tool: string, args: JsonObject = {}): Promise<JsonObject> {
    const r = await this.call(tool, args);
    if (!r.ok) throw new Error(`${tool} failed: ${r.error?.code}: ${r.error?.message}`);
    return r.value;
  }
}

export interface StackOptions {
  /** The project folder the host serves. */
  folder: string;
  /** The scopes of the session, for example "read,edit,run". */
  scopes: string;
  /** Where the audit logs of the relay and the host are written, and what to call them. */
  logDir: string;
  name: string;
  era?: 'modern' | 'legacy';
}

/** A relay, a host on a folder and an MCP server paired with it, running as three processes. */
export class Stack {
  readonly relay: Program;
  readonly host: Program;
  readonly mcp: Program;
  readonly agent: Agent;
  readonly relayUrl: string;
  readonly relayAuditLog: string;
  readonly hostAuditLog: string;

  private constructor(relay: Program, host: Program, mcp: Program, agent: Agent, relayUrl: string, logs: { relay: string; host: string }) {
    this.relay = relay;
    this.host = host;
    this.mcp = mcp;
    this.agent = agent;
    this.relayUrl = relayUrl;
    this.relayAuditLog = logs.relay;
    this.hostAuditLog = logs.host;
  }

  static async start(o: StackOptions): Promise<Stack> {
    const logs = { relay: `${o.logDir}/${o.name}.relay-audit.jsonl`, host: `${o.logDir}/${o.name}.host-audit.jsonl` };
    const relay = new Program('relay', ['relay', '--port', '0', '--audit-log', logs.relay]);
    try {
      const url = (await relay.waitFor(/listening on (ws:\/\/\S+)/))[1];
      if (!url) throw new Error('the relay did not say where it listens');
      const host = new Program('host', [
        'host',
        '--relay',
        url,
        o.folder,
        '--scopes',
        o.scopes,
        '--audit-log',
        logs.host,
        '--name',
        'retro32 host (exit scenario)',
      ]);
      try {
        const code = (await host.waitFor(/pairing code: ([0-9A-Z]{4}-[0-9A-Z]{4})/))[1];
        if (!code) throw new Error('the host did not show a pairing code');
        const mcp = new Program('mcp', ['mcp', '--relay', url, '--code', code, '--name', `agent (${o.name})`], false);
        try {
          const agent = new Agent(mcp, o.era ?? 'modern');
          await agent.start();
          return new Stack(relay, host, mcp, agent, url, logs);
        } catch (e) {
          await mcp.stop();
          throw e;
        }
      } catch (e) {
        await host.stop();
        throw e;
      }
    } catch (e) {
      await relay.stop();
      throw e;
    }
  }

  /** What the person at the host console would type, and a wait until the console has taken the answer. */
  async answer(line: 'y' | 'n'): Promise<void> {
    const from = this.host.out.length;
    this.host.type(line);
    await this.host.waitFor(/approved|denied/, 10000, from);
  }

  async stop(): Promise<void> {
    await this.mcp.stop();
    await this.host.stop();
    await this.relay.stop();
  }
}

/** Runs `retro32 <args>` to the end, like a CI job would, and returns what it printed and its exit code. */
export async function runCli(args: string[]): Promise<{ code: number; out: string; err: string }> {
  const p = new Program('cli', args);
  const code = await p.exitCode();
  return { code, out: p.out, err: p.err };
}
