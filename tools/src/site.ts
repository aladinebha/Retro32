/**
 * The two web origins of the games page, for development and for the tests.
 *
 *   shell    http://127.0.0.1:<port>   the page the person uses; holds nothing a game may touch
 *   runtime  http://localhost:<port>   the runtime page, script Worker, core and game files
 *
 * They differ in host and in port, so browsers treat them as different sites
 * and may run them in different processes. The runtime origin holds nothing
 * of value: no cookies, no storage the shell uses, no user files.
 *
 * Every response carries the security headers of its origin. The script
 * Worker file gets its own, stricter policy, because a Worker's Content
 * Security Policy comes from the response that delivered its script: no
 * network, no `eval`, no nested Workers, and scripts only from `/game/`.
 * The same policy goes on the game files themselves, so a script that
 * somehow started a Worker from one of them would find no network there
 * either. The tests read the headers back from a real browser and from here.
 *
 * `createCanary` makes a third origin that counts every request it receives.
 * Tests aim hostile scripts at it and expect it to stay at zero.
 */
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { isWorkerPath, permissionsPolicy, runtimePageCsp, shellCsp, workerCsp } from '../../scripting/src/policy.ts';
import { staticHandler } from './static-server.ts';

// The policies are text in `scripting/src/policy.ts`, which the service worker of the runtime origin sends too; the tests import them from here.
export { isWorkerPath, permissionsPolicy, runtimePageCsp, shellCsp, workerCsp };

export interface SiteOptions {
  shellDir: string;
  runtimeDir: string;
  /** Games that the built site does not have (the tests' own), by id: the folder of each. They have no scripts, since nothing compiles these folders. */
  games?: Readonly<Record<string, string>>;
  /** 0 picks a free port. */
  shellPort?: number;
  runtimePort?: number;
}

export interface Site {
  shellOrigin: string;
  runtimeOrigin: string;
  /** "METHOD url" of every request the runtime origin received (all of them, so the tests can see what a game reached). */
  runtimeRequests: string[];
  close(): Promise<void>;
}

export interface Canary {
  origin: string;
  /** "METHOD url" of every request received. */
  hits: string[];
  /** TCP connections accepted, including ones that never sent a request (a refused WebSocket upgrade, say). */
  connections: number;
  /** Page the canary serves at `/embed.html`: a frame of this URL, for testing who may frame what. */
  embed: string | undefined;
  close(): Promise<void>;
}

const listen = (server: Server, port: number): Promise<number> =>
  new Promise((ok, fail) => {
    server.once('error', fail);
    server.listen(port, '127.0.0.1', () => ok((server.address() as AddressInfo).port));
  });

export async function serveSite(opts: SiteOptions): Promise<Site> {
  const origins = { shell: '', runtime: '' };
  const runtimeRequests: string[] = [];
  const common = { 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer' };

  const config = (body: () => unknown, inner: ReturnType<typeof staticHandler>): Server =>
    createServer((req, res) => {
      if (req.url?.split('?')[0] === '/config.json' && (req.method === 'GET' || req.method === 'HEAD')) {
        res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store', ...common });
        res.end(req.method === 'HEAD' ? undefined : JSON.stringify(body()));
        return;
      }
      inner(req, res);
    });

  const shell = config(
    () => ({ runtimeOrigin: origins.runtime }),
    staticHandler(opts.shellDir, () => ({
      ...common,
      'content-security-policy': shellCsp(origins.runtime),
      'permissions-policy': permissionsPolicy(`self "${origins.runtime}"`),
      'cross-origin-opener-policy': 'same-origin',
    })),
  );
  const runtimeHeaders = (pathname: string) => ({
    ...common,
    'permissions-policy': permissionsPolicy('self'),
    'cross-origin-resource-policy': 'same-origin',
    'content-security-policy': isWorkerPath(pathname) ? workerCsp(origins.runtime) : runtimePageCsp(origins.shell),
  });
  const runtimeFiles = staticHandler(opts.runtimeDir, runtimeHeaders, (line) => runtimeRequests.push(line));
  const extra = Object.entries(opts.games ?? {}).map(([id, dir]) => {
    const prefix = `/game/${id}/`;
    return { prefix, files: staticHandler(dir, (pathname) => runtimeHeaders(prefix + pathname.slice(1))) };
  });
  const runtime = config(
    () => ({ shellOrigin: origins.shell }),
    (req, res) => {
      const game = extra.find((g) => req.url?.startsWith(g.prefix));
      if (!game) return runtimeFiles(req, res);
      runtimeRequests.push(`${req.method} ${req.url}`);
      req.url = `/${req.url?.slice(game.prefix.length)}`;
      game.files(req, res);
    },
  );
  const servers: Server[] = [shell, runtime];
  const shellPort = await listen(shell, opts.shellPort ?? 0);
  const runtimePort = await listen(runtime, opts.runtimePort ?? 0);
  origins.shell = `http://127.0.0.1:${shellPort}`;
  origins.runtime = `http://localhost:${runtimePort}`;
  return {
    shellOrigin: origins.shell,
    runtimeOrigin: origins.runtime,
    runtimeRequests,
    close: () => closeAll(servers),
  };
}

function closeAll(servers: Server[]): Promise<void> {
  return Promise.all(
    servers.map(
      (s) =>
        new Promise<void>((ok) => {
          s.closeAllConnections();
          s.close(() => ok());
        }),
    ),
  ).then(() => undefined);
}

/** A server nobody should ever reach. It answers everything (with permissive CORS, so a leak would succeed) and keeps a list of what it was asked. */
export async function createCanary(): Promise<Canary> {
  const canary: Canary = { origin: '', hits: [], connections: 0, embed: undefined, close: () => closeAll([server]) };
  const server = createServer((req, res) => {
    if (req.url === '/embed.html' && canary.embed) {
      // Not a leak: the test's own page, which tries to frame the runtime from a third origin.
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html><title>embedder</title><iframe id="f" src="${canary.embed}" width="300" height="200"></iframe>`);
      return;
    }
    canary.hits.push(`${req.method} ${req.url}`);
    res.writeHead(200, { 'access-control-allow-origin': '*', 'content-type': 'text/javascript' });
    res.end('export default class {}');
  });
  server.on('connection', () => {
    canary.connections++;
  });
  canary.origin = `http://127.0.0.1:${await listen(server, 0)}`;
  return canary;
}
