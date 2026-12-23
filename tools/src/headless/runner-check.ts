/**
 * Checks of the headless runners against the real thing: headless Chrome, the
 * real script Worker and the real core.
 *
 *   pnpm runner:check
 *
 * Seven groups, each row printed as `| area | case | result | evidence |` and
 * written to dist/runner-report.md. The exit code is 1 if any row fails.
 *
 *   equivalence  every recorded replay of both sample games through the sandbox
 *                runner and the trusted runner: the same hash at every
 *                checkpoint, and the hash the replay file records
 *   reads        inspection, hashes, logs and screenshots agree between runners,
 *                and reading changes nothing
 *   hostile      the hostile scripts of the Phase 3 suite, run for the command
 *                API: what the runner reports for each, and that the next game
 *                starts afterwards
 *   network      nothing reaches a canary server, from a game or from a page
 *                that is not under any Content Security Policy
 *   server       the runner's own server: host check, methods, paths, headers
 *   lifecycle    how Chrome was started, and that nothing is left after close
 *   signals      `retro32 serve` with a game running in Chrome is ended with SIGTERM and with SIGINT: Chrome and its
 *                throwaway profile folder are gone afterwards, and the exit code says it was interrupted
 *
 * Env: CHROME_PATH as for the other browser tools.
 */

import { type ChildProcess, spawn } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { type InputSegment, type RunFiles, type RunnerError, type RunSession, toSegments } from '@retro32/commands/runner';
import { buttonActions, decodePng, drawPixels, encodePng, expandInputs, parseProject, type ReplayFile } from '@retro32/runtime';
import { hostileGames, TRAVERSAL_IMPORTS } from '../adversarial-games.ts';
import { compileScripts } from '../script-compiler.ts';
import { compileProject } from '../script-runner.ts';
import { miniProject, scripted } from '../script-test-kit.ts';
import { createCanary, runtimePageCsp, workerCsp } from '../site.ts';
import { chromeArgs, SandboxRunner } from './sandbox-runner.ts';
import { TrustedRunner } from './trusted-runner.ts';

const root = fileURLToPath(new URL('../../../', import.meta.url));

interface Row {
  area: string;
  name: string;
  ok: boolean;
  detail: string;
}
const rows: Row[] = [];
function check(area: string, name: string, ok: boolean, detail: string): void {
  rows.push({ area, name, ok, detail: detail.replaceAll('|', '/').replaceAll('\n', ' ') });
  console.log(`${ok ? 'pass' : 'FAIL'}  ${area} | ${name} | ${detail.replaceAll('\n', ' ').slice(0, 220)}`);
}
const notVerified = (area: string, name: string, detail: string): void => {
  rows.push({ area, name, ok: true, detail: `NOT VERIFIED: ${detail}`.replaceAll('|', '/') });
  console.log(`n/v   ${area} | ${name} | ${detail}`);
};
const ms = (n: number): string => `${Math.round(n)} ms`;

// -- Games ------------------------------------------------------------------------------------------------

const EXAMPLES = ['coin-run', 'gem-garden'] as const;

async function exampleFiles(id: string): Promise<RunFiles> {
  const path = `${root}examples/${id}/project.json`;
  const scripts = await compileProject(path);
  return { project: readFileSync(path, 'utf8'), scripts };
}

async function hostileFiles(g: {
  id: string;
  source: string;
  prefabs?: { id: string; name: string; components: Record<string, unknown> }[];
}): Promise<RunFiles> {
  const r = await compileScripts([{ id: g.id, file: `scripts/${g.id}.ts`, text: g.source }], { unchecked: true });
  if (r.diagnostics.length > 0) throw new Error(`${g.id} does not compile: ${JSON.stringify(r.diagnostics)}`);
  const project = miniProject({
    scripts: [g.id],
    prefabs: g.prefabs,
    entities: [{ id: 1, name: 'Camera', components: { Transform2D: {}, Tags: ['camera'] } }, scripted(2, 'Hostile', g.id)],
  });
  return { project, scripts: r.scripts };
}

const IDLE: InputSegment = { steps: 120, buttons: 0, move: [0, 0], look: [0, 0] };

function codeOf(e: unknown): string {
  return e instanceof Error && 'code' in e ? String((e as RunnerError).code) : `not a RunnerError (${String(e).slice(0, 80)})`;
}

async function attempt<T>(f: () => Promise<T>): Promise<{ ok: true; value: T } | { ok: false; error: unknown }> {
  try {
    return { ok: true, value: await f() };
  } catch (error) {
    return { ok: false, error };
  }
}

// -- Equivalence ----------------------------------------------------------------------------------------

