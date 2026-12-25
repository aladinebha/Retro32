/**
 * Draws the pictures of the templates and puts their projects together: `node tools/src/make-templates.ts [id …]`. Writes to `examples/<id>`.
 *
 * With `--record`, plays the games that a template wants to be kept, and writes each as a replay and as a test. To be done again when a change of the
 * rules (or of the engine) makes the old recordings go another way.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { root } from './runtime-build.ts';
import { TEMPLATES } from './templates/index.ts';
import { buildTemplate, keepTemplate, type Run } from './templates/kit.ts';
import { Player } from './templates/player.ts';

const write = (path: string, value: unknown): void => writeFileSync(root + path, `${JSON.stringify(value, null, 2)}\n`);

async function record(id: string, run: Run): Promise<string> {
  const rehearsal = await Player.open(id, run.bot ?? true);
  run.play(rehearsal);
  rehearsal.close();
  // The bot was only there to find out what to do. This is the game itself.
  const real = await Player.open(id);
  for (const { steps, ...move } of rehearsal.inputs) real.play(move, steps);
  const status = real.vars();
  for (const dir of ['replays', 'tests']) mkdirSync(`${root}examples/${id}/${dir}`, { recursive: true });
  write(`examples/${id}/replays/${run.name}.json`, real.replay(run.says));
  const last = rehearsal.checks.length > 0 ? 'and so on, to the end' : 'play the recorded game';
  const steps = [...rehearsal.checks, { step: real.steps, name: last, assert: run.ends }];
  write(`examples/${id}/tests/${run.name}.test.json`, { description: run.says, steps: cut(real.inputs, steps) });
  real.close();
  return `${run.name}: ${real.steps} steps, ${real.inputs.length} inputs, ends with ${JSON.stringify(status)}`;
}

/** The recorded game as the steps of a test: each goes on to the next moment at which something has to be so. */
function cut(inputs: Player['inputs'], checks: Player['checks']): object[] {
  const left = inputs.map((input) => ({ ...input }));
  let done = 0;
  return checks.map(({ step, name, assert }) => {
    const sequence: object[] = [];
    while (done < step) {
      const input = left[0];
      if (!input) throw new Error(`the recorded game is over before "${name}"`);
      const { steps, ...move } = input;
      const ticks = Math.min(steps, step - done);
      sequence.push({ ticks, ...move });
      done += ticks;
      input.steps -= ticks;
      if (input.steps === 0) left.shift();
    }
    return { name, sequence, assert };
  });
}

const wanted = process.argv.slice(2).filter((a) => !a.startsWith('--'));
for (const template of TEMPLATES.filter((t) => wanted.length === 0 || wanted.includes(t.id))) {
  const files = keepTemplate(template.id, await buildTemplate(template));
  console.log(`${template.id}: ${files.join(', ')}`);
  if (process.argv.includes('--record')) for (const run of template.runs) console.log(await record(template.id, run));
}
// As everything here is written: a list of two numbers takes one line and not four.
execFileSync(process.execPath, [`${root}node_modules/@biomejs/biome/bin/biome`, 'format', '--write', 'examples'], { cwd: root, stdio: 'ignore' });
