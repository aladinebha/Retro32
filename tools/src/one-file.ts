/**
 * The form in which the examples of this repository are kept: the whole project in one `project.json`, so that a change of an example can be read
 * and the Rust tests can load it as it is, and every picture under its own name. The editor and the commands read this form like any other, and
 * write the one with a file for each scene.
 */
import { readFileSync } from 'node:fs';
import { type Files, FolderStore, fileBytes, formatProject, type RObject, type Schema } from '@retro32/commands';
import { DiskFolder } from './headless/disk-folder.ts';
import { root } from './runtime-build.ts';

export function oneFileForm(project: RObject, files: Files): Map<string, Uint8Array> {
  const schema = JSON.parse(readFileSync(`${root}protocol/project-schema/project.schema.json`, 'utf8')) as Schema;
  const sorted = [...files].sort(([a], [b]) => (a < b ? -1 : 1));
  return new Map([
    ['project.json', new TextEncoder().encode(formatProject(project, schema))],
    ...sorted.map(([path, content]) => [path, fileBytes(content)] as const),
  ]);
}

/** The project in a folder, whatever form it has there. */
export async function readAsOneFile(folder: string): Promise<Map<string, Uint8Array>> {
  const found = await new FolderStore(new DiskFolder(folder)).read();
  return found ? oneFileForm(found.project as RObject, found.files) : new Map();
}
