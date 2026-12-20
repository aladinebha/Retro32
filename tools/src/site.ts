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
 * With `canary`, a third origin counts every request it receives. Tests aim
 * hostile scripts at it and expect it to stay at zero.
 */
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { staticHandler } from './serve.ts';

export interface SiteOptions {
  shellDir: string;
  runtimeDir: string;
  /** 0 picks a free port. */
  shellPort?: number;
  runtimePort?: number;
  canary?: boolean;
}

export interface Site {
  shellOrigin: string;
  runtimeOrigin: string;
  canaryOrigin: string | undefined;
  /** "METHOD url" of every request the runtime origin received (all of them, so the tests can see what a game reached). */
  runtimeRequests: string[];
  /** Same for the canary origin. */
  canaryHits: string[];
  close(): Promise<void>;
}

/** Features the pages and the Worker never need; denied in every response. */
const DENIED_FEATURES = [
  'accelerometer',
  'autoplay',
  'camera',
  'clipboard-read',
  'clipboard-write',
  'display-capture',
  'geolocation',
  'gyroscope',
  'hid',
  'magnetometer',
  'microphone',
  'midi',
  'payment',
  'publickey-credentials-get',
  'screen-wake-lock',
  'serial',
  'usb',
  'xr-spatial-tracking',
];

export function permissionsPolicy(gamepad: string): string {
  return [...DENIED_FEATURES.map((f) => `${f}=()`), `gamepad=(${gamepad})`].join(', ');
}

/** The policy of the runtime page (and its files). `shellOrigin` is the only page allowed to frame it. */
export function runtimePageCsp(shellOrigin: string): string {
  return [
    "default-src 'none'",
    "script-src 'self'",
    "connect-src 'self'",
    "worker-src 'self'",
    "img-src 'self' data: blob:",
    "style-src 'self'",
    `frame-ancestors ${shellOrigin}`,
    "base-uri 'none'",
    "form-action 'none'",
    "object-src 'none'",
  ].join('; ');
}

/** The policy of the script Worker: scripts may only be imported from `/game/`, and nothing may leave. */
export function workerCsp(runtimeOrigin: string): string {
  return [
    "default-src 'none'",
    "connect-src 'none'",
    `script-src ${runtimeOrigin}/game/ 'wasm-unsafe-eval'`,
    "worker-src 'none'",
    "img-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
    "object-src 'none'",
  ].join('; ');
}

/** The policy of the shell page. */
export function shellCsp(runtimeOrigin: string): string {
  return [
    "default-src 'self'",
    "script-src 'self' 'wasm-unsafe-eval'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "connect-src 'self'",
    `frame-src ${runtimeOrigin}`,
    "frame-ancestors 'none'",
    "base-uri 'none'",
    "form-action 'none'",
    "object-src 'none'",
  ].join('; ');
}

const listen = (server: Server, port: number): Promise<number> =>
  new Promise((ok, fail) => {
    server.once('error', fail);
    server.listen(port, '127.0.0.1', () => ok((server.address() as AddressInfo).port));
  });

export async function serveSite(opts: SiteOptions): Promise<Site> {
  const origins = { shell: '', runtime: '', canary: '' };
  const runtimeRequests: string[] = [];
  const canaryHits: string[] = [];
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
  const runtime = config(
    () => ({ shellOrigin: origins.shell }),
    staticHandler(
      opts.runtimeDir,
      (pathname) => ({
        ...common,
        'permissions-policy': permissionsPolicy('self'),
        'cross-origin-resource-policy': 'same-origin',
        'content-security-policy': pathname === '/worker.js' || pathname.startsWith('/game/') ? workerCsp(origins.runtime) : runtimePageCsp(origins.shell),
      }),
      (line) => runtimeRequests.push(line),
    ),
  );
  const servers: Server[] = [shell, runtime];
  let canary: Server | undefined;
  if (opts.canary) {
    canary = createServer((req, res) => {
      canaryHits.push(`${req.method} ${req.url}`);
      res.writeHead(200, { 'access-control-allow-origin': '*', 'content-type': 'text/javascript' });
      res.end('export default class {}');
    });
    servers.push(canary);
  }
  const shellPort = await listen(shell, opts.shellPort ?? 0);
  const runtimePort = await listen(runtime, opts.runtimePort ?? 0);
  origins.shell = `http://127.0.0.1:${shellPort}`;
  origins.runtime = `http://localhost:${runtimePort}`;
  if (canary) origins.canary = `http://127.0.0.1:${await listen(canary, 0)}`;
  return {
    shellOrigin: origins.shell,
    runtimeOrigin: origins.runtime,
    canaryOrigin: canary ? origins.canary : undefined,
    runtimeRequests,
    canaryHits,
    async close() {
      await Promise.all(
        servers.map(
          (s) =>
            new Promise<void>((ok) => {
              s.closeAllConnections();
              s.close(() => ok());
            }),
        ),
      );
    },
  };
}
