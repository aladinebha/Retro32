import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import type { FileContent, RObject } from '@retro32/commands';
import { encodePng } from '@retro32/runtime';
import { LIMITS } from '@retro32/scripting/limits';
import type { CompileResult, ScriptSource } from '@retro32/scripting/script-check';
import type { ToRuntime } from '@retro32/scripting/shell-messages';
import {
  addLines,
  addLogs,
  clearConsole,
  compileLine,
  consoleText,
  editGameId,
  emptyConsole,
  fromTheGame,
  gameFrameUrl,
  HEARTBEAT_MS,
  Inbox,
  LOAD_MS,
  MAX_LINES,
  MAX_REFUSED,
  placeText,
  recordLines,
  runtimeLine,
  runtimeOriginFrom,
  scriptSources,
} from './play-model.ts';
import { type FramePort, PlaySession, type RuntimeStats, type Timers } from './play-session.ts';

// -- Fakes: a clock that only moves when the test says so, and a game page that is a few lines ------------------

class FakeTimers implements Timers {
  time = 1000;
  shown = true;
  private next = 1;
  private jobs = new Map<number, { at: number; every: number | undefined; run: () => void }>();
  now(): number {
    return this.time;
  }
  visible(): boolean {
    return this.shown;
  }
  after(ms: number, run: () => void): () => void {
    const id = this.next++;
    this.jobs.set(id, { at: this.time + ms, every: undefined, run });
    return () => this.jobs.delete(id);
  }
  every(ms: number, run: () => void): () => void {
    const id = this.next++;
    this.jobs.set(id, { at: this.time + ms, every: ms, run });
    return () => this.jobs.delete(id);
  }
  get waiting(): number {
    return this.jobs.size;
  }
  /** Moves the clock forward and runs what falls due, in order of time. */
  advance(ms: number): void {
    const end = this.time + ms;
    for (;;) {
      let due: [number, { at: number; every: number | undefined; run: () => void }] | undefined;
      for (const e of this.jobs) if (e[1].at <= end && (due === undefined || e[1].at < due[1].at)) due = e;
      if (!due) break;
      const [id, job] = due;
      this.time = job.at;
      if (job.every === undefined) this.jobs.delete(id);
      else job.at += job.every;
      job.run();
    }
    this.time = end;
  }
}

const stats = (over: Partial<RuntimeStats> = {}): RuntimeStats => ({
  tick: 10,
  hash: '0123456789abcdef',
  paused: false,
  tainted: false,
  fps: 60,
  droppedMs: 0,
  steps: 1,
  packetBytes: 100,
  stepMs: 0.1,
  packetMs: 0.1,
  renderMs: 0.1,
  passes: 1,
  sprites: 1,
  draws3d: 0,
  speed: 1,
  canvas: '640x480',
  status: '{}',
  ...over,
});

/** The game page: answers what the editor asks the way the real one does, unless the test says otherwise. */
class FakePort implements FramePort {
  receive: ((data: unknown) => void) | undefined;
  sent: ToRuntime[] = [];
  mounts = 0;
  /** For every page that was put in: may it ask the browser for the mouse. */
  mayTakeMouse: boolean[] = [];
  unmounts = 0;
  focuses = 0;
  prepares = 0;
  prepareError: string | undefined;
  /** What the page does with a message; the default is a healthy game. */
  behave: (m: ToRuntime, port: FakePort) => void = (m, port) => {
    if (m.type === 'putGame') port.say({ type: 'gamePut', game: m.game, ok: true, message: '' });
    if (m.type === 'load')
      port.say({ type: 'loaded', game: m.game, name: 'Coin Run', scripts: 2, controls: 'Controls: arrows move, space jumps.', abi: 1, packetVersion: '1' });
  };
  onMount: (port: FakePort) => void = (port) => port.say({ type: 'ready', backend: 'webgl2', diagnostics: 'backend: webgl2' });

  async prepare(): Promise<void> {
    this.prepares++;
    if (this.prepareError) throw new Error(this.prepareError);
  }
  mount(mouse: boolean): void {
    this.mounts++;
    this.mayTakeMouse.push(mouse);
    this.onMount(this);
  }
  unmount(): void {
    this.unmounts++;
  }
  post(m: ToRuntime): void {
    this.sent.push(m);
    this.behave(m, this);
  }
  focus(): void {
    this.focuses++;
  }
  /** A message from the page arrives later, as a message event does. */
  say(m: unknown): void {
    queueMicrotask(() => this.receive?.(m));
  }
  get types(): string[] {
    return this.sent.map((m) => m.type);
  }
}

const flush = async (): Promise<void> => {
  for (let i = 0; i < 8; i++) await new Promise((done) => setImmediate(done));
};

const COIN_SCRIPT = "import { Behavior } from 'retro32';\nexport default class Player extends Behavior {}\n";

function projectWith(assets: object[]): RObject {
  return { id: 'coin-run', name: 'Coin Run', kind: '2d', assets, scenes: [] } as unknown as RObject;
}

interface Rig {
  session: PlaySession;
  port: FakePort;
  timers: FakeTimers;
  compiled: ScriptSource[][];
  setProject(p: RObject, files?: Map<string, FileContent>): void;
  revision: number;
}

function rig(options: { compile?: (s: readonly ScriptSource[]) => Promise<CompileResult>; before?: () => Promise<void> } = {}): Rig {
  const port = new FakePort();
  const timers = new FakeTimers();
  const compiled: ScriptSource[][] = [];
  const state = {
    project: projectWith([{ id: 'player', kind: 'script', source: 'scripts/player.ts' }]),
    files: new Map<string, FileContent>([['scripts/player.ts', COIN_SCRIPT]]),
    revision: 3,
  };
  const session = new PlaySession({
    read: () => ({ project: state.project, files: state.files, revision: state.revision }),
    compiler: {
      compile:
        options.compile ??
        (async (sources) => {
          compiled.push([...sources]);
          return { diagnostics: [], scripts: sources.map((s) => ({ id: s.id, file: s.file, code: `// compiled ${s.id}`, map: '{"version":3}' })) };
        }),
    },
    port,
    timers,
    ...(options.before ? { before: options.before } : {}),
  });
  const out: Rig = {
    session,
    port,
    timers,
    compiled,
    revision: 3,
    setProject(p, files) {
      state.project = p;
      if (files) state.files = files;
    },
  };
  Object.defineProperty(out, 'revision', { get: () => state.revision, set: (v: number) => (state.revision = v) });
  return out;
}

