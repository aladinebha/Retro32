/**
 * The wire protocol between a host (the editor or `retro32 host`), the relay and
 * an agent (the MCP bridge): JSON text frames over WebSocket, one object per
 * frame, always with a string `t`. Nothing here depends on the command layer: a
 * frame carries a JSON-RPC 2.0 message in `rpc` and the relay looks at its
 * `method` and nothing else.
 *
 *   host  -> relay  hello, pair, response, revoke
 *   relay -> host   welcome, code, session, request, ended, error
 *   agent -> relay  hello, request, bye
 *   relay -> agent  paired, response, ended, error
 */
import { SCOPES, type Scope } from './scopes.ts';

export const PROTOCOL = 'retro32-relay/1';

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
export type JsonObject = { [key: string]: Json };
export const isObject = (v: unknown): v is JsonObject => typeof v === 'object' && v !== null && !Array.isArray(v);

export type RpcId = string | number;
export interface RpcRequest {
  jsonrpc: '2.0';
  id: RpcId;
  method: string;
  params?: JsonObject;
}
export interface RpcErrorBody {
  code: number;
  message: string;
  data?: JsonObject;
}
export type RpcResponse = { jsonrpc: '2.0'; id: RpcId | null; result: JsonObject } | { jsonrpc: '2.0'; id: RpcId | null; error: RpcErrorBody };

/** The numbers the relay uses in the errors it makes itself. The first ones are the command layer's, so a client treats every error alike. */
export const RELAY_CODES = {
  INVALID_REQUEST: -32600,
  METHOD_NOT_FOUND: -32601,
  INVALID_PARAMS: -32602,
  PERMISSION_DENIED: -32001,
  LIMIT_EXCEEDED: -32007,
  /** The host cannot be reached: it left, it did not answer, or the session ended. */
  HOST_UNAVAILABLE: -32011,
} as const;
export type RelayCode = keyof typeof RELAY_CODES;

export function rpcError(id: RpcId | null, code: RelayCode, message: string, data?: JsonObject): RpcResponse {
  return { jsonrpc: '2.0', id, error: { code: RELAY_CODES[code], message, data: { code, by: 'relay', ...data } } };
}

/** What the relay holds the parties to. Sent to both in `welcome` and `paired`. */
export interface Limits {
  /** The largest frame, in bytes. */
  maxFrameBytes: number;
  /** Requests per second per session (the bucket refills at this rate). */
  requestsPerSecond: number;
  burst: number;
  /** Requests a session may have unanswered at once. */
  maxInFlight: number;
  /** Seconds the host has to answer one request. */
  requestTimeoutSeconds: number;
  /** Seconds a pairing code stays valid. */
  pairingSeconds: number;
}

export type HostFrame =
  | { t: 'hello'; protocol: string; label?: string }
  | { t: 'pair'; ref: string; scopes: Scope[]; sessionMinutes?: number }
  | { t: 'response'; session: string; rpc: RpcResponse }
  | { t: 'revoke'; session: string; reason?: string };

export type AgentFrame = { t: 'hello'; protocol: string; code: string; label?: string } | { t: 'request'; rpc: RpcRequest } | { t: 'bye' };

export type ToHostFrame =
  | { t: 'welcome'; protocol: string; hostId: string; limits: Limits }
  | { t: 'code'; ref: string; code: string; expiresAt: number; scopes: Scope[]; sessionMinutes: number }
  | { t: 'session'; session: string; label: string; scopes: Scope[]; expiresAt: number }
  | { t: 'request'; session: string; rpc: RpcRequest }
  | { t: 'ended'; session: string; reason: string }
  | { t: 'error'; ref?: string; code: string; message: string };

export type ToAgentFrame =
  | { t: 'paired'; protocol: string; session: string; scopes: Scope[]; expiresAt: number; idleSeconds: number; host: { label: string }; limits: Limits }
  | { t: 'response'; rpc: RpcResponse }
  | { t: 'ended'; reason: string }
  | { t: 'error'; code: string; message: string };

export type Direction = 'host' | 'agent' | 'toHost' | 'toAgent';