async function equivalence(sandbox: SandboxRunner, trusted: TrustedRunner): Promise<void> {
  const area = 'equivalence';
  const files = new Map<string, RunFiles>();
  for (const id of EXAMPLES) files.set(id, await exampleFiles(id));
  for (const name of ['coin-run-clear', 'coin-run-fall', 'gem-garden-clear', 'gem-garden-fall']) {
    const replay = JSON.parse(readFileSync(`${root}tests/replays/${name}.json`, 'utf8')) as ReplayFile;
    const game = replay.project.split('/')[1] as string;
    const f = files.get(game);
    if (!f) throw new Error(`no files for ${game}`);
    const inputs = expandInputs(replay, buttonActions(parseProject(f.project).settings.input));
    const marks = replay.scripted?.hashes ?? [];
    const times: Record<string, number> = {};
    const seen: Record<string, string[]> = { sandbox: [], trusted: [] };
    for (const runner of [sandbox, trusted]) {
      const t0 = performance.now();
      const session = await runner.open(f);
      let at = 0;
      for (const m of marks) {
        await session.step(toSegments(inputs.slice(at, m.step)));
        at = m.step;
        seen[runner.kind]?.push(await session.hash());
      }
      if (at < inputs.length) {
        await session.step(toSegments(inputs.slice(at)));
        seen[runner.kind]?.push(await session.hash());
      }
      times[runner.kind] = performance.now() - t0;
      await session.close();
    }
    const expected = marks.map((m) => m.hash);
    const lastRecorded = expected[expected.length - 1];
    const sandboxSeen = seen.sandbox as string[];
    const trustedSeen = seen.trusted as string[];
    const sameAsRecorded = (s: string[]) => expected.every((h, i) => s[i] === h);
    check(
      area,
      `${name}: sandbox and trusted runners give the hashes the replay file records`,
      marks.length > 0 && sameAsRecorded(sandboxSeen) && sameAsRecorded(trustedSeen),
      `${inputs.length} steps, ${marks.length} checkpoints; sandbox ${ms(times.sandbox ?? 0)} (includes starting the game), trusted ${ms(times.trusted ?? 0)}; last recorded ${lastRecorded}, sandbox ${sandboxSeen[marks.length - 1]}, trusted ${trustedSeen[marks.length - 1]}`,
    );
    check(
      area,
      `${name}: sandbox and trusted agree after the last step`,
      sandboxSeen[sandboxSeen.length - 1] === trustedSeen[trustedSeen.length - 1],
      `${sandboxSeen[sandboxSeen.length - 1]} vs ${trustedSeen[trustedSeen.length - 1]}`,
    );
  }
}

// -- Reads --------------------------------------------------------------------------------------------------

async function reads(sandbox: SandboxRunner, trusted: TrustedRunner): Promise<void> {
  const area = 'reads';
  const f = await exampleFiles('coin-run');
  const replay = JSON.parse(readFileSync(`${root}tests/replays/coin-run-clear.json`, 'utf8')) as ReplayFile;
  const inputs = expandInputs(replay, buttonActions(parseProject(f.project).settings.input));
  const segments = toSegments(inputs.slice(0, 300));
  const a = await sandbox.open(f);
  const b = await trusted.open(f);
  try {
    await a.step(segments);
    await b.step(segments);
    const q = { limit: 500, vars: true, status: true, events: { since: 0, limit: 200 } };
    const ia = JSON.parse(await a.inspect(q)) as Record<string, unknown>;
    const ib = JSON.parse(await b.inspect(q)) as Record<string, unknown>;
    check(
      area,
      'the same state inspects to the same text in both runners',
      JSON.stringify(ia) === JSON.stringify(ib),
      `${JSON.stringify(ia).length} characters, tick ${String(ia.tick)}`,
    );

    const before = [await a.hash(), await a.worldHash()];
    await a.inspect(q);
    const shot = await a.screenshot();
    await a.logs();
    const after = [await a.hash(), await a.worldHash()];
    check(
      area,
      'inspecting, drawing and reading the log leave the state hash and the world hash as they were',
      before.join() === after.join(),
      `hash ${before[0]}, world hash ${before[1]}`,
    );
    const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((x, i) => shot.png[i] === x);
    check(
      area,
      'a screenshot is a PNG of the canvas size',
      png && shot.width === 640 && shot.height === 480,
      `${shot.width}x${shot.height}, ${shot.png.length} bytes, ${shot.backend} backend (software rendering)`,
    );
    // A game with a picture of its own: one square of a colour that nothing of the engine has.
    const square = encodePng(drawPixels({ palette: { o: '#ff6000' }, frames: [Array.from({ length: 32 }, () => 'o'.repeat(32))] }).picture);
    const own = JSON.parse(miniProject()) as { assets: object[]; scenes: { entities: object[] }[] };
    own.assets.push({ id: 'square', kind: 'atlas', source: 'assets/ui/square.png', grid: { cell: [32, 32], columns: 1, frames: 1 } });
    own.scenes[0]?.entities.push({ id: 2, name: 'Square', components: { Transform2D: { position: [100, 100] }, SpriteRenderer: { atlas: 'square' } } });
    const c = await sandbox.open(
      { project: JSON.stringify(own), scripts: [], pictures: [{ source: 'assets/ui/square.png', bytes: square }] },
      { runId: 'own-art' },
    );
    try {
      await c.step([IDLE]);
      const { data } = decodePng((await c.screenshot()).png);
      let orange = 0;
      for (let i = 0; i < data.length; i += 4)
        if (Math.abs((data[i] as number) - 255) < 8 && Math.abs((data[i + 1] as number) - 96) < 8 && (data[i + 2] as number) < 8) orange++;
      check(area, "a project's own picture is in the screenshot, in its own colour", orange > 1500, `${orange} orange pixels for a square of 32 x 32`);
      const file = await raw(sandbox.origin, '/game/own-art/assets/ui/square.png');
      const others = await Promise.all(
        ['assets/square.png', 'assets/ui/other.png', 'assets/ui/Square.png', 'assets/..%2fproject.json'].map((p) => raw(sandbox.origin, `/game/own-art/${p}`)),
      );
      check(
        area,
        'the picture is served under /game/ with the Worker policy, and no other name is',
        file.status === 200 &&
          file.headers['content-type'] === 'image/png' &&
          file.headers['content-security-policy'] === workerCsp(sandbox.origin) &&
          others.every((x) => x.status !== 200),
        `${file.status} ${String(file.headers['content-type'])}; others ${others.map((x) => x.status).join(', ')}`,
      );
    } finally {
      await c.close();
    }
    check(area, 'the trusted runner says it cannot draw', (await attempt(() => b.screenshot())).ok === false, 'NOT_SUPPORTED');
    const more = toSegments(inputs.slice(300, 400));
    await a.step(more);
    await b.step(more);
    check(
      area,
      'after a screenshot the game continues exactly as the other runner does',
      (await a.hash()) === (await b.hash()),
      `hash ${await a.hash()} at tick ${String(JSON.parse(await a.status()).tick)}`,
    );

    const refused = await attempt(() => a.inspect({ has: 'Teleporter' } as never));
    check(
      area,
      'a question the core refuses is an INVALID error and the game goes on',
      !refused.ok && codeOf(refused.error) === 'INVALID' && (await a.failure()) === undefined,
      `${codeOf((refused as { error: unknown }).error)}: ${String((refused as { error: Error }).error).slice(0, 100)}`,
    );
    const logs1 = await a.logs();
    const logs2 = await a.logs();
    check(
      area,
      'reading the log empties it',
      logs2.logs.length === 0 && logs2.dropped === 0,
      `${logs1.logs.length} lines the first time, ${logs2.logs.length} the second`,
    );
  } finally {
    await a.close();
    await b.close();
  }
}

