/**
 * Gameplay scripting: the host that implements the `retro32` API for scripts,
 * the Worker that runs it, and the page's side of the Worker.
 *
 * Not exported here, because only the Worker bundle loads it: `lockdown.ts`
 * (it changes the global scope it runs in) and `worker.ts` (the entry point).
 */
export { type Diagnostic, type DiagnosticKind, ScriptApiError, ScriptFailure, ScriptLimitError } from './errors.ts';
export { type BehaviorClass, type CoreBridge, type HostOptions, type LogLevel, ScriptHost } from './host.ts';
export { COMPONENT_NAMES, type ComponentName, type EventRecord, INSPECT_REPLY_CHARS, type InspectQuery } from './inspect.ts';
export { LIMITS, type Limits } from './limits.ts';
export {
  type Beginning,
  type FromWorker,
  fromWorker,
  inspectQuery,
  type LogEntry,
  ProtocolError,
  RateLimit,
  type RecordNews,
  type ScriptBundle,
  type ToWorker,
  toWorker,
  tryParse,
} from './messages.ts';
export { type FromRuntime, fromRuntime, type ToRuntime, toRuntime } from './shell-messages.ts';
export { Simulation, type SimulationOptions, toDiagnostic } from './simulation.ts';
export { parseStack, SourceMap } from './sourcemap.ts';
export { type ReadyInfo, WorkerFailure, type WorkerLike, WorkerPort, type WorkerPortOptions } from './worker-port.ts';
