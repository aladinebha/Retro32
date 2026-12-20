/**
 * Pairing codes. A person starts a pairing at the host; the host asks the relay
 * for a code; the person gives the code to the agent. A code is 40 random bits,
 * works once, expires after minutes, and belongs to one host: whoever presents
 * it gets a session on that host with the scopes the host chose. A host has one
 * valid code at a time.
 */
import type { Scope } from './scopes.ts';

/** Crockford's base32: no I, L, O or U, so a code read aloud or typed from a screen is hard to get wrong. */
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
export const CODE_LENGTH = 8;

export function newCode(random: (bytes: Uint8Array) => Uint8Array = (b) => globalThis.crypto.getRandomValues(b)): string {
  const bytes = random(new Uint8Array(CODE_LENGTH));
  let out = '';
  for (const b of bytes) out += ALPHABET[b & 31];
  return out;
}

/** `ABCD-EFGH`. */
export const formatCode = (code: string): string => `${code.slice(0, 4)}-${code.slice(4)}`;

/** What a person typed, as a code: upper case, no spaces or dashes, Crockford's look-alikes mapped (O to 0, I and L to 1). Undefined if it cannot be a code. */
export function normalizeCode(text: string): string | undefined {
  const clean = text.toUpperCase().replace(/[\s-]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
  if (clean.length !== CODE_LENGTH) return undefined;
  for (const ch of clean) if (!ALPHABET.includes(ch)) return undefined;
  return clean;
}

export interface Pairing {
  hostId: string;
  scopes: Scope[];
  sessionMinutes: number;
  expiresAt: number;
}

export class PairingBook {
  private readonly byCode = new Map<string, Pairing>();
  private readonly byHost = new Map<string, string>();
  private readonly now: () => number;
  private readonly random: ((bytes: Uint8Array) => Uint8Array) | undefined;

  constructor(now: () => number, random?: (bytes: Uint8Array) => Uint8Array) {
    this.now = now;
    this.random = random;
  }

  /** A new code for this host. The code it had before stops working. */
  issue(hostId: string, scopes: Scope[], sessionMinutes: number, ttlSeconds: number): { code: string; pairing: Pairing } {
    this.revokeHost(hostId);
    let code = newCode(this.random);
    while (this.byCode.has(code)) code = newCode(this.random);
    const pairing: Pairing = { hostId, scopes, sessionMinutes, expiresAt: this.now() + ttlSeconds * 1000 };
    this.byCode.set(code, pairing);
    this.byHost.set(hostId, code);
    return { code, pairing };
  }

  /** What a code would give, without using it up. Undefined for a code that does not exist, was used, or has expired. */
  peek(code: string): Pairing | undefined {
    const p = this.byCode.get(code);
    return p && p.expiresAt > this.now() ? p : undefined;
  }

  /** Uses the code up. Undefined for a code that does not exist, was used, or has expired. */
  redeem(code: string): Pairing | undefined {
    const p = this.byCode.get(code);
    if (!p) return undefined;
    this.byCode.delete(code);
    if (this.byHost.get(p.hostId) === code) this.byHost.delete(p.hostId);
    return p.expiresAt > this.now() ? p : undefined;
  }

  revokeHost(hostId: string): void {
    const code = this.byHost.get(hostId);
    if (code !== undefined) this.byCode.delete(code);
    this.byHost.delete(hostId);
  }

  sweep(): void {
    const now = this.now();
    for (const [code, p] of this.byCode) {
      if (p.expiresAt <= now) {
        this.byCode.delete(code);
        if (this.byHost.get(p.hostId) === code) this.byHost.delete(p.hostId);
      }
    }
  }

  get size(): number {
    return this.byCode.size;
  }
}

/** Counts failed pairing attempts so that guessing a code is hopeless: a few per address and a few more in all, each minute. */
export class AttemptGuard {
  private readonly perAddress = new Map<string, number[]>();
  private total: number[] = [];
  private readonly now: () => number;
  private readonly perAddressMax: number;
  private readonly totalMax: number;
  private readonly windowMs: number;

  constructor(now: () => number, perAddressMax: number, totalMax: number, windowMs = 60_000) {
    this.now = now;
    this.perAddressMax = perAddressMax;
    this.totalMax = totalMax;
    this.windowMs = windowMs;
  }

  private recent(list: number[], now: number): number[] {
    const cut = now - this.windowMs;
    return list.filter((t) => t > cut);
  }

  /** Milliseconds until this address may try again, or 0. Checked before the code is looked at, so a blocked address learns nothing. */
  blockedFor(address: string): number {
    const now = this.now();
    this.total = this.recent(this.total, now);
    const mine = this.recent(this.perAddress.get(address) ?? [], now);
    if (mine.length === 0) this.perAddress.delete(address);
    else this.perAddress.set(address, mine);
    let wait = 0;
    if (mine.length >= this.perAddressMax) wait = Math.max(wait, (mine[0] as number) + this.windowMs - now);
    if (this.total.length >= this.totalMax) wait = Math.max(wait, (this.total[0] as number) + this.windowMs - now);
    return Math.max(0, Math.ceil(wait));
  }

  failed(address: string): void {
    const now = this.now();
    this.total.push(now);
    const mine = this.perAddress.get(address) ?? [];
    mine.push(now);
    this.perAddress.set(address, mine);
    if (this.perAddress.size > 1024) this.perAddress.delete(this.perAddress.keys().next().value as string);
  }
}
