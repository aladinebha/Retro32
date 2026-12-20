/** The `retro32` command: see `headless/cli.ts`. */

import { openTerminal } from './headless/approvals.ts';
import { closeAll } from './headless/cleanup.ts';
import { main } from './headless/cli.ts';

// Ctrl-C and `kill` ask the commands that run until stopped (relay, host) to finish. Whatever is still open a moment later (a game
// that `serve` or `test` runs in Chrome, and Chrome's throwaway profile folder) is closed, and then the process ends. A second Ctrl-C
// ends it at once, as usual.
const stop = new AbortController();
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    stop.abort();
    setTimeout(() => void closeAll(3500).finally(() => process.exit(130)), 1000).unref();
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