// -- The model -------------------------------------------------------------------------------------------------------

test('the game id is edit- and the project id as a name that the runtime accepts', () => {
  assert.equal(editGameId('coin-run'), 'edit-coin-run');
  assert.equal(editGameId('My Game!'), 'edit-my-game');
  assert.equal(editGameId('  --a__b--  '), 'edit-a-b');
  assert.equal(editGameId(''), 'edit-game');
  assert.equal(editGameId(undefined), 'edit-game');
  assert.equal(editGameId(42), 'edit-game');
  assert.equal(editGameId('日本語'), 'edit-game');
  assert.equal(editGameId('12'), 'edit-12');
  const long = editGameId('x'.repeat(200));
  assert.equal(long.length, 'edit-'.length + 58);
  assert.match(long, /^edit-[a-z0-9][a-z0-9-]{0,58}$/);
  // Cutting a name in the middle of a hyphen must not leave a trailing hyphen.
  assert.doesNotMatch(editGameId(`${'a'.repeat(57)}-b`), /-$/);
});

test('the scripts to play are the project\u2019s script assets with the text of the file each names', () => {
  const files = new Map([
    ['scripts/a.ts', 'A'],
    ['scripts/b.ts', 'B'],
  ]);
  const project = projectWith([
    { id: 'hero', kind: 'atlas', source: 'builtin:hero' },
    { id: 'a', kind: 'script', source: 'scripts/a.ts' },
    { id: 'b', kind: 'script', source: 'scripts/b.ts' },
    { id: 'gone', kind: 'script', source: 'scripts/gone.ts' },
  ]);
  const variables = [
    { id: 'coins', type: 'int' },
    { begins: 'door_', type: 'bool' },
  ];
  const declared = { names: ['coins'], begins: ['door_'] };
  const r = scriptSources({ ...project, variables } as unknown as RObject, files);
  assert.deepEqual(r.sources, [
    { id: 'a', file: 'scripts/a.ts', text: 'A', declared },
    { id: 'b', file: 'scripts/b.ts', text: 'B', declared },
  ]);
  assert.equal(r.problems.length, 1);
  assert.match(r.problems[0] as string, /"gone".*scripts\/gone\.ts.*does not have/);
  // A script file that no asset names is not played, and odd assets are skipped, not trusted.
  assert.deepEqual(
    scriptSources({ schemaVersion: 1, assets: [null, 5, 'x', [], { kind: 'script', id: 'z', source: 'scripts/a.ts' }] } as unknown as RObject, files).sources,
    [{ id: 'z', file: 'scripts/a.ts', text: 'A', declared: undefined }],
  );
  assert.deepEqual(scriptSources({} as RObject, files), { sources: [], problems: [] });
});

test('the console keeps the last lines, counts what was lost, collapses repeats and counts errors until it is cleared', () => {
  let c = emptyConsole();
  c = addLines(c, [{ level: 'info', text: 'hello' }]);
  c = addLines(c, [{ level: 'info', text: 'tick', tick: 1 }]);
  c = addLines(c, [{ level: 'info', text: 'tick', tick: 2 }]);
  c = addLines(c, [{ level: 'info', text: 'tick', tick: 3 }]);
  assert.deepEqual(
    c.lines.map((l) => [l.text, l.repeat, l.tick]),
    [
      ['hello', 1, undefined],
      ['tick', 3, 3],
    ],
    'the same line three times in a row is one line with a count and the newest step',
  );
  c = addLines(c, [{ level: 'warn', text: 'tick', tick: 4 }]);
  assert.equal(c.lines.length, 3, 'the same text at another level is another line');
  c = addLines(c, [
    { level: 'error', text: 'boom', where: { file: 'scripts/a.ts', line: 1, column: 2 } },
    { level: 'error', text: 'boom', where: { file: 'scripts/a.ts', line: 1, column: 2 } },
    { level: 'error', text: 'boom', where: { file: 'scripts/a.ts', line: 9, column: 2 } },
  ]);
  assert.equal(c.errors, 3);
  assert.equal(c.warnings, 1);
  assert.equal(c.lines.length, 5, 'the same text in another place is another line, and the same place twice is one line');
  for (let i = 0; i < 400; i++) c = addLines(c, [{ level: 'info', text: `line ${i}` }]);
  assert.equal(c.lines.length, MAX_LINES);
  assert.equal(c.lines.at(-1)?.text, 'line 399');
  assert.equal(c.dropped, 5 + 400 - MAX_LINES);
  assert.equal(c.errors, 3, 'the counts survive lines scrolling away');
  const ids = c.lines.map((l) => l.id);
  assert.equal(new Set(ids).size, ids.length, 'every line has its own id');
  c = addLogs(c, [{ level: 'info', text: 'from the game', tick: 7 }], 5);
  assert.equal(c.dropped, 5 + 400 - MAX_LINES + 1 + 5, 'lines the game page could not send are counted too');
  const next = c.nextId;
  c = clearConsole(c);
  assert.deepEqual([c.lines.length, c.dropped, c.errors, c.warnings], [0, 0, 0, 0]);
  assert.equal(c.nextId, next, 'a cleared console does not reuse ids');
  assert.equal(addLines(c, []), c, 'nothing to add changes nothing');
  assert.equal(
    consoleText(
      addLines(emptyConsole(), [
        { level: 'info', text: 'a' },
        { level: 'error', text: 'b', tick: 4 },
        { level: 'error', text: 'b', tick: 5 },
      ]),
    ),
    'a\n[error] (step 5) b (x2)',
  );
});

