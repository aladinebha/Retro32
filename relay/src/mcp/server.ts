/**
 * An MCP server that turns the retro32 commands into tools. It knows nothing
 * about how the commands are reached: a `HostLink` carries a command to a host
 * (through the relay, or straight to a dispatcher in the same process) and brings
 * the JSON-RPC response back. Every command the session may call is a tool with
 * the command's name, its description and its JSON Schema, so an agent sees what
 * the host really offers and the list follows the scopes of the session.
 *
 * Two eras of the protocol are spoken, chosen by how the client opens:
 *  - 2026-07-28 (stateless): every request carries `_meta` with the protocol
 *    version and client capabilities; there is no handshake; `server/discover`
 *    describes the server; results say `resultType` and lists say how long they may be cached.
 *  - 2025-11-25, 2025-06-18 and older: `initialize` opens the session.
 */
import { isObject, type Json, type JsonObject, type RpcResponse } from '../protocol.ts';
import { instructions, SERVER_NAME, SERVER_TITLE } from './instructions.ts';

export const MODERN = '2026-07-28';
export const SUPPORTED = [MODERN, '2025-11-25', '2025-06-18'] as const;
const LEGACY_KNOWN = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const META_VERSION = 'io.modelcontextprotocol/protocolVersion';
const META_CAPABILITIES = 'io.modelcontextprotocol/clientCapabilities';
const META_SERVER_INFO = 'io.modelcontextprotocol/serverInfo';

export interface LinkInfo {
  scopes: readonly string[];
  host: string;
  expiresAt?: number;
}

/** How the server reaches a host. */
export interface HostLink {
  /** What the session may do, or undefined when there is no session. */
  info(): LinkInfo | undefined;
  /** Runs a command and returns the JSON-RPC response. Never throws. */
  call(method: string, params: JsonObject): Promise<RpcResponse>;
  /** Present when a person can pair at run time (`relay.pair`). */
  pair?(code: string): Promise<LinkInfo>;
  /** Calls the listener when `info()` changes. Returns what removes it. */
  onChange?(listener: () => void): () => void;
}

export interface McpServerOptions {
  link: HostLink;
  version: string;
  /** Sends a notification to the client (legacy era: the tool list changed). */
  notify?(message: JsonObject): void;
  log?(text: string): void;
}

interface Tool {
  name: string;
  title: string;
  description: string;
  inputSchema: JsonObject;
  annotations: JsonObject;
}

const idKey = (id: unknown): string => `${typeof id}:${String(id)}`;

