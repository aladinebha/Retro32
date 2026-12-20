import assert from 'node:assert/strict';
import test from 'node:test';
import { MemoryStorage } from './backend.ts';
import { runStorageContract } from './contract.ts';

test('memory storage keeps the storage contract (the same cases run against OPFS and IndexedDB in Chrome by pnpm editor:check)', async () => {
  const storage = new MemoryStorage();
  const results = await runStorageContract(async () => storage);
  assert.ok(results.length >= 8);
  assert.deepEqual(
    results.filter((r) => !r.ok),
    [],
  );
});
