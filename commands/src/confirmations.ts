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

/** The longest summary shown. */
export const SUMMARY_MAX = 800;
const PARAMS_MAX = 240;
/** With less room than this for each reason, some reasons are counted instead of shown. */
const REASON_MIN = 60;

const whole = (reasons: readonly string[]): string => reasons.join('; ');

/** `text` in at most `max` characters. What is left out is counted, so a person never takes a part for the whole. */
function cut(text: string, max: number): string {
  if (text.length <= max) return text;
  const tail = (left: number): string => `… [${left} more characters]`;
  const keep = Math.max(0, max - tail(text.length).length);
  return `${text.slice(0, keep)}${tail(text.length - keep)}`;
}

/**
 * What the person is shown: every reason, word for word if there is room. If there is not, no reason disappears behind another one (an
 * agent chooses its own file names, and long ones must not push "loses 40 entities" off the screen): the number of reasons comes first,
 * each one keeps an equal part of the room, and what is left out is counted.
 */
export function approvalText(reasons: readonly string[], max = SUMMARY_MAX): string {
  const all = whole(reasons);
  if (all.length <= max) return all;
  if (reasons.length === 1) return cut(all, max);
  const head = `${reasons.length} things to approve: `;
  const rest = (n: number): string => (n === 0 ? '' : `; and ${n} more that do not fit here`);
  let shown = reasons.length;
  const room = (): number => max - head.length - rest(reasons.length - shown).length - 2 * (shown - 1);
  while (shown > 1 && room() / shown < REASON_MIN) shown--;
  // Short reasons need less than their part; the long ones share what is left.
  const parts = reasons.slice(0, shown);
  const sizes = parts.map(() => 0);
  let left = room();
  const byLength = parts.map((_, i) => i).sort((a, b) => (parts[a] as string).length - (parts[b] as string).length);
  byLength.forEach((i, done) => {
    const size = Math.min((parts[i] as string).length, Math.floor(left / (shown - done)));
    sizes[i] = size;
    left -= size;
  });
  return `${head}${parts.map((t, i) => cut(t, sizes[i] as number)).join('; ')}${rest(reasons.length - shown)}`;
}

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
  private readonly items = new Map<string, Pending & { key: string; full: string }>();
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
  find(method: string, key: string, session: string, reasons: readonly string[]): Pending | undefined {
    const now = this.opts.now();
    const full = whole(reasons);
    for (const p of this.items.values()) {
      if (p.method === method && p.key === key && p.session === session && p.full === full && p.state !== 'used' && p.expiresAt >= now) return p;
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

  request(method: string, key: string, reasons: readonly string[], session: string, params = ''): Pending {
    this.sweep();
    const open = this.find(method, key, session, reasons);
    if (open) return open;
    const text = approvalText(reasons);
    const limit = this.opts.maxPendingPerSession ?? 3;
    if (this.waiting(session) >= limit) {
      // Never stored and never shown: the person's screen is not the agent's to fill.
      return {
        id: newId(),
        method,
        summary: text,
        params: cut(params, PARAMS_MAX),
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
      params: cut(params, PARAMS_MAX),
      session,
      expiresAt: this.opts.now() + this.ttlSeconds * 1000,
      state: 'pending' as const,
      key,
      full: whole(reasons),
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

  /** `reasons` say what the call is about to do: an approval holds only for the same ones, those that did not fit on the screen included. */
  consume(id: string, method: string, key: string, session: string, reasons?: readonly string[]): ConsumeResult {
    const p = this.items.get(id);
    if (!p) return 'unknown';
    if (p.method !== method || p.key !== key || p.session !== session) return 'for a different call';
    if (p.state === 'used') return 'used';
    if (p.expiresAt < this.opts.now()) return 'expired';
    if (p.state === 'denied') return 'denied';
    if (p.state === 'pending') return 'not approved yet';
    if (reasons !== undefined && p.full !== whole(reasons)) return 'changed since it was approved';
    p.state = 'used';
    return 'ok';
  }
}
