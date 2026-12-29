/**
 * What the command layer needs from something that runs a game, and the two
 * things that do it.
 *
 *   sandbox  `sandbox-runner.ts`: the game runs in headless Chrome, in the
 *            script Worker, under the lockdown and the Content Security
 *            Policies of the games page, with no way to reach the network.
 *            This is the default, and the only runner a game from an agent
 *            should run in.
 *   trusted  `trusted-runner.ts`: the game's scripts run in this Node process
 *            as they are. Fast, and no protection at all: for a person's own
 *            projects, and only when the person who started the host said so.
 *
 * Both read the same questions (`inspect`, hashes, status) and take the same
 * inputs, and for the same project and inputs they give the same hashes.
 */
import type { Device } from '@retro32/runtime';
import type { Diagnostic, InspectQuery } from '@retro32/scripting';
import type { LogEntry, RecordNews } from '@retro32/scripting/messages';

/**
 * The largest file (project file, compiled script, source map) the runner page reads, in bytes. The page has the same number
 * (`MAX_FILE_BYTES` in demo/src/game-files.ts); a test keeps them equal. A project that is over it is refused with this
 * sentence before Chrome starts, instead of failing inside the page.
 */
export const MAX_RUN_FILE_BYTES = 16 * 1024 * 1024;

/** Why a game's files are too large to run, or `undefined` if they are not. */
export function tooLargeToRun(files: RunFiles): string | undefined {
  const big = (what: string, text: string): string | undefined => {
    const bytes = new TextEncoder().encode(text).length;
    return bytes > MAX_RUN_FILE_BYTES
      ? `${what} is ${(bytes / 1048576).toFixed(1)} MB, more than the ${MAX_RUN_FILE_BYTES / 1048576} MB a file of a running game may be; make it smaller (fewer or simpler entities, scripts or assets) and run it again`
      : undefined;
  };
  const project = big('the project', files.project);
  if (project) return project;
  for (const s of files.scripts) {
    const found = big(`the script "${s.id}"`, s.code) ?? big(`the source map of the script "${s.id}"`, s.map);
    if (found) return found;
  }
  return undefined;
}

/** A project as the runner needs it: the project file's text, the compiled scripts, and the picture files its assets name. */
export interface RunFiles {
  project: string;
  scripts: readonly { id: string; code: string; map: string }[];
  pictures?: readonly { source: string; bytes: Uint8Array }[];
  /** What a game has kept (`StepOutcome.record`): the new one goes on where that one was saved. Without it, a game begins from the start. */
  save?: string;
}

/**
 * A run of identical steps. `buttons` is the bit mask of the project's button actions; each axis is -127 to 127. `pointer` is a pixel of the picture and
 * 1 for a mouse that is there or 2 for one (or a finger) that is pressed.
 */
export interface InputSegment {
  steps: number;
  buttons: number;
  move: [number, number];
  look: [number, number];
  pointer?: [number, number, number];
  /** What the player uses (`input.device` in scripts). Left out, it is the keyboard. */
  device?: Device;
}

type OneStep = Pick<InputSegment, 'buttons' | 'pointer' | 'device'> & { move: readonly [number, number]; look: readonly [number, number] };

/** Whether two steps hold the same inputs. */
export const sameInput = (a: OneStep, b: OneStep): boolean =>
  a.buttons === b.buttons &&
  a.move[0] === b.move[0] &&
  a.move[1] === b.move[1] &&
  a.look[0] === b.look[0] &&
  a.look[1] === b.look[1] &&
  (a.pointer ?? []).join() === (b.pointer ?? []).join() &&
  (a.device ?? 'keyboard') === (b.device ?? 'keyboard');

export interface RunInfo {
  runner: 'sandbox' | 'trusted';
  stepHz: number;
  abi: number;
  packetVersion: string;
  scripts: number;
  warnings: string[];
  /** What could be done with the `save` of the files. */
  save?: RecordNews;
}

