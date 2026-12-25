/** What the scene view hands the engine is a part of a project. It has to be one that the engine takes, whatever the rest of the project names. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import type { RObject } from '@retro32/commands';
import { GameCore } from '@retro32/runtime';
import { EXAMPLE_INFO } from './examples.ts';
import { projectForView } from './view-project.ts';

const root = new URL('../../', import.meta.url).pathname;

test('every scene of every game can be shown alone', async () => {
  const core = await GameCore.fromBytes(readFileSync(`${root}dist/wasm/retro32_ffi.wasm`));
  let begins = 0;
  for (const { id } of EXAMPLE_INFO) {
    const project = JSON.parse(readFileSync(`${root}examples/${id}/project.json`, 'utf8')) as RObject & {
      scenes: { id: string }[];
      progress?: { start?: object }[];
    };
    begins += project.progress?.filter((n) => n.start).length ?? 0;
    for (const scene of project.scenes)
      assert.doesNotThrow(() => core.load(JSON.stringify(projectForView(project, undefined, scene.id))), `${id}, ${scene.id}`);
  }
  assert.ok(begins >= 2, 'a chapter begins in a scene that is left out');
});
