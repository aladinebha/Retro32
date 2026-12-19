/**
 * Replay files (`tests/replays/*.json`): scripted per-step input with the
 * expected game status at some steps and the expected state hash every 60
 * steps and at the end. The native Rust test (`core/crates/samples/tests/
 * replays.rs`) and the WebAssembly checks read the same files, so a hash
 * match proves both builds simulate identically.
 */
import type { GameCore } from './engine.ts';
import { buttonActions, type StepInput } from './input.ts';
import type { ProjectFile } from './project.ts';

export const HASH_EVERY = 60;

export interface ReplaySegment {
  steps: number;
  move?: [number, number];
  look?: [number, number];
  buttons?: string[];
}

export interface ReplayFile {
  description?: string;
  /** Repository-relative path of the project file. */
  project: string;
  /** Simulation settings the replay was recorded with; the project's must match. */
  simulation: { fixedStepHz: number; seed: number };
  inputs: ReplaySegment[];
  checks?: { step: number; status: Record<string, unknown> }[];
  hashes?: { step: number; hash: string }[];
}

/** Expands run-length segments into one input per step. `buttonNames` is the project's bit order. */
export function expandInputs(replay: ReplayFile, buttonNames: readonly string[]): StepInput[] {
  const out: StepInput[] = [];
  for (const seg of replay.inputs) {
    let buttons = 0;
    for (const name of seg.buttons ?? []) {
      const bit = buttonNames.indexOf(name);
      if (bit < 0) throw new Error(`replay uses unknown action "${name}"`);
      buttons |= 1 << bit;
    }
    const input: StepInput = { buttons: buttons >>> 0, move: seg.move ?? [0, 0], look: seg.look ?? [0, 0] };
    for (let i = 0; i < seg.steps; i++) out.push(input);
  }
  return out;
}

function same(expected: unknown, actual: unknown): boolean {
  if (typeof expected === 'number' && typeof actual === 'number') return Math.abs(expected - actual) <= 1e-3;
  if (Array.isArray(expected) && Array.isArray(actual)) return expected.length === actual.length && expected.every((v, i) => same(v, actual[i]));
  return expected === actual;
}

/** Fields of `expected` that differ from `actual`, as readable messages (numbers compare within 1e-3). */
export function statusMismatches(expected: Record<string, unknown>, actual: Record<string, unknown>): string[] {
  return Object.entries(expected)
    .filter(([k, v]) => !same(v, actual[k]))
    .map(([k, v]) => `${k}: expected ${JSON.stringify(v)}, got ${JSON.stringify(actual[k])}`);
}

/** Differences between the replay's recorded simulation settings and the project's. */
export function simulationMismatches(replay: ReplayFile, project: ProjectFile): string[] {
  const want = replay.simulation;
  const have = project.settings.simulation;
  if (!want) return ['replay does not record its simulation settings (fixedStepHz, seed)'];
  const out: string[] = [];
  if (want.fixedStepHz !== have.fixedStepHz) out.push(`fixedStepHz: replay recorded ${want.fixedStepHz}, project has ${have.fixedStepHz}`);
  if (want.seed !== have.seed) out.push(`seed: replay recorded ${want.seed}, project has ${have.seed}`);
  return out;
}

export interface ReplayResult {
  steps: number;
  /** State hash every `HASH_EVERY` steps and after the last step. */
  hashes: { step: number; hash: string }[];
  /** Status checks that failed, and hash differences from the file. */
  failures: string[];
}

/**
 * Runs a replay on a core that has just loaded `project`, the replay's
 * project. Refuses to run if the project's simulation settings differ from
 * the recorded ones. `onStep(step)` runs after each step (for captures).
 */
export async function runReplay(
  core: GameCore,
  replay: ReplayFile,
  project: ProjectFile,
  onStep?: (step: number) => void | Promise<void>,
): Promise<ReplayResult> {
  const settings = simulationMismatches(replay, project);
  if (core.stepHz !== project.settings.simulation.fixedStepHz) settings.push(`the core steps at ${core.stepHz} Hz, not the project's rate`);
  if (settings.length) return { steps: 0, hashes: [], failures: settings.map((m) => `not run: ${m}`) };
  const inputs = expandInputs(replay, buttonActions(project.settings.input));
  const hashes: { step: number; hash: string }[] = [];
  const failures: string[] = [];
  for (let i = 0; i < inputs.length; i++) {
    core.step(inputs[i]!);
    const step = i + 1;
    if (step % HASH_EVERY === 0 || step === inputs.length) hashes.push({ step, hash: core.hash() });
    for (const c of replay.checks ?? []) {
      if (c.step !== step) continue;
      for (const m of statusMismatches(c.status, core.status())) failures.push(`step ${step}: ${m}`);
    }
    if (onStep) await onStep(step);
  }
  const expected = replay.hashes ?? [];
  if (expected.length !== hashes.length) failures.push(`expected ${expected.length} hashes, computed ${hashes.length}`);
  expected.forEach((e, i) => {
    const got = hashes[i];
    if (!got || got.step !== e.step || got.hash !== e.hash)
      failures.push(`hash at step ${e.step}: expected ${e.hash}, got ${got ? `${got.hash} (step ${got.step})` : 'none'}`);
  });
  return { steps: inputs.length, hashes, failures };
}
