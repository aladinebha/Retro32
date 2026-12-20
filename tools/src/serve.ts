// Static file server for the demo and the test runners (development only).
//
// `pnpm serve` starts the two web origins the games page needs (see site.ts):
// the shell at http://127.0.0.1:8032/play.html and the runtime at http://localhost:8033/.
import { createReadStream, statSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.map': 'application/json',
  '.wasm': 'application/wasm',
  '.json': 'application/json',
  '.png': 'image/png',
};

/** Extra response headers for one URL path. */
export type HeaderPolicy = (pathname: string) => Record<string, string>;

/** A request handler that serves files below `dir`, and nothing outside it. */
export function staticHandler(
  dir: string,
  policy: HeaderPolicy = () => ({}),
  onRequest?: (line: string) => void,
): (req: IncomingMessage, res: ServerResponse) => void {
  const base = resolve(dir);
  return (req, res) => {
    onRequest?.(`${req.method} ${req.url}`);
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { allow: 'GET, HEAD' }).end();
      return;
    }
    let path: string;
    let pathname: string;
    try {
      const url = new URL(req.url ?? '/', 'http://localhost');
      pathname = decodeURIComponent(url.pathname);
      if (pathname.includes('\0')) throw new Error('NUL in path');
      path = normalize(join(base, pathname));
    } catch {
      res.writeHead(400).end('bad request');
      return;
    }
    // Compare whole path segments, so a sibling such as `dist-other/` is outside `dist/`.
    if (path !== base && !path.startsWith(base + sep)) {
      res.writeHead(403).end();
      return;
    }
    try {
      if (statSync(path).isDirectory()) path = join(path, 'index.html');
      statSync(path);
    } catch {
      res.writeHead(404).end('not found');
      return;
    }
    res.writeHead(200, {
      'content-type': TYPES[extname(path)] ?? 'application/octet-stream',
      'cache-control': 'no-store',
      ...policy(pathname),
    });
    if (req.method === 'HEAD') res.end();
    else createReadStream(path).pipe(res);
  };
}

export function serve(dir: string, port: number, host = '127.0.0.1', policy?: HeaderPolicy): Promise<Server> {
  const server = createServer(staticHandler(dir, policy));
  return new Promise((ok) => server.listen(port, host, () => ok(server)));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { serveSite } = await import('./site.ts');
  const root = fileURLToPath(new URL('../../', import.meta.url));
  const site = await serveSite({
    shellDir: `${root}demo/dist`,
    runtimeDir: `${root}dist/runtime`,
    shellPort: Number(process.env.PORT ?? 8032),
    runtimePort: Number(process.env.RUNTIME_PORT ?? 8033),
  });
  console.log(`shell:   ${site.shellOrigin}/play.html   (renderer demo: ${site.shellOrigin}/)`);
  console.log(`runtime: ${site.runtimeOrigin}/   (the game runs here, in a sandboxed iframe of the shell)`);
}
