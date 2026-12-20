/**
 * What a session may call. The relay checks every request against this table
 * before it reaches the host, and the host's own dispatcher checks it again: a
 * relay that is wrong, or a host that is not up to date, cannot widen what a
 * pairing code granted. The table is generated from the host's command
 * definitions (`pnpm gen:commands`) and a test fails if it drifts.
 */
import { METHODS } from './methods.generated.ts';

export const SCOPES = ['read', 'edit', 'run', 'export'] as const;
export type Scope = (typeof SCOPES)[number];

export interface MethodInfo {
  scope: Scope;
  /** Changes the project, or the files on disk. */
  mutates: boolean;
}

export const METHOD_SCOPES: Readonly<Record<string, MethodInfo>> = METHODS;

/** `edit`, `run` and `export` each include `read`. */
export function withRead(scopes: Iterable<Scope>): Set<Scope> {
  const set = new Set(scopes);
  if (set.size > 0) set.add('read');
  return new Set(SCOPES.filter((s) => set.has(s)));
}

export type Verdict =
  | { ok: true; info: MethodInfo }
  | { ok: false; code: 'METHOD_NOT_FOUND' | 'PERMISSION_DENIED'; message: string; data?: { [key: string]: string | number | string[] } };

function denied(granted: ReadonlySet<Scope>, method: string, info: MethodInfo, index?: number): Verdict {
  return {
    ok: false,
    code: 'PERMISSION_DENIED',
    message: `this session may not use ${method}${index !== undefined ? ` (command ${index + 1} of the batch)` : ''}: it needs the "${info.scope}" scope and the session has ${[...granted].join(', ') || 'no scopes'}`,
    data: { required: info.scope, granted: [...granted], ...(index !== undefined ? { index } : {}) },
  };
}

/**
 * May this session make this call? Unknown methods are refused, so a command added to the host is unusable through
 * the relay until the table is regenerated. A batch is checked command by command.
 */
export function checkCall(granted: ReadonlySet<Scope>, method: string, params: { [key: string]: unknown } | undefined): Verdict {
  const info = Object.hasOwn(METHOD_SCOPES, method) ? METHOD_SCOPES[method] : undefined;
  if (!info)
    return {
      ok: false,
      code: 'METHOD_NOT_FOUND',
      message: `there is no command "${method.slice(0, 64)}" that the relay passes on; api.describe lists the commands`,
    };
  if (!granted.has(info.scope)) return denied(granted, method, info);
  if (method === 'commands.batch' && params && Array.isArray(params.commands)) {
    for (const [i, c] of params.commands.entries()) {
      const inner = c && typeof c === 'object' && !Array.isArray(c) ? (c as { method?: unknown }).method : undefined;
      if (typeof inner !== 'string') continue; // the host rejects a malformed batch
      const innerInfo = Object.hasOwn(METHOD_SCOPES, inner) ? METHOD_SCOPES[inner] : undefined;
      if (!innerInfo) return { ok: false, code: 'METHOD_NOT_FOUND', message: `command ${i + 1} of the batch: there is no command "${inner.slice(0, 64)}"` };
      if (!granted.has(innerInfo.scope)) return denied(granted, inner, innerInfo, i);
    }
  }
  return { ok: true, info };
}
