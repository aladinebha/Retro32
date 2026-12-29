/**
 * The trusted runner: the game's scripts run in this Node process, as they
 * are, with no lockdown and no limits beyond the script host's own. It is
 * fast, and it protects nothing: a script can read files, start programs and
 * reach the network. It exists for a person's own projects in local CI, and a
 * host offers it only when the person who started the host asked for it
 * (`--allow-trusted`). It cannot draw.
 *
 * One game at a time: the scripts reach the script API through a global that
 * belongs to the game being run.
 */

import {
  DEFAULT_CALL_MS,
  type Failure,
  type InputSegment,
  MAX_STEPS_PER_CALL,
  type RunFiles,
  type RunInfo,
  type Runner,
  RunnerError,
  type RunSession,
  type Screenshot,
  type StepOutcome,
} from '@retro32/commands/runner';
import type { InspectQuery } from '@retro32/scripting';
import { ScriptFailure } from '@retro32/scripting';
import type { LogEntry } from '@retro32/scripting/messages';
import { type ScriptedGame, startScriptedGame } from '../script-runner.ts';

/** Steps per request, as in the sandbox (and as the frame message allows). */
const CHUNK = 16;
const KEPT_LOGS = 2000;

export class TrustedRunner implements Runner {
  readonly kind = 'trusted';
  private current: TrustedSession | undefined;

  async open(files: RunFiles): Promise<RunSession> {
    if (this.current) throw new RunnerError('INVALID', 'a game is already running; the trusted runner runs one at a time');
    let game: ScriptedGame;
    try {
      game = await startScriptedGame({
        project: files.project,
        scripts: files.scripts.map((s) => ({ ...s, file: `scripts/${s.id}.ts` })),
        ...(files.save === undefined ? {} : { record: files.save, begin: 'saved' }),
      });
    } catch (e) {
      if (e instanceof ScriptFailure) throw new RunnerError('START_FAILED', e.diagnostic.message, e.diagnostic);
      const message = e instanceof Error ? e.message : String(e);
      throw new RunnerError('START_FAILED', message.slice(0, 1900), { kind: 'load', message: message.slice(0, 1900) });
    }
    const session = new TrustedSession(game, () => {
      this.current = undefined;
    });
    this.current = session;
    return session;
  }

  async close(): Promise<void> {
    await this.current?.close();
  }
}

class TrustedSession implements RunSession {
  readonly info: RunInfo;
  private readonly game: ScriptedGame;
  private readonly onClose: () => void;
  private kept: LogEntry[] = [];
  private dropped = 0;
  private closed = false;

  constructor(game: ScriptedGame, onClose: () => void) {
    this.game = game;
    this.onClose = onClose;
    const { core } = game.sim;
    this.info = {
      runner: 'trusted',
      stepHz: core.stepHz,
      abi: core.abiVersion,
      packetVersion: core.packetVersion,
      scripts: game.sim.scriptCount,
      warnings: [...game.sim.warnings],
      ...(game.sim.record ? { save: game.sim.record } : {}),
    };
    this.collect();
  }

  private live(): TrustedSession {
    if (this.closed) throw new RunnerError('CLOSED', 'the game was closed');
    return this;
  }

  /** Takes the log lines the game wrote since the last time. */
  private collect(frameLogs?: { logs: LogEntry[]; droppedLogs: number }): void {
    const { logs, droppedLogs } = frameLogs ?? this.game.sim.takeLogs();
    this.kept.push(...logs);
    this.dropped += droppedLogs;
    if (this.kept.length > KEPT_LOGS) {
      this.dropped += this.kept.length - KEPT_LOGS;
      this.kept = this.kept.slice(this.kept.length - KEPT_LOGS);
    }
  }

  private failureNow(): Failure | undefined {
    const d = this.game.sim.failure;
    return d ? { diagnostic: d, terminated: false } : undefined;
  }

  async step(segments: readonly InputSegment[], opts: { maxWallMs?: number } = {}): Promise<StepOutcome> {
    this.live();
    const maxWallMs = Math.max(1, Math.min(opts.maxWallMs ?? DEFAULT_CALL_MS, 10 * 60_000));
    const { sim } = this.game;
    const startTick = sim.core.tick;
    const started = performance.now();
    let total = 0;
    for (const s of segments) total += s.steps;
    if (total > MAX_STEPS_PER_CALL) throw new RunnerError('INVALID', `a call may run at most ${MAX_STEPS_PER_CALL} steps`);
    let stepMs = 0;
    let complete = true;
    let record: string | undefined;
    let failure = this.failureNow();
    if (failure) return { tick: startTick, steps: 0, complete: false, stepMs: 0, wallMs: 0, failure };
    outer: for (const seg of segments) {
      const input = {
        buttons: seg.buttons,
        move: seg.move,
        look: seg.look,
        ...(seg.pointer && { pointer: seg.pointer }),
        ...(seg.device && { device: seg.device }),
      };
      for (let left = seg.steps; left > 0; ) {
        if (performance.now() - started > maxWallMs) {
          complete = false;
          break outer;
        }
        const n = Math.min(left, CHUNK);
        try {
          const f = sim.frame(new Array(n).fill(input), undefined);
          stepMs += f.stepMs;
          record = f.record ?? record;
          this.collect(f);
        } catch (e) {
          if (!(e instanceof ScriptFailure)) throw e;
          this.collect();
          complete = false;
          failure = this.failureNow() ?? { diagnostic: e.diagnostic, terminated: false };
          break outer;
        }
        left -= n;
      }
    }
    const tick = sim.core.tick;
    return {
      tick,
      steps: tick - startTick,
      complete,
      stepMs,
      wallMs: performance.now() - started,
      ...(record === undefined ? {} : { record }),
      ...(failure ? { failure } : {}),
    };
  }

  async hash(): Promise<string> {
    return this.live().game.sim.hash();
  }

  async worldHash(): Promise<string> {
    return this.live().game.sim.worldHash();
  }

  async status(): Promise<string> {
    return this.live().game.sim.status();
  }

  async inspect(query: InspectQuery): Promise<string> {
    try {
      return this.live().game.sim.inspect(query);
    } catch (e) {
      if (e instanceof RunnerError) throw e;
      const message = e instanceof Error ? e.message : String(e);
      throw new RunnerError('INVALID', message.slice(0, 1900));
    }
  }

  async logs(): Promise<{ logs: LogEntry[]; dropped: number }> {
    this.live().collect();
    const out = { logs: this.kept, dropped: this.dropped };
    this.kept = [];
    this.dropped = 0;
    return out;
  }

  async failure(): Promise<Failure | undefined> {
    return this.live().failureNow();
  }

  async screenshot(): Promise<Screenshot> {
    throw new RunnerError('NOT_SUPPORTED', 'the trusted runner cannot draw; use the sandbox runner for screenshots');
  }

  blocked(): string[] {
    return [];
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    this.game.cleanup();
    this.onClose();
  }
}