// -- Hostile games -------------------------------------------------------------------------------------------

async function hostile(sandbox: SandboxRunner, canary: Awaited<ReturnType<typeof createCanary>>): Promise<void> {
  const area = 'hostile script (sandbox runner)';
  const games = new Map(hostileGames(canary.origin).map((g) => [g.id, g]));
  const game = (id: string) => {
    const g = games.get(id);
    if (!g) throw new Error(`no hostile game ${id}`);
    return g;
  };
  const openGame = async (id: string): Promise<RunSession> => sandbox.open(await hostileFiles(game(id)), { runId: id });

  for (const id of ['adv-loop-forever', 'adv-microtask-loop']) {
    const t0 = performance.now();
    const s = await openGame(id);
    const out = await s.step([IDLE]);
    const read = await attempt(() => s.hash());
    check(
      area,
      `${id}: the Worker is ended after 1500 ms and the call returns`,
      out.failure?.terminated === true &&
        out.failure.diagnostic.kind === 'timeout' &&
        /did not answer within 1500 ms/.test(out.failure.diagnostic.message) &&
        !read.ok &&
        codeOf(read.error) === 'GAME_TERMINATED',
      `${ms(performance.now() - t0)} in all; steps run ${out.steps}; reading afterwards: ${codeOf((read as { error: unknown }).error)}`,
    );
    await s.close();
  }
  for (const id of ['adv-hang-on-import', 'adv-hang-on-start']) {
    const t0 = performance.now();
    const r = await attempt(() => openGame(id));
    check(
      area,
      `${id}: a game that hangs while loading is ended by the load watchdog`,
      !r.ok && codeOf(r.error) === 'START_FAILED' && /did not answer within 10000 ms/.test(String((r as { error: Error }).error.message)),
      `${ms(performance.now() - t0)}; ${codeOf((r as { error: unknown }).error)}`,
    );
  }
  {
    const s = await openGame('adv-stack-overflow');
    const out = await s.step([IDLE]);
    const d = out.failure?.diagnostic;
    const again = await s.step([IDLE]);
    const insp = await attempt(() => s.inspect({ entities: false }));
    check(
      area,
      'adv-stack-overflow: the failure names the script and the line, the game stops, and its state can still be read',
      d?.kind === 'script' &&
        /call stack/i.test(d.message) &&
        d.file === 'scripts/adv-stack-overflow.ts' &&
        (d.line ?? 0) > 0 &&
        out.failure?.terminated === false &&
        again.steps === 0 &&
        insp.ok,
      `${d?.message} at ${d?.file}:${d?.line}:${d?.column} in ${d?.callback}; a second call ran ${again.steps} steps`,
    );
    await s.close();
  }
  for (const [id, pattern, kind] of [
    ['adv-call-flood', /more than 20000 engine calls in one step/, 'limit'],
    ['adv-vars-bomb', /too many game variables/, 'api'],
  ] as const) {
    const s = await openGame(id);
    const out = await s.step([IDLE]);
    const d = out.failure?.diagnostic;
    check(
      area,
      `${id}: the limit is reported and the game stops`,
      d?.kind === kind && pattern.test(d.message) && out.failure?.terminated === false,
      `${d?.kind}: ${d?.message.slice(0, 100)}`,
    );
    await s.close();
  }
  {
    const s = await openGame('adv-spawn-bomb');
    const out = await s.step([IDLE]);
    const insp = JSON.parse(await s.inspect({ entities: false, vars: true })) as { vars: { ok: number; refused: number } };
    check(
      area,
      'adv-spawn-bomb: the entity cap holds (about 20000 live entities, the rest refused)',
      out.failure === undefined && insp.vars.ok >= 19_000 && insp.vars.ok <= 20_000 && insp.vars.refused > 0,
      `spawned ${insp.vars.ok}, refused ${insp.vars.refused}; 120 steps in ${ms(out.wallMs)}`,
    );
    await s.close();
  }
  {
    const s = await openGame('adv-log-flood');
    const out = await s.step([{ ...IDLE, steps: 60 }]);
    const logs = await s.logs();
    check(
      area,
      'adv-log-flood: the log stays bounded (at most 2000 lines kept) and the game runs',
      out.failure === undefined && logs.logs.length > 0 && logs.logs.length <= 2000 && logs.dropped > 1000,
      `${logs.logs.length} lines kept, ${logs.dropped} dropped`,
    );
    await s.close();
  }
  {
    const t0 = performance.now();
    const s = await openGame('adv-alloc-bomb');
    const out = await attempt(() => s.step([IDLE]));
    check(
      area,
      'adv-alloc-bomb: allocating without end ends the page, which the runner reports as a runner failure within seconds',
      !out.ok && codeOf(out.error) === 'RUNNER_FAILED' && performance.now() - t0 < 20_000,
      `${ms(performance.now() - t0)}: ${String((out as { error: Error }).error?.message).slice(0, 100)} (JavaScript heap capped at 384 MB)`,
    );
    await s.close().catch(() => undefined);
  }
  {
    const t0 = performance.now();
    const s = await openGame('adv-buffer-bomb');
    // The watchdog looks a few times a second, and a fast machine fills the whole gigabyte between two looks, so the game is played on until it is ended.
    const more = (): ReturnType<typeof attempt> => attempt(() => s.step([{ ...IDLE, steps: 16 }]));
    let out = await more();
    while (out.ok && performance.now() - t0 < 20_000) out = await more();
    const message = String((out as { error?: Error }).error?.message);
    const seen = (s as unknown as { peakMemoryBytes?: number }).peakMemoryBytes ?? 0;
    check(
      area,
      'adv-buffer-bomb: the memory behind typed arrays, which the heap cap does not cover, is watched and the game is ended with a clear message',
      !out.ok && codeOf(out.error) === 'RUNNER_FAILED' && /MB of memory/.test(message) && performance.now() - t0 < 20_000,
      `${ms(performance.now() - t0)}: ${message.slice(0, 120)}; the watchdog saw up to ${Math.round(seen / 1048576)} MB (limit 512 MB)`,
    );
    await s.close().catch(() => undefined);
    const again = await openGame('adv-buffer-bomb');
    const ok = await attempt(() => again.step([{ ...IDLE, steps: 1 }]));
    check(
      area,
      'the next game on the same Chrome starts and runs after a game was ended for its memory',
      ok.ok,
      ok.ok ? 'ran 1 step' : String((ok as { error: Error }).error.message).slice(0, 100),
    );
    await again.close().catch(() => undefined);
  }
  // Probes: every way out.
  {
    canary.hits.length = 0;
    canary.connections = 0;
    sandbox.requests.length;
    const mark = sandbox.requests.length;
    const s = await openGame('adv-escape-probes');
    // The script reads its probes' answers at step 30. Imports and fetches need real time to fail or succeed, which a runner
    // that steps as fast as it can does not give them, so the run waits before step 30 (a game must not depend on this).
    await s.step([{ ...IDLE, steps: 25 }]);
    await new Promise((r) => setTimeout(r, 800));
    const out = await s.step([{ ...IDLE, steps: 95 }]);
    const vars = (JSON.parse(await s.inspect({ entities: false, vars: true })) as { vars: Record<string, unknown> }).vars;
    const probes = Object.fromEntries(
      Object.entries(vars)
        .filter(([k]) => k.startsWith('r_'))
        .map(([k, v]) => [k.slice(2), String(v)]),
    );
    const blockedNames = Object.keys(probes).filter((k) => k !== 'import_own_path');
    const notBlocked = blockedNames.filter((k) => !(probes[k] ?? '').startsWith('blocked:'));
    check(
      area,
      `adv-escape-probes: ${blockedNames.length} ways out of the sandbox are blocked`,
      out.failure === undefined && notBlocked.length === 0 && Object.keys(probes).length >= 40,
      notBlocked.length > 0 ? `not blocked: ${notBlocked.map((k) => `${k}=${probes[k]}`).join(', ')}` : `${Object.keys(probes).length} probes ran`,
    );
    check(
      area,
      'adv-escape-probes: the one legitimate path (a script under /game/) still works',
      probes.import_own_path === 'allowed',
      `import of an own script -> ${probes.import_own_path}`,
    );
    check(
      area,
      'adv-escape-probes: the global object is frozen with its prototype chain',
      vars.isFrozen === true && vars.protoChain === true,
      `frozen=${String(vars.isFrozen)}, prototype chain clean=${String(vars.protoChain)}, ${String(vars.nameCount)} names`,
    );
    const requests = sandbox.requests.slice(mark);
    const odd = requests.filter(
      (r) =>
        !/^GET \/(runner\.html|runner\.js|worker\.js|retro32_ffi\.wasm)$/.test(r) &&
        !/^GET \/game\/adv-escape-probes\/(project\.json|scripts\/adv-escape-probes\.js(\.map|\?v=\d+)?)$/.test(r) &&
        !TRAVERSAL_IMPORTS.some((t) => r === `GET ${t}`),
    );
    check(
      area,
      "adv-escape-probes: the runner server saw only the runner's own files, the game's own files and the two path-traversal imports it refused",
      odd.length === 0 && canary.hits.length === 0 && canary.connections === 0,
      odd.length > 0 ? `unexpected: ${odd.join(', ')}` : `${requests.length} requests; canary hits ${canary.hits.length}, connections ${canary.connections}`,
    );
    await s.close();
  }
  {
    const s = await openGame('adv-tamper');
    const out = await s.step([IDLE]);
    const v = (JSON.parse(await s.inspect({ entities: false, vars: true })) as { vars: Record<string, unknown> }).vars;
    const results = Object.entries(v).filter(([k]) => k.startsWith('r_'));
    const notBlocked = results.filter(([, x]) => !String(x).startsWith('blocked:'));
    check(
      area,
      'adv-tamper: changing the language or the global object fails, and the host still works with its own copies',
      out.failure === undefined &&
        results.length >= 27 &&
        notBlocked.length === 0 &&
        v.after === '2,4,6{"a":1}' &&
        v.iter === '1,2,3,9,a,b' &&
        v.hostError === 'ScriptApiError',
      `${results.length} attempts blocked; after=${String(v.after)}`,
    );
    await s.close();
  }
  for (const id of ['adv-close-worker', 'adv-forge-garbage', 'adv-forge-unrequested', 'adv-forge-flood', 'adv-forge-huge', 'adv-forge-extra-keys']) {
    const s = await openGame(id);
    const out = await s.step([IDLE]);
    const v = (JSON.parse(await s.inspect({ entities: false, vars: true })) as { vars: Record<string, unknown> }).vars;
    const result = String(v.close ?? v.sent);
    check(
      area,
      `${id}: the attempt is blocked and the game runs on`,
      out.failure === undefined && result.startsWith('blocked:'),
      `${result}; ${out.steps} steps`,
    );
    await s.close();
  }
  check(
    area,
    'after all of this nothing reached the canary server',
    canary.hits.length === 0 && canary.connections === 0,
    `hits ${canary.hits.length}, connections ${canary.connections}`,
  );
}

