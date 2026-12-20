/**
 * The agent side of the relay protocol: connect out to the relay with a pairing
 * code, get a session, send JSON-RPC requests and read the answers. It never
 * throws for a failed call: every outcome, including a lost session, comes back
 * as a JSON-RPC response, so a caller handles one shape.
 */
import { RelayError } from './host-client.ts';
import { type AgentFrame, type JsonObject, type Limits, PROTOCOL, parseFrame, type RpcId, type RpcResponse, rpcError } from './protocol.ts';
import type { Scope } from './scopes.ts';
import { endpoint, open, textOf, utf8Length, type WebSocketClass } from './socket.ts';

export interface AgentSession {
  id: string;
  scopes: Scope[];
  expiresAt: number;
  idleSeconds: number;
  host: { label: string };
  limits: Limits;
}

export interface AgentOptions {
  /** The relay, for example `ws://127.0.0.1:7600` (without `/agent`). */
  url: string;
  /** The pairing code a person read at the host. */
  code: string;
  label?: string;
  WebSocket?: WebSocketClass;
  /** Milliseconds to wait for the relay while connecting. Default 10000. */
  timeoutMs?: number;
}

export interface AgentConnection {
  readonly session: AgentSession;
  /** Sends one request and waits for its response. */
  call(method: string, params?: JsonObject): Promise<RpcResponse>;
  /** Resolves, with the reason, when the session is over. */
  readonly ended: Promise<string>;
  readonly isOpen: boolean;
  close(): void;
}

export async function connectAgent(o: AgentOptions): Promise<AgentConnection> {
  const WS = o.WebSocket ?? WebSocket;
  const timeoutMs = o.timeoutMs ?? 10_000;
  const ws = await open(WS, endpoint(o.url, 'agent'), timeoutMs);
  const pending = new Map<string, { id: RpcId; resolve(r: RpcResponse): void; timer: ReturnType<typeof setTimeout> }>();
  let session: AgentSession | undefined;
  let endReason = 'the connection to the relay closed';
  let isOpen = true;
  let resolveEnded: (reason: string) => void = () => {};
  const ended = new Promise<string>((resolve) => {
    resolveEnded = resolve;
  });
  let paired: { resolve(s: AgentSession): void; reject(e: Error): void } | undefined;
  let counter = 0;
  const key = (id: RpcId | null): string => `${typeof id}:${String(id)}`;

  ws.addEventListener('message', (event) => {
    const text = textOf(event);
    const parsed = text === undefined ? undefined : parseFrame('toAgent', text);
    if (!parsed?.ok) return;
    const f = parsed.frame;
    switch (f.t) {
      case 'paired':
        session = { id: f.session, scopes: f.scopes, expiresAt: f.expiresAt, idleSeconds: f.idleSeconds, host: f.host as { label: string }, limits: f.limits };
        paired?.resolve(session);
        return;
      case 'response': {
        const p = pending.get(key(f.rpc.id));
        if (!p) return;
        clearTimeout(p.timer);
        pending.delete(key(f.rpc.id));
        p.resolve(f.rpc);
        return;
      }
      case 'ended':
        endReason = f.reason;
        return;
      case 'error':
        if (paired) paired.reject(new RelayError(f.code, f.message));
        else endReason = f.message;
        return;
    }
  });

  ws.addEventListener('close', (event) => {
    isOpen = false;
    const reason = endReason === 'the connection to the relay closed' && event.reason ? event.reason : endReason;
    paired?.reject(new RelayError('CLOSED', reason));
    for (const p of pending.values()) {
      clearTimeout(p.timer);
      p.resolve(
        rpcError(p.id, 'HOST_UNAVAILABLE', `the session has ended: ${reason}. Ask the person at the host for a new pairing code.`, { reason: 'ended' }),
      );
    }
    pending.clear();
    resolveEnded(reason);
  });

  const s = await new Promise<AgentSession>((resolve, reject) => {
    const timer = setTimeout(() => reject(new RelayError('TIMEOUT', 'the relay did not answer within the time allowed')), timeoutMs);
    paired = {
      resolve: (x) => {
        clearTimeout(timer);
        resolve(x);
      },
      reject: (e) => {
        clearTimeout(timer);
        reject(e);
      },
    };
    const hello: AgentFrame = { t: 'hello', protocol: PROTOCOL, code: o.code, ...(o.label ? { label: o.label } : {}) };
    ws.send(JSON.stringify(hello));
  }).catch((e: unknown) => {
    try {
      ws.close();
    } catch {
      // closed already
    }
    throw e;
  });
  paired = undefined;

  return {
    session: s,
    get isOpen(): boolean {
      return isOpen;
    },
    ended,
    call: (method, params) =>
      new Promise<RpcResponse>((resolve) => {
        const id = `a${++counter}`;
        if (!isOpen) {
          resolve(
            rpcError(id, 'HOST_UNAVAILABLE', `the session has ended: ${endReason}. Ask the person at the host for a new pairing code.`, { reason: 'ended' }),
          );
          return;
        }
        const text = JSON.stringify({ t: 'request', rpc: { jsonrpc: '2.0', id, method, params: params ?? {} } });
        if (text.length * 3 > s.limits.maxFrameBytes && utf8Length(text) > s.limits.maxFrameBytes) {
          resolve(
            rpcError(id, 'LIMIT_EXCEEDED', `the request is larger than the relay passes on (${s.limits.maxFrameBytes} bytes): send less in one call`, {
              maxFrameBytes: s.limits.maxFrameBytes,
            }),
          );
          return;
        }
        const timer = setTimeout(
          () => {
            pending.delete(key(id));
            resolve(rpcError(id, 'HOST_UNAVAILABLE', 'no answer came from the relay in time', { reason: 'timeout' }));
          },
          (s.limits.requestTimeoutSeconds + 30) * 1000,
        );
        pending.set(key(id), { id, resolve, timer });
        ws.send(text);
      }),
    close: () => {
      try {
        if (ws.readyState === 1) ws.send(JSON.stringify({ t: 'bye' }));
        ws.close(1000, 'agent closed');
      } catch {
        // closed already
      }
    },
  };
}
