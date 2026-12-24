/** The games that were recorded with projects of version 1 play in the converted projects as they did then, step for step. */
import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';
import { editor } from './command-rig.ts';
import { main } from './headless/cli.ts';
import { createHost } from './headless/host.ts';
import { folderOf, oldProjects } from './old-projects.ts';

const projects = [...(await oldProjects())].filter(([, files]) => [...files.keys()].some((p) => p.startsWith('replays/')));

for (const [name, files] of projects)
  test(`${name}: every recorded game and test, after the project was stored in the new form`, async () => {
    const dir = folderOf(files);
    try {
      const host = createHost({ folder: dir });
      await host.dispatcher.execute('project.open', {}, editor);
      await host.dispatcher.execute('project.save', {}, editor);
      await host.close();
      let said = '';
      const say = (text: string): void => {
        said += text;
      };
      const code = await main(['test', dir, '--runner', 'trusted', '--allow-trusted'], {
        stdin: new PassThrough(),
        stdout: say,
        stderr: say,
        cwd: dir,
        stdinIsTerminal: false,
        terminal: () => undefined,
      });
      assert.equal(code, 0, said);
      const recorded = [...files.keys()].filter((p) => p.startsWith('replays/'));
      assert.equal(said.match(/state hashes match/g)?.length, recorded.length, said);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

test('there are recorded games of twelve old projects', () => assert.equal(projects.length, 12));