test('compile problems and runtime errors are written with file, line and column', () => {
  assert.deepEqual(compileLine({ code: 'TS2304', file: 'scripts/player.ts', line: 6, column: 11, message: "Cannot find name 'x'." }), {
    level: 'error',
    text: "scripts/player.ts:6:11 TS2304: Cannot find name 'x'.",
    where: { file: 'scripts/player.ts', line: 6, column: 11 },
  });
  assert.deepEqual(compileLine({ code: 'RETRO32-1008', file: 'scripts/a.ts', line: 0, column: 0, message: 'too big' }), {
    level: 'error',
    text: 'scripts/a.ts RETRO32-1008: too big',
  });
  const r = runtimeLine({
    kind: 'script',
    message: 'x is not defined',
    file: 'scripts/player.ts',
    line: 12,
    column: 5,
    callback: 'onUpdate',
    entity: 3,
    stack: 'at onUpdate (scripts/player.ts:12:5)',
  });
  assert.equal(r.text, 'script error at scripts/player.ts:12:5 in onUpdate (entity 3)\nx is not defined\nat onUpdate (scripts/player.ts:12:5)');
  assert.deepEqual(r.where, { file: 'scripts/player.ts', line: 12, column: 5 });
  assert.equal(runtimeLine({ kind: 'timeout', message: 'too slow' }).where, undefined);
  assert.deepEqual(runtimeLine({ kind: 'script', message: 'm', file: 'scripts/p.ts', line: 3 }).where, { file: 'scripts/p.ts', line: 3, column: 1 });
});

test('the runtime origin comes from the site\u2019s config and must be another host than the editor\u2019s page', () => {
  assert.equal(runtimeOriginFrom({ runtimeOrigin: 'http://localhost:8081' }, '127.0.0.1'), 'http://localhost:8081');
  assert.equal(runtimeOriginFrom({ runtimeOrigin: 'https://play.example.com/anything?x=1' }, 'editor.example.com'), 'https://play.example.com');
  for (const [config, host, problem] of [
    [{ runtimeOrigin: 'http://127.0.0.1:9000' }, '127.0.0.1', /another host/],
    [{ runtimeOrigin: 'http://localhost:9000' }, 'localhost', /another host/],
    [{ runtimeOrigin: 'javascript:alert(1)' }, 'x', /http or https/],
    [{ runtimeOrigin: 'file:///etc' }, 'x', /http or https/],
    [{ runtimeOrigin: 'not an address' }, 'x', /not an address/],
    [{ runtimeOrigin: 5 }, 'x', /names no runtime origin/],
    [{}, 'x', /names no runtime origin/],
    [null, 'x', /names no runtime origin/],
    [[], 'x', /names no runtime origin/],
    ['http://a.example', 'x', /names no runtime origin/],
  ] as const) {
    assert.throws(() => runtimeOriginFrom(config, host), problem, JSON.stringify(config));
  }
});

test('the game frame loads the game page, and says so when the editor itself is on a touch screen', () => {
  assert.equal(gameFrameUrl('http://localhost:8081', false), 'http://localhost:8081/run.html?backend=auto');
  assert.equal(gameFrameUrl('http://localhost:8081', true), 'http://localhost:8081/run.html?backend=auto&touch=1');
});

// -- The gate for messages from the frame ------------------------------------------------------------------------------

test('a message counts as the game\u2019s only when it comes from the frame\u2019s own window and from the runtime\u2019s origin, both', () => {
  const frame = { name: 'the frame' };
  const editor = { name: 'the editor' };
  const origin = 'http://localhost:8081';
  assert.equal(fromTheGame({ source: frame, origin }, frame, origin), true);
  // the right window from another origin, and the right origin from another window: each alone is refused
  assert.equal(fromTheGame({ source: frame, origin: 'http://evil.example' }, frame, origin), false);
  assert.equal(fromTheGame({ source: frame, origin: 'null' }, frame, origin), false);
  assert.equal(fromTheGame({ source: frame, origin: 'http://localhost:8082' }, frame, origin), false);
  assert.equal(fromTheGame({ source: frame, origin: 'http://localhost:8081.evil.example' }, frame, origin), false);
  assert.equal(fromTheGame({ source: editor, origin }, frame, origin), false);
  assert.equal(fromTheGame({ source: { name: 'another frame' }, origin }, frame, origin), false);
  // nothing matches a frame that is not there, even a message with no source (null equals null)
  assert.equal(fromTheGame({ source: null, origin }, null, origin), false);
  assert.equal(fromTheGame({ source: undefined, origin }, undefined, origin), false);
  assert.equal(fromTheGame({ source: frame, origin }, null, origin), false);
  // and nothing matches before the runtime's origin is known
  assert.equal(fromTheGame({ source: frame, origin: 'undefined' }, frame, undefined), false);
  assert.equal(fromTheGame({ source: frame, origin: '' }, frame, undefined), false);
});

test('a message from the frame is let in only when it has the shape the protocol allows, at a rate that is not a flood', () => {
  const got: string[] = [];
  const refused: string[] = [];
  const cut: string[] = [];
  let now = 0;
  const inbox = new Inbox(() => now, { message: (m) => got.push(m.type), refused: (r) => refused.push(r), cutOff: (r) => cut.push(r) });
  inbox.accept({ type: 'paused', paused: true });
  inbox.accept({ type: 'paused', paused: 'yes' });
  inbox.accept({ type: 'nonsense' });
  inbox.accept('text');
  inbox.accept(null);
  inbox.accept({ type: 'paused', paused: true, extra: 1 });
  assert.deepEqual(got, ['paused']);
  assert.equal(refused.length, 5);
  assert.equal(cut.length, 0);
  // More than the limit in a second: cut off, and nothing after that is looked at.
  for (let i = 0; i < LIMITS.messagesPerSecond + 5; i++) inbox.accept({ type: 'paused', paused: false });
  assert.equal(cut.length, 1);
  assert.match(cut[0] as string, /more than \d+ messages in a second/);
  const seen = got.length;
  inbox.accept({ type: 'paused', paused: true });
  assert.equal(got.length, seen, 'a frame that was cut off is not listened to');
  // A new frame is.
  now += 5000;
  inbox.reset();
  inbox.accept({ type: 'paused', paused: true });
  assert.equal(got.length, seen + 1);
});

