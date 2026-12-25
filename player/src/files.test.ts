import assert from 'node:assert/strict';
import { createServer, type RequestListener } from 'node:http';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import { FilesBeside, FileTrouble } from './files.ts';

async function withServer(answer: RequestListener, run: (base: string) => Promise<void>): Promise<void> {
  const server = createServer(answer).listen(0, '127.0.0.1');
  await new Promise((ok) => server.once('listening', ok));
  try {
    await run(`http://127.0.0.1:${(server.address() as AddressInfo).port}/some/where/index.html`);
  } finally {
    server.closeAllConnections();
    server.close();
  }
}
const now = async (): Promise<void> => {};

test('a file is read from beside the page, with the version behind it', async () => {
  const asked: (string | undefined)[] = [];
  await withServer(
    (q, s) => {
      asked.push(q.url);
      s.end('hello');
    },
    async (base) => {
      let came = 0;
      const bytes = await new FilesBeside(base, 'v7', now).read('assets/a.png', (n) => {
        came += n;
      });
      assert.equal(new TextDecoder().decode(bytes), 'hello');
      assert.equal(came, 5);
      assert.deepEqual(asked, ['/some/where/assets/a.png?v=v7']);
    },
  );
});

test('a connection that breaks off is tried again, and nothing is counted twice', async () => {
  let times = 0;
  await withServer(
    (_q, s) => {
      if (++times === 1) s.socket?.destroy();
      else if (times === 2) s.writeHead(503).end();
      else if (times === 3) {
        s.writeHead(200, { 'content-length': '10' });
        s.write('hello', () => s.socket?.destroy());
      } else s.end('hello');
    },
    async (base) => {
      let came = 0;
      const bytes = await new FilesBeside(base, 'v', now).read('a', (n) => {
        came += n;
      });
      assert.deepEqual([bytes.length, came, times], [5, 5, 4]);
    },
  );
});

test('a file that is not there is not asked for again; a server that is down is given up after a while', async () => {
  let times = 0;
  let code = 404;
  await withServer(
    (_q, s) => {
      times++;
      s.writeHead(code).end();
    },
    async (base) => {
      const files = new FilesBeside(base, 'v', now);
      await assert.rejects(files.read('a'), (e: FileTrouble) => e instanceof FileTrouble && e.trouble === 'missing' && e.path === 'a');
      assert.equal(times, 1);
      code = 500;
      await assert.rejects(files.read('a'), (e: FileTrouble) => e.trouble === 'connection');
      assert.equal(times, 5);
    },
  );
});
