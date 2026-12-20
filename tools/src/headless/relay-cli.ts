/**
 * The three commands that connect an agent to a host: `retro32 relay` runs the
 * relay, `retro32 host` is the host console (it pairs, shows approvals and
 * ends sessions), `retro32 mcp` is the MCP server an AI client starts. `mcp` can
 * also work on a project folder directly, with no relay, when the client
 * and the project are on the same machine.
 */
import { appendFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { CommandError, makeSession, type Pending, type Scope, type Session } from '@retro32/commands';
import { connectHost, isLoopback, printable, RelayServer, type RpcResponse, type JsonObject as WireObject } from '@retro32/relay';
import { type HostLink, type LinkInfo, McpServer, RelayLink, serveStdio } from '@retro32/relay/mcp';
import { approveAll, terminalApprover } from './approvals.ts';
import { type CliIo, folderOf, scopesOf, UsageError } from './cli-util.ts';
import { createHost, ENGINE_VERSION, type Host } from './host.ts';

/** Resolves when the process is asked to stop. Never, if nobody can ask. */
function untilAborted(signal: AbortSignal | undefined): Promise<void> {
  return new Promise((resolve) => {
    if (!signal) return;
    if (signal.aborted) resolve();
    else signal.addEventListener('abort', () => resolve(), { once: true });
  });
}

function relayUrl(text: string | undefined, allowInsecure: boolean): string {
  if (!text) throw new UsageError('--relay <address> is needed: where the relay listens, for example ws://127.0.0.1:7600');
  let u: URL;
  try {
    u = new URL(text);
  } catch {
    throw new UsageError(`"${text}" is not an address; use something like ws://127.0.0.1:7600`);
  }
  if (u.protocol !== 'ws:' && u.protocol !== 'wss:') throw new UsageError('the relay address starts with ws:// or wss://');
  if (u.protocol === 'ws:' && !isLoopback(text) && !allowInsecure) {
    throw new UsageError(
      `${text} is not encrypted and is not on this machine: use wss://, or pass --allow-insecure if you trust the network between you and the relay`,
    );
  }
  return text;
}

function appendTo(io: CliIo, file: string | undefined, what: string): ((record: object) => void) | undefined {
  if (!file) return undefined;
  return (record) => {
    try {
      appendFileSync(file, `${JSON.stringify(record)}\n`);
    } catch (e) {
      io.stderr(`retro32: the ${what} could not be written: ${e instanceof Error ? e.message : String(e)}\n`);
    }
  };
}

/** A host on a folder has the project in it open, so that sessions that may only read can read. A folder without a project is fine: an agent can create one. */
async function openProject(host: Host, say: (text: string) => void): Promise<void> {
  const own = makeSession('host', ['read', 'edit'], { label: 'host' });
  try {
    const r = await host.dispatcher.execute('project.open', {}, own);
    say(
      `opened project "${String(r.id)}": ${String(r.scenes)} scene(s), ${String(r.files)} file(s)${r.valid === true ? '' : ' (it has problems; project.open shows them)'}\n`,
    );
  } catch (e) {
    if (e instanceof CommandError && e.code === 'NOT_FOUND')
      say('there is no project in this folder yet: an agent can create one (project.create) and save it\n');
    else say(`could not open the project: ${e instanceof Error ? e.message : String(e)}\n`);
  }
}

// ---- retro32 relay ------------------------------------------------------------------------------------------------------

export interface RelayCliOptions {
  port?: string;
  bind?: string;
  origins: string[];
  auditLog?: string;
}

export async function cmdRelay(io: CliIo, o: RelayCliOptions): Promise<number> {
  const port = o.port === undefined ? 7600 : Number(o.port);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new UsageError('--port is a number from 0 to 65535');
  const bind = o.bind ?? '127.0.0.1';
  if (!isLoopback(`ws://${bind}`)) {
    io.stderr(
      `retro32 relay: ${bind} is not this machine only. The relay speaks plain ws:// and sees every request: put TLS (wss://) in front of it, and keep the pairing codes and the traffic of people you do not trust off it.\n`,
    );
  }
  const audit = appendTo(io, o.auditLog, 'audit log');
  const relay = await RelayServer.start({
    host: bind,
    port,
    allowedOrigins: o.origins,
    ...(audit ? { audit } : {}),
    onError: (e) => io.stderr(`retro32 relay: internal error: ${e instanceof Error ? (e.stack ?? e.message) : String(e)}\n`),
  });
  io.stdout(`retro32 relay listening on ${relay.url}\n`);
  await untilAborted(io.signal);
  await relay.close();
  return 0;
}

// ---- retro32 host -------------------------------------------------------------------------------------------------------

export interface HostCliOptions {
  relay?: string;
  scopes?: string;
  minutes?: string;
  name?: string;
  noPair: boolean;
  yes: boolean;
  auditLog?: string;
  allowInsecure: boolean;
}

const HOST_HELP = `commands
  pair [scopes] [minutes]   a new pairing code, for example "pair read,edit 30" (the code before it stops working)
  sessions                  who is connected
  revoke <session>          end a session now
  quit                      disconnect and stop
When an agent asks for something that needs approval it shows here, one request at a time: y approves, n (or an empty line) denies.
The commands above work while a request is showing; anything else is ignored until you answer. A request ends after 5 minutes.
`;

/** The host console: keeps a project folder on the relay for agents that have a pairing code, and a person at the keyboard in charge of it. */
export async function cmdHost(io: CliIo, folderArg: string | undefined, o: HostCliOptions): Promise<number> {
  const url = relayUrl(o.relay, o.allowInsecure);
  const ceiling = scopesOf(o.scopes);
  const minutes = o.minutes === undefined ? undefined : Number(o.minutes);
  if (minutes !== undefined && (!Number.isInteger(minutes) || minutes < 1 || minutes > 1440))
    throw new UsageError('--minutes is a whole number from 1 to 1440');
  const folder = folderOf(io, folderArg);
  const out = (text: string): void => io.stdout(text);
  const hostAudit = appendTo(io, o.auditLog, 'audit log');

  let consoleOpen = true;
  const labels = new Map<string, string>();
  const sessions = new Map<string, Session>();
  const ends = new Map<string, AbortController>();
  let host: Host | undefined;

  // Approval requests wait here and are shown one at a time. A session that ends takes its requests with it.
  interface Prompt {
    p: Readonly<Pending>;
    settle(yes: boolean, note?: string): void;
  }
  const waiting: Prompt[] = [];
  let showing: (Prompt & { timer: ReturnType<typeof setTimeout> }) | undefined;
  /** Most requests that may wait for this person at once, over all sessions; one more is denied without being shown. */
  const MAX_WAITING = 8;

  const showNext = (): void => {
    if (showing) return;
    for (;;) {
      const next = waiting.shift();
      if (!next) return;
      if (!consoleOpen || next.p.expiresAt <= Date.now()) {
        next.settle(false, consoleOpen ? 'the request expired before a person could see it' : 'the console is closed');
        continue;
      }
      const who = labels.get(next.p.session);
      out(
        `\nAPPROVAL NEEDED [${printable(next.p.id)}]: ${printable(next.p.method)}, asked by session ${printable(next.p.session)}${who ? ` ("${who}")` : ''}:\n` +
          `  ${printable(next.p.summary, 800)}\n` +
          `  call: ${printable(next.p.params, 240)}\n` +
          `${waiting.length > 0 ? `(${waiting.length} more request${waiting.length === 1 ? ' is' : 's are'} waiting after this one)\n` : ''}Approve? [y/N] `,
      );
      const timer = setTimeout(
        () => {
          if (showing?.p.id === next.p.id) {
            out('\n(that request has expired)\n');
            answer(false, 'the request expired before a person answered');
          }
        },
        Math.max(0, next.p.expiresAt - Date.now()),
      );
      showing = { ...next, timer };
      return;
    }
  };

  const answer = (yes: boolean, note?: string): void => {
    const current = showing;
    if (!current) return;
    showing = undefined;
    clearTimeout(current.timer);
    current.settle(yes, note);
    showNext();
  };

  /** A session ended: its requests are denied and leave the screen. */
  const dropRequests = (sessionId: string, why: string): void => {
    for (let i = waiting.length - 1; i >= 0; i--) {
      const w = waiting[i];
      if (w && w.p.session === sessionId) {
        waiting.splice(i, 1);
        w.settle(false, why);
      }
    }
    if (showing && showing.p.session === sessionId) {
      out(`\n(that request is cancelled: ${why})\n`);
      answer(false, why);
    }
  };

  const ask = (p: Readonly<Pending>): void => {
    if (o.yes) {
      out(`approved automatically (--yes): ${printable(p.method)}: ${printable(p.summary, 300)}\n`);
      host?.confirmations.decide(p.id, true);
      return;
    }
    const settle = (yes: boolean, note?: string): void => {
      const ok = host?.confirmations.decide(p.id, yes, note) ?? false;
      if (yes && !ok) out('(that request is no longer open)\n');
    };
    if (!consoleOpen) {
      settle(false, 'the console of this host is closed, so there is nobody to ask');
      return;
    }
    if (waiting.length + (showing ? 1 : 0) >= MAX_WAITING) {
      out(`(a request from session ${printable(p.session)} was denied without asking: ${MAX_WAITING} requests are already waiting)\n`);
      settle(false, `${MAX_WAITING} requests are already waiting for this person`);
      return;
    }
    waiting.push({ p, settle });
    if (showing) out(`\n(${waiting.length} more request${waiting.length === 1 ? ' is' : 's are'} waiting after this one)\nApprove? [y/N] `);
    else showNext();
  };

  host = createHost({
    folder,
    allowTrusted: false,
    confirmationSeconds: 300,
    ...(hostAudit ? { audit: hostAudit } : {}),
    onConfirmation: ask,
  });
  const theHost = host;

  const lines = createInterface({ input: io.stdin, terminal: false, crlfDelay: Number.POSITIVE_INFINITY });
  let finish: (code: number) => void = () => {};
  const done = new Promise<number>((resolve) => {
    finish = resolve;
  });
  let stopping = false;

  /** Takes back everything a session has: what it queued does not run, its requests leave the screen, and the host forgets it. */
  const endSession = (id: string, why: string): void => {
    ends.get(id)?.abort();
    ends.delete(id);
    sessions.delete(id);
    labels.delete(`relay:${id}`);
    host?.confirmations.cancelSession(`relay:${id}`, why);
    dropRequests(`relay:${id}`, why);
  };

  let connection: Awaited<ReturnType<typeof connectHost>>;
  try {
    connection = await connectHost({
      url,
      label: o.name ?? 'retro32 host',
      handle: async (session, request) => {
        const s = sessions.get(session.id);
        if (!s) {
          return {
            jsonrpc: '2.0',
            id: request.id,
            error: { code: -32001, message: 'this session is not known to the host', data: { code: 'PERMISSION_DENIED' } },
          };
        }
        const r = await theHost.dispatcher.handle(request, s);
        return r ?? { jsonrpc: '2.0', id: request.id, result: {} };
      },
      onSession: (session) => {
        // a session never has more than the host allows, whatever the relay says
        const allowed = session.scopes.filter((x) => (ceiling as readonly string[]).includes(x)) as Scope[];
        const id = `relay:${session.id}`;
        labels.set(id, session.label);
        if (allowed.length === 0 || allowed.length < session.scopes.filter((x) => x !== 'read').length) {
          out(
            `session ${session.id} asked for more than this host allows (${session.scopes.join(', ')}); it is limited to ${allowed.join(', ') || 'nothing'}\n`,
          );
        }
        if (allowed.length === 0) {
          connection?.revoke(session.id, 'this host does not allow any of the scopes');
          return;
        }
        const end = new AbortController();
        ends.set(session.id, end);
        sessions.set(session.id, makeSession(id, allowed, { label: session.label, signal: end.signal }));
        out(
          `session ${session.id} "${session.label}" opened: ${allowed.join(', ')}; ends in ${Math.max(1, Math.round((session.expiresAt - Date.now()) / 60_000))} minutes at the latest\n`,
        );
      },
      onEnded: (id, reason) => {
        endSession(id, `the session ended: ${reason}`);
        out(`session ${id} ended: ${reason}\n`);
      },
    });
  } catch (e) {
    lines.close();
    await theHost.close();
    io.stderr(`retro32 host: ${e instanceof Error ? e.message : String(e)}\n`);
    return 2;
  }

  out(
    `retro32 host: ${folder} is on the relay ${url} as ${connection.hostId}${o.yes ? '\nWARNING: --yes approves every request of every session without asking you\n' : '\n'}`,
  );
  await openProject(theHost, out);
  void connection.closed.then((reason) => {
    if (!stopping) {
      io.stderr(`retro32 host: lost the relay: ${reason}\n`);
      finish(2);
    }
  });

  const pair = async (scopes: Scope[], mins: number | undefined): Promise<void> => {
    const c = await connection.pair({ scopes, ...(mins !== undefined ? { sessionMinutes: mins } : {}) });
    out(
      `pairing code: ${c.code}   (${c.scopes.join(', ')}; works once; valid for ${Math.round(Math.max(0, c.expiresAt - Date.now()) / 60_000)} minutes; a session lasts at most ${c.sessionMinutes} minutes)\n` +
        `give it to your agent: retro32 mcp --relay ${url} --code ${c.code}   (or the relay.pair tool)\n`,
    );
  };

  const onLine = async (line: string): Promise<void> => {
    const [command = '', ...args] = line.trim().split(/\s+/);
    const word = command.toLowerCase();
    if (showing) {
      // While a request is showing, y approves it and n (or nothing) denies it; the console commands still work.
      if (word === 'y' || word === 'yes') {
        const wrong = args[0] !== undefined && !showing.p.id.startsWith(args[0].toLowerCase());
        if (wrong || args.length > 1) {
          out(`that is not the request on the screen (it is ${printable(showing.p.id)}); type y to approve it or n to deny it\n`);
          return;
        }
        out('approved\n');
        answer(true);
        return;
      }
      if (word === '' || word === 'n' || word === 'no') {
        out('denied\n');
        answer(false);
        return;
      }
      if (!['help', '?', 'pair', 'sessions', 'revoke', 'quit', 'exit'].includes(word)) {
        out('a request is waiting: type y to approve it, n to deny it, or revoke <session> to end the session that asked\n');
        return;
      }
    }
    try {
      switch (word) {
        case '':
          return;
        case 'help':
        case '?':
          out(HOST_HELP);
          return;
        case 'pair': {
          const scopes = args[0] ? scopesOf(args[0]) : ceiling;
          const outside = scopes.filter((x) => !(ceiling as readonly string[]).includes(x));
          if (outside.length > 0) throw new UsageError(`this host was started with --scopes ${ceiling.join(',')}; it cannot hand out ${outside.join(', ')}`);
          const mins = args[1] === undefined ? minutes : Number(args[1]);
          if (mins !== undefined && (!Number.isInteger(mins) || mins < 1 || mins > 1440)) throw new UsageError('minutes is a whole number from 1 to 1440');
          await pair(scopes, mins);
          return;
        }
        case 'sessions': {
          const list = connection.sessions();
          out(list.length === 0 ? 'no sessions\n' : `${list.map((s) => `  ${s.id} "${s.label}" ${s.scopes.join(',')}`).join('\n')}\n`);
          return;
        }
        case 'revoke': {
          const id = args[0];
          if (!id || !connection.sessions().some((s) => s.id === id)) throw new UsageError('revoke needs the id of a session (see "sessions")');
          endSession(id, 'revoked at the host console');
          connection.revoke(id, 'revoked at the host console');
          out(`session ${id} revoked\n`);
          return;
        }
        case 'quit':
        case 'exit':
          finish(0);
          return;
        default:
          out(`unknown command "${printable(command, 30)}"; type help\n`);
      }
    } catch (e) {
      out(`${e instanceof Error ? e.message : String(e)}\n`);
    }
  };
  lines.on('line', (line) => void onLine(line));
  lines.on('close', () => {
    consoleOpen = false;
    if (showing) answer(false, 'the console of this host was closed');
    showNext();
    if (!o.yes) out('retro32 host: the console is closed, so requests that need approval will be denied\n');
  });

  if (!o.noPair) {
    try {
      await pair(ceiling, minutes);
    } catch (e) {
      io.stderr(`retro32 host: ${e instanceof Error ? e.message : String(e)}\n`);
    }
  }
  out('type help for the console commands\n');
  void untilAborted(io.signal).then(() => finish(0));
  const code = await done;
  stopping = true;
  connection.close();
  lines.close();
  await theHost.close();
  return code;
}

// ---- retro32 mcp --------------------------------------------------------------------------------------------------------

export interface McpCliOptions {
  relay?: string;
  code?: string;
  scopes?: string;
  name?: string;
  yes: boolean;
  allowInsecure: boolean;
  auditLog?: string;
}

/** Commands run straight on a host in this process: the same dispatcher as everywhere, with the scopes of one session. */
class LocalLink implements HostLink {
  private readonly host: Host;
  private readonly session: Session;
  constructor(host: Host, session: Session) {
    this.host = host;
    this.session = session;
  }
  info(): LinkInfo {
    return { scopes: [...this.session.scopes], host: 'this machine' };
  }
  async call(method: string, params: WireObject): Promise<RpcResponse> {
    const r = await this.host.dispatcher.handle({ jsonrpc: '2.0', id: 'local', method, params }, this.session);
    return r ?? { jsonrpc: '2.0', id: 'local', result: {} };
  }
}

/** The MCP server on standard input and output. Nothing else is written there. */
export async function cmdMcp(io: CliIo, folderArg: string | undefined, o: McpCliOptions): Promise<number> {
  const log = (text: string): void => io.stderr(`retro32 mcp: ${text}\n`);
  let link: HostLink;
  let close: () => Promise<void> = async () => {};
  if (o.relay) {
    const url = relayUrl(o.relay, o.allowInsecure);
    const relayLink = new RelayLink({ url, label: o.name ?? 'mcp client', log });
    link = relayLink;
    close = async () => relayLink.close();
    const code = o.code ?? io.env?.RETRO32_PAIRING_CODE;
    if (code) {
      try {
        const info = await relayLink.pair(code);
        log(`paired with ${info.host}: ${info.scopes.join(', ')}`);
      } catch (e) {
        log(`could not pair: ${e instanceof Error ? e.message : String(e)}. The relay.pair tool is there for giving a new code.`);
      }
    } else log('not paired yet: the relay.pair tool takes the pairing code that `retro32 host` shows');
  } else {
    const folder = folderOf(io, folderArg);
    const scopes = scopesOf(o.scopes);
    const approver = o.yes
      ? approveAll()
      : (() => {
          const t = io.terminal();
          return t ? terminalApprover(t, (text) => io.stderr(text)) : undefined;
        })();
    const audit = appendTo(io, o.auditLog, 'audit log');
    let ref: Host | undefined;
    const host = createHost({
      folder,
      allowTrusted: false,
      confirmationSeconds: 300,
      ...(audit ? { audit } : {}),
      onConfirmation: (p) => {
        if (!approver) {
          log(`"${printable(p.method)}" needs a person's approval (${printable(p.summary, 200)}) and there is no terminal to ask on: it will not be approved`);
          ref?.confirmations.decide(p.id, false, 'this host has no terminal to ask a person on (start it in a terminal, or use `retro32 host` with a relay)');
          return;
        }
        void approver.ask(p).then((yes) => ref?.confirmations.decide(p.id, yes));
      },
    });
    ref = host;
    await openProject(host, (text) => io.stderr(`retro32 mcp: ${text}`));
    link = new LocalLink(host, makeSession('mcp', scopes, { label: 'MCP client (local)' }));
    close = async () => {
      approver?.close();
      await host.close();
    };
    log(`working on ${folder} with scopes ${scopes.join(', ')}${approver ? '' : '; no terminal for approvals'}`);
  }
  const server = new McpServer({ link, version: ENGINE_VERSION, notify: (m) => io.stdout(`${JSON.stringify(m)}\n`), log });
  try {
    await serveStdio({ input: io.stdin, output: (line) => io.stdout(`${line}\n`), server, log });
    return 0;
  } finally {
    server.close();
    await close();
  }
}
