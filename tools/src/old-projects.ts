/** The projects of older versions in `tests/fixtures/old-projects`, and every project of this repository, as files by name. */
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { readZip } from '../../editor/src/zip.ts';
import { root } from './runtime-build.ts';

export type ProjectFiles = Map<string, Uint8Array>;

/** Every project of version 1 there is, by its name and the commit it is from. */
export async function oldProjects(): Promise<Map<string, ProjectFiles>> {
  const out = new Map<string, ProjectFiles>();
  for (const { path, bytes } of await readZip(new Uint8Array(readFileSync(`${root}tests/fixtures/old-projects/version-1.zip`)))) {
    const slash = path.indexOf('/');
    const files = out.get(path.slice(0, slash)) ?? new Map();
    out.set(path.slice(0, slash), files.set(path.slice(slash + 1), bytes));
  }
  return out;
}

/** The examples and the games that only the tests play, as they are in this repository. */
export function ownProjects(): Map<string, ProjectFiles> {
  const out = new Map<string, ProjectFiles>();
  for (const dir of ['examples', 'tests/games'])
    for (const id of readdirSync(root + dir)) {
      const files: ProjectFiles = new Map();
      for (const e of readdirSync(join(root, dir, id), { recursive: true, withFileTypes: true }))
        if (e.isFile()) {
          const path = join(e.parentPath, e.name);
          files.set(path.slice(join(root, dir, id).length + 1).replaceAll('\\', '/'), new Uint8Array(readFileSync(path)));
        }
      out.set(id, files);
    }
  return out;
}

/** Puts files into a folder of their own and says where it is. */
export function folderOf(files: ReadonlyMap<string, Uint8Array>): string {
  const dir = mkdtempSync(join(tmpdir(), 'r32-project-'));
  for (const [path, bytes] of files) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), bytes);
  }
  return dir;
}