type Kind = 'str' | 'int' | 'bool' | 'scopes' | 'request' | 'response' | 'object';
interface Field {
  kind: Kind;
  optional?: true;
  /** Longest string, or largest integer. */
  max?: number;
}
const str = (max: number, optional?: true): Field => ({ kind: 'str', max, ...(optional ? { optional } : {}) });
const int = (max: number, optional?: true): Field => ({ kind: 'int', max, ...(optional ? { optional } : {}) });

const LIMITS_FIELD: Field = { kind: 'object' };
const SPECS: Record<Direction, Record<string, Record<string, Field>>> = {
  host: {
    hello: { protocol: str(32), label: str(200, true) },
    pair: { ref: str(64), scopes: { kind: 'scopes' }, sessionMinutes: int(1440, true) },
    response: { session: str(64), rpc: { kind: 'response' } },
    revoke: { session: str(64), reason: str(200, true) },
  },
  agent: {
    hello: { protocol: str(32), code: str(32), label: str(200, true) },
    request: { rpc: { kind: 'request' } },
    bye: {},
  },
  toHost: {
    welcome: { protocol: str(32), hostId: str(64), limits: LIMITS_FIELD },
    code: { ref: str(64), code: str(32), expiresAt: int(Number.MAX_SAFE_INTEGER), scopes: { kind: 'scopes' }, sessionMinutes: int(1440) },
    session: { session: str(64), label: str(200), scopes: { kind: 'scopes' }, expiresAt: int(Number.MAX_SAFE_INTEGER) },
    request: { session: str(64), rpc: { kind: 'request' } },
    ended: { session: str(64), reason: str(300) },
    error: { ref: str(64, true), code: str(64), message: str(500) },
  },
  toAgent: {
    paired: {
      protocol: str(32),
      session: str(64),
      scopes: { kind: 'scopes' },
      expiresAt: int(Number.MAX_SAFE_INTEGER),
      idleSeconds: int(86_400),
      host: { kind: 'object' },
      limits: LIMITS_FIELD,
    },
    response: { rpc: { kind: 'response' } },
    ended: { reason: str(300) },
    error: { code: str(64), message: str(500) },
  },
};

export type Parsed<F> = { ok: true; frame: F } | { ok: false; reason: string };

function checkField(name: string, f: Field, v: unknown): string | undefined {
  switch (f.kind) {
    case 'str':
      if (typeof v !== 'string') return `${name} must be a string`;
      if (v.length > (f.max ?? 0)) return `${name} is longer than ${f.max} characters`;
      return undefined;
    case 'int':
      if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < 0 || v > (f.max ?? 0)) return `${name} must be a whole number from 0 to ${f.max}`;
      return undefined;
    case 'bool':
      return typeof v === 'boolean' ? undefined : `${name} must be true or false`;
    case 'object':
      return isObject(v) ? undefined : `${name} must be an object`;
    case 'scopes':
      if (
        !Array.isArray(v) ||
        v.length === 0 ||
        v.length > SCOPES.length ||
        new Set(v).size !== v.length ||
        !v.every((s) => (SCOPES as readonly unknown[]).includes(s))
      )
        return `${name} must be a list of different scopes from ${SCOPES.join(', ')}`;
      return undefined;
    case 'request': {
      if (!isObject(v) || v.jsonrpc !== '2.0') return `${name} must be a JSON-RPC 2.0 request`;
      const id = v.id;
      if (!(typeof id === 'string' && id.length >= 1 && id.length <= 128) && !(typeof id === 'number' && Number.isSafeInteger(id)))
        return `${name}.id must be a string of 1 to 128 characters or an integer`;
      if (typeof v.method !== 'string' || v.method.length < 1 || v.method.length > 64) return `${name}.method must be a string of 1 to 64 characters`;
      if (v.params !== undefined && !isObject(v.params)) return `${name}.params must be an object`;
      for (const k of Object.keys(v)) if (!['jsonrpc', 'id', 'method', 'params'].includes(k)) return `${name} has an unknown member "${k.slice(0, 40)}"`;
      return undefined;
    }
    case 'response': {
      if (!isObject(v) || v.jsonrpc !== '2.0') return `${name} must be a JSON-RPC 2.0 response`;
      const id = v.id;
      if (!(id === null || typeof id === 'string' || (typeof id === 'number' && Number.isSafeInteger(id))))
        return `${name}.id must be a string, an integer or null`;
      const hasResult = 'result' in v;
      const hasError = 'error' in v;
      if (hasResult === hasError) return `${name} must have either a result or an error`;
      if (hasResult && !isObject(v.result)) return `${name}.result must be an object`;
      if (hasError) {
        const e = v.error;
        if (!isObject(e) || typeof e.code !== 'number' || typeof e.message !== 'string') return `${name}.error must be {code, message}`;
      }
      return undefined;
    }
  }
}

