/**
 * Do the editor checks notice a broken editor? A check that has only ever passed proves little. This makes copies of the real build that are
 * broken on purpose, one thing each, and runs the group of checks that is meant to notice it (the scripted-person scenario unless the copy says
 * otherwise) against every copy: each broken copy must FAIL, on a row that is about the thing that was broken, and a copy changed in no way must
 * still pass. A copy that fails only because the group fell over (a timeout, a missing element) is not counted as noticed unless its failing
 * row says what was broken.
 *
 *   pnpm editor:mutants [--only <name>[,<name>…]]
 *
 * A copy is made by changing one place in the built editor (`editor.js` or one of its chunks). The place is found by something that survives minifying (the name of a property,
 * a constant, the shape of one call) and must occur exactly once, so that a change of the build that moves it makes this stop loudly instead of
 * "breaking" nothing. The real build under demo/dist is never touched, and the report in dist/ is not written (see `--dist` in editor-check.ts).
 * Needs `pnpm build` first. Three copies are checked at the same time.
 *
 * The first four copies were chosen by the author. The next seven are the changes that an independent review made to the build and that the checks
 * of that day did not notice (message gate, ZIP checks, Play and typed text, colour field, the bar's word for unsaved work); each now has a row. The last
 * eight break what Phase 6 added.
 */
import { spawn } from 'node:child_process';
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));

interface Mutant {
  name: string;
  /** What is broken, in words. */
  broken: string;
  /** The place in the built editor that is changed, found exactly once in all of its files, and what stands there instead. The control has none. */
  find?: RegExp;
  by?: string;
  /** The group of `editor-check.ts` that is meant to notice it. */
  group?: string;
  /** A failing row must match this: the check noticed the thing that was broken, not something else. */
  noticed: RegExp;
}

/** The files of the built editor that can be broken: its entry and the pieces that it loads. The compiler and the code editor are other people's work. */
function filesOf(dir: string): string[] {
  const chunks = `${dir}/editor/chunks`;
  return [`${dir}/editor/editor.js`, ...readdirSync(chunks).flatMap((f) => (f.endsWith('.js') && !f.startsWith('code-editor') ? [`${chunks}/${f}`] : []))];
}

/** The file of a copy that has the place that `find` finds; throws unless there is exactly one place. */
function placeOf(dir: string, find: RegExp): string {
  const all = new RegExp(find.source, `${find.flags.replaceAll('g', '')}g`);
  const found = filesOf(dir).flatMap((file) => (readFileSync(file, 'utf8').match(all) ?? []).map(() => file));
  const [file] = found;
  if (file === undefined || found.length !== 1)
    throw new Error(`expected ${find} exactly once in the built editor, found ${found.length}: the build has changed, so this mutant must be updated`);
  return file;
}

