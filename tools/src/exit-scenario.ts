/**
 * The exit scenario of phase 4: "an external agent can build and verify one small 2D game and one small 3D game
 * without using editor UI clicks, except for required destructive confirmations."
 *
 * A relay, a host console and an MCP server run as separate processes. This script plays the agent: a client of the MCP
 * server that only uses tools. It builds Star Catcher (2D) and Crystal Rush (3D), plays them, records replays, writes and
 * runs tests, breaks a script on purpose and undoes it, and saves; then it checks what it saved the way a CI job would,
 * without the relay, and checks that a session with fewer scopes cannot do more.
 *
 *   node tools/src/exit-scenario.ts [--only 2d|3d] [--keep] [--update] [--json report.json]
 *
 * --keep   keep the working folder (it is removed when everything passed)
 * --update replace examples/star-catcher and examples/crystal-rush by what the agent saved
 *
 * The person at the host console is this script: where a person has to approve something it types "y", and says so.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { connectAgent, type JsonObject as WireObject } from '@retro32/relay';
import { crystalRush } from './scenario/crystal-rush.ts';
import { type Latency, latencyByTool, Report } from './scenario/report.ts';
import { type Environment, runGame, type SessionStats } from './scenario/session.ts';
import { Stack } from './scenario/stack.ts';
import { starCatcher } from './scenario/star-catcher.ts';

const repo = fileURLToPath(new URL('../../', import.meta.url));
const argv = process.argv.slice(2);
const flag = (name: string): boolean => argv.includes(name);
const option = (name: string): string | undefined => {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
};
const only = option('--only');
if (only !== undefined && only !== '2d' && only !== '3d') {
  console.error('exit-scenario: --only takes 2d or 3d');
  process.exit(2);
}

const report = new Report((line) => console.log(line));
const work = mkdtempSync(join(tmpdir(), 'retro32-exit-'));
const env: Environment = { report, work, repo, update: flag('--update') };
const started = performance.now();

/** A session with fewer scopes cannot do more, whatever the agent asks, and the host cannot hand out more than it was started with. */
async function permissions(): Promise<{ calls: number; timings: { tool: string; ms: number }[] }> {
  const section = 'scopes';
  const folder = join(work, crystalRush.id);
  const stack = await Stack.start({ folder, scopes: 'read', logDir: work, name: 'read-only', era: 'legacy' });
  try {
    const names = stack.agent.tools.map((t) => t.name);
    const forbidden = ['entity.create', 'script.write', 'runtime.run', 'project.save', 'test.run', 'commands.batch', 'history.undo'].filter((n) =>
      names.includes(n),
    );
    report.check(
      section,
      'a session with the read scope is offered only reading tools (MCP, older protocol)',
      forbidden.length === 0 && names.includes('entity.list'),
      `${names.length} tools; offered of the edit and run tools: ${forbidden.length ? forbidden.join(', ') : 'none'}`,
    );
    const id = await stack.agent.call('project.get', { path: '/id' });
    report.check(section, 'it can read the project the host opened', id.ok && id.value.value === crystalRush.id, `id ${JSON.stringify(id.value.value)}`);
    const unknown = await stack.agent.call('entity.create', { scene: 'main', name: 'Intruder' });
    report.check(section, 'asking for an edit tool by name is refused', !unknown.ok, `${unknown.error?.code}: ${unknown.error?.message.slice(0, 90)}`);

    // The relay itself, asked directly with no MCP in between.
    const from = stack.host.out.length;
    stack.host.type('pair read,edit');
    await stack.host.waitFor(/cannot hand out/, 10000, from);
    report.check(
      section,
      'the host console will not hand out scopes beyond what it was started with',
      true,
      stack.host.out.slice(from).trim().split('\n')[0] ?? '',
    );
    const mark = stack.host.out.length;
    stack.host.type('pair read 5');
    const code = (await stack.host.waitFor(/pairing code: ([0-9A-Z]{4}-[0-9A-Z]{4})/, 10000, mark))[1] ?? '';
    const raw = await connectAgent({ url: stack.relayUrl, code, label: 'raw relay client' });
    try {
      const refused = async (method: string, params: WireObject): Promise<string> => {
        const r = await raw.call(method, params);
        const e = 'error' in r ? (r.error as { code: number; message: string; data?: { by?: string } }) : undefined;
        return e?.data?.by === 'relay'
          ? `${method}: refused by the relay (${e.code})`
          : `${method}: NOT refused by the relay (${JSON.stringify(r).slice(0, 80)})`;
      };
      const results = [
        await refused('entity.create', {}),
        await refused('runtime.run', {}),
        await refused('commands.batch', { commands: [{ method: 'project.save', params: {} }] }),
        await refused('no.such.method', {}),
      ];
      report.check(
        section,
        'the relay refuses edit and run calls, a batch that hides one, and unknown methods, before the host sees them',
        results.every((r) => r.includes('refused by the relay')),
        results.join('; '),
      );
      const allowed = await raw.call('project.get', { path: '/id' });
      report.check(
        section,
        'the same session can read',
        'result' in allowed,
        JSON.stringify('result' in allowed ? allowed.result : allowed.error).slice(0, 80),
      );
    } finally {
      raw.close();
    }
    await stack.stop();
    const events = readFileSync(stack.relayAuditLog, 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((l) => JSON.parse(l) as { event: string });
    const denied = events.filter((e) => e.event === 'denied').length;
    report.check(section, 'the relay audit log records the refusals', denied >= 3, `${denied} denied events`);
  } finally {
    await stack.stop();
  }
  return { calls: stack.agent.calls, timings: stack.agent.timings };
}

const stats: SessionStats[] = [];
let crashed: string | undefined;
try {
  if (only !== '3d') stats.push(await runGame(starCatcher, env));
  if (only !== '2d') {
    stats.push(await runGame(crystalRush, env));
    const p = await permissions();
    stats.push({ game: 'read-only', calls: p.calls, limited: 0, timings: p.timings });
  }
} catch (e) {
  crashed = e instanceof Error ? (e.stack ?? e.message) : String(e);
  report.check('scenario', 'the scenario ran to the end', false, crashed.split('\n')[0] ?? '');
}

const seconds = Math.round((performance.now() - started) / 100) / 10;
const timings = stats.flatMap((s) => s.timings);
const byTool = latencyByTool(timings);
const show = (name: string, l: Latency | undefined): string =>
  l ? `${name}: ${l.count} calls, median ${l.medianMs} ms, 95th percentile ${l.p95Ms} ms, max ${l.maxMs} ms` : `${name}: none`;
console.log('');
console.log(show('all tool calls', byTool.all));
for (const tool of ['runtime.step', 'runtime.state', 'entity.create', 'commands.batch', 'test.run', 'runtime.run', 'runtime.screenshot', 'project.save'])
  console.log(show(tool, byTool[tool]));
console.log(`${stats.map((s) => `${s.game}: ${s.calls} calls, ${s.limited} turned away by the rate limit`).join('; ')}`);
const failed = report.failures;
console.log(
  `\n${report.rows.length - failed.length} of ${report.rows.length} checks passed in ${seconds} s${failed.length ? `; failed: ${failed.map((f) => `[${f.section}] ${f.name}`).join('; ')}` : ''}`,
);

const jsonPath = option('--json');
if (jsonPath)
  writeFileSync(
    jsonPath,
    `${JSON.stringify({ seconds, checks: report.rows, latency: byTool, sessions: stats.map((s) => ({ game: s.game, calls: s.calls, limited: s.limited })) }, null, 2)}\n`,
  );
if (failed.length === 0 && !flag('--keep')) rmSync(work, { recursive: true, force: true });
else console.log(`working folder kept: ${work}`);
process.exit(failed.length === 0 ? 0 : 1);