test('a frame that keeps sending refused messages is cut off after the limit, and the reason is kept short', () => {
  const refused: string[] = [];
  const cut: string[] = [];
  let now = 0;
  const inbox = new Inbox(() => (now += 10), { message: () => undefined, refused: (r) => refused.push(r), cutOff: (r) => cut.push(r) });
  for (let i = 0; i < MAX_REFUSED + 1; i++) inbox.accept({ type: 'x'.repeat(5000) });
  assert.deepEqual(cut, ['it sent too many invalid messages']);
  assert.equal(refused.length, MAX_REFUSED + 1);
  assert.ok(
    refused.every((r) => r.length <= 200),
    'a long reason is cut',
  );
});

// -- The session --------------------------------------------------------------------------------------------------------

test('Play compiles the scripts, hands the project over, loads it, and the game is running with the keyboard in its frame', async () => {
  const r = rig();
  const phases: string[] = [];
  r.session.state.subscribe(() => {
    const p = r.session.state.get().phase;
    if (phases.at(-1) !== p) phases.push(p);
  });
  await r.session.start();
  assert.deepEqual(phases, ['compiling', 'starting', 'running']);
  assert.deepEqual(r.port.types, ['putGame', 'load']);
  const put = r.port.sent[0] as Extract<ToRuntime, { type: 'putGame' }>;
  assert.equal(put.game, 'edit-coin-run');
  assert.deepEqual(JSON.parse(put.project), {
    id: 'coin-run',
    name: 'Coin Run',
    kind: '2d',
    assets: [{ id: 'player', kind: 'script', source: 'scripts/player.ts' }],
    scenes: [],
  });
  assert.deepEqual(put.scripts, [{ id: 'player', code: '// compiled player', map: '{"version":3}' }]);
  assert.deepEqual(r.port.sent[1], { type: 'load', game: 'edit-coin-run' });
  assert.deepEqual(r.compiled, [[{ id: 'player', file: 'scripts/player.ts', text: COIN_SCRIPT, declared: { names: [], begins: [] } }]]);
  const s = r.session.state.get();
  assert.equal(s.phase, 'running');
  assert.equal(s.name, 'Coin Run');
  assert.equal(s.revision, 3, 'the state says which revision of the project is playing');
  assert.equal(s.renderer, 'backend: webgl2');
  assert.equal(r.port.mounts, 1);
  assert.equal(r.port.focuses, 1, 'the keyboard goes to the game');
  assert.match(r.session.console.get().lines.at(-1)?.text ?? '', /Started Coin Run\. Controls: arrows move/);
  assert.equal(r.session.console.get().errors, 0);
  // Nothing is left waiting: every wait ended with its answer, and only the heartbeat is on the clock.
  assert.equal(r.timers.waiting, 1);
});

test('a project with no scripts never starts the compiler', async () => {
  let calls = 0;
  const r = rig({
    compile: async () => {
      calls++;
      return { diagnostics: [], scripts: [] };
    },
  });
  r.setProject(projectWith([]), new Map());
  await r.session.start();
  assert.equal(calls, 0);
  assert.equal(r.session.state.get().phase, 'running');
  assert.deepEqual((r.port.sent[0] as Extract<ToRuntime, { type: 'putGame' }>).scripts, []);
});

test('the pictures that the assets show go with the game, each once, and nothing else of the files does', async () => {
  const r = rig();
  const red = encodePng({ width: 2, height: 2, data: new Uint8Array(16).fill(255) });
  const atlas = (id: string, source: string) => ({ id, kind: 'atlas', source, grid: { cell: [1, 1], columns: 2, frames: 4 } });
  const assets = [atlas('a', 'assets/a.png'), atlas('b', 'assets/a.png'), atlas('hero', 'builtin:hero'), { id: 't', kind: 'texture', source: 'assets/t.png' }];
  const files = new Map<string, FileContent>([
    ['assets/a.png', red],
    ['assets/t.png', red],
    ['assets/unused.png', red],
    ['replays/x.json', '{}'],
  ]);
  r.setProject(projectWith(assets), files);
  await r.session.start();
  assert.equal(r.session.state.get().phase, 'running');
  assert.deepEqual((r.port.sent[0] as Extract<ToRuntime, { type: 'putGame' }>).pictures, [
    { source: 'assets/a.png', data: red },
    { source: 'assets/t.png', data: red },
  ]);
});

test('a picture that is missing, damaged or too small for its frames stops Play before anything starts, and is named', async () => {
  const r = rig();
  const small = encodePng({ width: 2, height: 2, data: new Uint8Array(16).fill(255) });
  const assets = [
    { id: 'gone', kind: 'texture', source: 'assets/gone.png' },
    { id: 'broken', kind: 'texture', source: 'assets/broken.png' },
    { id: 'small', kind: 'atlas', source: 'assets/small.png', grid: { cell: [2, 2], columns: 2, frames: 2 } },
  ];
  r.setProject(
    projectWith(assets),
    new Map([
      ['assets/broken.png', new Uint8Array(3)],
      ['assets/small.png', small],
    ]),
  );
  await r.session.start();
  assert.equal(r.session.state.get().phase, 'error');
  assert.equal(r.port.mounts, 0);
  const said = r.session.console.get().lines.map((l) => l.text);
  assert.ok(said.some((l) => l.includes('asset "gone" (assets/gone.png): There is no file assets/gone.png in the project.')));
  assert.ok(said.some((l) => l.includes('asset "broken" (assets/broken.png): This is not a PNG picture.')));
  assert.ok(
    said.some((l) => /asset "small" \(assets\/small\.png\): .*need 4x2 pixels, and the picture is 2x2/.test(l)),
    said.join('\n'),
  );
});

