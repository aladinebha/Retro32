/**
 * Where a person approves what an agent may not do on its own. The host shows a
 * request (what will happen, in a sentence), a person answers on the terminal,
 * and the host marks the request approved or denied; the agent then repeats its
 * call with the request's id. Nothing an agent can send reaches this module.
 */
import { createReadStream, openSync } from 'node:fs';
import { createInterface } from 'node:readline';
import type { Readable } from 'node:stream';
import type { Pending } from '@retro32/commands';
import { printable } from '@retro32/relay';

export interface Approver {
  /** Shows the request and waits for the person. Resolves true only for an explicit yes. */
  ask(request: Readonly<Pending>): Promise<boolean>;
  close(): void;
}

/** A prompt on a terminal. Requests are asked one at a time; the end of the input counts as no. */
export function terminalApprover(input: Readable, write: (text: string) => void): Approver {
  const lines = createInterface({ input, terminal: false })[Symbol.asyncIterator]();
  let queue: Promise<unknown> = Promise.resolve();
  let closed = false;
  return {
    ask(request) {
      const answer = queue.then(async () => {
        if (closed) return false;
        // what is shown is made of what an agent sent (names, paths, a session label): printable characters only, so it cannot forge a line of this prompt
        write(
          `\nretro32 asks for approval [${printable(request.id)}] (${printable(request.method)}, session ${printable(request.session)}):\n  ${printable(request.summary, 800)}\n  call: ${printable(request.params, 240)}\nApprove? [y/N] `,
        );
        const line = await lines.next();
        const yes = !line.done && /^\s*(y|yes)\s*$/i.test(line.value);
        write(yes ? 'approved\n' : 'denied\n');
        return yes;
      });
      queue = answer.catch(() => undefined);
      return answer;
    },
    close() {
      closed = true;
      input.destroy();
    },
  };
}

/** Approves everything. For a person's own CI runs, started with `--yes`: whoever starts the host takes the decision for every request. */
export function approveAll(): Approver {
  return { ask: async () => true, close() {} };
}

/** The terminal of the process, if it has one, for a process whose standard input carries the protocol. */
export function openTerminal(): Readable | undefined {
  for (const path of process.platform === 'win32' ? ['\\\\.\\CONIN$'] : ['/dev/tty']) {
    try {
      return createReadStream(path, { fd: openSync(path, 'r'), autoClose: true });
    } catch {
      // no terminal here
    }
  }
  return undefined;
}