export interface Failure {
  diagnostic: Diagnostic;
  /** The Worker was ended (an endless loop, say): nothing more can be read from the game. After a script error the game is stopped but can still be inspected. */
  terminated: boolean;
}

export interface StepOutcome {
  /** The tick the game is at now. */
  tick: number;
  /** Steps run by this call. */
  steps: number;
  /** All the asked steps ran: false after a failure or when the time limit of the call was reached. */
  complete: boolean;
  /** CPU time of the steps inside the Worker (ms). */
  stepMs: number;
  /** Time the call took (ms), measured where the game runs. */
  wallMs: number;
  /** What the game keeps when it ends, if that has changed: its saved game and the variables that always stay, as the text that the core wrote. */
  record?: string;
  /** Set when the game failed (during this call or before it): it runs no more. */
  failure?: Failure;
}

export interface Screenshot {
  width: number;
  height: number;
  png: Uint8Array;
  /** The graphics backend that drew it (software rendering where there is no GPU). */
  backend: string;
}

export type RunnerErrorCode =
  /** The runner cannot start: no Chrome, or the runner's files are missing. */
  | 'RUNNER_UNAVAILABLE'
  /** The runner broke: the browser crashed, did not answer, or answered something it should not. The game's state is lost. */
  | 'RUNNER_FAILED'
  /** The game could not start: the project or a script failed while loading. `diagnostic` says how. */
  | 'START_FAILED'
  /** The game's Worker was ended; the state cannot be read any more. */
  | 'GAME_TERMINATED'
  | 'NOT_SUPPORTED'
  | 'INVALID'
  | 'CLOSED';

export class RunnerError extends Error {
  readonly code: RunnerErrorCode;
  readonly diagnostic: Diagnostic | undefined;
  constructor(code: RunnerErrorCode, message: string, diagnostic?: Diagnostic) {
    super(message);
    this.name = 'RunnerError';
    this.code = code;
    this.diagnostic = diagnostic;
  }
}

/** One running game. */
export interface RunSession {
  readonly info: RunInfo;
  /** Runs the segments in order. A game that fails is a result (`failure`), not an exception. */
  step(segments: readonly InputSegment[], opts?: { maxWallMs?: number }): Promise<StepOutcome>;
  hash(): Promise<string>;
  worldHash(): Promise<string>;
  /** The game's own status, as JSON text. */
  status(): Promise<string>;
  /** See `scripting/src/inspect.ts`. A refused question is a `RunnerError('INVALID')`. */
  inspect(query: InspectQuery): Promise<string>;
  /** Log lines written since the last call (oldest first), and how many were dropped. */
  logs(): Promise<{ logs: LogEntry[]; dropped: number }>;
  failure(): Promise<Failure | undefined>;
  screenshot(): Promise<Screenshot>;
  /** What the sandbox saw the game try and fail (blocked requests, policy violations), for the report of a run. Empty for the trusted runner. */
  blocked(): string[];
  close(): Promise<void>;
}

export interface Runner {
  readonly kind: 'sandbox' | 'trusted';
  /** Starts a game. A game that cannot start is a `RunnerError('START_FAILED')`. */
  open(files: RunFiles): Promise<RunSession>;
  close(): Promise<void>;
}

/** The largest number of steps one call may run, and the default time limit of a call. */
export const MAX_STEPS_PER_CALL = 5_000_000;
export const DEFAULT_CALL_MS = 60_000;

/** Run-length encodes per-step inputs into segments (consecutive equal steps become one segment). */
export function toSegments(inputs: readonly OneStep[]): InputSegment[] {
  const out: InputSegment[] = [];
  for (const i of inputs) {
    const last = out[out.length - 1];
    if (last && sameInput(last, i)) last.steps++;
    else {
      const segment: InputSegment = { steps: 1, buttons: i.buttons, move: [i.move[0], i.move[1]], look: [i.look[0], i.look[1]] };
      out.push({ ...segment, ...(i.pointer && { pointer: [...i.pointer] }), ...(i.device && { device: i.device }) });
    }
  }
  return out;
}