test('problems in the scripts are listed with file, line and column and nothing is started', async () => {
  const r = rig({
    compile: async () => ({
      scripts: [],
      diagnostics: [
        { code: 'TS2304', file: 'scripts/player.ts', line: 6, column: 11, message: "Cannot find name 'nope'." },
        { code: 'RETRO32-1001', file: 'scripts/player.ts', line: 9, column: 3, message: 'Date is not allowed' },
      ],
    }),
  });
  await r.session.start();
  const s = r.session.state.get();
  assert.equal(s.phase, 'error');
  assert.match(s.problem ?? '', /2 problems in the scripts, so nothing was started/);
  assert.equal(r.port.mounts, 0, 'no frame was made');
  assert.deepEqual(r.port.sent, []);
  const lines = r.session.console.get().lines;
  assert.deepEqual(
    lines.map((l) => l.text),
    ["scripts/player.ts:6:11 TS2304: Cannot find name 'nope'.", 'scripts/player.ts:9:3 RETRO32-1001: Date is not allowed'],
  );
  assert.deepEqual(lines[0]?.where, { file: 'scripts/player.ts', line: 6, column: 11 });
  assert.equal(r.session.console.get().errors, 2);
  // Fixing them and pressing Play again works.
  r.setProject(projectWith([{ id: 'player', kind: 'script', source: 'scripts/player.ts' }]));
  const ok = rig();
  await ok.session.start();
  assert.equal(ok.session.state.get().phase, 'running');
});

test('a script asset whose file is missing is told to the person before anything is compiled', async () => {
  const r = rig();
  r.setProject(projectWith([{ id: 'lost', kind: 'script', source: 'scripts/lost.ts' }]), new Map());
  await r.session.start();
  assert.equal(r.session.state.get().phase, 'error');
  assert.match(r.session.console.get().lines[0]?.text ?? '', /"lost".*scripts\/lost\.ts/);
  assert.equal(r.compiled.length, 0);
  assert.equal(r.port.mounts, 0);
});

test('a compiler that fails is reported as such, once, and the person can try again', async () => {
  let n = 0;
  const r = rig({
    compile: async (sources) => {
      if (n++ === 0) throw new Error('the script checker did not answer within 90 s');
      return { diagnostics: [], scripts: sources.map((s) => ({ id: s.id, file: s.file, code: 'x', map: '' })) };
    },
  });
  await r.session.start();
  assert.equal(r.session.state.get().phase, 'error');
  assert.match(r.session.state.get().problem ?? '', /The scripts could not be checked: the script checker did not answer/);
  assert.equal(r.session.console.get().errors, 1);
  await r.session.start();
  assert.equal(r.session.state.get().phase, 'running');
  assert.equal(r.session.console.get().errors, 0, 'a new start begins with an empty console');
});

test('a game page that cannot be reached says why, and a page that does not take the project stops the attempt before load', async () => {
  const r = rig();
  r.port.prepareError = 'the runtime origin must be on another host than this page';
  await r.session.start();
  assert.equal(r.session.state.get().phase, 'error');
  assert.match(r.session.state.get().problem ?? '', /Playing is not available here: the runtime origin must be on another host/);
  assert.equal(r.port.mounts, 0);

  const full = rig();
  full.port.behave = (m, port) => {
    if (m.type === 'putGame') port.say({ type: 'gamePut', game: m.game, ok: false, message: 'the compiled scripts total 2000000 bytes; the limit is 1048576' });
  };
  await full.session.start();
  assert.equal(full.session.state.get().phase, 'error');
  assert.match(full.session.state.get().problem ?? '', /did not take the project: the compiled scripts total/);
  assert.deepEqual(full.port.types, ['putGame'], 'nothing was loaded');

  const wrong = rig();
  wrong.port.behave = (m, port) => {
    if (m.type === 'putGame') port.say({ type: 'gamePut', game: 'edit-other', ok: true, message: '' });
  };
  await wrong.session.start();
  assert.match(wrong.session.state.get().problem ?? '', /named another game/);
});

test('a page that never says it is ready, or never answers, ends the attempt with the time it waited', async () => {
  const r = rig();
  r.port.onMount = () => undefined;
  const started = r.session.start();
  await flush();
  assert.equal(r.session.state.get().phase, 'starting');
  r.timers.advance(LOAD_MS);
  await started;
  assert.equal(r.session.state.get().phase, 'error');
  assert.match(r.session.state.get().problem ?? '', /did not answer within 20 seconds \(waiting for "ready"\)/);

  const slow = rig();
  slow.port.behave = () => undefined;
  const p = slow.session.start();
  await flush();
  slow.timers.advance(LOAD_MS);
  await p;
  assert.match(slow.session.state.get().problem ?? '', /waiting for "gamePut"/);
});

test('an error the game page reports while loading is the reason the attempt failed, and is in the console once', async () => {
  const r = rig();
  r.port.behave = (m, port) => {
    if (m.type === 'putGame') port.say({ type: 'gamePut', game: m.game, ok: true, message: '' });
    if (m.type === 'load')
      port.say({
        type: 'error',
        terminated: true,
        diagnostic: { kind: 'load', message: 'script "player" has no default export', file: 'scripts/player.ts', line: 1, column: 1 },
      });
  };
  await r.session.start();
  const s = r.session.state.get();
  assert.equal(s.phase, 'error');
  assert.match(s.problem ?? '', /load error at scripts\/player\.ts:1:1: script "player" has no default export/);
  assert.equal(r.session.console.get().errors, 1, 'one line, not one for the message and one for the failure');
});

test('an error in the running game stops it with file, line and column in the console, and Restart plays again in the same frame', async () => {
  const r = rig();
  await r.session.start();
  r.port.say({ type: 'logs', logs: [{ level: 'info', text: 'about to fail', tick: 4 }], droppedLogs: 0 });
  r.port.say({
    type: 'error',
    terminated: false,
    diagnostic: { kind: 'script', message: 'x is not defined', file: 'scripts/player.ts', line: 12, column: 5, callback: 'onUpdate', entity: 3 },
  });
  await flush();
  const s = r.session.state.get();
  assert.equal(s.phase, 'error');
  assert.match(
    s.problem ?? '',
    /script error at scripts\/player\.ts:12:5 in onUpdate \(entity 3\): x is not defined\. The game stopped: fix the script and press Restart\./,
  );
  const lines = r.session.console.get().lines;
  assert.equal(lines.at(-2)?.text, 'about to fail');
  assert.match(lines.at(-1)?.text ?? '', /^script error at scripts\/player\.ts:12:5 in onUpdate \(entity 3\)\nx is not defined/);
  assert.deepEqual(lines.at(-1)?.where, { file: 'scripts/player.ts', line: 12, column: 5 });
  assert.equal(r.session.console.get().errors, 1);
  // Restart: the scripts are compiled again from the project as it is now, the same frame is used.
  r.port.sent.length = 0;
  await r.session.start();
  assert.equal(r.session.state.get().phase, 'running');
  assert.equal(r.port.mounts, 1, 'the frame is kept');
  assert.equal(r.port.unmounts, 0);
  assert.deepEqual(r.port.types, ['putGame', 'load']);
  assert.equal(r.compiled.length, 2);
  assert.equal(r.session.console.get().errors, 0);
});