const MUTANTS: Mutant[] = [
  {
    name: 'unchanged',
    broken: 'nothing (the control: a copy that must pass)',
    noticed: /^$/,
  },
  {
    name: 'no-autosave',
    broken: 'the project is never saved: the editor looks fine and loses everything when the page is closed',
    find: /this\.autosaveMs<=0\|\|/,
    by: '!0||',
    noticed: /stored|saved|project|group ran/i,
  },
  {
    name: 'bad-zip',
    broken: 'the ZIP writer writes a wrong signature for the central directory: the editor reads its own files back, other tools refuse them',
    find: /33639248/,
    by: '33639249',
    noticed: /unzip/,
  },
  {
    name: 'no-scripts-in-play',
    broken: 'Play hands the game no compiled scripts: a game that uses a script cannot start',
    find: /scripts:[\w$]+\.scripts\.map\(/,
    by: 'scripts:[].map(',
    noticed: /game to run/,
  },
  {
    name: 'frame-origin-unchecked',
    broken: 'the editor takes messages from the game frame\u2019s window whatever origin they come from',
    group: 'play',
    find: /&&[\w$]+!==void 0&&[\w$]+\.origin===[\w$]+\}/,
    by: '}',
    noticed: /gate asks for both/,
  },
  {
    name: 'frame-source-unchecked',
    broken: 'the editor takes messages from any window of the runtime\u2019s origin, not only from the game frame',
    group: 'play',
    find: /!=null&&[\w$]+\.source===[\w$]+&&/,
    by: '!=null&&',
    noticed: /gate asks for both/,
  },
  {
    name: 'zip-crc-unchecked',
    broken: 'the ZIP reader does not compare a file with its checksum',
    group: 'zip',
    find: /if\([\w$]+\([\w$]+\)!==[\w$]+\.crc\)throw/,
    by: 'if(!1)throw',
    noticed: /whose checksum is not the one the list gives/,
  },
  {
    name: 'zip-overlap-unchecked',
    broken: 'the ZIP reader accepts entries whose data share bytes (the way a small archive is made to unpack to gigabytes)',
    group: 'zip',
    find: /if\([\w$]+\.from<[\w$]+\.to\)throw/,
    by: 'if(!1)throw',
    noticed: /two entries whose data share bytes/,
  },
  {
    name: 'play-no-flush',
    broken: 'Play does not first send what is being typed in the code editor to the project: the game runs the text from before the typing',
    group: 'script',
    find: /port:([\w$]+),before:\(\)=>[\w$]+\([\w$]+\)/,
    by: 'port:$1,before:()=>Promise.resolve()',
    noticed: /typed and played at once/,
  },
  {
    name: 'colour-any',
    broken: 'the colour field accepts any text as far as the field is concerned (its pattern is "anything")',
    group: 'edit',
    find: /pattern:[\w$]+\.source,max:9/,
    by: 'pattern:".*",max:9',
    noticed: /colour field refuses/,
  },
  {
    name: 'never-unsaved',
    broken: 'the top bar never says "Unsaved changes": it says Saved while changes are waiting',
    group: 'edit',
    find: /[\w$]+\.dirty\|\|[\w$]+\.dirty\?\{text:"Unsaved changes",tone:"busy"\}:/,
    by: '',
    noticed: /bar tells the truth about saving/,
  },
  // What Phase 6 added.
  {
    name: 'hero-never-walks',
    broken: 'the script of a 2D hero shows it standing while it walks',
    group: 'figures',
    find: /playSprite\(x > 8 \? walk : idle\)/,
    by: 'playSprite(idle)',
    noticed: /all four pictures of its steps/,
  },
  {
    name: 'hero-no-floor',
    broken: 'Use as hero brings no floor: the figure falls out of the picture',
    group: 'figures',
    find: /\.\.\.[\w$]+\|\|[\w$]+==="top"\?\[\]:[\w$]+\([\w$,]+\)/,
    by: '...[]',
    noticed: /it has a floor to stand on/,
  },
  {
    name: 'pose-not-mirrored',
    broken: 'Paste the pose mirrored pastes it as it was copied',
    group: 'characters',
    find: /\.posing\.time,[\w$]+\?[\w$]+\(([\w$]+)\):\1,/,
    by: '.posing.time,$1,',
    noticed: /pasted into it with left and right changed/,
  },
  {
    name: 'movement-half-speed',
    broken: 'the character editor plays a movement at half its speed',
    group: 'characters',
    find: /\.since\)\/1e3\*/,
    by: '.since)/2e3*',
    noticed: /as fast as the clock/,
  },
  {
    name: 'stroke-loses-a-cell',
    broken: 'the first cell of a stroke with the brush is not painted',
    group: 'tiles',
    find: /cells:([\w$]+)\.slice\(([\w$]+),/,
    by: 'cells:$1.slice($2+1,',
    noticed: /brush paints|stroke/,
  },
  {
    name: 'clip-events-lost',
    broken: 'the events of a sprite clip are never stored',
    group: 'sprites',
    find: /"animation2D\.setFrames",\{id:([\w$]+),name:([\w$]+),\.\.\.([\w$]+)\}/,
    by: '"animation2D.setFrames",{id:$1,name:$2,...$3,events:[]}',
    noticed: /an event are stored/,
  },
  {
    name: 'story-from-the-start',
    broken: 'Play from here plays a dialogue from its beginning, wherever the cursor is',
    group: 'story',
    find: /\([\w$]+\.view\.current\?\.line\(\)\?\?1\)/,
    by: '(1)',
    noticed: /Play from here begins at the passage/,
  },
  {
    name: 'first-step-goes-nowhere',
    broken: 'the buttons for the first steps of a template do not go to the field that they are about',
    group: 'gallery',
    find: /&&await ([\w$]+)\(`f-\$\{[\w$]+\.field\}`/,
    by: '&&await $1(`f-nothing`',
    noticed: /first/i,
  },
];

const only = process.argv.includes('--only') ? process.argv[process.argv.indexOf('--only') + 1]?.split(',') : undefined;
const chosen = MUTANTS.filter((m) => only === undefined || only.includes(m.name));
if (chosen.length === 0) throw new Error(`no copy is called "${only}"; the names are ${MUTANTS.map((m) => m.name).join(', ')}`);

/** Copies that are checked at the same time. A computer with few cores needs longer for each of them then, and some checks wait for a clock. */
const AT_ONCE = 3;

/** Breaks a copy and checks it. Returns whether it behaved as it should, and what there is to say about it. */
async function tryOut(m: Mutant): Promise<{ ok: boolean; line: string; text: string }> {
  const dir = mkdtempSync(join(tmpdir(), `r32-mutant-${m.name}-`));
  cpSync(`${root}demo/dist`, dir, { recursive: true });
  if (m.find) {
    const file = placeOf(dir, m.find);
    writeFileSync(file, readFileSync(file, 'utf8').replace(m.find, m.by ?? ''));
  }
  const group = m.group ?? 'scenario';
  const run = await new Promise<{ status: number | null; stdout: string }>((done) => {
    const child = spawn('node', ['tools/src/editor-check.ts', '--only', group, '--dist', dir], {
      cwd: root,
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 9 * 60_000,
    });
    let stdout = '';
    child.stdout.setEncoding('utf8').on('data', (text: string) => {
      stdout += text;
    });
    child.on('close', (status) => done({ status, stdout }));
  });
  const failing = run.stdout.split('\n').filter((l) => l.startsWith('FAIL'));
  const passed = run.stdout.split('\n').filter((l) => l.startsWith('pass')).length;
  const expectPass = m.find === undefined;
  const ok = expectPass ? run.status === 0 && failing.length === 0 : run.status === 1 && failing.some((l) => m.noticed.test(l));
  // The copy was made by this tool in the system's temporary folder and nobody else reads it: it goes when it has behaved as expected (one that
  // did not is kept, with its path printed here, for whoever looks into it).
  if (ok) rmSync(dir, { recursive: true, force: true });
  return {
    ok,
    text: [
      `== ${m.name}: ${m.broken}${ok ? '' : `\n   copy: ${dir}`}`,
      `   ${passed} rows passed, ${failing.length} failed, exit ${run.status}`,
      ...failing.slice(0, 4).map((l) => `   ${l.slice(0, 300)}`),
    ].join('\n'),
    line: `${ok ? 'as expected' : 'WRONG      '}  ${m.name.padEnd(24)} ${group.padEnd(10)} ${expectPass ? 'passes' : 'fails'}: ${m.broken}`,
  };
}

// A place that the build no longer has is found out before the first copy is made.
for (const m of chosen) if (m.find) placeOf(`${root}demo/dist`, m.find);

const lines = new Map<string, string>();
let wrong = 0;
const waiting = [...chosen];
await Promise.all(
  Array.from({ length: AT_ONCE }, async () => {
    for (let m = waiting.shift(); m; m = waiting.shift()) {
      const seen = await tryOut(m);
      if (!seen.ok) wrong++;
      lines.set(m.name, seen.line);
      console.log(`\n${seen.text}`);
    }
  }),
);
console.log(`\n${chosen.map((m) => lines.get(m.name)).join('\n')}\n\n${wrong === 0 ? 'every copy behaved as it should' : `${wrong} copy(ies) did not`}`);
process.exit(wrong === 0 ? 0 : 1);
