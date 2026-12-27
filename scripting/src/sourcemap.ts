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

type Segment = readonly [col: number, source: number, line: number, column: number];

/** Decoded mappings: for each generated line, segments sorted by generated column. */
export class SourceMap {
  readonly lines: readonly (readonly Segment[])[];
  readonly sources: string[];

  constructor(json: SourceMapJson) {
    if (json.version !== 3 || !Array.isArray(json.sources) || typeof json.mappings !== 'string') throw new Error('not a version 3 source map');
    if (json.mappings.length > 4 * 1024 * 1024) throw new Error('source map is too large');
    this.sources = json.sources.map(String);
    const lines: Segment[][] = [];
    let source = 0;
    let line = 0;
    let column = 0;
    for (const lineText of json.mappings.split(';')) {
      let genCol = 0;
      const segs: Segment[] = [];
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
      lines.push(segs);
    }
    this.lines = lines;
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

function encodeVlq(n: number): string {
  let value = n < 0 ? -n * 2 + 1 : n * 2;
  let out = '';
  do {
    const digit = value % 32;
    value = Math.floor(value / 32);
    out += B64[value > 0 ? digit + 32 : digit];
  } while (value > 0);
  return out;
}

/** One map for files that were put one below the other: each with its map and the line (from 0) at which it begins. */
export function joinMaps(parts: readonly { at: number; map: SourceMapJson }[]): SourceMapJson {
  const sources: string[] = [];
  const lines: string[] = [];
  let [source, line, column] = [0, 0, 0];
  for (const { at, map } of parts) {
    const first = sources.length;
    sources.push(...map.sources);
    while (lines.length < at) lines.push('');
    for (const segments of new SourceMap(map).lines) {
      let col = 0;
      const written = segments.map((s) => {
        const text = [s[0] - col, first + s[1] - source, s[2] - line, s[3] - column].map(encodeVlq).join('');
        col = s[0];
        source = first + s[1];
        line = s[2];
        column = s[3];
        return text;
      });
      lines.push(written.join(','));
    }
  }
  return { version: 3, sources, mappings: lines.join(';') };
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
