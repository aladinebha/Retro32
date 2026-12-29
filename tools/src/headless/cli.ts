/**
 * The command line: `retro32 describe | call | check | test | publish | serve`. It runs
 * the same host as the editor and the MCP relay (`host.ts`) on a project folder,
 * with no editor and no network, so a person's own CI can build, check and test
 * a game the way an agent does. `main` takes its streams as arguments and
 * returns the exit code, so the tests run it without a process.
 *
 * Exit codes: 0 everything passed; 1 something failed (a test, a replay, the
 * project); 2 the command could not run (bad arguments, no project, no browser).
 */
import { appendFileSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { type AuditRecord, CommandError, type JsonObject, makeSession, RPC_CODES, type Session } from '@retro32/commands';
import { boundedLines } from '@retro32/relay';
import { type ProjectFile, resolveBindings } from '@retro32/runtime';
import { zipFileName } from '../../../editor/src/project-zip.ts';
import { type Approver, approveAll, terminalApprover } from './approvals.ts';
import { type CliIo, folderOf, scopesOf, UsageError } from './cli-util.ts';
import { cmdEffect } from './effect-cli.ts';
import { createHost, type Host } from './host.ts';
import { cmdNavigation, staleScenes } from './navigation-cli.ts';
import { publishTo } from './publish-cli.ts';
import { cmdHost, cmdMcp, cmdRelay } from './relay-cli.ts';

export type { CliIo } from './cli-util.ts';

const OPTIONS = {
  folder: { type: 'string' },
  scopes: { type: 'string' },
  runner: { type: 'string' },
  'allow-trusted': { type: 'boolean' },
  yes: { type: 'boolean' },
  'audit-log': { type: 'string' },
  'max-ms': { type: 'string' },
  json: { type: 'boolean' },
  'allow-empty': { type: 'boolean' },
  relay: { type: 'string' },
  code: { type: 'string' },
  port: { type: 'string' },
  bind: { type: 'string' },
  'allow-origin': { type: 'string', multiple: true },
  minutes: { type: 'string' },
  name: { type: 'string' },
  'no-pair': { type: 'boolean' },
  'allow-insecure': { type: 'boolean' },
  zip: { type: 'string' },
  page: { type: 'string' },
  cover: { type: 'string' },
  measure: { type: 'string' },
  'exact-pictures': { type: 'boolean' },
  by: { type: 'string' },
  about: { type: 'string' },
  scene: { type: 'string', multiple: true },
  radius: { type: 'string' },
  height: { type: 'string' },
  step: { type: 'string' },
  area: { type: 'string' },
  anyway: { type: 'boolean' },
  help: { type: 'boolean', short: 'h' },
} as const;

export const USAGE = `retro32 — build, check and test a retro32 game from a terminal

  retro32 describe [command]             list the commands, or describe one in full (JSON)
  retro32 call <command> [json|-]        run one command on the project in --folder (default: the current folder)
  retro32 check [folder]                 open the project, validate it and compile its scripts
  retro32 effect [folder] <file.efk>     take an effect of Effekseer into the project, with its pictures, for world.effect
  retro32 navigation [folder]            work out where somebody can walk, for physics.path3D: in --scene <id>, or again in every scene that has it
                                         (--radius, --height and --step in metres, --area x,z,x,z for a part of it)
  retro32 test [folder]                  run the project's tests and replays; exit 1 if any fails
  retro32 publish [folder]               play the game, look for what is broken, and write the files to give away:
                                         a ZIP for a website (--zip) and the whole game as one page (--page)
  retro32 serve [folder]                 JSON-RPC 2.0 over standard input and output, one JSON message per line

  retro32 relay                          run a relay: where hosts and agents meet (--port, --bind, --allow-origin, --audit-log)
  retro32 host --relay <ws://…> [folder] keep a project folder on a relay; a person pairs agents and approves their requests here
  retro32 mcp [--relay <ws://…> [--code <code>]]
  retro32 mcp [folder]                   the MCP server for an AI client: through a relay (pair with the code the host shows,
                                         or with the relay.pair tool), or straight on a project folder on this machine

options
  --scopes read,edit,run     what the session may do (default: all three)
  --runner sandbox|trusted   where games run: "sandbox" (default) is headless Chrome with the network blocked;
                             "trusted" runs the scripts in this process with no protection (needs --allow-trusted)
  --allow-trusted            allow the trusted runner (only for projects you wrote or trust)
  --yes                      approve every request for approval without asking (for your own CI; it removes the person from the loop)
  --audit-log <file>         append a record of every call (method, scope, result, hashes of the parameters) to this file
  --max-ms <n>               time budget of test runs in milliseconds (default 600000)
  --json                     machine-readable output
  --allow-empty              test: a project without tests or replays is not an error
  --zip <file>               publish: where the ZIP goes (default: <game>.zip in the current folder; "none" for no ZIP)
  --page <file>              publish: where the game as one page goes (default: none)
  --cover <file>             publish: a picture of the game for the page of a shop, 630 x 500 PNG (default: none)
  --measure <file>           publish: a copy of the game that measures itself: play it for a minute on a phone or a computer (default: none)
  --exact-pictures           publish: keep every pixel of the pictures (default: large surfaces of models are packed smaller, with hardly a difference)
  --by <name> --about <text> publish: who made the game, and a sentence or two about it; they are kept in the project
  --anyway                   publish: write the files although something is broken
  --relay <address>          host, mcp: the relay, ws://127.0.0.1:7600 for example (ws:// only on this machine; use wss:// elsewhere)
  --code <code>              mcp: the pairing code the host shows (or set RETRO32_PAIRING_CODE)
  --minutes <n>              host: how long a session lasts at most (default: the relay's limit, 120)
  --name <label>             host, mcp: the name shown to the other side
  --no-pair                  host: do not make a pairing code at start (type "pair" later)
  --port <n> --bind <addr>   relay: where to listen (default 127.0.0.1:7600)
  --allow-origin <origin>    relay: a browser origin that may connect (the editor); repeat for more
  --allow-insecure           host, mcp: allow ws:// to another machine (traffic and codes are then readable on the network)

exit codes: 0 passed, 1 failed, 2 could not run
`;

interface Running {
  host: Host;
  session: Session;
  approver: Approver | undefined;
  call(method: string, params?: unknown): Promise<JsonObject>;
  close(): Promise<void>;
}

interface StartOptions {
  scopes?: string;
  allowTrusted?: boolean;
  yes?: boolean;
  auditLog?: string;
  /** Standard input carries the protocol: ask for approvals on the terminal of the process instead. */
  terminalInput?: boolean;
}

/** The host a command runs on: this folder, these scopes, and a person (or `--yes`) to approve. */
function start(io: CliIo, folder: string | undefined, o: StartOptions): Running {
  const scopes = scopesOf(o.scopes);
  let approver: Approver | undefined;
  if (o.yes) approver = approveAll();
  else {
    const input = o.terminalInput ? io.terminal() : io.stdinIsTerminal ? io.stdin : undefined;
    if (input) approver = terminalApprover(input, (t) => io.stderr(t));
  }
  let ref: Host | undefined;
  const host = createHost({
    ...(folder ? { folder } : {}),
    allowTrusted: o.allowTrusted ?? false,
    ...(o.auditLog
      ? {
          audit: (record: AuditRecord) => {
            try {
              appendFileSync(o.auditLog as string, `${JSON.stringify(record)}\n`);
            } catch (e) {
              io.stderr(`retro32: the audit log could not be written: ${e instanceof Error ? e.message : String(e)}\n`);
            }
          },
        }
      : {}),
    onConfirmation: (p) => {
      if (!approver) {
        io.stderr(`retro32: "${p.method}" needs a person's approval (${p.summary}) and there is no terminal to ask on; it will not be approved\n`);
        ref?.confirmations.decide(p.id, false, 'this host has no terminal to ask a person on (start it in a terminal, or use `retro32 host` with a relay)');
        return;
      }
      void approver.ask(p).then((yes) => ref?.confirmations.decide(p.id, yes));
    },
  });
  ref = host;
  const session = makeSession('cli', scopes, { label: 'command line', allowTrusted: o.allowTrusted ?? false });
  return {
    host,
    session,
    approver,
    call: (method, params = {}) => host.dispatcher.execute(method, params, session),
    close: async () => {
      approver?.close();
      await host.close();
    },
  };
}

const ms = (n: number): string => (n >= 1000 ? `${(n / 1000).toFixed(1)} s` : `${Math.round(n)} ms`);

function describeList(result: JsonObject): string {
  const commands = result.commands as { name: string; scope: string; mutates: boolean; summary: string }[];
  const lines = [`retro32 commands (${String(result.protocol)}), ${commands.length} in all`, ''];
  let group = '';
  for (const c of commands) {
    const g = c.name.split('.')[0] ?? '';
    if (g !== group) {
      group = g;
      lines.push(group);
    }
    lines.push(`  ${c.name.padEnd(22)} ${c.scope.padEnd(5)} ${c.mutates ? 'changes ' : '        '}${c.summary}`);
  }
  lines.push('', 'retro32 describe <command> shows one in full.');
  return `${lines.join('\n')}\n`;
}

async function cmdDescribe(io: CliIo, method: string | undefined, json: boolean): Promise<number> {
  const run = start(io, undefined, {});
  try {
    const r = await run.call('api.describe', method ? { method } : {});
    io.stdout(method || json ? `${JSON.stringify(method ? r.command : r, null, 2)}\n` : describeList(r));
    return 0;
  } finally {
    await run.close();
  }
}

async function readParams(io: CliIo, text: string | undefined): Promise<unknown> {
  if (text === undefined) return {};
  let raw = text;
  if (text === '-') {
    raw = '';
    for await (const chunk of io.stdin) raw += String(chunk);
  }
  try {
    return JSON.parse(raw);
  } catch (e) {
    throw new UsageError(`the parameters are not valid JSON: ${e instanceof Error ? e.message : String(e)}`);
  }
}

function printError(io: CliIo, e: unknown): void {
  if (e instanceof CommandError) {
    io.stderr(`${e.code}: ${e.message}\n`);
    if (e.data && e.code === 'VALIDATION_FAILED') io.stderr(`${JSON.stringify(e.data)}\n`);
  } else io.stderr(`${e instanceof Error ? e.message : String(e)}\n`);
}

async function cmdCall(io: CliIo, method: string, paramsText: string | undefined, folder: string | undefined, o: StartOptions): Promise<number> {
  const params = await readParams(io, paramsText);
  const run = start(io, folderOf(io, folder), o);
  try {
    const r = await run.call('project.open').then(
      (x) => x,
      (e: unknown) => {
        if (e instanceof CommandError && e.code === 'NOT_FOUND') return undefined; // a folder without a project yet
        throw e;
      },
    );
    void r;
    io.stdout(`${JSON.stringify(await run.call(method, params), null, 2)}\n`);
    return 0;
  } catch (e) {
    printError(io, e);
    return e instanceof CommandError &&
      ['PERMISSION_DENIED', 'CONFIRMATION_REQUIRED', 'NOT_FOUND', 'VALIDATION_FAILED', 'INVALID_STATE', 'INVALID_PARAMS'].includes(e.code)
      ? 1
      : 2;
  } finally {
    await run.close();
  }
}

/** Keys and buttons that no keyboard and no gamepad has: the game works, and nobody can do what they are for. */
function deadKeys(folder: string): readonly string[] {
  try {
    return resolveBindings((JSON.parse(readFileSync(join(folder, 'project.json'), 'utf8')) as ProjectFile).settings.input).warnings;
  } catch {
    return []; // Whatever is wrong with the file has been said already.
  }
}

async function cmdCheck(io: CliIo, folder: string | undefined, json: boolean, o: StartOptions): Promise<number> {
  const run = start(io, folderOf(io, folder), o);
  try {
    const opened = await run.call('project.open');
    const scripts = await run.call('script.validate');
    const issues = (opened.issues as string[]) ?? [];
    const diagnostics = (scripts.diagnostics as { file: string; line: number; column: number; code: string; message: string }[]) ?? [];
    const ok = issues.length === 0 && diagnostics.length === 0;
    if (json) io.stdout(`${JSON.stringify({ ok, project: opened.id, issues, diagnostics }, null, 2)}\n`);
    else {
      io.stdout(
        `project ${String(opened.id)} "${String(opened.name)}": ${String(opened.scenes)} scene(s), ${String(opened.files)} file(s), ${String(scripts.checked)} script(s) checked\n`,
      );
      for (const i of issues) io.stdout(`  problem: ${i}\n`);
      for (const d of diagnostics) io.stdout(`  ${d.file}${d.line > 0 ? `:${d.line}:${d.column}` : ''} ${d.code}: ${d.message}\n`);
      for (const w of deadKeys(folderOf(io, folder))) io.stdout(`  note: a key or button does nothing. ${w}\n`);
      for (const s of staleScenes(folderOf(io, folder)))
        io.stdout(`  note: something has been moved in scene "${s}" since its navigation was made; \`retro32 navigation\` makes it again\n`);
      io.stdout(ok ? 'ok\n' : 'not ok\n');
    }
    return ok ? 0 : 1;
  } catch (e) {
    printError(io, e);
    return e instanceof CommandError && e.code === 'NOT_FOUND' ? 2 : 2;
  } finally {
    await run.close();
  }
}

interface TestRow {
  kind: 'test' | 'replay';
  name: string;
  passed: boolean;
  detail: string;
  ms?: number;
}

async function cmdTest(
  io: CliIo,
  folder: string | undefined,
  o: StartOptions & { runner?: string; json: boolean; maxMs?: string; allowEmpty: boolean },
): Promise<number> {
  const runner = o.runner ?? 'sandbox';
  if (runner !== 'sandbox' && runner !== 'trusted') throw new UsageError('--runner is "sandbox" or "trusted"');
  if (runner === 'trusted' && !o.allowTrusted)
    throw new UsageError('--runner trusted runs the scripts of the project in this process with no protection: add --allow-trusted if you trust them');
  const maxMs = o.maxMs === undefined ? 600_000 : Number(o.maxMs);
  if (!Number.isInteger(maxMs) || maxMs < 100 || maxMs > 600_000) throw new UsageError('--max-ms is a whole number from 100 to 600000');
  const dir = folderOf(io, folder);
  const run = start(io, dir, o);
  const started = performance.now();
  try {
    const opened = await run.call('project.open');
    if (opened.valid !== true) {
      io.stderr(`the project has problems:\n${(opened.issues as string[]).map((i) => `  ${i}`).join('\n')}\n`);
      return 1;
    }
    const rows: TestRow[] = [];
    const tests = await run.call('test.run', { runner, maxMs });
    for (const t of tests.tests as {
      name: string;
      passed: boolean;
      skipped?: boolean;
      checks?: number;
      steps: number;
      ticks: number;
      ms: number;
      failure?: { step: number; stepName?: string; tick: number; message: string; kind: string };
    }[]) {
      const f = t.failure;
      rows.push({
        kind: 'test',
        name: t.name,
        passed: t.passed,
        ms: t.ms,
        detail: t.passed
          ? `${t.steps} step(s), ${t.ticks} ticks${t.checks === 0 ? ', but it checks nothing (no assert and no until), so it passes whatever the game does' : ''}`
          : t.skipped
            ? 'not run: the time budget ran out'
            : f
              ? `${f.kind}${f.step > 0 ? ` in step ${f.step}${f.stepName ? ` "${f.stepName}"` : ''}` : ''} at tick ${f.tick}: ${f.message}`
              : 'failed',
      });
    }
    const replays = (await run.call('replay.list')).replays as { name: string; valid: boolean; problem?: string }[];
    for (const rp of replays) {
      if (!rp.valid) {
        rows.push({ kind: 'replay', name: rp.name, passed: false, detail: rp.problem ?? 'not a valid replay' });
        continue;
      }
      const t0 = performance.now();
      const r = await run.call('replay.play', { name: rp.name, runner, maxMs });
      const bad = (r.mismatches as { step: number; expected: string; actual?: string; reason?: string }[])[0];
      rows.push({
        kind: 'replay',
        name: rp.name,
        passed: r.passed === true,
        ms: performance.now() - t0,
        detail:
          r.passed === true
            ? `${String(r.tick)} steps, ${String(r.checked)} state hashes match`
            : r.failure
              ? `the game failed at step ${String(r.tick)}: ${String((r.failure as JsonObject).message)}`
              : bad
                ? `the game no longer reaches the recorded state: step ${bad.step} expected ${bad.expected}, ${bad.actual ? `got ${bad.actual}` : (bad.reason ?? '')}`
                : `did not finish (${String(r.stoppedBecause)} at step ${String(r.tick)} of ${String(r.expectedSteps)})`,
      });
    }
    const failed = rows.filter((r) => !r.passed).length;
    const empty = rows.length === 0;
    if (o.json) {
      io.stdout(
        `${JSON.stringify({ project: opened.id, runner, passed: failed === 0 && !(empty && !o.allowEmpty), results: rows, ms: Math.round(performance.now() - started) }, null, 2)}\n`,
      );
    } else {
      io.stdout(`retro32 test: project "${String(opened.id)}", runner ${runner}\n`);
      for (const r of rows) io.stdout(`  ${r.passed ? 'pass' : 'FAIL'}  ${r.kind} ${r.name}${r.ms !== undefined ? ` (${ms(r.ms)})` : ''}: ${r.detail}\n`);
      if (empty) io.stdout('  there are no tests or replays (tests/*.test.json, replays/*.json)\n');
      io.stdout(`${rows.length - failed} passed, ${failed} failed (${ms(performance.now() - started)})\n`);
    }
    if (empty && !o.allowEmpty) {
      io.stderr('nothing to run: write tests with test.write or save a replay with replay.save (or pass --allow-empty)\n');
      return 1;
    }
    return failed === 0 ? 0 : 1;
  } catch (e) {
    printError(io, e);
    if (e instanceof CommandError && e.code === 'RUNNER_UNAVAILABLE')
      io.stderr('the sandboxed runner needs Chrome or Chromium: set CHROME_PATH, or run with --runner trusted --allow-trusted if you trust the project\n');
    return 2;
  } finally {
    await run.close();
  }
}

interface PublishOptions extends StartOptions {
  json: boolean;
  anyway: boolean;
  zip?: string;
  page?: string;
  cover?: string;
  measure?: string;
  exactPictures: boolean;
  by?: string;
  about?: string;
}

const SIGNS = { stop: 'BROKEN', look: 'look  ', good: 'ok    ' };

async function cmdPublish(io: CliIo, folder: string | undefined, o: PublishOptions): Promise<number> {
  const run = start(io, folderOf(io, folder), o);
  try {
    const opened = await run.call('project.open');
    if (opened.valid !== true) {
      io.stderr(`the project has problems:\n${(opened.issues as string[]).map((i) => `  ${i}`).join('\n')}\n`);
      return 1;
    }
    const words = { ...(o.by === undefined ? {} : { by: o.by }), ...(o.about === undefined ? {} : { about: o.about }) };
    // The first time, the project gets the key under which players' browsers keep its saved games. It has to be the same the next time.
    if (run.host.doc.project.publish === undefined || Object.keys(words).length > 0) {
      await run.call('project.update', { publish: words });
      await run.call('project.save');
      io.stderr('retro32: what the published game says about itself was written into project.json\n');
    }
    const at = (path: string | undefined): string | undefined => (path === undefined ? undefined : resolve(io.cwd, path));
    const zip = o.zip ?? zipFileName(String(opened.name));
    const { findings, written, cover } = await publishTo(
      run.host,
      { zip: zip === 'none' ? undefined : at(zip), page: at(o.page), cover: at(o.cover), measure: at(o.measure) },
      o.anyway,
      o.exactPictures,
    );
    const broken = findings.some((f) => f.level === 'stop');
    if (o.json) io.stdout(`${JSON.stringify({ project: opened.id, broken, findings, cover, written }, null, 2)}\n`);
    else {
      for (const f of findings) io.stdout(`  ${SIGNS[f.level]}  ${f.text}\n`);
      for (const w of written) io.stdout(`${w.path} (${(w.bytes / 1048576).toFixed(2)} MB)\n`);
      if (broken && !o.anyway) io.stdout('nothing was written: mend what is broken, or add --anyway\n');
    }
    return broken ? 1 : 0;
  } catch (e) {
    printError(io, e);
    return e instanceof CommandError && e.code === 'VALIDATION_FAILED' ? 1 : 2;
  } finally {
    await run.close();
  }
}

/** JSON-RPC 2.0 over standard input and output, one message per line. */
async function cmdServe(io: CliIo, folder: string | undefined, o: StartOptions): Promise<number> {
  const run = start(io, folderOf(io, folder), { ...o, terminalInput: true });
  io.stderr(
    `retro32 serve: project folder ${folderOf(io, folder)}, scopes ${[...run.session.scopes].join(',')}${run.approver ? '' : ', no terminal for approvals (requests that need a person will not be approved)'}\n`,
  );
  const MAX_LINE = 4_000_000;
  try {
    for await (const item of boundedLines(io.stdin, MAX_LINE)) {
      const line = 'line' in item ? item.line : undefined;
      if (line !== undefined && line.trim() === '') continue;
      let response: unknown;
      if (line === undefined)
        response = {
          jsonrpc: '2.0',
          id: null,
          error: { code: RPC_CODES.INVALID_REQUEST, message: `a message may be at most ${MAX_LINE} characters`, data: { code: 'LIMIT_EXCEEDED' } },
        };
      else {
        let message: unknown;
        try {
          message = JSON.parse(line);
        } catch {
          response = { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'parse error: the line is not valid JSON', data: { code: 'PARSE_ERROR' } } };
        }
        if (response === undefined) response = await run.host.dispatcher.handle(message, run.session);
      }
      if (response !== undefined) io.stdout(`${JSON.stringify(response)}\n`);
    }
    return 0;
  } finally {
    await run.close();
  }
}