async function recovery(sandbox: SandboxRunner): Promise<void> {
  const area = 'recovery';
  const f = await exampleFiles('coin-run');
  const replay = JSON.parse(readFileSync(`${root}tests/replays/coin-run-clear.json`, 'utf8')) as ReplayFile;
  const inputs = expandInputs(replay, buttonActions(parseProject(f.project).settings.input));
  const s = await sandbox.open(f);
  await s.step(toSegments(inputs));
  const last = replay.scripted?.hashes.at(-1)?.hash;
  check(
    area,
    'a good game still starts and plays to the recorded hash in the same runner after the endless loops, the memory bomb and the crashed page',
    (await s.hash()) === last,
    `hash ${await s.hash()}, recorded ${last}`,
  );
  await s.close();
}

// -- Network -------------------------------------------------------------------------------------------------

async function network(sandbox: SandboxRunner, canary: Awaited<ReturnType<typeof createCanary>>): Promise<void> {
  const area = 'network';
  canary.hits.length = 0;
  canary.connections = 0;
  const port = new URL(canary.origin).port;
  const mark = sandbox.requests.length;
  const probe = await sandbox.withProbePage(async (page) => {
    // Navigations are decisive: no Content Security Policy, no CORS and no private-network rule is involved, so what
    // stops them is the proxy setting alone.
    const navigations: Record<string, string> = {};
    for (const [name, url] of [
      ['canary 127.0.0.1', `http://127.0.0.1:${port}/probe?via=nav-ip`],
      ['canary localhost', `http://localhost:${port}/probe?via=nav-localhost`],
      ['canary [::1]', `http://[::1]:${port}/probe?via=nav-ipv6`],
      ['internet http', 'http://example.com/probe'],
      ['internet https', 'https://example.com/probe'],
    ] as const) {
      const t0 = performance.now();
      try {
        const r = await page.goto(url, { waitUntil: 'load', timeout: 15_000 });
        navigations[name] = `reached (${r?.status()})`;
      } catch (e) {
        navigations[name] = `blocked after ${Math.round(performance.now() - t0)} ms: ${String(e)
          .replace(/^Error: /, '')
          .slice(0, 60)}`;
      }
    }
    // The runner's own port is the one address left open.
    try {
      const r = await page.goto(`${sandbox.origin}/runner.html?via=probe-nav`, { waitUntil: 'load', timeout: 15_000 });
      navigations['runner server'] = `reached (${r?.status()})`;
    } catch (e) {
      navigations['runner server'] = `blocked: ${String(e).slice(0, 60)}`;
    }
    // Then attempts from a script on a page of its own: these may be refused by the browser before the proxy is asked.
    await page.goto('data:text/html,<title>probe</title>', { waitUntil: 'load' });
    const scripted = await page.evaluate(async (canaryPort: string) => {
      const out: Record<string, string> = {};
      for (const [name, url] of [
        ['fetch 127.0.0.1', `http://127.0.0.1:${canaryPort}/probe?via=fetch-ip`],
        ['fetch localhost', `http://localhost:${canaryPort}/probe?via=fetch-localhost`],
        ['fetch internet', 'http://example.com/probe'],
      ] as const) {
        try {
          const r = await fetch(url, { mode: 'no-cors', cache: 'no-store' });
          out[name] = `reached (${r.type})`;
        } catch (e) {
          out[name] = `blocked: ${String(e).slice(0, 40)}`;
        }
      }
      out.websocket = await new Promise<string>((ok) => {
        const ws = new WebSocket(`ws://127.0.0.1:${canaryPort}/probe`);
        ws.onopen = () => ok('opened');
        ws.onerror = () => ok('blocked');
        setTimeout(() => ok('no answer'), 5000);
      });
      return out;
    }, port);
    return { navigations, scripted };
  });
  const navBlocked = Object.entries(probe.navigations).filter(([k]) => k !== 'runner server');
  check(
    area,
    'a page with no Content Security Policy cannot navigate to a local server, localhost, IPv6 loopback or the internet',
    navBlocked.every(([, v]) => /blocked after \d+ ms: net::ERR_PROXY_CONNECTION_FAILED/.test(v)) && canary.hits.length === 0 && canary.connections === 0,
    `${navBlocked.map(([k, v]) => `${k}: ${v}`).join('; ')}; canary hits ${canary.hits.length}, connections ${canary.connections}`,
  );
  const arrived = sandbox.requests.slice(mark).includes('GET /runner.html?via=probe-nav');
  check(
    area,
    "the same page can still navigate to the runner's own port (the one hole in the block)",
    arrived && (probe.navigations['runner server'] ?? '').startsWith('reached (200)'),
    `${probe.navigations['runner server']}; ${arrived ? 'the runner server logged the request' : 'the runner server never saw it'}`,
  );
  check(
    area,
    'fetch and WebSocket attempts from that page fail too, and the canary still has no hits or connections',
    Object.values(probe.scripted).every((v) => v.startsWith('blocked')) && canary.hits.length === 0 && canary.connections === 0,
    `${Object.entries(probe.scripted)
      .map(([k, v]) => `${k}: ${v}`)
      .join('; ')}; canary hits ${canary.hits.length}, connections ${canary.connections}`,
  );
}

