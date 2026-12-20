/**
 * The relay: a small server that a host and an agent both connect OUT to, so
 * that an agent can drive a host that has no address of its own. It
 *
 *  - gives a host a short-lived, single-use pairing code and turns the agent that
 *    presents it into a session with the scopes the host chose;
 *  - passes requests from the session to its host and answers back, after checking
 *    the method against the session's scopes, its rate, its size and its time;
 *  - ends sessions that expire, idle out, are revoked by the host or lose either side;
 *  - writes an audit event for every pairing, session and call (hashes of the
 *    parameters, never their content).
 *
 * It keeps nothing on disk and no project data: a request is held in memory only
 * while it waits for its answer. It is a trusted component, though: it sees the
 * traffic of its sessions and decides which sessions exist (see docs/security-model.md).
 */
import { createHash } from 'node:crypto';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Duplex } from 'node:stream';
import { type RawData, type WebSocket, WebSocketServer } from 'ws';
import { AttemptGuard, formatCode, normalizeCode, PairingBook } from './pairing.ts';
import {
  type AgentFrame,
  frameText,
  type HostFrame,
  isObject,
  type Limits,
  PROTOCOL,
  parseFrame,
  printable,
  type RpcId,
  type RpcResponse,
  rpcError,
  type ToAgentFrame,
  type ToHostFrame,
} from './protocol.ts';
import { checkCall, type Scope, withRead } from './scopes.ts';

export interface RelayLimits extends Limits {
  /** Longest a session lives, in minutes, whatever it does. */
  sessionMinutes: number;
  /** A session with no request for this long ends. */
  idleMinutes: number;
  sessionsPerHost: number;
  maxHosts: number;
  maxConnections: number;
  connectionsPerAddress: number;
  /** Hosts one address may have on the relay. */
  hostsPerAddress: number;
  /** Seconds a new TCP connection has to send a complete HTTP request before it is dropped (it has not become a WebSocket yet). */
  preUpgradeSeconds: number;
  /** Seconds a new connection has to say hello. */
  helloSeconds: number;
  /** Wrong pairing codes one address may send per minute, and all addresses together. */
  wrongCodesPerMinute: number;
  wrongCodesPerMinuteTotal: number;
  /** Seconds between pings; a connection that does not answer the next one is dropped. */
  pingSeconds: number;
}

export const DEFAULT_LIMITS: RelayLimits = {
  maxFrameBytes: 4 * 1024 * 1024,
  requestsPerSecond: 20,
  burst: 40,
  maxInFlight: 16,
  requestTimeoutSeconds: 660,
  pairingSeconds: 300,
  sessionMinutes: 120,
  idleMinutes: 30,
  sessionsPerHost: 4,
  maxHosts: 64,
  maxConnections: 256,
  connectionsPerAddress: 16,
  hostsPerAddress: 4,
  preUpgradeSeconds: 10,
  helloSeconds: 10,
  wrongCodesPerMinute: 5,
  wrongCodesPerMinuteTotal: 30,
  pingSeconds: 30,
};

export type AuditEvent = { at: number; event: string } & { [key: string]: string | number | boolean | readonly string[] | undefined };

export interface RelayOptions {
  /** The address to listen on. Default 127.0.0.1, so only programs on this machine can connect. */
  host?: string;
  /** Default 0: any free port (see `RelayServer.port`). */
  port?: number;
  /** Browser origins that may connect (an editor in a page). A connection that carries any other Origin is refused; programs send none. */
  allowedOrigins?: readonly string[];
  limits?: Partial<RelayLimits>;
  now?: () => number;
  audit?: (event: AuditEvent) => void;
  /** Called with errors that are the relay's own (a bug), not a client's. */
  onError?: (error: unknown) => void;
  /** Seconds between checks for expired sessions and codes. 0 turns the timer off; `sweep()` does the same check on demand. Default 1. */
  sweepSeconds?: number;
  /** Random bytes for ids and codes (tests). */
  random?: (bytes: Uint8Array) => Uint8Array;
}

