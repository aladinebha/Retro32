/** A `HostLink` that reaches the host through a relay: pairs with a code and keeps the session. */
import { type AgentConnection, connectAgent } from '../agent-client.ts';
import { type JsonObject, type RpcResponse, rpcError } from '../protocol.ts';
import type { WebSocketClass } from '../socket.ts';
import type { HostLink, LinkInfo } from './server.ts';

export interface RelayLinkOptions {
  url: string;
  label?: string;
  WebSocket?: WebSocketClass;
  log?(text: string): void;
}

export class RelayLink implements HostLink {
  private conn: AgentConnection | undefined;
  private lastEnd = 'no pairing code has been given yet';
  private readonly listeners = new Set<() => void>();
  private readonly o: RelayLinkOptions;

  constructor(options: RelayLinkOptions) {
    this.o = options;
  }

  info(): LinkInfo | undefined {
    const c = this.conn;
    if (!c?.isOpen) return undefined;
    return { scopes: c.session.scopes, host: c.session.host.label, expiresAt: c.session.expiresAt };
  }

  private changed(): void {
    for (const l of [...this.listeners]) l();
  }

  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Pairs with the code. Throws with the relay's explanation if it does not work, and then the session that was there stays. */
  pair = async (code: string): Promise<LinkInfo> => {
    const conn = await connectAgent({
      url: this.o.url,
      code,
      ...(this.o.label ? { label: this.o.label } : {}),
      ...(this.o.WebSocket ? { WebSocket: this.o.WebSocket } : {}),
    });
    const old = this.conn;
    this.conn = conn;
    old?.close();
    void conn.ended.then((reason) => {
      if (this.conn !== conn) return;
      this.lastEnd = reason;
      this.o.log?.(`the session ended: ${reason}`);
      this.changed();
    });
    this.changed();
    return this.info() as LinkInfo;
  };

  async call(method: string, params: JsonObject): Promise<RpcResponse> {
    const c = this.conn;
    if (!c?.isOpen) {
      return rpcError(
        'link',
        'HOST_UNAVAILABLE',
        `there is no session with a host (${this.lastEnd}). Ask the person at the host for a pairing code and call relay.pair.`,
        {
          reason: 'unpaired',
        },
      );
    }
    return c.call(method, params);
  }

  close(): void {
    this.conn?.close();
    this.conn = undefined;
  }
}
