/**
 * Do the editor checks notice a broken editor? A check that has only ever passed proves little. This makes copies of the real build that are
 * broken on purpose, one thing each, and runs the group of checks that is meant to notice it (the scripted-person scenario unless the copy says
 * otherwise) against every copy: each broken copy must FAIL, on a row that is about the thing that was broken, and a copy changed in no way must
 * still pass. A copy that fails only because the group fell over (a timeout, a missing element) is not counted as noticed unless its failing
 * row says what was broken.
 *
 *   pnpm editor:mutants [--only <name>]
 *
 * A copy is made by changing one place in the built `editor.js`. The place is found by something that survives minifying (the name of a property,
 * a constant, the shape of one call) and must occur exactly once, so that a change of the build that moves it makes this stop loudly instead of
 * "breaking" nothing. The real build under demo/dist is never touched, and the report in dist/ is not written (see `--dist` in editor-check.ts).
 * Needs `pnpm build` first. Takes about half a minute for each copy (all 11 took 369 s in the last full run of Phase 5).
 *
 * The first four copies were chosen by the author. The next seven are the changes that an independent review made to the build and that the checks
 * of that day did not notice (message gate, ZIP checks, Play and typed text, colour field, the bar's word for unsaved work); each now has a row.
 */
import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));

interface Mutant {
  name: string;
  /** What is broken, in words. */
  broken: string;
  /** Changes the built editor.js; throws unless the place is found exactly once. */
  change(js: string): string;
  /** The group of `editor-check.ts` that is meant to notice it. */
  group?: string;
  /** A failing row must match this: the check noticed the thing that was broken, not something else. */
  noticed: RegExp;
}

/** `js` with the one place `pattern` finds replaced. */
function once(js: string, pattern: RegExp, by: string): string {
  const found = js.match(new RegExp(pattern.source, `${pattern.flags.replaceAll('g', '')}g`)) ?? [];
  if (found.length !== 1)
    throw new Error(`expected ${pattern} exactly once in editor.js, found ${found.length}: the build has changed, so this mutant must be updated`);
  return js.replace(pattern, by);
}

const MUTANTS: Mutant[] = [
  {
    name: 'unchanged',
    broken: 'nothing (the control: a copy that must pass)',
    change: (js) => js,
    noticed: /^$/,
  },
  {
    name: 'no-autosave',
    broken: 'the project is never saved: the editor looks fine and loses everything when the page is closed',
    change: (js) => once(js, /this\.autosaveMs<=0\|\|/, '!0||'),
    noticed: /stored|saved|project|group ran/i,
  },
  {
    name: 'bad-zip',
    broken: 'the ZIP writer writes a wrong signature for the central directory: the editor reads its own files back, other tools refuse them',
    change: (js) => once(js, /33639248/, '33639249'),
    noticed: /unzip/,
  },
  {
    name: 'no-scripts-in-play',
    broken: 'Play hands the game no compiled scripts: a game that uses a script cannot start',
    change: (js) => once(js, /scripts:[\w$]+\.scripts\.map\(/, 'scripts:[].map('),
    noticed: /game to run/,
  },
  {
    name: 'frame-origin-unchecked',
    broken: 'the editor takes messages from the game frame\u2019s window whatever origin they come from',
    group: 'play',
    change: (js) => once(js, /&&[\w$]+!==void 0&&[\w$]+\.origin===[\w$]+\}/, '}'),
    noticed: /gate asks for both/,
  },
  {
    name: 'frame-source-unchecked',
    broken: 'the editor takes messages from any window of the runtime\u2019s origin, not only from the game frame',
    group: 'play',
    change: (js) => once(js, /!=null&&[\w$]+\.source===[\w$]+&&/, '!=null&&'),
    noticed: /gate asks for both/,
  },
  {
    name: 'zip-crc-unchecked',
    broken: 'the ZIP reader does not compare a file with its checksum',
    group: 'zip',
    change: (js) => once(js, /if\([\w$]+\([\w$]+\)!==[\w$]+\.crc\)throw/, 'if(!1)throw'),
    noticed: /whose checksum is not the one the list gives/,
  },
  {
    name: 'zip-overlap-unchecked',
    broken: 'the ZIP reader accepts entries whose data share bytes (the way a small archive is made to unpack to gigabytes)',
    group: 'zip',
    change: (js) => once(js, /if\([\w$]+\.from<[\w$]+\.to\)throw/, 'if(!1)throw'),
    noticed: /two entries whose data share bytes/,
  },
  {
    name: 'play-no-flush',
    broken: 'Play does not first send what is being typed in the code editor to the project: the game runs the text from before the typing',
    group: 'script',
    change: (js) => once(js, /before:\(\)=>[\w$]+\.flush\(\)/, 'before:()=>Promise.resolve()'),
    noticed: /typed and played at once/,
  },
  {
    name: 'colour-any',
    broken: 'the colour field accepts any text as far as the field is concerned (its pattern is "anything")',
    group: 'edit',
    change: (js) => once(js, /pattern:[\w$]+\.source,max:9/, 'pattern:".*",max:9'),
    noticed: /colour field refuses/,
  },
  {
    name: 'never-unsaved',
    broken: 'the top bar never says "Unsaved changes": it says Saved while changes are waiting',
    group: 'edit',
    change: (js) => once(js, /[\w$]+\.dirty\|\|[\w$]+\.dirty\?\{text:"Unsaved changes",tone:"warn"\}:/, ''),
    noticed: /bar tells the truth about saving/,
  },
];

