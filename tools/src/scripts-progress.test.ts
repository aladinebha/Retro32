/** Chapters, quests and endings as scripts see them. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ScriptFailure } from '@retro32/scripting';
import { IDLE, scripted, startMini } from './script-test-kit.ts';

const scenes = (script: string) => [{ id: 'yard', name: 'Yard', entities: [scripted(1, 'Hero', script, { Transform2D: {} })] }];
const more = {
  variables: [
    { id: 'key', type: 'bool' },
    { id: 'coins', type: 'int', start: 0 },
  ],
  progress: [
    { id: 'gate', kind: 'chapter' },
    { id: 'find-key', in: 'gate', kind: 'quest', done: { var: 'key', equals: true }, gives: [{ type: 'add', var: 'coins', value: 5 }] },
    { id: 'bridge', kind: 'chapter', needs: { node: 'gate', is: 'done' } },
  ],
};

test('a script changes a variable, and sees in the next step what follows', async () => {
  const hero = `
import { Behavior, log, progress, time, vars } from 'retro32';
export default class Hero extends Behavior {
  onStart() { log.info(progress.state('gate'), progress.state('bridge')); }
  onUpdate() {
    if (time.tick === 1) vars.set('key', true);
    log.info(time.tick, progress.isDone('find-key'), progress.state('gate'), progress.state('bridge'), vars.get('coins'));
  }
}`;
  const game = await startMini({ hero }, { ...more, scenes: scenes('hero') });
  const log = game.sim.takeLogs().logs.map((l) => l.text);
  for (let i = 0; i < 4; i++) log.push(...game.sim.frame([IDLE], undefined).logs.map((l) => l.text));
  assert.deepEqual(log, ['open locked', '0 false open locked 0', '1 false open locked 0', '2 true open locked 5', '3 true done open 5']);
  game.cleanup();
});

test('an id that the project does not have is an error that names it', async () => {
  const hero = `
import { Behavior, progress } from 'retro32';
export default class Hero extends Behavior {
  onStart() { progress.state('find-kee'); }
}`;
  await assert.rejects(startMini({ hero }, { ...more, scenes: scenes('hero') }), (e: Error) => {
    assert.ok(e instanceof ScriptFailure);
    assert.match(e.message, /progress, "find-kee": the project has no such chapter, quest or ending/);
    return true;
  });
});
