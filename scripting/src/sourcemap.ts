/**
 * Source map support for script errors. Scripts are compiled from TypeScript;
 * the browser reports positions in the compiled JavaScript, and this maps them
 * back to the `.ts` file, line and column the author wrote. Only the part of
 * source map version 3 that esbuild produces is needed: `sources`, and
 * `mappings` as base64 VLQ segments.
 */

export interface SourceMapJson {
  version: number;
  sources: string[];
  mappings: string;
}

export interface Position {
  source: string;
  /** 1-based. */
  line: number;
  /** 1-based. */
  column: number;
}

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

/** Decoded mappings: for each generated line, segments sorted by generated column. */
export class SourceMap {
  private lines: [col: number, source: number, line: number, column: number][][] = [];
  readonly sources: string[];

  constructor(json: SourceMapJson) {
    if (json.version !== 3 || !Array.isArray(json.sources) || typeof json.mappings !== 'string') throw new Error('not a version 3 source map');
    if (json.mappings.length > 4 * 1024 * 1024) throw new Error('source map is too large');
    this.sources = json.sources.map(String);
    let source = 0;
    let line = 0;
    let column = 0;
    for (const lineText of json.mappings.split(';')) {
      let genCol = 0;
      const segs: [number, number, number, number][] = [];
      for (const seg of lineText.split(',')) {
        if (seg === '') continue;
        const v = decodeVlq(seg);
        genCol += v[0] ?? 0;
        if (v.length >= 4) {
          source += v[1] ?? 0;
          line += v[2] ?? 0;
          column += v[3] ?? 0;
          segs.push([genCol, source, line, column]);
        }
      }
      this.lines.push(segs);
    }
  }

  /** The original position of a generated 1-based line and column, if mapped. */
  originalPosition(line: number, column: number): Position | undefined {
    const segs = this.lines[line - 1];
    if (!segs || segs.length === 0) return undefined;
    const col = column - 1;
    let best: (typeof segs)[number] | undefined;
    for (const s of segs) {
      if (s[0] <= col) best = s;
      else break;
    }
    if (!best) return undefined;
    const source = this.sources[best[1]];
    return source === undefined ? undefined : { source, line: best[2] + 1, column: best[3] + 1 };
  }
}

function decodeVlq(text: string): number[] {
  const out: number[] = [];
  let shift = 0;
  let value = 0;
  for (const ch of text) {
    const digit = B64.indexOf(ch);
    if (digit < 0) throw new Error('invalid source map mappings');
    value += (digit & 31) * 2 ** shift;
    if (digit & 32) {
      shift += 5;
      if (shift > 30) throw new Error('invalid source map mappings');
    } else {
      out.push(value % 2 === 1 ? -(value - 1) / 2 : value / 2);
      value = 0;
      shift = 0;
    }
  }
  return out;
}

export interface StackFrame {
  /** Function name as printed in the stack, if any. */
  fn: string | undefined;
  url: string;
  line: number;
  column: number;
}

/** Parses the frames of a V8-style stack trace (`at fn (url:line:col)` and `at url:line:col`). */
export function parseStack(stack: string): StackFrame[] {
  const frames: StackFrame[] = [];
  for (const raw of stack.split('\n')) {
    const m = /^\s*at (?:(.*?) \()?(.*?):(\d+):(\d+)\)?\s*$/.exec(raw);
    if (!m) continue;
    frames.push({ fn: m[1], url: m[2] ?? '', line: Number(m[3]), column: Number(m[4]) });
  }
  return frames;
}
