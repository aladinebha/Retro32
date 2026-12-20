/**
 * Approvals by a person. A call that cannot be undone, or that overwrites data
 * on disk or throws away unsaved work, does not run on the caller's say-so: the
 * first call creates a request and fails with CONFIRMATION_REQUIRED and an id;
 * a person approves that id where the host runs (a terminal prompt, later the
 * editor) through `approve`, which no command reaches; the caller then repeats
 * the call with the id. An approval is for exactly one call (the same method,
 * the same parameters, the same session, the same description of what will
 * happen), is used up by it, and expires.
 *
 * One session can have only a few requests waiting at a time, so that an agent
 * cannot bury the person's screen in prompts: a request beyond that is denied
 * at once, and says why, without ever being shown.
 */
export interface Pending {
  id: string;
  method: string;
  /** What will happen, in a sentence the person can judge. */
  summary: string;
  /** The parameters of the call, cut short, so the person sees which project, scene or file it is about. */
  params: string;
  session: string;
  expiresAt: number;
  state: 'pending' | 'approved' | 'denied' | 'used';
  /** Why the request was denied when no person decided it (no terminal to ask on, too many requests waiting). */
  note?: string;
  /** True for a request that was denied because its session already had too many waiting. It was never shown. */
  limited?: boolean;
}

export type ConsumeResult = 'ok' | 'unknown' | 'expired' | 'denied' | 'not approved yet' | 'used' | 'for a different call' | 'changed since it was approved';

/** The longest summary kept (and shown). */
export const SUMMARY_MAX = 800;
const PARAMS_MAX = 240;

export interface ConfirmationOptions {
  now(): number;
  /** Seconds a request stays open. Default 60. */
  ttlSeconds?: number;
  /** Called when a request is created: the host shows it to the person. */
  onRequest?(p: Readonly<Pending>): void;
  /** Requests kept at once. Default 16. */
  max?: number;
  /** Requests of one session that may wait for a person at once. Default 3. */
  maxPendingPerSession?: number;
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

  /** An open request for the same call and the same description, if there is one (a caller that asks again gets the same id, not a second prompt). */
  find(method: string, key: string, session: string, summary: string): Pending | undefined {
    const now = this.opts.now();
    const text = summary.slice(0, SUMMARY_MAX);
    for (const p of this.items.values()) {
      if (p.method === method && p.key === key && p.session === session && p.summary === text && p.state !== 'used' && p.expiresAt >= now) return p;
    }
    return undefined;
  }

  /** How many requests of this session wait for a person now. */
  waiting(session: string): number {
    const now = this.opts.now();
    let n = 0;
    for (const p of this.items.values()) if (p.session === session && p.state === 'pending' && p.expiresAt >= now) n++;
    return n;
  }

  request(method: string, key: string, summary: string, session: string, params = ''): Pending {
    this.sweep();
    const open = this.find(method, key, session, summary);
    if (open) return open;
    const text = summary.slice(0, SUMMARY_MAX);
    const limit = this.opts.maxPendingPerSession ?? 3;
    if (this.waiting(session) >= limit) {
      // Never stored and never shown: the person's screen is not the agent's to fill.
      return {
        id: newId(),
        method,
        summary: text,
        params: params.slice(0, PARAMS_MAX),
        session,
        expiresAt: this.opts.now() + this.ttlSeconds * 1000,
        state: 'denied',
        note: `this session already has ${limit} requests waiting for a person; this one was not shown`,
        limited: true,
      };
    }
    if (this.items.size >= (this.opts.max ?? 16)) {
      const oldest = this.items.keys().next().value as string | undefined;
      if (oldest) this.items.delete(oldest);
    }
    const p = {
      id: newId(),
      method,
      summary: text,
      params: params.slice(0, PARAMS_MAX),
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

  /** The person's decision (or the host's: with `note` it says why nobody was asked). Not reachable from any command. */
  decide(id: string, approve: boolean, note?: string): boolean {
    const p = this.items.get(id);
    if (!p || p.state !== 'pending' || p.expiresAt < this.opts.now()) return false;
    p.state = approve ? 'approved' : 'denied';
    if (!approve && note) p.note = note;
    return true;
  }

  /**
   * The person took a request back without refusing it for good (an editor's Cancel button): the request is forgotten, so the same call
   * asks again instead of finding a denial that stands until it expires. A host whose person is not the caller keeps using `decide`.
   * Not reachable from any command.
   */
  withdraw(id: string): boolean {
    const p = this.items.get(id);
    if (!p || p.state === 'used') return false;
    this.items.delete(id);
    return true;
  }

  /** Denies every request a session has waiting (the session ended). */
  cancelSession(session: string, note: string): string[] {
    const ids: string[] = [];
    for (const p of this.items.values()) {
      if (p.session === session && p.state === 'pending') {
        p.state = 'denied';
        p.note = note;
        ids.push(p.id);
      }
    }
    return ids;
  }

  /** `summary` is what the call is about to do: an approval holds only for the description the person saw. */
  consume(id: string, method: string, key: string, session: string, summary?: string): ConsumeResult {
    const p = this.items.get(id);
    if (!p) return 'unknown';
    if (p.method !== method || p.key !== key || p.session !== session) return 'for a different call';
    if (p.state === 'used') return 'used';
    if (p.expiresAt < this.opts.now()) return 'expired';
    if (p.state === 'denied') return 'denied';
    if (p.state === 'pending') return 'not approved yet';
    if (summary !== undefined && p.summary !== summary.slice(0, SUMMARY_MAX)) return 'changed since it was approved';
    p.state = 'used';
    return 'ok';
  }
}
