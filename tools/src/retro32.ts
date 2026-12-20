/** The `retro32` command: see `headless/cli.ts`. */

import { openTerminal } from './headless/approvals.ts';
import { main } from './headless/cli.ts';

process.exitCode = await main(process.argv.slice(2), {
  stdin: process.stdin,
  stdout: (text) => void process.stdout.write(text),
  stderr: (text) => void process.stderr.write(text),
  cwd: process.cwd(),
  stdinIsTerminal: process.stdin.isTTY === true,
  terminal: openTerminal,
});