test('Restart plays the project as it is now, and the state says which revision is playing', async () => {
  const r = rig();
  await r.session.start();
  assert.equal(r.session.state.get().revision, 3);
  r.revision = 9;
  r.setProject(projectWith([{ id: 'player', kind: 'script', source: 'scripts/player.ts' }]), new Map([['scripts/player.ts', `${COIN_SCRIPT}// edited\n`]]));
  await r.session.start();
  assert.equal(r.session.state.get().revision, 9);
  assert.match(r.compiled[1]?.[0]?.text ?? '', /\/\/ edited/);
});

test('only the page of a game that looks around with the mouse may ask for it, and such a game gets a new page', async () => {
  const r = rig();
  const play = async (input: object | undefined): Promise<boolean[]> => {
    r.setProject({ ...projectWith([]), settings: { simulation: { fixedStepHz: 60, seed: 1 }, ...(input ? { input } : {}) } } as unknown as RObject);
    await r.session.start();
    return r.port.mayTakeMouse;
  };
  assert.deepEqual(await play(undefined), [false]);
  assert.deepEqual(await play({ actions: { a: { mouse: ['Left'] } } }), [false], 'the buttons of the mouse can be read without taking it');
  await play({ actions: { look: { mouse: true } } });
  assert.deepEqual(await play({ actions: { look: { mouse: true } } }), [false, true]);
  assert.deepEqual(await play(undefined), [false, true, false], 'the next game does not keep what the last one was allowed');
});

test('pause, step and speed are asked of the game page, and what it says back is what the editor shows', async () => {
  const r = rig();
  r.session.togglePause();
  r.session.step();
  assert.deepEqual(r.port.sent, [], 'nothing is sent while nothing runs');
  await r.session.start();
  r.port.sent.length = 0;
  r.session.togglePause();
  assert.deepEqual(r.port.sent.at(-1), { type: 'pause', paused: true });
  r.port.say({ type: 'paused', paused: true });
  await flush();
  assert.equal(r.session.state.get().paused, true);
  r.session.togglePause();
  assert.deepEqual(r.port.sent.at(-1), { type: 'pause', paused: false });
  r.session.step();
  assert.deepEqual(r.port.sent.at(-1), { type: 'step' });
  r.session.setSpeed(2);
  assert.deepEqual(r.port.sent.at(-1), { type: 'speed', value: 2 });
  assert.equal(r.session.state.get().speed, 2);
  const before = r.port.sent.length;
  for (const bad of [0, 0.05, 9, Number.NaN, Number.POSITIVE_INFINITY]) r.session.setSpeed(bad);
  assert.equal(r.port.sent.length, before, 'a speed the page would refuse is not sent');
  assert.equal(r.session.state.get().speed, 2);
  r.port.say({ type: 'stats', stats: stats({ tick: 77, paused: true, speed: 2 }) });
  await flush();
  assert.equal(r.session.state.get().stats?.tick, 77);
  assert.equal(r.session.state.get().paused, true, 'the statistics carry the pause state too');
  // The speed the person chose is applied again when a game is loaded in a new frame.
  r.port.sent.length = 0;
  await r.session.start();
  assert.deepEqual(r.port.sent.at(-1), { type: 'speed', value: 2 });
});

test('log lines from the game reach the console, with their step and the number the page had to drop', async () => {
  const r = rig();
  await r.session.start();
  r.port.say({
    type: 'logs',
    logs: [
      { level: 'info', text: 'collected a coin', tick: 120 },
      { level: 'warn', text: 'low on time', tick: 121 },
    ],
    droppedLogs: 3,
  });
  await flush();
  const c = r.session.console.get();
  assert.deepEqual(
    c.lines.slice(-2).map((l) => [l.level, l.text, l.tick]),
    [
      ['info', 'collected a coin', 120],
      ['warn', 'low on time', 121],
    ],
  );
  assert.equal(c.dropped, 3);
  assert.equal(c.warnings, 1);
  r.session.clearConsole();
  assert.equal(r.session.console.get().lines.length, 0);
});

test('Stop takes the frame away, keeps what the console says, and an attempt that was still compiling leaves nothing behind', async () => {
  const r = rig();
  await r.session.start();
  r.session.stop();
  assert.equal(r.session.state.get().phase, 'idle');
  assert.equal(r.port.unmounts, 1);
  assert.ok(r.session.console.get().lines.length > 0, 'the console is still there to read');
  r.session.stop();
  assert.equal(r.port.unmounts, 1, 'a second Stop does nothing');

  let release: ((v: CompileResult) => void) | undefined;
  const slow = rig({ compile: () => new Promise((done) => (release = done)) });
  const p = slow.session.start();
  await flush();
  assert.equal(slow.session.state.get().phase, 'compiling');
  slow.session.stop();
  release?.({ diagnostics: [], scripts: [] });
  await p;
  assert.equal(slow.session.state.get().phase, 'idle', 'a compile that ends after Stop does not start the game');
  assert.equal(slow.port.mounts, 0);
  assert.deepEqual(slow.port.sent, []);
});

test('pressing Play again while an attempt is running replaces it: only the last attempt reaches the game page', async () => {
  let release: ((v: CompileResult) => void) | undefined;
  let first = true;
  const r = rig({
    compile: (sources) => {
      if (first) {
        first = false;
        return new Promise((done) => (release = done));
      }
      return Promise.resolve({ diagnostics: [], scripts: sources.map((s) => ({ id: s.id, file: s.file, code: 'second', map: '' })) });
    },
  });
  const one = r.session.start();
  await flush();
  const two = r.session.start();
  await two;
  release?.({ diagnostics: [], scripts: [{ id: 'player', file: 'scripts/player.ts', code: 'first', map: '' }] });
  await one;
  const put = r.port.sent.filter((m) => m.type === 'putGame') as Extract<ToRuntime, { type: 'putGame' }>[];
  assert.equal(put.length, 1);
  assert.equal(put[0]?.scripts[0]?.code, 'second');
  assert.equal(r.session.state.get().phase, 'running');
});

