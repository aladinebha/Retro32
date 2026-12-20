/**
 * The stdio transport of MCP: one JSON-RPC message per line on standard input,
 * one per line on standard output, nothing else on standard output, and the
 * process ends when its input does. Requests are served concurrently (a long
 * game run does not hold up a read), up to a limit.
 */
import { createInterface } from 'node:readline';
import type { Readable } from 'node:stream';
import type { JsonObject } from '../protocol.ts';
import type { McpServer } from './server.ts';

export interface StdioOptions {
  input: Readable;
  /** Writes one line (without the newline) to standard output. */
  output(line: string): void;
  server: McpServer;
  /** Longest line accepted, in characters. Default 4,000,000. */
  maxLine?: number;
  /** Requests served at once. Default 16. */
  maxConcurrent?: number;
  log?(text: string): void;
}

export const MAX_LINE = 4_000_000;

export function parseError(message: string, code = -32700): JsonObject {
  return { jsonrpc: '2.0', id: null, error: { code, message } };
}

/** Serves until the input ends and every request in progress has been answered. */
export async function serveStdio(o: StdioOptions): Promise<void> {
  const maxLine = o.maxLine ?? MAX_LINE;
  const maxConcurrent = o.maxConcurrent ?? 16;
  const reader = createInterface({ input: o.input, terminal: false, crlfDelay: Number.POSITIVE_INFINITY });
  const active = new Set<Promise<void>>();
  const write = (message: JsonObject): void => o.output(JSON.stringify(message));
  for await (const line of reader) {
    if (line.trim() === '') continue;
    if (line.length > maxLine) {
      write(parseError(`a message may be at most ${maxLine} characters`, -32600));
      continue;
    }
    let message: unknown;
    try {
      message = JSON.parse(line);
    } catch {
      write(parseError('parse error: the line is not valid JSON'));
      continue;
    }
    const job: Promise<void> = o.server
      .handle(message)
      .then((response) => {
        if (response) write(response);
      })
      .catch((e: unknown) => o.log?.(`could not answer a message: ${e instanceof Error ? e.message : String(e)}`))
      .finally(() => {
        active.delete(job);
      });
    active.add(job);
    if (active.size >= maxConcurrent) await Promise.race(active);
  }
  await Promise.allSettled(active);
}
