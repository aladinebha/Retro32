/**
 * Lines of a stream with a memory limit. `readline` collects a whole line before it hands it over, so a peer that sends
 * hundreds of megabytes without a newline makes the process hold all of it before anything can say "too long". This reader
 * keeps at most `maxChars` of a line: past that it drops the rest of the line as it arrives and reports it once.
 */
import type { Readable } from 'node:stream';

export type Line = { line: string } | { tooLong: true };

export async function* boundedLines(input: Readable, maxChars: number): AsyncGenerator<Line> {
  input.setEncoding('utf8');
  let partial = '';
  let skipping = false;
  for await (const chunk of input as AsyncIterable<string>) {
    let rest = chunk;
    for (;;) {
      const end = rest.indexOf('\n');
      if (end < 0) break;
      const head = rest.slice(0, end);
      rest = rest.slice(end + 1);
      const line = partial + head;
      partial = '';
      if (skipping || line.length > maxChars) {
        skipping = false;
        yield { tooLong: true };
      } else yield { line: line.endsWith('\r') ? line.slice(0, -1) : line };
    }
    if (skipping) continue;
    partial += rest;
    if (partial.length > maxChars) {
      partial = '';
      skipping = true;
    }
  }
  if (skipping) yield { tooLong: true };
  else if (partial.length > 0) yield { line: partial.endsWith('\r') ? partial.slice(0, -1) : partial };
}