const PAIR_TOOL: Tool = {
  name: 'relay.pair',
  title: 'Pair with a retro32 host',
  description:
    'Connects to the retro32 host a person started (`retro32 host`) with the pairing code it shows. The code works once and expires within minutes. ' +
    'It gives this session the scopes the person chose. Afterwards ask for the tool list again: the commands of the host appear. Pairing again ends the earlier session.',
  inputSchema: {
    type: 'object',
    properties: { code: { type: 'string', maxLength: 32, description: 'The pairing code, for example ABCD-EFGH.' } },
    required: ['code'],
    additionalProperties: false,
  },
  annotations: { title: 'Pair with a retro32 host', readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
};

function toolOf(d: unknown): Tool | undefined {
  if (!isObject(d) || typeof d.name !== 'string' || typeof d.description !== 'string' || !isObject(d.params)) return undefined;
  if (!/^[A-Za-z0-9_.-]{1,128}$/.test(d.name)) return undefined;
  const title = typeof d.title === 'string' ? d.title : d.name;
  const readOnly = d.scope === 'read' && d.mutates !== true;
  return {
    name: d.name,
    title,
    description: d.description,
    inputSchema: { type: 'object', ...d.params },
    annotations: { title, readOnlyHint: readOnly, destructiveHint: !readOnly && d.needsApproval === true, idempotentHint: readOnly, openWorldHint: false },
  };
}

export class McpServer {
  private readonly o: McpServerOptions;
  private legacyReady = false;
  private tools: { list: Tool[]; byName: Map<string, Tool> } | undefined;
  private building: Promise<Tool[]> | undefined;
  private readonly cancelled = new Set<string>();
  private readonly running = new Set<string>();
  private unsubscribe: (() => void) | undefined;

  constructor(options: McpServerOptions) {
    this.o = options;
    this.unsubscribe = options.link.onChange?.(() => {
      this.tools = undefined;
      this.building = undefined;
      if (this.legacyReady) this.o.notify?.({ jsonrpc: '2.0', method: 'notifications/tools/list_changed' });
    });
  }

  close(): void {
    this.unsubscribe?.();
    this.unsubscribe = undefined;
  }

  // ---- messages ----------------------------------------------------------------------------------------------------

  /** One incoming message. Returns the response to send, or nothing for a notification and for a request the client cancelled. */
  async handle(message: unknown): Promise<JsonObject | undefined> {
    if (Array.isArray(message)) return this.failure(null, -32600, 'send one message at a time: batches are not part of this protocol version');
    if (!isObject(message) || message.jsonrpc !== '2.0' || typeof message.method !== 'string') return this.failure(null, -32600, 'not a JSON-RPC 2.0 message');
    const method = message.method;
    if (!('id' in message)) {
      this.notification(method, message.params);
      return undefined;
    }
    const id = message.id;
    if (!(typeof id === 'string' || (typeof id === 'number' && Number.isSafeInteger(id))))
      return this.failure(null, -32600, 'the id must be a string or an integer');
    const key = idKey(id);
    this.running.add(key);
    let response: JsonObject;
    try {
      response = await this.request(id, method, isObject(message.params) ? message.params : {}, message.params !== undefined && !isObject(message.params));
    } catch (e) {
      this.o.log?.(`internal error in ${method}: ${e instanceof Error ? (e.stack ?? e.message) : String(e)}`);
      response = this.failure(id, -32603, 'internal error in the retro32 MCP server');
    } finally {
      this.running.delete(key);
    }
    return this.cancelled.delete(key) ? undefined : response;
  }

  private notification(method: string, params: unknown): void {
    if (method === 'notifications/cancelled' && isObject(params) && (typeof params.requestId === 'string' || typeof params.requestId === 'number')) {
      const key = idKey(params.requestId);
      if (this.running.has(key)) this.cancelled.add(key);
    }
    // notifications/initialized and the rest need no action
  }

  private failure(id: unknown, code: number, message: string, data?: JsonObject): JsonObject {
    return { jsonrpc: '2.0', id: (id ?? null) as Json, error: { code, message, ...(data ? { data } : {}) } };
  }

  private ok(id: unknown, result: JsonObject): JsonObject {
    return { jsonrpc: '2.0', id: id as Json, result };
  }

  private async request(id: unknown, method: string, params: JsonObject, badParams: boolean): Promise<JsonObject> {
    if (badParams) return this.failure(id, -32602, 'params must be an object');
    const meta = isObject(params._meta) ? params._meta : undefined;
    const modern = meta !== undefined && META_VERSION in meta;
    if (modern && method !== 'server/discover') {
      const v = meta[META_VERSION];
      if (typeof v !== 'string' || !(SUPPORTED as readonly string[]).includes(v) || v !== MODERN) {
        return this.failure(id, -32022, `this server does not speak protocol version ${String(v)} in this way`, {
          supported: [...SUPPORTED],
          requested: v as Json,
        });
      }
      if (!isObject(meta[META_CAPABILITIES])) return this.failure(id, -32602, `the request must carry _meta["${META_CAPABILITIES}"]`);
    }
    switch (method) {
      case 'initialize':
        return this.initialize(id, params);
      case 'server/discover':
        return this.ok(id, this.discover());
      case 'ping':
        return this.ok(id, modern ? { resultType: 'complete' } : {});
      case 'tools/list':
        return this.list(id, modern);
      case 'tools/call':
        return this.call(id, params, modern);
      default:
        return this.failure(id, -32601, `method not found: ${method.slice(0, 64)}`);
    }
  }

  // ---- lifecycle ---------------------------------------------------------------------------------------------------

  private initialize(id: unknown, params: JsonObject): JsonObject {
    const asked = typeof params.protocolVersion === 'string' ? params.protocolVersion : '';
    this.legacyReady = true;
    return this.ok(id, {
      protocolVersion: LEGACY_KNOWN.includes(asked) ? asked : '2025-11-25',
      capabilities: { tools: { listChanged: true } },
      serverInfo: { name: SERVER_NAME, title: SERVER_TITLE, version: this.o.version },
      instructions: instructions(this.o.link.info() !== undefined),
    });
  }

  private discover(): JsonObject {
    const paired = this.o.link.info() !== undefined;
    return {
      resultType: 'complete',
      supportedVersions: [...SUPPORTED],
      capabilities: { tools: {} },
      _meta: { [META_SERVER_INFO]: { name: SERVER_NAME, title: SERVER_TITLE, version: this.o.version } },
      instructions: instructions(paired),
      ttlMs: paired ? 300_000 : 0,
      cacheScope: 'private',
    };
  }

  // ---- tools -------------------------------------------------------------------------------------------------------

  private async load(): Promise<{ list: Tool[]; byName: Map<string, Tool> }> {
    if (this.tools) return this.tools;
    this.building ??= this.build().finally(() => {
      this.building = undefined;
    });
    const list = await this.building;
    this.tools = { list, byName: new Map(list.map((t) => [t.name, t])) };
    return this.tools;
  }

  private async build(): Promise<Tool[]> {
    const tools: Tool[] = [];
    if (this.o.link.pair) tools.push(PAIR_TOOL);
    if (this.o.link.info() === undefined) return tools;
    const r = await this.o.link.call('api.describe', { full: true });
    if ('error' in r) throw new Error(`the host could not describe its commands: ${r.error.message}`);
    const all = Array.isArray(r.result.commandsInFull) ? r.result.commandsInFull : [];
    for (const d of all) {
      const t = toolOf(d);
      if (t) tools.push(t);
    }
    return tools;
  }

  private async list(id: unknown, modern: boolean): Promise<JsonObject> {
    let loaded: { list: Tool[] };
    try {
      loaded = await this.load();
    } catch (e) {
      return this.failure(id, -32603, e instanceof Error ? e.message : String(e));
    }
    const paired = this.o.link.info() !== undefined;
    return this.ok(id, {
      ...(modern ? { resultType: 'complete' } : {}),
      tools: loaded.list as unknown as Json[],
      ...(modern ? { ttlMs: paired ? 300_000 : 0, cacheScope: 'private' } : {}),
    });
  }

  private toolError(id: unknown, modern: boolean, code: string, message: string, data?: JsonObject): JsonObject {
    return this.ok(id, {
      ...(modern ? { resultType: 'complete' } : {}),
      content: [{ type: 'text', text: `${code}: ${message}` }],
      structuredContent: { error: { code, message, ...(data ? { data } : {}) } },
      isError: true,
    });
  }

  private async call(id: unknown, params: JsonObject, modern: boolean): Promise<JsonObject> {
    const name = params.name;
    if (typeof name !== 'string') return this.failure(id, -32602, 'tools/call needs a tool "name"');
    const args = params.arguments === undefined ? {} : params.arguments;
    if (!isObject(args)) return this.failure(id, -32602, '"arguments" must be an object');
    if (name === PAIR_TOOL.name && this.o.link.pair) return this.pair(id, args, modern);
    let loaded: { byName: Map<string, Tool> };
    try {
      loaded = await this.load();
    } catch (e) {
      return this.toolError(id, modern, 'HOST_UNAVAILABLE', e instanceof Error ? e.message : String(e));
    }
    if (!loaded.byName.has(name)) {
      const unpaired = this.o.link.info() === undefined;
      return this.failure(
        id,
        -32602,
        `unknown tool "${name.slice(0, 64)}"${unpaired ? ': this session is not paired with a host yet (call relay.pair with a pairing code)' : ''}`,
      );
    }
    const response = await this.o.link.call(name, args);
    if ('error' in response) {
      const data = isObject(response.error.data) ? response.error.data : undefined;
      const code = data && typeof data.code === 'string' ? data.code : String(response.error.code);
      return this.toolError(id, modern, code, response.error.message, data ? (({ code: _c, ...rest }) => rest)(data) : undefined);
    }
    return this.ok(id, this.toolResult(name, response.result, modern));
  }

  private toolResult(name: string, result: JsonObject, modern: boolean): JsonObject {
    const content: JsonObject[] = [];
    let shown: JsonObject = result;
    if (name === 'runtime.screenshot' && typeof result.png === 'string') {
      content.push({ type: 'image', data: result.png, mimeType: 'image/png' });
      shown = { ...result, png: '(the image above)' };
    }
    content.push({ type: 'text', text: JSON.stringify(shown) });
    return { ...(modern ? { resultType: 'complete' } : {}), content, structuredContent: shown, isError: false };
  }

  private async pair(id: unknown, args: JsonObject, modern: boolean): Promise<JsonObject> {
    const code = args.code;
    if (typeof code !== 'string' || code.length === 0 || code.length > 32)
      return this.failure(id, -32602, 'relay.pair needs the pairing code as a string "code"');
    try {
      const info = await (this.o.link.pair as (c: string) => Promise<LinkInfo>)(code);
      const shown: JsonObject = {
        paired: true,
        host: info.host,
        scopes: [...info.scopes],
        ...(info.expiresAt !== undefined ? { expiresAt: info.expiresAt } : {}),
        next: 'Ask for the tool list again: the commands of the host are there now. Start with project.open.',
      };
      return this.ok(id, {
        ...(modern ? { resultType: 'complete' } : {}),
        content: [{ type: 'text', text: JSON.stringify(shown) }],
        structuredContent: shown,
        isError: false,
      });
    } catch (e) {
      return this.toolError(id, modern, 'PAIRING_FAILED', e instanceof Error ? e.message : String(e));
    }
  }
}