test('a game that stops reporting is noticed after five seconds, and a hidden page is not blamed for it', async () => {
  const r = rig();
  await r.session.start();
  r.timers.advance(HEARTBEAT_MS - 1000);
  assert.equal(r.session.state.get().phase, 'running');
  // Hidden: the time does not count, however long.
  r.timers.shown = false;
  r.timers.advance(60_000);
  r.timers.shown = true;
  r.timers.advance(HEARTBEAT_MS - 1000);
  assert.equal(r.session.state.get().phase, 'running', 'no alarm right after the page came back');
  r.timers.advance(2000);
  assert.equal(r.session.state.get().phase, 'error');
  assert.match(r.session.state.get().problem ?? '', /has not reported for 5 seconds/);
  assert.equal(r.session.console.get().errors, 1);
  // It was only slow: it speaks again and the editor takes the alarm back.
  r.port.say({ type: 'stats', stats: stats() });
  await flush();
  assert.equal(r.session.state.get().phase, 'running');
  assert.equal(r.session.state.get().problem, undefined);
  // A game that has really hung: Restart puts it in a new frame, after a moment.
  r.timers.advance(HEARTBEAT_MS + 1000);
  assert.equal(r.session.state.get().phase, 'error');
  const mounts = r.port.mounts;
  const again = r.session.start();
  await flush();
  assert.equal(r.port.unmounts, 1, 'the silent frame is removed');
  assert.equal(r.port.mounts, mounts, 'and the new one waits a moment, so the browser can end the old one first');
  r.timers.advance(1000);
  await again;
  assert.equal(r.port.mounts, mounts + 1);
  assert.equal(r.session.state.get().phase, 'running');
});

test('a frame that floods or sends garbage is removed, and the console says so', async () => {
  const r = rig();
  await r.session.start();
  for (let i = 0; i < MAX_REFUSED + 1; i++) r.port.say({ type: 'what' });
  await flush();
  const s = r.session.state.get();
  assert.equal(s.phase, 'error');
  assert.match(s.problem ?? '', /The game page was removed: it sent too many invalid messages\./);
  assert.equal(r.port.unmounts, 1);
  assert.ok(r.session.console.get().lines.some((l) => l.level === 'warn' && /refused/.test(l.text)));
  // Nothing more from that frame is heard, and Play makes a new one.
  const lines = r.session.console.get().lines.length;
  r.port.say({ type: 'logs', logs: [{ level: 'info', text: 'late' }], droppedLogs: 0 });
  await flush();
  assert.equal(r.session.console.get().lines.length, lines);
  await r.session.start();
  assert.equal(r.port.mounts, 2);
  assert.equal(r.session.state.get().phase, 'running');
});

test('messages nobody asked for (a memory dump, a reload report) count as refused', async () => {
  const r = rig();
  await r.session.start();
  r.port.say({ type: 'dump', text: 'x' });
  r.port.say({ type: 'reloaded', scripts: 1, ok: true, message: '' });
  await flush();
  const refused = r.session.console.get().lines.filter((l) => /refused/.test(l.text));
  assert.equal(refused.length, 2);
  assert.match(refused[0]?.text ?? '', /unrequested dump/);
  assert.equal(r.session.state.get().phase, 'running', 'two of them do not end the game');
});

test('after dispose the frame is gone, the clock is clear and nothing the page says is heard', async () => {
  const r = rig();
  await r.session.start();
  r.session.dispose();
  assert.equal(r.port.unmounts, 1);
  assert.equal(r.port.receive, undefined);
  assert.equal(r.timers.waiting, 0);
  await r.session.start();
  assert.equal(r.port.mounts, 1, 'a disposed session does not start again');
});

// -- What is being typed -------------------------------------------------------------------------------------------

test('a hook that runs first lets what is being typed reach the project before the game is made from it, and a newer start replaces a waiting one', async () => {
  const releases: (() => void)[] = [];
  const holder: { r?: Rig } = {};
  const r = rig({
    before: () =>
      new Promise<void>((ok) =>
        releases.push(() => {
          // what the typing buffer does: the project gets the latest text before the hook says it is done
          holder.r?.setProject(
            projectWith([{ id: 'player', kind: 'script', source: 'scripts/player.ts' }]),
            new Map([['scripts/player.ts', '// typed just now\n']]),
          );
          ok();
        }),
      ),
  });
  holder.r = r;
  const first = r.session.start();
  await flush();
  assert.equal(r.session.state.get().phase, 'compiling', 'the screen says that something is happening while the text is sent');
  assert.equal(r.compiled.length, 0, 'nothing is compiled before the hook is done');
  assert.equal(r.port.prepares, 0);
  const second = r.session.start();
  await flush();
  assert.equal(releases.length, 2);
  releases[0]?.();
  await first;
  await flush();
  assert.equal(r.compiled.length, 0, 'the start that was replaced stops after its hook');
  releases[1]?.();
  await second;
  await flush();
  assert.equal(r.compiled.length, 1);
  assert.equal(r.compiled[0]?.[0]?.text, '// typed just now\n', 'the game is made from the text the hook delivered');
  assert.equal(r.session.state.get().phase, 'running');
  r.session.dispose();
});

test('the console is cleared at the moment Play is pressed, not after the typed text has been sent and checked (which can take seconds)', async () => {
  let release: (() => void) | undefined;
  const r = rig({ before: () => new Promise<void>((ok) => (release = ok)) });
  r.session.console.set({ ...r.session.console.get(), lines: [{ id: 1, level: 'error', text: 'the last run failed', repeat: 1 }], errors: 1 });
  const started = r.session.start();
  await flush();
  assert.equal(r.session.state.get().phase, 'compiling');
  assert.equal(r.session.console.get().lines.length, 0, 'the last run\u2019s lines are gone while the text is still being sent');
  assert.equal(r.session.console.get().errors, 0);
  release?.();
  await started;
  r.session.dispose();
});

