/** Small helpers over the standard WebSocket API, so the clients run in Node and in a browser alike. */

export type WebSocketClass = typeof WebSocket;

/** The address of an endpoint of the relay: `ws://127.0.0.1:5000` and `host` give `ws://127.0.0.1:5000/host`. */
export function endpoint(url: string, role: 'host' | 'agent'): string {
  const u = new URL(url);
  if (u.protocol !== 'ws:' && u.protocol !== 'wss:') throw new Error(`the relay address must start with ws:// or wss://, not ${u.protocol}//`);
  u.pathname = `${u.pathname.replace(/\/+$/, '')}/${role}`;
  u.search = '';
  u.hash = '';
  return u.toString();
}

/** True for addresses that never leave this machine. */
export function isLoopback(url: string): boolean {
  const h = new URL(url).hostname.replace(/^\[|\]$/g, '');
  return h === 'localhost' || h === '::1' || /^127\.\d+\.\d+\.\d+$/.test(h);
}

export function open(WS: WebSocketClass, url: string, timeoutMs: number): Promise<WebSocket> {
  return new Promise((resolve, reject) => {
    let ws: WebSocket;
    try {
      ws = new WS(url);
    } catch (e) {
      reject(e instanceof Error ? e : new Error(String(e)));
      return;
    }
    const timer = setTimeout(() => {
      reject(new Error(`could not connect to ${url} within ${Math.round(timeoutMs / 1000)} seconds`));
      try {
        ws.close();
      } catch {
        // already closed
      }
    }, timeoutMs);
    ws.addEventListener(
      'open',
      () => {
        clearTimeout(timer);
        resolve(ws);
      },
      { once: true },
    );
    ws.addEventListener(
      'error',
      () => {
        clearTimeout(timer);
        reject(new Error(`could not connect to ${url}: is the relay running there?`));
      },
      { once: true },
    );
  });
}

/** The text of a message, or undefined for anything that is not a text frame. */
export function textOf(event: MessageEvent): string | undefined {
  return typeof event.data === 'string' ? event.data : undefined;
}

export function utf8Length(text: string): number {
  return new TextEncoder().encode(text).length;
}
