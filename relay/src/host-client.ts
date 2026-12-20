/**
 * The host side of the relay protocol: the editor, or `retro32 host`, connects
 * out to the relay, asks it for pairing codes, and answers the requests of the
 * sessions that those codes open. It does not know what the requests mean: the
 * `handle` function it is given does (it hands them to the command dispatcher).
 * It uses only the standard WebSocket API, so the editor can run it in a page.
 */
import { type HostFrame, type Limits, PROTOCOL, parseFrame, type RpcRequest, type RpcResponse, rpcError } from './protocol.ts';
import type { Scope } from './scopes.ts';
import { endpoint, open, textOf, utf8Length, type WebSocketClass } from './socket.ts';

export interface HostSession {
  id: string;
  label: string;
  scopes: Scope[];
  expiresAt: number;
}

export interface PairingCode {
  /** `ABCD-EFGH`: what the person gives to the agent. */
  code: string;
  expiresAt: number;
  scopes: Scope[];
  sessionMinutes: number;
}

export interface HostClientOptions {
  /** The relay, for example `ws://127.0.0.1:7600` (without `/host`). */
  url: string;
  label?: string;
  /** Answers one request of a session with a JSON-RPC response. */
  handle(session: HostSession, request: RpcRequest): Promise<RpcResponse>;
  onSession?(session: HostSession): void;
  onEnded?(sessionId: string, reason: string): void;
  WebSocket?: WebSocketClass;
  /** Milliseconds to wait for the relay. Default 10000. */
  timeoutMs?: number;
}

export interface HostConnection {
  readonly hostId: string;
  readonly limits: Limits;
  /** Asks the relay for a pairing code. The code the host had before stops working. */
  pair(options: { scopes: Scope[]; sessionMinutes?: number }): Promise<PairingCode>;
  /** Ends a session now. */
  revoke(sessionId: string, reason?: string): void;
  sessions(): HostSession[];
  close(): void;
  /** Resolves, with the reason, when the connection to the relay is gone. */
  readonly closed: Promise<string>;
}

export class RelayError extends Error {
  override name = 'RelayError';
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

export async function connectHost(o: HostClientOptions): Promise<HostConnection> {
  const WS = o.WebSocket ?? WebSocket;
  const timeoutMs = o.timeoutMs ?? 10_000;
  const ws = await open(WS, endpoint(o.url, 'host'), timeoutMs);
  const sessions = new Map<string, HostSession>();
  const waiting = new Map<string, { resolve(c: PairingCode): void; reject(e: Error): void; timer: ReturnType<typeof setTimeout> }>();
  let limits: Limits | undefined;
  let counter = 0;
  let closeReason = 'the connection to the relay closed';
  let resolveClosed: (reason: string) => void = () => {};
  const closed = new Promise<string>((resolve) => {
    resolveClosed = resolve;
  });
  let welcome: { resolve(h: { hostId: string }): void; reject(e: Error): void } | undefined;

  const send = (frame: HostFrame): void => {
    if (ws.readyState === 1) ws.send(JSON.stringify(frame));
  };

  const answer = async (session: HostSession, rpc: RpcRequest): Promise<void> => {
    let response: RpcResponse;
    try {
      response = { ...(await o.handle(session, rpc)), id: rpc.id } as RpcResponse;
    } catch (e) {
      response = rpcError(rpc.id, 'HOST_UNAVAILABLE', `the host could not answer: ${e instanceof Error ? e.message : String(e)}`);
    }
    const text = JSON.stringify({ t: 'response', session: session.id, rpc: response });
    const max = limits?.maxFrameBytes ?? 4 * 1024 * 1024;
    if (text.length * 3 > max && utf8Length(text) > max) {
      response = rpcError(rpc.id, 'LIMIT_EXCEEDED', `the answer is larger than the relay passes on (${max} bytes): ask for less`);
    }
    send({ t: 'response', session: session.id, rpc: response });
  };

  ws.addEventListener('message', (event) => {
    const text = textOf(event);
    const parsed = text === undefined ? undefined : parseFrame('toHost', text);
    if (!parsed?.ok) return; // the relay is trusted to send frames; one that is not valid is ignored
    const f = parsed.frame;
    switch (f.t) {
      case 'welcome':
        limits = f.limits;
        welcome?.resolve({ hostId: f.hostId });
        return;
      case 'code': {
        const w = waiting.get(f.ref);
        if (!w) return;
        clearTimeout(w.timer);
        waiting.delete(f.ref);
        w.resolve({ code: f.code, expiresAt: f.expiresAt, scopes: f.scopes, sessionMinutes: f.sessionMinutes });
        return;
      }
      case 'session': {
        const s: HostSession = { id: f.session, label: f.label, scopes: f.scopes, expiresAt: f.expiresAt };
        sessions.set(s.id, s);
        o.onSession?.(s);
        return;
      }
      case 'request': {
        const s = sessions.get(f.session);
        if (s) void answer(s, f.rpc);
        return;
      }
      case 'ended':
        if (sessions.delete(f.session)) o.onEnded?.(f.session, f.reason);
        return;
      case 'error': {
        const w = f.ref === undefined ? undefined : waiting.get(f.ref);
        if (w && f.ref !== undefined) {
          clearTimeout(w.timer);
          waiting.delete(f.ref);
          w.reject(new RelayError(f.code, f.message));
        } else if (welcome) welcome.reject(new RelayError(f.code, f.message));
        else closeReason = f.message;
        return;
      }
    }
  });

  ws.addEventListener('close', (event) => {
    const reason = event.reason ? `${closeReason} (${event.reason})` : closeReason;
    for (const w of waiting.values()) {
      clearTimeout(w.timer);
      w.reject(new RelayError('CLOSED', reason));
    }
    waiting.clear();
    welcome?.reject(new RelayError('CLOSED', reason));
    for (const id of [...sessions.keys()]) {
      sessions.delete(id);
      o.onEnded?.(id, 'the connection to the relay closed');
    }
    resolveClosed(reason);
  });

  const hello = await new Promise<{ hostId: string }>((resolve, reject) => {
    const timer = setTimeout(() => reject(new RelayError('TIMEOUT', 'the relay did not answer the hello')), timeoutMs);
    welcome = {
      resolve: (h) => {
        clearTimeout(timer);
        resolve(h);
      },
      reject: (e) => {
        clearTimeout(timer);
        reject(e);
      },
    };
    send({ t: 'hello', protocol: PROTOCOL, ...(o.label ? { label: o.label } : {}) });
  }).catch((e: unknown) => {
    try {
      ws.close();
    } catch {
      // closed already
    }
    throw e;
  });
  welcome = undefined;

  return {
    hostId: hello.hostId,
    get limits(): Limits {
      return limits as Limits;
    },
    pair: (options) =>
      new Promise<PairingCode>((resolve, reject) => {
        const ref = `p${++counter}`;
        const timer = setTimeout(() => {
          waiting.delete(ref);
          reject(new RelayError('TIMEOUT', 'the relay did not answer the pairing request'));
        }, timeoutMs);
        waiting.set(ref, { resolve, reject, timer });
        send({ t: 'pair', ref, scopes: options.scopes, ...(options.sessionMinutes !== undefined ? { sessionMinutes: options.sessionMinutes } : {}) });
      }),
    revoke: (sessionId, reason) => send({ t: 'revoke', session: sessionId, ...(reason ? { reason } : {}) }),
    sessions: () => [...sessions.values()],
    close: () => {
      try {
        ws.close(1000, 'host closed');
      } catch {
        // closed already
      }
    },
    closed,
  };
}