const only = process.argv.includes('--only') ? process.argv[process.argv.indexOf('--only') + 1] : undefined;
const chosen = MUTANTS.filter((m) => only === undefined || m.name === only);
if (chosen.length === 0) throw new Error(`no copy is called "${only}"; the names are ${MUTANTS.map((m) => m.name).join(', ')}`);

const lines: string[] = [];
let wrong = 0;
for (const m of chosen) {
  const dir = mkdtempSync(join(tmpdir(), `r32-mutant-${m.name}-`));
  cpSync(`${root}demo/dist`, dir, { recursive: true });
  const file = `${dir}/editor/editor.js`;
  writeFileSync(file, m.change(readFileSync(file, 'utf8')));
  console.log(`\n== ${m.name}: ${m.broken}\n   copy: ${dir}`);
  const run = spawnSync('node', ['tools/src/editor-check.ts', '--only', m.group ?? 'scenario', '--dist', dir], {
    cwd: root,
    encoding: 'utf8',
    timeout: 9 * 60_000,
    maxBuffer: 64 * 1024 * 1024,
  });
  const failing = run.stdout.split('\n').filter((l) => l.startsWith('FAIL'));
  const passed = run.stdout.split('\n').filter((l) => l.startsWith('pass')).length;
  const expectPass = m.name === 'unchanged';
  const ok = expectPass ? run.status === 0 && failing.length === 0 : run.status === 1 && failing.some((l) => m.noticed.test(l));
  if (!ok) wrong++;
  console.log(`   ${passed} rows passed, ${failing.length} failed, exit ${run.status}${run.error ? `, ${run.error.message}` : ''}`);
  for (const l of failing.slice(0, 4)) console.log(`   ${l.slice(0, 300)}`);
  // The copy was made by this tool in the system's temporary folder and nobody else reads it: it goes when it has behaved as expected (one that
  // did not is kept, with its path printed above, for whoever looks into it).
  if (ok) rmSync(dir, { recursive: true, force: true });
  lines.push(
    `${ok ? 'as expected' : 'WRONG      '}  ${m.name.padEnd(24)} ${(m.group ?? 'scenario').padEnd(9)} ${expectPass ? 'passes' : 'fails'}: ${m.broken}`,
  );
}
console.log(`\n${lines.join('\n')}\n\n${wrong === 0 ? 'every copy behaved as it should' : `${wrong} copy(ies) did not`}`);
process.exit(wrong === 0 ? 0 : 1);
