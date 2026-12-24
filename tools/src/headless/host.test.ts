/** What an agent on a host must not be able to do to a person's work. Each test began as an attack of the audit of 2026-12-24 that worked. */
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { CommandError, type JsonObject, makeSession, type Pending } from '@retro32/commands';
import { createHost } from './host.ts';

function folderHost(t: { after(fn: () => void | Promise<void>): void }) {
  const folder = mkdtempSync(join(tmpdir(), 'r32-host-the-story-of-the-long-road-north-chapter-'));
  const shown: Pending[] = [];
  const host = createHost({ folder, validateResults: true, rate: { perSecond: 1e6, burst: 1e6 }, onConfirmation: (p) => shown.push({ ...p }) });
  t.after(async () => {
    await host.close();
    rmSync(folder, { recursive: true, force: true });
  });
  return { host, shown };
}

test('a request to save names the lost content, however long the names of the deleted files are', async (t) => {
  const { host, shown } = folderHost(t);
  const agent = makeSession('relay:s-1', ['read', 'edit']);
  const call = (method: string, params: JsonObject = {}) => host.dispatcher.execute(method, params, agent);
  await call('project.create', { id: 'my-game', name: 'My game', kind: '2d' });
  const ids: number[] = [];
  for (let i = 0; i < 40; i++) ids.push((await call('entity.create', { scene: 'main', name: `Work ${i}` })).id as number);
  const paths = [...Array(5)].map((_, i) => `scripts/${'a'.repeat(114)}-${i}.ts`);
  for (const path of paths) await call('script.write', { path, source: "import { Behavior } from 'retro32';\nexport default class extends Behavior {}\n" });
  await call('project.save');
  for (const path of paths) await call('script.delete', { path });
  for (const id of ids) await call('entity.delete', { scene: 'main', id });
  await assert.rejects(call('project.save'), (e: unknown) => e instanceof CommandError && e.code === 'CONFIRMATION_REQUIRED');
  assert.equal(shown.length, 1);
  const text = shown[0]?.summary as string;
  assert.match(text, /^2 things to approve: replace what .* holds with a project that loses content: removes 40 entities/);
  assert.match(text, /delete 5 files from/);
  assert.match(text, /\[\d+ more characters\]$/);
});
