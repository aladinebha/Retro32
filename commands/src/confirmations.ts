/**
 * Approvals by a person. A call that cannot be undone, or that overwrites data
 * on disk or throws away unsaved work, does not run on the caller's say-so: the
 * first call creates a request and fails with CONFIRMATION_REQUIRED and an id;
 * a person approves that id where the host runs (a terminal prompt, later the
 * editor) through `approve`, which no command reaches; the caller then repeats
 * the call with the id. An approval is for exactly one call (the same method,
 * the same parameters, the same session), is used up by it, and expires.
 */
export interface Pending {
  id: string;
  method: string;
  /** What will happen, in a sentence the person can judge. */
  summary: string;
  session: string;
  expiresAt: number;
  state: 'pending' | 'approved' | 'denied' | 'used';
}

export type ConsumeResult = 'ok' | 'unknown' | 'expired' | 'denied' | 'not approved yet' | 'used' | 'for a different call';

export interface ConfirmationOptions {
  now(): number;
  /** Seconds a request stays open. Default 60. */
  ttlSeconds?: number;
  /** Called when a request is created: the host shows it to the person. */
  onRequest?(p: Readonly<Pending>): void;
  /** Requests kept at once. Default 16. */
  max?: number;
}

function newId(): string {
  const bytes = new Uint8Array(6);
  globalThis.crypto.getRandomValues(bytes);
  return `c-${[...bytes].map((b) => b.toString(16).padStart(2, '0')).join('')}`;
}

export class Confirmations {
  private readonly items = new Map<string, Pending & { key: string }>();
  private readonly opts: ConfirmationOptions;

  constructor(opts: ConfirmationOptions) {
    this.opts = opts;
  }

  get ttlSeconds(): number {
    return this.opts.ttlSeconds ?? 60;
  }

  private sweep(): void {
    const now = this.opts.now();
    for (const [id, p] of this.items) if (p.expiresAt < now - 600_000) this.items.delete(id);
  }

  /** An open request for the same call, if there is one (a caller that asks again gets the same id, not a second prompt). */
  find(method: string, key: string, session: string): Pending | undefined {
    const now = this.opts.now();
    for (const p of this.items.values()) {
      if (p.method === method && p.key === key && p.session === session && p.state !== 'used' && p.expiresAt >= now) return p;
    }
    return undefined;
  }

  request(method: string, key: string, summary: string, session: string): Pending {
    this.sweep();
    const open = this.find(method, key, session);
    if (open) return open;
    if (this.items.size >= (this.opts.max ?? 16)) {
      const oldest = this.items.keys().next().value as string | undefined;
      if (oldest) this.items.delete(oldest);
    }
    const p = {
      id: newId(),
      method,
      summary: summary.slice(0, 500),
      session,
      expiresAt: this.opts.now() + this.ttlSeconds * 1000,
      state: 'pending' as const,
      key,
    };
    this.items.set(p.id, p);
    this.opts.onRequest?.(p);
    return p;
  }

  list(): Pending[] {
    const now = this.opts.now();
    return [...this.items.values()].filter((p) => p.state === 'pending' && p.expiresAt >= now);
  }

  /** The person's decision. Not reachable from any command. */
  decide(id: string, approve: boolean): boolean {
    const p = this.items.get(id);
    if (!p || p.state !== 'pending' || p.expiresAt < this.opts.now()) return false;
    p.state = approve ? 'approved' : 'denied';
    return true;
  }

  consume(id: string, method: string, key: string, session: string): ConsumeResult {
    const p = this.items.get(id);
    if (!p) return 'unknown';
    if (p.method !== method || p.key !== key || p.session !== session) return 'for a different call';
    if (p.state === 'used') return 'used';
    if (p.expiresAt < this.opts.now()) return 'expired';
    if (p.state === 'denied') return 'denied';
    if (p.state === 'pending') return 'not approved yet';
    p.state = 'used';
    return 'ok';
  }
}
