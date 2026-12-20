/** What went wrong in a script or in the Worker that runs it, in a form the editor and the logs can show. */

export type DiagnosticKind =
  /** A script threw. */
  | 'script'
  /** A script misused the API (unknown entity, bad value, API used outside a callback). */
  | 'api'
  /** A script went over a limit (calls, time, entities, variables). */
  | 'limit'
  /** A script could not be loaded (missing, no default export, not a Behavior). */
  | 'load'
  /** The Worker did not answer in time and was terminated. */
  | 'timeout'
  /** The Worker failed or sent something the page does not accept. */
  | 'worker';

export interface Diagnostic {
  kind: DiagnosticKind;
  message: string;
  /** Script asset id. */
  script?: string;
  /** Source file as written, such as `scripts/player.ts`, with 1-based position. */
  file?: string;
  line?: number;
  column?: number;
  /** Lifecycle callback that was running, such as `onUpdate`. */
  callback?: string;
  entity?: number;
  /** Stack with positions mapped to source files where possible. */
  stack?: string;
}

/** A script called the API wrongly. The message tells the author how. */
export class ScriptApiError extends Error {
  override name = 'ScriptApiError';
  readonly code: number;
  constructor(message: string, code = 0) {
    super(message);
    this.code = code;
  }
}

/** A script exceeded a limit. */
export class ScriptLimitError extends Error {
  override name = 'ScriptLimitError';
}

/** An error ready to report: carries its diagnostic. Thrown by the host out of `step` and `start`. */
export class ScriptFailure extends Error {
  override name = 'ScriptFailure';
  readonly diagnostic: Diagnostic;
  constructor(diagnostic: Diagnostic) {
    super(diagnostic.message);
    this.diagnostic = diagnostic;
  }
}
