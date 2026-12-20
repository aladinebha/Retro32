/** The errors of the command layer: a symbolic code, a message that says what to do next, and optional data. */
import type { JsonObject } from './json.ts';

export type ErrorCode =
  | 'INVALID_REQUEST'
  | 'METHOD_NOT_FOUND'
  | 'INVALID_PARAMS'
  | 'INTERNAL'
  | 'PERMISSION_DENIED'
  | 'CONFIRMATION_REQUIRED'
  | 'REVISION_CONFLICT'
  | 'NOT_FOUND'
  | 'INVALID_STATE'
  | 'VALIDATION_FAILED'
  | 'LIMIT_EXCEEDED'
  | 'RUNNER_UNAVAILABLE'
  | 'RUNNER_FAILED'
  | 'NOT_SUPPORTED';

/** JSON-RPC 2.0 reserves -32768 to -32000; the standard codes keep theirs and the others take -32001 and down. */
export const RPC_CODES: Record<ErrorCode, number> = {
  INVALID_REQUEST: -32600,
  METHOD_NOT_FOUND: -32601,
  INVALID_PARAMS: -32602,
  INTERNAL: -32603,
  PERMISSION_DENIED: -32001,
  CONFIRMATION_REQUIRED: -32002,
  REVISION_CONFLICT: -32003,
  NOT_FOUND: -32004,
  INVALID_STATE: -32005,
  VALIDATION_FAILED: -32006,
  LIMIT_EXCEEDED: -32007,
  RUNNER_UNAVAILABLE: -32008,
  RUNNER_FAILED: -32009,
  NOT_SUPPORTED: -32010,
};

export class CommandError extends Error {
  override name = 'CommandError';
  readonly code: ErrorCode;
  readonly data: JsonObject | undefined;
  constructor(code: ErrorCode, message: string, data?: JsonObject) {
    super(message);
    this.code = code;
    this.data = data;
  }
}

export const SCOPES = ['read', 'edit', 'run', 'export'] as const;
export type Scope = (typeof SCOPES)[number];

/** `edit`, `run` and `export` each include `read`. */
export function normalizeScopes(scopes: Iterable<Scope>): ReadonlySet<Scope> {
  const set = new Set(scopes);
  if (set.size > 0) set.add('read');
  return set;
}