export async function main(argv: readonly string[], io: CliIo): Promise<number> {
  try {
    const { values, positionals } = parseArgs({ args: [...argv], options: OPTIONS, allowPositionals: true, strict: true });
    const [command, ...rest] = positionals;
    if (values.help || command === undefined || command === 'help') {
      io.stdout(USAGE);
      return command === undefined && !values.help ? 2 : 0;
    }
    const o = {
      ...(values.scopes !== undefined ? { scopes: values.scopes } : {}),
      allowTrusted: values['allow-trusted'] ?? false,
      yes: values.yes ?? false,
      ...(values['audit-log'] !== undefined ? { auditLog: resolve(io.cwd, values['audit-log']) } : {}),
    };
    if (values['allow-trusted'] && (command === 'relay' || command === 'host' || command === 'mcp')) {
      throw new UsageError(
        `--allow-trusted does not apply to \`retro32 ${command}\`: an agent that reaches a project through a relay or the MCP server always gets the sandboxed runner. It is for \`serve\`, \`call\`, \`check\` and \`test\`, which a person runs on their own project.`,
      );
    }
    switch (command) {
      case 'describe':
        return await cmdDescribe(io, rest[0], values.json ?? false);
      case 'call': {
        if (rest[0] === undefined) throw new UsageError('call needs a command name: retro32 call <command> [json]');
        return await cmdCall(io, rest[0], rest[1], values.folder, o);
      }
      case 'check':
        return await cmdCheck(io, rest[0] ?? values.folder, values.json ?? false, o);
      case 'effect':
        return await cmdEffect(io, folderOf(io, rest.length > 1 ? rest[0] : values.folder), rest.length > 1 ? rest[1] : rest[0]);
      case 'navigation':
        return await cmdNavigation(io, folderOf(io, rest[0] ?? values.folder), values);
      case 'test':
        return await cmdTest(io, rest[0] ?? values.folder, {
          ...o,
          ...(values.runner !== undefined ? { runner: values.runner } : {}),
          ...(values['max-ms'] !== undefined ? { maxMs: values['max-ms'] } : {}),
          json: values.json ?? false,
          allowEmpty: values['allow-empty'] ?? false,
        });
      case 'publish':
        return await cmdPublish(io, rest[0] ?? values.folder, {
          ...o,
          ...Object.fromEntries(
            (['zip', 'page', 'cover', 'measure', 'by', 'about'] as const).flatMap((k) => (values[k] === undefined ? [] : [[k, values[k]]])),
          ),
          json: values.json ?? false,
          anyway: values.anyway ?? false,
          exactPictures: values['exact-pictures'] ?? false,
        });
      case 'serve':
        return await cmdServe(io, rest[0] ?? values.folder, o);
      case 'relay':
        return await cmdRelay(io, {
          ...(values.port !== undefined ? { port: values.port } : {}),
          ...(values.bind !== undefined ? { bind: values.bind } : {}),
          origins: values['allow-origin'] ?? [],
          ...(o.auditLog ? { auditLog: o.auditLog } : {}),
        });
      case 'host':
        return await cmdHost(io, rest[0] ?? values.folder, {
          ...(values.relay !== undefined ? { relay: values.relay } : {}),
          ...(values.scopes !== undefined ? { scopes: values.scopes } : {}),
          ...(values.minutes !== undefined ? { minutes: values.minutes } : {}),
          ...(values.name !== undefined ? { name: values.name } : {}),
          noPair: values['no-pair'] ?? false,
          yes: o.yes,
          ...(o.auditLog ? { auditLog: o.auditLog } : {}),
          allowInsecure: values['allow-insecure'] ?? false,
        });
      case 'mcp':
        return await cmdMcp(io, rest[0] ?? values.folder, {
          ...(values.relay !== undefined ? { relay: values.relay } : {}),
          ...(values.code !== undefined ? { code: values.code } : {}),
          ...(values.scopes !== undefined ? { scopes: values.scopes } : {}),
          ...(values.name !== undefined ? { name: values.name } : {}),
          yes: o.yes,
          ...(o.auditLog ? { auditLog: o.auditLog } : {}),
          allowInsecure: values['allow-insecure'] ?? false,
        });
      default:
        throw new UsageError(`unknown command "${command}"\n\n${USAGE}`);
    }
  } catch (e) {
    if (e instanceof UsageError || (e instanceof TypeError && 'code' in e && String((e as { code: unknown }).code).startsWith('ERR_PARSE_ARGS'))) {
      io.stderr(`retro32: ${e instanceof Error ? e.message : String(e)}\n`);
      return 2;
    }
    printError(io, e);
    return 2;
  }
}
