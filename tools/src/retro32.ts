/** The `retro32` command: see `headless/cli.ts`. */

import { openTerminal } from './headless/approvals.ts';
import { main } from './headless/cli.ts';

// Ctrl-C and `kill` ask the commands that run until stopped (relay, host) to finish; whatever still runs after three seconds is ended.
const stop = new AbortController();
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    stop.abort();
    setTimeout(() => process.exit(130), 3000).unref();
  });
}

process.exitCode = await main(process.argv.slice(2), {
  stdin: process.stdin,
  stdout: (text) => void process.stdout.write(text),
  stderr: (text) => void process.stderr.write(text),
  cwd: process.cwd(),
  stdinIsTerminal: process.stdin.isTTY === true,
  terminal: openTerminal,
  env: process.env,
  signal: stop.signal,
});
