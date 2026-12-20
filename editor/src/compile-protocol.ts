/**
 * The messages between the editor's page and its compile Worker (ADR 0014). Both ends are files of this build, so the shapes are
 * plain; the page still checks what comes back, because a reply it did not ask for or one that is malformed must not reach a person
 * as a result.
 */
import type { CompileDiagnostic, CompiledScript, ScriptSource } from '@retro32/scripting/script-check';

/** `check` returns the diagnostics only (what a script editor shows while typing); `compile` also returns the compiled scripts when there are none. */
export interface CompileRequest {
  id: number;
  type: 'check' | 'compile';
  sources: ScriptSource[];
}

export type CompileReply = { id: number; ok: true; diagnostics: CompileDiagnostic[]; scripts: CompiledScript[] } | { id: number; ok: false; error: string };

/** What the page accepts as a reply: an object with a number `id` and either `ok: true` with arrays, or `ok: false` with a text. */
export function isCompileReply(v: unknown): v is CompileReply {
  if (typeof v !== 'object' || v === null) return false;
  const r = v as Record<string, unknown>;
  if (typeof r.id !== 'number') return false;
  if (r.ok === false) return typeof r.error === 'string';
  return r.ok === true && Array.isArray(r.diagnostics) && Array.isArray(r.scripts);
}

/** What the Worker accepts as a request. */
export function isCompileRequest(v: unknown): v is CompileRequest {
  if (typeof v !== 'object' || v === null) return false;
  const r = v as Record<string, unknown>;
  if (typeof r.id !== 'number' || (r.type !== 'check' && r.type !== 'compile') || !Array.isArray(r.sources)) return false;
  return r.sources.every((s: unknown) => {
    const x = s as Record<string, unknown> | null;
    return typeof x === 'object' && x !== null && typeof x.id === 'string' && typeof x.file === 'string' && typeof x.text === 'string';
  });
}