class Bucket {
  private tokens: number;
  private last: number;
  private readonly perSecond: number;
  private readonly burst: number;
  constructor(perSecond: number, burst: number, now: number) {
    this.perSecond = perSecond;
    this.burst = burst;
    this.tokens = burst;
    this.last = now;
  }
  /** 0 if the call may go on, else the milliseconds to wait. */
  take(now: number): number {
    this.tokens = Math.min(this.burst, this.tokens + ((now - this.last) / 1000) * this.perSecond);
    this.last = now;
    if (this.tokens >= 1) {
      this.tokens -= 1;
      return 0;
    }
    return Math.ceil(((1 - this.tokens) / this.perSecond) * 1000);
  }
}

interface Conn {
  ws: WebSocket;
  role: 'host' | 'agent';
  remote: string;
  alive: boolean;
  bad: number;
  helloTimer: NodeJS.Timeout | undefined;
  host?: HostConn;
  session?: Session;
  /** Frames from this connection, rate limited as a whole (a flood of refused requests costs the relay too). */
  frames: Bucket;
  closed: boolean;
}

interface HostConn {
  id: string;
  label: string;
  conn: Conn;
  sessions: Set<string>;
}

interface Flight {
  id: RpcId;
  method: string;
  mutates: boolean;
  started: number;
  timer: NodeJS.Timeout;
}

interface Session {
  id: string;
  host: HostConn;
  conn: Conn;
  label: string;
  scopes: Set<Scope>;
  startedAt: number;
  expiresAt: number;
  lastActive: number;
  inflight: Map<string, Flight>;
  bucket: Bucket;
  requests: number;
  mutations: number;
  ended: boolean;
}

const idKey = (id: RpcId): string => `${typeof id === 'number' ? 'n' : 's'}:${id}`;
const sha16 = (text: string): string => createHash('sha256').update(text).digest('hex').slice(0, 16);

/** Application close codes (4000 to 4999 belong to the application). */
export const CLOSE = { revoked: 4001, expired: 4002, idle: 4003, hostLeft: 4004, shutdown: 4005, wrongCode: 4006 } as const;

export class RelayServer {
  readonly limits: RelayLimits;
  private readonly opts: RelayOptions;
  private readonly now: () => number;
  private readonly http: Server;
  private readonly wss: WebSocketServer;
  private readonly book: PairingBook;
  private readonly guard: AttemptGuard;
  private readonly origins: ReadonlySet<string>;
  private readonly hosts = new Map<string, HostConn>();
  private readonly sessions = new Map<string, Session>();
  private readonly conns = new Set<Conn>();
  private readonly perAddress = new Map<string, number>();
  /** TCP connections of every kind, from accept to close: what is counted before a connection has said anything. */
  private rawTotal = 0;
  private readonly rawPerAddress = new Map<string, number>();
  private readonly sampledAt = new Map<string, { at: number; skipped: number }>();
  private timers: NodeJS.Timeout[] = [];
  private closing = false;
  private readonly random: (bytes: Uint8Array) => Uint8Array;