test('sound files go with the game; one that is missing is a warning and the game starts without it', async () => {
  const r = rig();
  const project = projectWith([
    { id: 'bell', kind: 'sound', source: 'builtin:tone', tone: { layers: [{ wave: 'sine' }] } },
    { id: 'door', kind: 'sound', source: 'assets/door.mp3', seconds: 0.25 },
    { id: 'gone', kind: 'sound', source: 'assets/gone.wav', seconds: 1 },
  ]);
  const door = new Uint8Array(readFileSync(new URL('../../tests/fixtures/sounds/beep.mp3', import.meta.url)));
  r.setProject(project, new Map<string, FileContent>([['assets/door.mp3', door]]));
  await r.session.start();
  assert.equal(r.session.state.get().phase, 'running');
  assert.deepEqual((r.port.sent[0] as Extract<ToRuntime, { type: 'putGame' }>).sounds, [{ source: 'assets/door.mp3', data: door }]);
  const { warnings, errors, lines } = r.session.console.get();
  assert.deepEqual([warnings, errors], [1, 0]);
  assert.match(lines.map((l) => l.text).join(), /"gone" \(assets\/gone\.wav\)/);
});

test('the volume is what the person hears here: it stays for the next game, and nonsense is not sent', async () => {
  const r = rig();
  r.session.setVolume(0.25);
  assert.deepEqual(r.port.types, []);
  await r.session.start();
  const volumes = () => r.port.sent.flatMap((m) => (m.type === 'volume' ? [m.value] : []));
  assert.deepEqual(volumes(), [0.25]);
  r.session.setVolume(1);
  for (const bad of [-1, 1.5, Number.NaN]) r.session.setVolume(bad);
  assert.deepEqual(volumes(), [0.25, 1]);
  assert.equal(r.session.state.get().volume, 1);
});

test('what a game saved is kept while the project is open: it can be gone on with, a new game gets what always stays, and it can be forgotten', async () => {
  const record = (saved?: object, kept: object = {}): string => JSON.stringify({ format: 1, game: 'coin-run', kept, ...(saved ? { saved } : {}) });
  const r = rig();
  const { state } = r.session;
  const loads = () => r.port.sent.flatMap((m) => (m.type === 'load' ? [{ record: m.record, goOn: m.goOn }] : []));
  const lines = (level: string) => r.session.console.get().lines.flatMap((l) => (l.level === level ? [l.text] : []));
  await r.session.start();
  assert.deepEqual([loads(), state.get().keeps, state.get().saved], [[{ record: undefined, goOn: undefined }], false, undefined]);

  // A variable that is always kept changes: there is something to keep, and no saved game.
  const best = record(undefined, { best: 3 });
  r.port.say({ type: 'record', game: 'edit-coin-run', record: best });
  await flush();
  assert.deepEqual([state.get().keeps, state.get().saved], [true, undefined]);
  await r.session.start();
  assert.deepEqual(loads()[1], { record: best, goOn: false });

  const cave = record({ scene: 'cave', point: 'Lantern', variables: { coins: 7 }, steps: 312 }, { best: 3 });
  r.port.say({ type: 'record', game: 'edit-coin-run', record: cave });
  r.port.say({ type: 'record', game: 'edit-coin-run', record: cave.replace('"best":3', '"best":4') });
  await flush();
  assert.deepEqual(state.get().saved, { scene: 'cave', point: 'Lantern', steps: 312 });
  assert.equal(lines('system').filter((x) => x === 'Saved in cave at Lantern.').length, 1, 'said once, and not again when only the best score changed');

  // It is kept when the game is stopped.
  r.session.stop();
  assert.deepEqual([state.get().phase, state.get().saved?.scene], ['idle', 'cave']);
  r.port.behave = (m, port) => {
    if (m.type === 'putGame') port.say({ type: 'gamePut', game: m.game, ok: true, message: '' });
    const saved = { scene: 'cave', point: 'Lantern', steps: 312 };
    const loaded = { type: 'loaded', name: 'Coin Run', scripts: 1, controls: '', abi: 1, packetVersion: '1' };
    if (m.type === 'load')
      port.say({ ...loaded, game: m.game, ...(m.record ? { record: { saved, problem: null, notes: ['there is no variable "keys"'] } } : {}) });
  };
  await r.session.start({ goOn: true });
  assert.deepEqual(loads()[2], { record: cave.replace('"best":3', '"best":4'), goOn: true });
  assert.ok(lines('system').includes('Goes on in cave at Lantern.'));
  assert.deepEqual(lines('warn'), ['From what was kept: there is no variable "keys"']);

  // A page that speaks of another game is not believed, and nonsense is not shown as a saved game.
  r.port.say({ type: 'record', game: 'edit-other', record: cave });
  r.port.say({ type: 'record', game: 'edit-coin-run', record: '{"saved":{"scene":7}}' });
  await flush();
  assert.match(lines('warn').at(-1) ?? '', /refused \(1\): a saved game of another game/);
  assert.deepEqual([state.get().keeps, state.get().saved], [true, undefined]);

  r.session.forget();
  // The game that is about to be replaced stands on its save point and saves once more.
  r.port.say({ type: 'record', game: 'edit-coin-run', record: cave });
  await flush();
  assert.equal(state.get().keeps, false, 'what was forgotten does not come back');
  await r.session.start();
  assert.deepEqual([loads().at(-1), state.get().keeps], [{ record: undefined, goOn: undefined }, false]);
  r.port.say({ type: 'record', game: 'edit-coin-run', record: cave });
  await flush();
  assert.equal(state.get().keeps, true, 'the new game can save');
});

test('a saved game that cannot be used is explained, and the game begins from the start', () => {
  const news = {
    saved: null,
    problem: { id: 'gone', message: 'the place where this game was saved is not in the game any more: there is no scene "cave"' },
    notes: [],
  };
  assert.deepEqual(recordLines(news as never, true), [
    { level: 'warn', text: 'The saved game was not used: the place where this game was saved is not in the game any more: there is no scene "cave".' },
  ]);
  assert.deepEqual(recordLines(undefined, true), []);
  assert.equal(placeText({ scene: 'cave', point: '' }), 'in cave');
});
