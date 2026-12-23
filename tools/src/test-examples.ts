/** Runs the tests and replays of every project in `examples/` that has some, as `retro32 test examples/<id>` does: in the sandboxed runner. */
import { spawn } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { root } from './runtime-build.ts';

const ids = readdirSync(`${root}examples`).filter((id) => existsSync(`${root}examples/${id}/tests`));

const run = (id: string): Promise<{ id: string; ok: boolean; text: string }> =>
  new Promise((done) => {
    const child = spawn(process.execPath, [`${root}tools/src/retro32.ts`, 'test', `examples/${id}`], { cwd: root });
    let text = '';
    for (const stream of [child.stdout, child.stderr]) stream.on('data', (d) => (text += d));
    child.on('close', (code) => done({ id, ok: code === 0, text }));
  });

// Each run has a browser of its own, so only a few at a time.
const waiting = [...ids];
let failed = 0;
await Promise.all(
  [1, 2, 3].map(async () => {
    for (let id = waiting.shift(); id !== undefined; id = waiting.shift()) {
      const r = await run(id);
      if (!r.ok) failed++;
      console.log(r.text.trimEnd());
    }
  }),
);
console.log(failed === 0 ? `the tests of all ${ids.length} example projects pass` : `${failed} of ${ids.length} example projects have tests that fail`);
process.exit(failed === 0 ? 0 : 1);