/** Reads one frame. Strict: an unknown `t`, a missing or extra member, or a wrong type is a reason to refuse it. */
export function parseFrame<D extends Direction>(
  direction: D,
  text: string,
): Parsed<D extends 'host' ? HostFrame : D extends 'agent' ? AgentFrame : D extends 'toHost' ? ToHostFrame : ToAgentFrame> {
  type F = D extends 'host' ? HostFrame : D extends 'agent' ? AgentFrame : D extends 'toHost' ? ToHostFrame : ToAgentFrame;
  const no = (reason: string): Parsed<F> => ({ ok: false, reason });
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return no('the frame is not valid JSON');
  }
  if (!isObject(value) || typeof value.t !== 'string') return no('a frame is a JSON object with a string "t"');
  const spec = SPECS[direction][value.t];
  if (!spec) return no(`unknown frame "${value.t.slice(0, 40)}"`);
  for (const [name, field] of Object.entries(spec)) {
    const v = value[name];
    if (v === undefined) {
      if (field.optional) continue;
      return no(`${value.t}: ${name} is missing`);
    }
    const problem = checkField(name, field, v);
    if (problem) return no(`${value.t}: ${problem}`);
  }
  for (const k of Object.keys(value)) if (k !== 't' && !(k in spec)) return no(`${value.t}: unknown member "${k.slice(0, 40)}"`);
  return { ok: true, frame: value as unknown as F };
}

export function frameText(frame: HostFrame | AgentFrame | ToHostFrame | ToAgentFrame): string {
  return JSON.stringify(frame);
}

/**
 * Characters that print nothing, move the cursor, reorder text or only look like a space: control and format characters
 * (that is every bidirectional mark and zero-width character, soft hyphens and tag characters), line and paragraph
 * separators, private-use, unassigned and surrogate code points, and the few blank-looking letters and variation selectors
 * that are not in those classes (Braille blank, Hangul fillers, Khmer inherent vowels, Mongolian and other variation selectors,
 * the combining grapheme joiner, the object replacement character). A name that holds them could forge a line in a terminal or a log.
 */
const UNSAFE_CLASSES = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Co}\p{Cn}\p{Cs}]/u;

/** Blank-looking code points that the classes above do not hold (see the list in the comment). */
const UNSAFE_OTHERS: readonly (number | readonly [number, number])[] = [
  0x034f,
  0x115f,
  0x1160,
  0x17b4,
  0x17b5,
  [0x180b, 0x180f],
  0x2800,
  0x3164,
  [0xfe00, 0xfe0f],
  0xffa0,
  0xfffc,
  [0xe0100, 0xe01ef],
];

const unsafe = (c: number): boolean =>
  UNSAFE_CLASSES.test(String.fromCodePoint(c)) || UNSAFE_OTHERS.some((o) => (typeof o === 'number' ? c === o : c >= o[0] && c <= o[1]));

/** A label shown to a person (in a terminal, in a log): printable characters only, so a name cannot forge a line or an escape sequence. */
export function printable(text: string, max = 64): string {
  let clean = '';
  for (const ch of text) clean += unsafe(ch.codePointAt(0) as number) ? ' ' : ch;
  clean = clean.replace(/\s+/g, ' ').trim();
  const chars = [...clean];
  return chars.length > max ? `${chars.slice(0, max - 1).join('')}…` : clean;
}
