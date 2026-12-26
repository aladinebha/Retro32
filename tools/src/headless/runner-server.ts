/**
 * The web origin of the headless runner: one loopback server that gives the
 * runner page, the script Worker and the core from `dist/headless/`, and each
 * run's project and compiled scripts from memory, under `/game/<run>/`.
 *
 * It sends the same security headers as the runtime origin of the games page
 * (`site.ts`): the page's policy for the page, the stricter Worker policy for
 * the Worker file and for everything under `/game/`. The page cannot be framed.
 * Only requests whose `Host` is this server's own address are answered, so a
 * web page in a browser on the same machine cannot reach it through a name it
 * rebinds to 127.0.0.1, and only GET and HEAD are served.
 */
import { randomBytes } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { RunFiles } from '@retro32/commands/runner';
import { artType } from '../../../demo/src/edit-game.ts';
import { permissionsPolicy, runtimePageCsp, workerCsp } from '../site.ts';
import { cleanPath, staticHandler } from '../static-server.ts';

export interface RunnerServer {
  /** `http://127.0.0.1:<port>` */
  origin: string;
  port: number;
  /** Registers the files of one run and returns the id the page asks for them by (`id` is for tests that need a known path). */
  add(files: RunFiles, id?: string): string;
  remove(id: string): void;
  /** "METHOD url" of the latest requests (at most 500), oldest first. */
  requests: string[];
  close(): Promise<void>;
}

/** Runs registered at one time. One is the normal case. */
const MAX_RUNS = 8;
const MAX_LOGGED = 500;
const RUN_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const SCRIPT_FILE = /^([A-Za-z0-9][A-Za-z0-9_-]{0,63})\.js(\.map)?$/;

export async function startRunnerServer(dir: string, port = 0): Promise<RunnerServer> {
  const runs = new Map<string, RunFiles>();
  const requests: string[] = [];
  const state = { origin: '', host: '' };
  const common = { 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'cross-origin-resource-policy': 'same-origin' };
  const headersFor = (pathname: string): Record<string, string> => {
    const worker = pathname.toLowerCase() === '/worker.js' || pathname.toLowerCase().startsWith('/game/');
    return {
      ...common,
      'permissions-policy': permissionsPolicy('self'),
      // No frame may show the runner page: there is no shell page in this setup.
      'content-security-policy': worker ? workerCsp(state.origin) : runtimePageCsp("'none'"),
    };
  };
  const files = staticHandler(dir, headersFor);

  const memory = (req: IncomingMessage, res: ServerResponse, pathname: string): boolean => {
    const parts = pathname.split('/'); // ['', 'game', run, 'project.json'] or ['', 'game', run, 'scripts', 'a.js']
    if (parts[1] !== 'game') return false;
    const run = runs.get(parts[2] ?? '');
    const send = (type: string, body: string | Uint8Array): void => {
      res.writeHead(200, { 'content-type': type, 'cache-control': 'no-store', ...headersFor(pathname) });
      res.end(req.method === 'HEAD' ? undefined : body);
    };
    const missing = (): true => {
      res.writeHead(404).end('not found');
      return true;
    };
    if (!run) return missing();
    if (parts.length === 4 && parts[3] === 'project.json') {
      send('application/json', run.project);
      return true;
    }
    const picture = parts[3] === 'assets' ? run.pictures?.find((p) => p.source === parts.slice(3).join('/')) : undefined;
    if (picture) {
      send(artType(picture.source), picture.bytes);
      return true;
    }
    const m = parts.length === 5 && parts[3] === 'scripts' ? SCRIPT_FILE.exec(parts[4] ?? '') : null;
    const script = m ? run.scripts.find((s) => s.id === m[1]) : undefined;
    if (!m || !script) return missing();
    if (m[2]) send('application/json', script.map);
    else send('text/javascript; charset=utf-8', script.code);
    return true;
  };

  const server: Server = createServer((req, res) => {
    requests.push(`${req.method} ${req.url}`);
    if (requests.length > MAX_LOGGED) requests.splice(0, requests.length - MAX_LOGGED);
    if (req.headers.host !== state.host) {
      res.writeHead(421, { 'content-type': 'text/plain' }).end('this server answers only to its own address');
      return;
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { allow: 'GET, HEAD' }).end();
      return;
    }
    const pathname = cleanPath(req.url ?? '/');
    if (pathname === undefined) {
      res.writeHead(400).end('bad request');
      return;
    }
    if (pathname.toLowerCase().startsWith('/game/')) {
      // Only the registered runs are served from here, never a file from the disk.
      if (!memory(req, res, pathname)) res.writeHead(404).end('not found');
      return;
    }
    files(req, res);
  });
  await new Promise<void>((ok, fail) => {
    server.once('error', fail);
    server.listen(port, '127.0.0.1', ok);
  });
  const actual = (server.address() as AddressInfo).port;
  state.origin = `http://127.0.0.1:${actual}`;
  state.host = `127.0.0.1:${actual}`;

  return {
    origin: state.origin,
    port: actual,
    requests,
    add(f, wanted) {
      if (runs.size >= MAX_RUNS) throw new Error(`at most ${MAX_RUNS} runs at a time`);
      const id = wanted ?? `run-${randomBytes(8).toString('hex')}`;
      if (!RUN_ID.test(id)) throw new Error(`"${id}" is not a run id`);
      if (runs.has(id)) throw new Error(`run "${id}" is already registered`);
      runs.set(id, f);
      return id;
    },
    remove(id) {
      runs.delete(id);
    },
    close: () =>
      new Promise<void>((ok) => {
        server.closeAllConnections();
        server.close(() => ok());
      }),
  };
}