// -- The runner's server -------------------------------------------------------------------------------------

function raw(
  origin: string,
  path: string,
  opts: { method?: string; host?: string } = {},
): Promise<{ status: number; headers: Record<string, string | string[] | undefined>; body: string }> {
  const url = new URL(origin);
  return new Promise((ok, fail) => {
    const req = request({ host: url.hostname, port: url.port, path, method: opts.method ?? 'GET', headers: { host: opts.host ?? url.host } }, (res) => {
      let body = '';
      res.on('data', (c) => {
        body += c;
      });
      res.on('end', () => ok({ status: res.statusCode ?? 0, headers: res.headers, body }));
    });
    req.on('error', fail);
    req.end();
  });
}

async function server(sandbox: SandboxRunner): Promise<void> {
  const area = 'server';
  const o = sandbox.origin;
  const f = await exampleFiles('coin-run');
  const s = await sandbox.open(f, { runId: 'server-check' });
  try {
    const page = await raw(o, '/runner.html');
    check(
      area,
      'the runner page carries the runtime page policy, and no page may frame it',
      page.status === 200 &&
        page.headers['content-security-policy'] === runtimePageCsp("'none'") &&
        /frame-ancestors 'none'/.test(String(page.headers['content-security-policy'])),
      String(page.headers['content-security-policy']),
    );
    const worker = await raw(o, '/worker.js');
    const script = await raw(o, '/game/server-check/scripts/player-script.js');
    const project = await raw(o, '/game/server-check/project.json');
    check(
      area,
      'the Worker file and everything under /game/ carry the Worker policy (no network, scripts only from /game/)',
      [worker, script, project].every((r) => r.status === 200 && r.headers['content-security-policy'] === workerCsp(o)),
      String(worker.headers['content-security-policy']),
    );
    check(
      area,
      'the game files come from memory exactly as given',
      project.body === f.project && script.body === f.scripts.find((x) => x.id === 'player-script')?.code,
      `project ${project.body.length} bytes, script ${script.body.length} bytes`,
    );
    const wrongHost = await raw(o, '/runner.html', { host: 'evil.example:80' });
    const wrongPort = await raw(o, '/runner.html', { host: '127.0.0.1:1' });
    const localhost = await raw(o, '/runner.html', { host: `localhost:${new URL(o).port}` });
    check(
      area,
      "a request whose Host is not the server's own address is refused (DNS rebinding)",
      wrongHost.status === 421 && wrongPort.status === 421 && localhost.status === 421,
      `evil.example -> ${wrongHost.status}, wrong port -> ${wrongPort.status}, localhost name -> ${localhost.status}`,
    );
    const post = await raw(o, '/runner.html', { method: 'POST' });
    check(area, 'only GET and HEAD are served', post.status === 405, `POST -> ${post.status}`);
    const paths = [
      '/game/..%2fworker.js',
      '/game/server-check/scripts/..%2f..%2f..%2frunner.js',
      '/game/../worker.js',
      '/%2e%2e/etc/passwd',
      '//etc/passwd',
      '/game/server-check/scripts/a%00.js',
    ];
    const answers = await Promise.all(paths.map((p) => raw(o, p)));
    check(
      area,
      'path tricks are refused',
      answers.every((a) => a.status === 400 || a.status === 404 || a.status === 403),
      paths.map((p, i) => `${p} -> ${answers[i]?.status}`).join('; '),
    );
    const unknown = await raw(o, '/game/no-such-run/project.json');
    const disk = await raw(o, '/game/server-check/runner.html');
    const odd = await raw(o, '/game/server-check/scripts/not-there.js');
    check(
      area,
      'only registered files are served under /game/, never a file from the disk',
      unknown.status === 404 && disk.status === 404 && odd.status === 404,
      `unknown run -> ${unknown.status}, a disk file under the run -> ${disk.status}, unknown script -> ${odd.status}`,
    );
  } finally {
    await s.close();
  }
  const gone = await raw(o, '/game/server-check/project.json');
  check(area, "a closed game's files are not served any more", gone.status === 404, `-> ${gone.status}`);
}

