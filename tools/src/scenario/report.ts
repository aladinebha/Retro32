/** What the exit scenario found, one line per check, with the numbers that were measured. Nothing here is estimated. */
export interface Row {
  section: string;
  name: string;
  ok: boolean;
  evidence: string;
}

export class Report {
  readonly rows: Row[] = [];
  private readonly print: (line: string) => void;

  constructor(print: (line: string) => void) {
    this.print = print;
  }

  /** Records a check and shows it at once. */
  check(section: string, name: string, ok: boolean, evidence: string): boolean {
    this.rows.push({ section, name, ok, evidence });
    this.print(`${ok ? 'pass' : 'FAIL'}  [${section}] ${name}${evidence ? `: ${evidence}` : ''}`);
    return ok;
  }

  get failures(): Row[] {
    return this.rows.filter((r) => !r.ok);
  }
}

export interface Latency {
  count: number;
  minMs: number;
  medianMs: number;
  p95Ms: number;
  maxMs: number;
}

const round = (n: number): number => Math.round(n * 10) / 10;

/** Round-trip times of tool calls: from the agent's call to its answer, through the relay, the host and the command. */
export function latency(values: readonly number[]): Latency {
  const sorted = [...values].sort((a, b) => a - b);
  const at = (q: number): number => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] ?? 0;
  return { count: sorted.length, minMs: round(sorted[0] ?? 0), medianMs: round(at(0.5)), p95Ms: round(at(0.95)), maxMs: round(sorted[sorted.length - 1] ?? 0) };
}

/** Groups timings by tool and adds a line for all of them. */
export function latencyByTool(timings: readonly { tool: string; ms: number }[]): Record<string, Latency> {
  const groups = new Map<string, number[]>();
  for (const t of timings) groups.set(t.tool, [...(groups.get(t.tool) ?? []), t.ms]);
  const out: Record<string, Latency> = { all: latency(timings.map((t) => t.ms)) };
  for (const [tool, values] of [...groups].sort(([a], [b]) => a.localeCompare(b))) out[tool] = latency(values);
  return out;
}
