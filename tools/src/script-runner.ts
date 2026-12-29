/**
 * Runs compiled game scripts against the real WebAssembly core in Node, for
 * tests and the replay tool. The browser runs the same `Simulation` inside a
 * Worker with the global scope locked down; here the scripts run in the
 * Node process as they are, so this is for trusted code and for testing the
 * host, not a sandbox.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { pathToFileURL } from 'node:url';
import type { ReplayTarget, StepInput } from '@retro32/runtime';
import { type Beginning, type Limits, type ScriptBundle, Simulation } from '@retro32/scripting';
import { hasEffects, hasLooseThings } from '@retro32/scripting/loose';
import { effekseerForNode } from './effekseer-build.ts';
import { type CompiledScript, compileScripts, formatDiagnostic, readProjectScripts, type ScriptSource } from './script-compiler.ts';

const root = new URL('../../', import.meta.url).pathname;

export const SHIPPED_WASM = `${root}dist/wasm/retro32_ffi.wasm`;
export const REFERENCE_WASM = `${root}dist/wasm/retro32_ffi_reference.wasm`;

export function readWasm(path: string) {
  try {
    return readFileSync(path);
  } catch {
    throw new Error(`${path} is missing; run \`pnpm build:wasm\` first`);
  }
}

/** Compiles scripts and throws with every diagnostic if there is an error. */
export async function compileOrThrow(sources: readonly ScriptSource[], options?: Parameters<typeof compileScripts>[1]): Promise<CompiledScript[]> {
  const r = await compileScripts(sources, options);
  if (r.diagnostics.length > 0) throw new Error(`scripts do not compile:\n${r.diagnostics.map(formatDiagnostic).join('\n')}`);
  return r.scripts;
}

/** Writes compiled scripts to a temporary directory and describes them the way the page describes them to the Worker. */
export class StagedScripts {
  readonly dir: string;
  private version = 0;
  constructor() {
    this.dir = mkdtempSync(join(tmpdir(), 'retro32-scripts-'));
  }
  /** Stages a set of scripts. Each call uses new URLs, so a reload loads the new code. */
  stage(scripts: readonly CompiledScript[]): ScriptBundle[] {
    this.version++;
    return scripts.map((s) => {
      const base = join(this.dir, `${s.id}.js`);
      writeFileSync(base, s.code);
      return { id: s.id, url: `${pathToFileURL(base).href}?v=${this.version}`, map: s.map };
    });
  }
  cleanup(): void {
    rmSync(this.dir, { recursive: true, force: true });
  }
}

export interface ScriptedGame {
  sim: Simulation;
  staged: StagedScripts;
  /** Stages and loads new scripts into the running game. */
  reload(scripts: readonly CompiledScript[]): Promise<number>;
  cleanup(): void;
}

export interface ScriptedGameOptions {
  wasm?: BufferSource;
  project: string;
  scripts: readonly CompiledScript[];
  limits?: Partial<Limits>;
  /** What the game kept when it ended last, and how it begins (see `SimulationOptions`). */
  record?: string;
  begin?: Beginning;
  goesOver?: boolean | undefined;
}

/** Starts a game with scripts. The scripts import `retro32` from `globalThis.__r32`, which this sets for the game being created. */
export async function startScriptedGame(opts: ScriptedGameOptions): Promise<ScriptedGame> {
  const staged = new StagedScripts();
  try {
    const sim = await Simulation.create({
      wasm: opts.wasm ?? readWasm(SHIPPED_WASM),
      project: opts.project,
      jolt: hasLooseThings(opts.project) ? { url: 'jolt-physics/wasm-compat' } : undefined,
      effekseer: hasEffects(opts.project) ? { url: await effekseerForNode() } : undefined,
      scripts: staged.stage(opts.scripts),
      limits: opts.limits,
      record: opts.record,
      begin: opts.begin,
      goesOver: opts.goesOver,
      now: () => performance.now(),
      importModule: (url) => import(url),
      beforeScripts(host) {
        Object.defineProperty(globalThis, '__r32', { value: host.api, configurable: true, writable: true });
      },
    });
    return {
      sim,
      staged,
      reload: (scripts) => sim.reload(staged.stage(scripts)),
      cleanup: () => staged.cleanup(),
    };
  } catch (e) {
    staged.cleanup();
    throw e;
  }
}

/** A replay target over a scripted game: one `frame` call per step. */
export function replayTarget(game: ScriptedGame): ReplayTarget {
  return {
    get stepHz() {
      return game.sim.core.stepHz;
    },
    step: (input: StepInput) => {
      game.sim.frame([input], undefined);
    },
    hash: () => game.sim.hash(),
    status: () => JSON.parse(game.sim.status()) as Record<string, unknown>,
  };
}

/** Compiles the scripts a project file declares. */
export async function compileProject(projectPath: string): Promise<CompiledScript[]> {
  return compileOrThrow(readProjectScripts(projectPath));
}