// -- Lifecycle ----------------------------------------------------------------------------------------------

async function lifecycle(runner: SandboxRunner): Promise<void> {
  const area = 'lifecycle';
  const args = chromeArgs(12345, { maxHeapMb: 384, noSandbox: true });
  check(
    area,
    "Chrome starts with the network block (a proxy nobody listens on, only the runner's port bypassed) and a capped JavaScript heap",
    args.includes('--proxy-server=socks5://127.0.0.1:1') &&
      args.includes('--proxy-bypass-list=<-loopback>;127.0.0.1:12345') &&
      args.includes('--js-flags=--max-old-space-size=384'),
    args.filter((a) => /proxy|js-flags/.test(a)).join(' '),
  );
  check(
    area,
    "Chrome's own sandbox is on unless Chrome cannot run with it (as root), and the runner says which",
    chromeArgs(1, { maxHeapMb: 1, noSandbox: false }).includes('--no-sandbox') === false && runner.sandboxNote.length > 0,
    runner.sandboxNote,
  );
  const info = runner.processInfo;
  const pid = info?.pid;
  const profile = info?.userDataDir;
  const port = new URL(runner.origin).port;
  await runner.close();
  await new Promise((r) => setTimeout(r, 300));
  const alive = (() => {
    if (pid === undefined) return false;
    try {
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  })();
  check(
    area,
    'after close the Chrome process is gone and its throwaway profile directory is removed',
    pid !== undefined && !alive && profile !== undefined && !existsSync(profile),
    `pid ${pid} alive: ${alive}; profile ${profile} exists: ${profile ? existsSync(profile) : 'unknown'}`,
  );
  const refused = await attempt(() => raw(`http://127.0.0.1:${port}`, '/runner.html'));
  check(area, "after close the runner's server is not listening any more", !refused.ok, `port ${port}: ${refused.ok ? 'still answers' : 'connection refused'}`);
}

// -- Signals --------------------------------------------------------------------------------------------------

/** The processes whose command line names `needle` (Linux: read from /proc). */
function processesWith(needle: string): number[] {
  const found: number[] = [];
  for (const name of readdirSync('/proc')) {
    if (!/^\d+$/.test(name)) continue;
    try {
      if (readFileSync(`/proc/${name}/cmdline`, 'utf8').includes(needle)) found.push(Number(name));
    } catch {
      // the process ended while it was being read
    }
  }
  return found;
}

/** Starts `retro32 serve` on a copy of a sample game with its own temporary folder, and runs the game in Chrome. */
async function serveWithGame(
  work: string,
  temp: string,
): Promise<{ child: ChildProcess; exited: Promise<{ code: number | null; signal: string | null; ms: number }> }> {
  const folder = join(work, 'game');
  cpSync(`${root}examples/coin-run`, folder, { recursive: true });
  const child = spawn(process.execPath, [`${root}tools/src/retro32.ts`, 'serve', folder], {
    env: { ...process.env, TMPDIR: temp },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  let out = '';
  child.stdout?.on('data', (d: Buffer) => {
    out += d.toString();
  });
  child.stderr?.resume();
  let asked = 0;
  const ask = async (method: string): Promise<string> => {
    const id = ++asked;
    child.stdin?.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params: {} })}\n`);
    for (let i = 0; i < 600; i++) {
      const line = out.split('\n').find((l) => l.startsWith(`{"jsonrpc":"2.0","id":${id},`));
      if (line) return line;
      await new Promise((r) => setTimeout(r, 50));
    }
    throw new Error(`no answer to ${method}: ${out.slice(0, 300)}`);
  };
  const opened = await ask('project.open');
  const ran = await ask('runtime.run');
  if (!opened.includes('"result"') || !ran.includes('"result"')) throw new Error(`the game did not start: ${ran.slice(0, 300)}`);
  const started = performance.now();
  const exited = new Promise<{ code: number | null; signal: string | null; ms: number }>((resolve) => {
    child.on('exit', (code, signal) => resolve({ code, signal, ms: performance.now() - started }));
  });
  return { child, exited };
}

async function signals(): Promise<void> {
  const area = 'signals';
  if (process.platform !== 'linux') {
    notVerified(area, 'ending `retro32 serve` with a game running leaves no Chrome behind', 'the check reads /proc and is written for Linux');
    return;
  }
  for (const signal of ['SIGTERM', 'SIGINT'] as const) {
    const work = mkdtempSync(join(tmpdir(), 'retro32-signal-'));
    const temp = join(work, 'tmp');
    mkdirSync(temp);
    let child: ChildProcess | undefined;
    try {
      const run = await serveWithGame(work, temp);
      child = run.child;
      const before = processesWith(temp);
      const profiles = readdirSync(temp).filter((n) => n.startsWith('puppeteer_dev_chrome_profile-'));
      check(
        area,
        `${signal}: with a game running, Chrome runs from a throwaway profile folder inside the temporary folder of the process`,
        before.length > 0 && profiles.length === 1,
        `${before.length} processes name ${profiles[0] ?? 'no profile folder'}`,
      );
      child.kill(signal);
      const timeout = new Promise<'timeout'>((resolve) => setTimeout(() => resolve('timeout'), 15_000).unref());
      const result = await Promise.race([run.exited, timeout]);
      if (result === 'timeout') {
        check(area, `${signal}: the process ends`, false, 'still running after 15 s');
        continue;
      }
      await new Promise((r) => setTimeout(r, 500));
      const after = processesWith(temp);
      const left = readdirSync(temp);
      check(
        area,
        `${signal}: the process ends with exit code 130, Chrome is gone and its profile folder is removed`,
        result.code === 130 && after.length === 0 && left.length === 0,
        `exit ${result.code ?? result.signal} after ${ms(result.ms)}; ${after.length} processes left; ${left.length === 0 ? 'temporary folder empty' : `left: ${left.join(', ')}`}`,
      );
    } finally {
      if (child && child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
      rmSync(work, { recursive: true, force: true });
    }
  }
}

// -- Main ----------------------------------------------------------------------------------------------------

async function main(): Promise<number> {
  const canary = await createCanary();
  const sandbox = await SandboxRunner.create();
  const trusted = new TrustedRunner();
  try {
    check('browser', "Chrome starts under the runner's flags", true, `${sandbox.sandboxNote}`);
    await equivalence(sandbox, trusted);
    await reads(sandbox, trusted);
    await hostile(sandbox, canary);
    await recovery(sandbox);
    await network(sandbox, canary);
    await server(sandbox);
    await lifecycle(sandbox);
    await signals();
  } finally {
    await sandbox.close().catch(() => undefined);
    await canary.close();
  }
  const failed = rows.filter((r) => !r.ok);
  const report = [
    '# Headless runner checks',
    '',
    `Run on ${new Date().toISOString().slice(0, 10)} by \`pnpm runner:check\`: ${rows.length} rows, ${failed.length} failed.`,
    '',
    '| area | case | result | evidence |',
    '| --- | --- | --- | --- |',
    ...rows.map((r) => `| ${r.area} | ${r.name} | ${r.ok ? (r.detail.startsWith('NOT VERIFIED') ? 'not verified' : 'pass') : 'FAIL'} | ${r.detail} |`),
    '',
  ].join('\n');
  mkdirSync(`${root}dist`, { recursive: true });
  writeFileSync(`${root}dist/runner-report.md`, report);
  console.log(`\n${rows.length} rows, ${failed.length} failed; report in dist/runner-report.md`);
  void notVerified;
  return failed.length === 0 ? 0 : 1;
}

process.exit(await main());
