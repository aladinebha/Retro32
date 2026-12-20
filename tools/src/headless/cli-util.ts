/** What the command line modules share: the streams a command talks through, the error for a command typed wrongly, and two argument readers. */
import { statSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Readable } from 'node:stream';
import { SCOPES, type Scope } from '@retro32/commands';

export interface CliIo {
  stdin: Readable;
  stdout(text: string): void;
  stderr(text: string): void;
  cwd: string;
  /** True if standard input is a person at a keyboard (approvals can be asked there). */
  stdinIsTerminal: boolean;
  /** The terminal of the process, for when standard input carries something else. */
  terminal(): Readable | undefined;
  /** Environment variables (only the ones a command documents are read). */
  env?: Readonly<Record<string, string | undefined>>;
  /** Aborted when the process is asked to stop (Ctrl-C): the commands that run until then (`relay`, `host`) end. */
  signal?: AbortSignal;
}

export class UsageError extends Error {}

export function folderOf(io: CliIo, given: string | undefined): string {
  const dir = resolve(io.cwd, given ?? '.');
  let ok = false;
  try {
    ok = statSync(dir).isDirectory();
  } catch {
    // reported below
  }
  if (!ok) throw new UsageError(`"${given ?? '.'}" is not a folder`);
  return dir;
}

export function scopesOf(text: string | undefined, fallback = 'read,edit,run'): Scope[] {
  const names = (text ?? fallback)
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  for (const n of names) if (!(SCOPES as readonly string[]).includes(n)) throw new UsageError(`"${n}" is not a scope; the scopes are ${SCOPES.join(', ')}`);
  if (names.length === 0) throw new UsageError('--scopes needs at least one scope');
  return [...new Set(names)] as Scope[];
}