  private constructor(opts: RelayOptions) {
    this.opts = opts;
    this.limits = { ...DEFAULT_LIMITS, ...opts.limits };
    this.now = opts.now ?? (() => Date.now());
    this.random = opts.random ?? ((b) => globalThis.crypto.getRandomValues(b));
    this.book = new PairingBook(this.now, opts.random);
    this.guard = new AttemptGuard(this.now, this.limits.wrongCodesPerMinute, this.limits.wrongCodesPerMinuteTotal);
    this.origins = new Set(opts.allowedOrigins ?? []);
    this.wss = new WebSocketServer({ noServer: true, maxPayload: this.limits.maxFrameBytes, perMessageDeflate: false, clientTracking: false });
    this.http = createServer({ connectionsCheckingInterval: 2000 }, (req, res) => {
      if (req.method === 'GET' && req.url === '/healthz') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end('{"ok":true}');
        return;
      }
      res.writeHead(426, { 'content-type': 'text/plain; charset=utf-8', upgrade: 'websocket' });
      res.end('retro32 relay: connect with a WebSocket to /host (a host) or /agent (an agent)\n');
    });
    // A request that is not complete after this long is dropped (the header timeout counts from its first byte; the socket timeout below covers a connection that sends nothing).
    this.http.headersTimeout = this.limits.preUpgradeSeconds * 1000;
    this.http.requestTimeout = this.limits.preUpgradeSeconds * 1000;
    this.http.on('connection', (socket) => this.rawConnection(socket));
    this.http.on('upgrade', (req, socket, head) => this.upgrade(req, socket, head));
    this.http.on('clientError', (_e, socket) => socket.destroy());
  }

  static async start(opts: RelayOptions = {}): Promise<RelayServer> {
    const relay = new RelayServer(opts);
    await new Promise<void>((resolve, reject) => {
      relay.http.once('error', reject);
      relay.http.listen({ host: opts.host ?? '127.0.0.1', port: opts.port ?? 0 }, () => {
        relay.http.off('error', reject);
        resolve();
      });
    });
    relay.http.on('error', (e) => relay.fault(e));
    const sweepSeconds = opts.sweepSeconds ?? 1;
    if (sweepSeconds > 0) relay.timers.push(setInterval(() => relay.sweep(), sweepSeconds * 1000).unref());
    relay.timers.push(setInterval(() => relay.ping(), relay.limits.pingSeconds * 1000).unref());
    return relay;
  }

  get port(): number {
    return (this.http.address() as AddressInfo).port;
  }

  /** `ws://127.0.0.1:PORT`, as a client dials it (add `/host` or `/agent`, which the clients do). */
  get url(): string {
    const a = this.http.address() as AddressInfo;
    return `ws://${a.family === 'IPv6' ? `[${a.address}]` : a.address}:${a.port}`;
  }

  stats(): { hosts: number; sessions: number; pairings: number; connections: number } {
    return { hosts: this.hosts.size, sessions: this.sessions.size, pairings: this.book.size, connections: this.conns.size };
  }

  private fault(e: unknown): void {
    try {
      this.opts.onError?.(e);
    } catch {
      // a failing handler must not take the relay down
    }
  }

  private audit(event: string, fields: { [key: string]: string | number | boolean | readonly string[] | undefined } = {}): void {
    try {
      this.opts.audit?.({ at: this.now(), event, ...fields });
    } catch {
      // a failing audit sink must not change what the relay does
    }
  }

  private id(prefix: string): string {
    return `${prefix}-${[...this.random(new Uint8Array(8))].map((b) => b.toString(16).padStart(2, '0')).join('')}`;
  }

  // ---- connections -------------------------------------------------------------------------------------------------

  /** One line in the audit log for a kind of event and a key, at most once in ten seconds; the lines left out are counted in the next one. */
  private sampled(event: string, key: string, fields: { [key: string]: string | number | boolean | readonly string[] | undefined } = {}): void {
    const k = `${event}|${key}`;
    const now = this.now();
    const seen = this.sampledAt.get(k);
    if (seen && now - seen.at < 10_000) {
      seen.skipped++;
      return;
    }
    this.audit(event, { ...fields, ...(seen && seen.skipped > 0 ? { suppressed: seen.skipped } : {}) });
    this.sampledAt.set(k, { at: now, skipped: 0 });
    if (this.sampledAt.size > 2048) this.sampledAt.delete(this.sampledAt.keys().next().value as string);
  }

  /**
   * Every TCP connection is counted from the moment it is accepted, not from the moment it becomes a WebSocket, and one that
   * does not send a complete request in time is dropped: a client that opens sockets and says nothing cannot use up the relay.
   */
  private rawConnection(socket: Duplex & { remoteAddress?: string; setTimeout?(ms: number, cb?: () => void): unknown }): void {
    const remote = socket.remoteAddress ?? 'unknown';
    const mine = this.rawPerAddress.get(remote) ?? 0;
    // room for the connections that are WebSockets already, plus a few that are still sending their request
    if (this.rawTotal >= this.limits.maxConnections + 64 || mine >= this.limits.connectionsPerAddress + 8) {
      this.sampled('connection.refused', remote, { reason: 'too many sockets', remote });
      socket.destroy();
      return;
    }
    this.rawTotal++;
    this.rawPerAddress.set(remote, mine + 1);
    socket.once('close', () => {
      this.rawTotal--;
      const n = (this.rawPerAddress.get(remote) ?? 1) - 1;
      if (n <= 0) this.rawPerAddress.delete(remote);
      else this.rawPerAddress.set(remote, n);
    });
    socket.setTimeout?.(this.limits.preUpgradeSeconds * 1000, () => socket.destroy());
  }

  private refuse(socket: Duplex, status: string): void {
    socket.write(`HTTP/1.1 ${status}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
    socket.destroy();
  }

  private upgrade(req: IncomingMessage, socket: Duplex, head: Buffer): void {
    socket.on('error', () => {});
    (socket as Duplex & { setTimeout?(ms: number): unknown }).setTimeout?.(0);
    let path = '';
    try {
      path = new URL(req.url ?? '/', 'http://relay').pathname;
    } catch {
      this.refuse(socket, '400 Bad Request');
      return;
    }
    const role = path === '/host' ? 'host' : path === '/agent' ? 'agent' : undefined;
    if (!role) {
      this.refuse(socket, '404 Not Found');
      return;
    }
    const remote = req.socket.remoteAddress ?? 'unknown';
    const origin = req.headers.origin;
    if (origin !== undefined && !this.origins.has(origin)) {
      this.sampled('connection.refused', `${remote}|origin`, { reason: 'origin', origin: printable(origin, 100), remote });
      this.refuse(socket, '403 Forbidden');
      return;
    }
    if (this.closing) {
      this.refuse(socket, '503 Service Unavailable');
      return;
    }
    if (this.conns.size >= this.limits.maxConnections || (this.perAddress.get(remote) ?? 0) >= this.limits.connectionsPerAddress) {
      this.sampled('connection.refused', `${remote}|connections`, { reason: 'too many connections', remote });
      this.refuse(socket, '503 Service Unavailable');
      return;
    }
    this.wss.handleUpgrade(req, socket, head, (ws) => this.accept(ws, role, remote));
  }

  private accept(ws: WebSocket, role: 'host' | 'agent', remote: string): void {
    const conn: Conn = { ws, role, remote, alive: true, bad: 0, helloTimer: undefined, frames: new Bucket(200, 400, this.now()), closed: false };
    this.conns.add(conn);
    this.perAddress.set(remote, (this.perAddress.get(remote) ?? 0) + 1);
    conn.helloTimer = setTimeout(() => {
      this.sendError(conn, 'HELLO_TIMEOUT', `say hello within ${this.limits.helloSeconds} seconds`);
      this.shut(conn, 1008, 'no hello');
    }, this.limits.helloSeconds * 1000).unref();
    ws.on('pong', () => {
      conn.alive = true;
    });
    ws.on('error', () => {
      // the close event follows
    });
    ws.on('close', () => this.onClose(conn));
    ws.on('message', (data, isBinary) => {
      try {
        this.onMessage(conn, data, isBinary);
      } catch (e) {
        this.fault(e);
        this.shut(conn, 1011, 'internal error');
      }
    });
  }

  private send(conn: Conn, frame: ToHostFrame | ToAgentFrame): void {
    this.sendText(conn, frameText(frame));
  }

  private sendText(conn: Conn, text: string): void {
    const ws = conn.ws;
    if (ws.readyState !== ws.OPEN) return;
    if (ws.bufferedAmount > this.limits.maxFrameBytes * 8) {
      this.shut(conn, 1013, 'too slow to read');
      return;
    }
    ws.send(text);
  }

  private sendError(conn: Conn, code: string, message: string): void {
    this.send(conn, { t: 'error', code, message } as ToHostFrame | ToAgentFrame);
  }

  private shut(conn: Conn, code: number, reason: string): void {
    if (conn.helloTimer) clearTimeout(conn.helloTimer);
    const ws = conn.ws;
    if (ws.readyState === ws.OPEN || ws.readyState === ws.CONNECTING) ws.close(code, reason.slice(0, 100));
    const t = setTimeout(() => ws.terminate(), 2000);
    t.unref();
    ws.once('close', () => clearTimeout(t));
  }

  private onClose(conn: Conn): void {
    if (conn.closed) return;
    conn.closed = true;
    if (conn.helloTimer) clearTimeout(conn.helloTimer);
    this.conns.delete(conn);
    const n = (this.perAddress.get(conn.remote) ?? 1) - 1;
    if (n <= 0) this.perAddress.delete(conn.remote);
    else this.perAddress.set(conn.remote, n);
    if (conn.session) this.endSession(conn.session, 'the agent disconnected', 1000);
    const host = conn.host;
    if (host) {
      this.hosts.delete(host.id);
      this.book.revokeHost(host.id);
      for (const id of [...host.sessions]) {
        const s = this.sessions.get(id);
        if (s) this.endSession(s, 'the host disconnected', CLOSE.hostLeft);
      }
      this.audit('host.disconnected', { host: host.id });
    }
  }

  private ping(): void {
    for (const conn of this.conns) {
      if (!conn.alive) {
        conn.ws.terminate();
        continue;
      }
      conn.alive = false;
      try {
        conn.ws.ping();
      } catch {
        conn.ws.terminate();
      }
    }
  }

  // ---- frames ------------------------------------------------------------------------------------------------------

  private onMessage(conn: Conn, data: RawData, isBinary: boolean): void {
    if (isBinary) {
      this.shut(conn, 1003, 'text frames only');
      return;
    }
    const text = Buffer.isBuffer(data)
      ? data.toString('utf8')
      : Array.isArray(data)
        ? Buffer.concat(data).toString('utf8')
        : Buffer.from(data).toString('utf8');
    if (conn.frames.take(this.now()) > 0) {
      this.shut(conn, 1008, 'too many frames');
      return;
    }
    if (conn.role === 'host') {
      const parsed = parseFrame('host', text);
      if (!parsed.ok) {
        this.malformed(conn, parsed.reason);
        return;
      }
      this.onHostFrame(conn, parsed.frame);
      return;
    }
    const parsed = parseFrame('agent', text);
    if (!parsed.ok) {
      this.malformed(conn, parsed.reason);
      return;
    }
    this.onAgentFrame(conn, parsed.frame, text.length);
    return;
  }

  private malformed(conn: Conn, reason: string): void {
    this.sendError(conn, 'BAD_FRAME', reason);
    if (++conn.bad >= 5 || !(conn.host || conn.session)) this.shut(conn, 1008, 'bad frames');
  }

  // ---- hosts -------------------------------------------------------------------------------------------------------

  private onHostFrame(conn: Conn, f: HostFrame): void {
    if (!conn.host) {
      if (f.t !== 'hello') {
        this.malformed(conn, 'say hello first');
        return;
      }
      this.hostHello(conn, f);
      return;
    }
    const host = conn.host;
    switch (f.t) {
      case 'hello':
        this.malformed(conn, 'already said hello');
        return;
      case 'pair': {
        const minutes = Math.max(1, Math.min(f.sessionMinutes ?? this.limits.sessionMinutes, this.limits.sessionMinutes));
        const scopes = [...withRead(f.scopes)];
        const { code, pairing } = this.book.issue(host.id, scopes, minutes, this.limits.pairingSeconds);
        this.audit('pair.issued', { host: host.id, scopes, sessionMinutes: minutes, expiresAt: pairing.expiresAt });
        this.send(conn, { t: 'code', ref: f.ref, code: formatCode(code), expiresAt: pairing.expiresAt, scopes, sessionMinutes: minutes });
        return;
      }
      case 'response':
        this.hostResponse(host, f.session, f.rpc);
        return;
      case 'revoke': {
        const s = this.sessions.get(f.session);
        if (!s || s.host !== host) {
          this.send(conn, { t: 'error', code: 'UNKNOWN_SESSION', message: 'this host has no such session' });
          return;
        }
        this.endSession(s, printable(f.reason ?? 'revoked by the host', 200), CLOSE.revoked);
        return;
      }
    }
  }

  private hostHello(conn: Conn, f: Extract<HostFrame, { t: 'hello' }>): void {
    if (conn.helloTimer) clearTimeout(conn.helloTimer);
    if (f.protocol !== PROTOCOL) {
      this.sendError(conn, 'PROTOCOL', `this relay speaks ${PROTOCOL}`);
      this.shut(conn, 1002, 'protocol');
      return;
    }
    if (this.hosts.size >= this.limits.maxHosts) {
      this.sendError(conn, 'LIMIT_EXCEEDED', 'the relay has as many hosts as it allows');
      this.shut(conn, 1013, 'full');
      return;
    }
    let mine = 0;
    for (const h of this.hosts.values()) if (h.conn.remote === conn.remote) mine++;
    if (mine >= this.limits.hostsPerAddress) {
      this.sampled('connection.refused', `${conn.remote}|hosts`, { reason: 'too many hosts from one address', remote: conn.remote });
      this.sendError(conn, 'LIMIT_EXCEEDED', `this address already has ${this.limits.hostsPerAddress} hosts on the relay`);
      this.shut(conn, 1013, 'full');
      return;
    }
    const host: HostConn = { id: this.id('h'), label: printable(f.label ?? 'host'), conn, sessions: new Set() };
    conn.host = host;
    this.hosts.set(host.id, host);
    this.audit('host.connected', { host: host.id, label: host.label, remote: conn.remote });
    this.send(conn, { t: 'welcome', protocol: PROTOCOL, hostId: host.id, limits: this.publicLimits() });
  }

  private publicLimits(): Limits {
    const l = this.limits;
    return {
      maxFrameBytes: l.maxFrameBytes,
      requestsPerSecond: l.requestsPerSecond,
      burst: l.burst,
      maxInFlight: l.maxInFlight,
      requestTimeoutSeconds: l.requestTimeoutSeconds,
      pairingSeconds: l.pairingSeconds,
    };
  }

  private hostResponse(host: HostConn, sessionId: string, rpc: RpcResponse): void {
    const s = this.sessions.get(sessionId);
    if (!s || s.host !== host || rpc.id === null) return;
    const key = idKey(rpc.id);
    const flight = s.inflight.get(key);
    if (!flight) return; // late (it timed out) or never asked
    clearTimeout(flight.timer);
    s.inflight.delete(key);
    s.lastActive = this.now();
    const error = 'error' in rpc ? rpc.error : undefined;
    const code = error?.data && isObject(error.data) && typeof error.data.code === 'string' ? error.data.code : undefined;
    this.audit('result', {
      session: s.id,
      method: flight.method,
      mutates: flight.mutates,
      ok: error === undefined,
      ...(code ? { code } : {}),
      ms: Math.round(performance.now() - flight.started),
    });
    this.send(s.conn, { t: 'response', rpc });
  }

  // ---- agents ------------------------------------------------------------------------------------------------------

  private onAgentFrame(conn: Conn, f: AgentFrame, size: number): void {
    if (!conn.session) {
      if (f.t !== 'hello') {
        this.malformed(conn, 'say hello first');
        return;
      }
      this.agentHello(conn, f);
      return;
    }
    const s = conn.session;
    switch (f.t) {
      case 'hello':
        this.malformed(conn, 'already said hello');
        return;
      case 'bye':
        this.endSession(s, 'the agent left', 1000);
        return;
      case 'request':
        this.agentRequest(s, f.rpc, size);
        return;
    }
  }

  private agentHello(conn: Conn, f: Extract<AgentFrame, { t: 'hello' }>): void {
    if (conn.helloTimer) clearTimeout(conn.helloTimer);
    const wait = this.guard.blockedFor(conn.remote);
    if (wait > 0) {
      this.sampled('pair.blocked', conn.remote, { remote: conn.remote, waitMs: wait });
      this.sendError(conn, 'LIMIT_EXCEEDED', `too many wrong pairing codes from this address: try again in ${Math.ceil(wait / 1000)} seconds`);
      this.shut(conn, 1008, 'blocked');
      return;
    }
    if (f.protocol !== PROTOCOL) {
      this.sendError(conn, 'PROTOCOL', `this relay speaks ${PROTOCOL}`);
      this.shut(conn, 1002, 'protocol');
      return;
    }
    const code = normalizeCode(f.code);
    // a host that is full does not use the code up: the person can end a session and the same code works
    const waiting = code === undefined ? undefined : this.book.peek(code);
    const full = waiting ? this.hosts.get(waiting.hostId) : undefined;
    if (full && full.sessions.size >= this.limits.sessionsPerHost) {
      this.audit('pair.refused', { host: full.id, reason: 'too many sessions' });
      this.sendError(conn, 'LIMIT_EXCEEDED', `the host already has ${this.limits.sessionsPerHost} sessions: end one first, and use the same code again`);
      this.shut(conn, 1013, 'full');
      return;
    }
    const pairing = code === undefined ? undefined : this.book.redeem(code);
    const host = pairing ? this.hosts.get(pairing.hostId) : undefined;
    if (!pairing || !host) {
      this.guard.failed(conn.remote);
      this.audit('pair.failed', { remote: conn.remote, reason: pairing ? 'host gone' : 'unknown, used or expired code' });
      this.sendError(
        conn,
        'PAIRING_FAILED',
        'the pairing code is not valid: it may be wrong, already used or expired. Ask the person at the host for a new one.',
      );
      this.shut(conn, CLOSE.wrongCode, 'pairing failed');
      return;
    }
    const now = this.now();
    const s: Session = {
      id: this.id('s'),
      host,
      conn,
      label: printable(f.label ?? 'agent'),
      scopes: new Set(pairing.scopes),
      startedAt: now,
      expiresAt: now + pairing.sessionMinutes * 60_000,
      lastActive: now,
      inflight: new Map(),
      bucket: new Bucket(this.limits.requestsPerSecond, this.limits.burst, now),
      requests: 0,
      mutations: 0,
      ended: false,
    };
    conn.session = s;
    this.sessions.set(s.id, s);
    host.sessions.add(s.id);
    this.audit('session.opened', { session: s.id, host: host.id, label: s.label, scopes: [...s.scopes], expiresAt: s.expiresAt, remote: conn.remote });
    const scopes = [...s.scopes];
    this.send(conn, {
      t: 'paired',
      protocol: PROTOCOL,
      session: s.id,
      scopes,
      expiresAt: s.expiresAt,
      idleSeconds: this.limits.idleMinutes * 60,
      host: { label: host.label },
      limits: this.publicLimits(),
    });
    this.send(host.conn, { t: 'session', session: s.id, label: s.label, scopes, expiresAt: s.expiresAt });
  }

  private agentRequest(s: Session, rpc: Extract<AgentFrame, { t: 'request' }>['rpc'], size: number): void {
    const now = this.now();
    const reply = (code: Parameters<typeof rpcError>[1], message: string, data?: Parameters<typeof rpcError>[3]): void =>
      this.send(s.conn, { t: 'response', rpc: rpcError(rpc.id, code, message, data) });
    if (now >= s.expiresAt) {
      this.endSession(s, 'the session expired', CLOSE.expired);
      return;
    }
    const key = idKey(rpc.id);
    const verdict = checkCall(s.scopes, rpc.method, rpc.params);
    const bytes = size;
    // Parameters nested thousands of levels deep fit in a frame but cannot be written out again without overflowing the stack: refuse them here.
    let paramsHash: string;
    let wire: string;
    try {
      paramsHash = sha16(JSON.stringify(rpc.params ?? {}));
      wire = frameText({ t: 'request', session: s.id, rpc });
    } catch {
      this.audit('denied', { session: s.id, method: printable(rpc.method), code: 'INVALID_PARAMS', bytes });
      reply('INVALID_PARAMS', 'the parameters are nested too deeply to be passed on');
      return;
    }
    if (!verdict.ok) {
      this.audit('denied', { session: s.id, method: printable(rpc.method), code: verdict.code, bytes, paramsHash });
      reply(verdict.code, verdict.message, verdict.data);
      return;
    }
    if (s.inflight.has(key)) {
      reply('INVALID_REQUEST', `the id ${String(rpc.id)} is still waiting for its answer: use a new id for each request`);
      return;
    }
    if (s.inflight.size >= this.limits.maxInFlight) {
      this.audit('limited', { session: s.id, method: rpc.method, reason: 'in flight' });
      reply('LIMIT_EXCEEDED', `${this.limits.maxInFlight} requests of this session are waiting for answers: wait for one before sending the next`, {
        maxInFlight: this.limits.maxInFlight,
      });
      return;
    }
    const wait = s.bucket.take(now);
    if (wait > 0) {
      this.audit('limited', { session: s.id, method: rpc.method, reason: 'rate' });
      reply('LIMIT_EXCEEDED', `too many requests from this session: wait ${wait} ms and try again`, { retryAfterMs: wait });
      return;
    }
    s.requests++;
    if (verdict.info.mutates) s.mutations++;
    s.lastActive = now;
    const timer = setTimeout(() => {
      const flight = s.inflight.get(key);
      if (!flight) return;
      s.inflight.delete(key);
      this.audit('result', {
        session: s.id,
        method: flight.method,
        mutates: flight.mutates,
        ok: false,
        code: 'HOST_UNAVAILABLE',
        ms: Math.round(performance.now() - flight.started),
      });
      this.send(s.conn, {
        t: 'response',
        rpc: rpcError(
          rpc.id,
          'HOST_UNAVAILABLE',
          `the host did not answer within ${this.limits.requestTimeoutSeconds} seconds; the command may or may not have run: read the project to see`,
          {
            reason: 'timeout',
          },
        ),
      });
    }, this.limits.requestTimeoutSeconds * 1000);
    timer.unref();
    s.inflight.set(key, { id: rpc.id, method: rpc.method, mutates: verdict.info.mutates, started: performance.now(), timer });
    this.audit('call', {
      session: s.id,
      host: s.host.id,
      method: rpc.method,
      scope: verdict.info.scope,
      mutates: verdict.info.mutates,
      bytes,
      paramsHash,
    });
    this.sendText(s.host.conn, wire);
  }

  // ---- sessions ----------------------------------------------------------------------------------------------------

  private endSession(s: Session, reason: string, closeCode: number): void {
    if (s.ended) return;
    s.ended = true;
    this.sessions.delete(s.id);
    s.host.sessions.delete(s.id);
    s.conn.session = undefined;
    for (const f of s.inflight.values()) clearTimeout(f.timer);
    s.inflight.clear();
    this.audit('session.ended', {
      session: s.id,
      host: s.host.id,
      reason,
      requests: s.requests,
      mutations: s.mutations,
      seconds: Math.round((this.now() - s.startedAt) / 1000),
    });
    this.send(s.conn, { t: 'ended', reason });
    this.shut(s.conn, closeCode, reason);
    this.send(s.host.conn, { t: 'ended', session: s.id, reason });
  }

  /** Ends the sessions that have run out of time and drops codes that expired. The relay does this every second; tests call it after moving their clock. */
  sweep(): void {
    const now = this.now();
    this.book.sweep();
    for (const s of [...this.sessions.values()]) {
      if (now >= s.expiresAt)
        this.endSession(s, `the session expired (a session lasts at most ${Math.round((s.expiresAt - s.startedAt) / 60_000)} minutes)`, CLOSE.expired);
      else if (s.inflight.size === 0 && now - s.lastActive >= this.limits.idleMinutes * 60_000)
        this.endSession(s, `the session was idle for ${this.limits.idleMinutes} minutes`, CLOSE.idle);
    }
  }

  async close(): Promise<void> {
    if (this.closing) return;
    this.closing = true;
    for (const t of this.timers) clearInterval(t);
    this.timers = [];
    for (const s of [...this.sessions.values()]) this.endSession(s, 'the relay is shutting down', CLOSE.shutdown);
    for (const conn of [...this.conns]) this.shut(conn, CLOSE.shutdown, 'the relay is shutting down');
    await new Promise<void>((resolve) => {
      const done = (): void => resolve();
      this.http.close(done);
      this.http.closeAllConnections();
      setTimeout(done, 3000).unref();
    });
    this.wss.close();
  }
}
