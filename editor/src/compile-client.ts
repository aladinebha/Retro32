/**
 * The page's end of the compile Worker (ADR 0014): starts it the first time it is needed, sends it scripts and gives back
 * what it says. One request at a time is answered in order; a request that gets no answer in time ends the Worker, and the next
 * request starts a new one.
 */
import type { ScriptDiagnostic, ScriptService } from '@retro32/commands';
import { CODES, type CompileDiagnostic, type CompileResult, type ScriptSource } from '@retro32/scripting/script-check';
import { type CompileReply, isCompileReply } from './compile-protocol.ts';

/** How long a check or a compile may take. The first one also loads the compiler, which takes the longest. */
const TIMEOUT_MS = 90_000;

interface Waiting {
  resolve(reply: CompileReply): void;
  timer: ReturnType<typeof setTimeout>;
}

export interface CompileClientOptions {
  /** Starts the Worker. Default: `compile-worker.js` beside the page. */
  spawn?: () => Worker;
  timeoutMs?: number;
}

export class CompileClient implements ScriptService {
  private worker: Worker | undefined;
  private nextId = 1;
  private readonly waiting = new Map<number, Waiting>();
  private readonly spawn: () => Worker;
  private readonly timeoutMs: number;

  constructor(options: CompileClientOptions = {}) {
    this.spawn = options.spawn ?? (() => new Worker(new URL('compile-worker.js', document.baseURI), { type: 'module', name: 'retro32:compile' }));
    this.timeoutMs = options.timeoutMs ?? TIMEOUT_MS;
  }

  /**
   * The diagnostics of these scripts: the limits, the type check and the bans. A checker that cannot answer (its Worker
   * failed, or took too long) is a diagnostic of its own, `RETRO32-1040`, not an error: `script.write` writes the script
   * either way, and a person's typing must not be lost because the checker had a bad moment.
   */
  async check(sources: readonly ScriptSource[]): Promise<ScriptDiagnostic[]> {
    const reply = await this.ask('check', sources);
    if (!reply.ok) {
      const message = `the script was not checked: ${reply.error}`;
      return sources.map((s) => ({ code: CODES.checkerUnavailable, file: s.file, line: 0, column: 0, message }));
    }
    return reply.diagnostics satisfies CompileDiagnostic[];
  }

  /** Compiles these scripts. The scripts are returned only when there are no diagnostics. */
  async compile(sources: readonly ScriptSource[]): Promise<CompileResult> {
    const reply = await this.ask('compile', sources);
    if (!reply.ok) throw new Error(reply.error);
    return { diagnostics: reply.diagnostics, scripts: reply.scripts };
  }

  /** Ends the Worker, and every request that waits for it fails. */
  dispose(): void {
    this.drop('the script checker was closed');
  }

  private ask(type: 'check' | 'compile', sources: readonly ScriptSource[]): Promise<CompileReply> {
    const worker = this.start();
    const id = this.nextId++;
    return new Promise<CompileReply>((resolve) => {
      const timer = setTimeout(() => this.drop(`the script checker did not answer within ${Math.round(this.timeoutMs / 1000)} s`), this.timeoutMs);
      this.waiting.set(id, { resolve, timer });
      worker.postMessage({ id, type, sources: sources.map(({ id, file, text, declared, helper }) => ({ id, file, text, declared, helper })) });
    });
  }

  private start(): Worker {
    if (this.worker) return this.worker;
    const worker = this.spawn();
    worker.onmessage = (ev: MessageEvent) => {
      if (!isCompileReply(ev.data)) return;
      const w = this.waiting.get(ev.data.id);
      if (!w) return;
      clearTimeout(w.timer);
      this.waiting.delete(ev.data.id);
      w.resolve(ev.data);
    };
    worker.onerror = (ev) => this.drop(`the script checker failed: ${ev.message || 'it could not be started'}`);
    this.worker = worker;
    return worker;
  }

  /** Ends the Worker and answers everything that waits for it with `reason`. */
  private drop(reason: string): void {
    this.worker?.terminate();
    this.worker = undefined;
    for (const [id, w] of this.waiting) {
      clearTimeout(w.timer);
      w.resolve({ id, ok: false, error: reason });
    }
    this.waiting.clear();
  }
}

let shared: CompileClient | undefined;

/** The editor's one compile client (its Worker starts when it is first used). */
export function scriptCompiler(): CompileClient {
  shared ??= new CompileClient();
  return shared;
}
