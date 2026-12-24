/** For tests of the commands: a host with the real project rules over a throwaway folder, and short ways to make calls that work and calls that fail. */
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CommandError, type FileContent, FolderStore, type JsonObject, makeSession, type Session } from '@retro32/commands';
import { DiskFolder } from './headless/disk-folder.ts';
import { createHost, type Host } from './headless/host.ts';

export const editor = makeSession('editor', ['edit']);
export const reader = makeSession('reader', ['read']);
/** May also run games, in this process. */
export const player = makeSession('player', ['read', 'edit', 'run'], { allowTrusted: true });

/** The project that a folder holds, put together from its files. */
export async function savedIn(dir: string): Promise<{ project: JsonObject; files: Map<string, FileContent> }> {
  const found = await new FolderStore(new DiskFolder(dir)).read();
  assert.ok(found, `there is no project in ${dir}`);
  return { project: found.project, files: new Map(found.files) };
}

/** Every file in a folder with its bytes, whatever it is. */
export function everyFile(dir: string): Map<string, string> {
  const paths = readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => join(e.parentPath, e.name));
  return new Map(paths.sort().map((path) => [path.slice(dir.length + 1).replaceAll('\\', '/'), readFileSync(path, 'latin1')]));
}

export interface Rig extends Host {
  dir: string;
  prompts: string[];
  call(method: string, params?: unknown, session?: Session): Promise<JsonObject>;
  fail(method: string, params?: unknown, session?: Session): Promise<CommandError>;
  /** Approves the open request for a call and repeats it with the confirmation id. */
  approve(method: string, params: JsonObject): Promise<JsonObject>;
}

export function rig(t: { after(fn: () => void | Promise<void>): void }, folder = true): Rig {
  const dir = mkdtempSync(join(tmpdir(), 'r32-cmd-'));
  const prompts: string[] = [];
  const host = createHost({
    ...(folder ? { folder: dir } : {}),
    validateResults: true,
    allowTrusted: true,
    onConfirmation: (p) => prompts.push(p.summary),
    rate: { perSecond: 100000, burst: 100000 },
  });
  t.after(async () => {
    await host.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const call = (method: string, params: unknown = {}, session = editor) => host.dispatcher.execute(method, params, session);
  const fail = async (method: string, params: unknown = {}, session = editor): Promise<CommandError> => {
    try {
      await call(method, params, session);
    } catch (e) {
      assert.ok(e instanceof CommandError, `a CommandError was expected, got ${String(e)}`);
      return e;
    }
    assert.fail(`${method} should have failed`);
  };
  const approve = async (method: string, params: JsonObject): Promise<JsonObject> => {
    const e = await fail(method, params);
    assert.equal(e.code, 'CONFIRMATION_REQUIRED', e.message);
    const id = (e.data as { confirmation: { id: string } }).confirmation.id;
    assert.equal(host.confirmations.decide(id, true), true);
    return call(method, { ...params, confirmation: id });
  };
  return { ...host, dir, prompts, call, fail, approve };
}
