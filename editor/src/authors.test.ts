/**
 * The person at the screen and an agent work on the same project. The first test is an attack of the audit of 2026-12-24 that worked: an agent
 * with the right to edit took back twenty changes of the person, ended their redo, and the result was saved without a question.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CommandError, type JsonObject, makeSession } from '@retro32/commands';
import { memoryLibrary, newHost, openHost } from './test-kit.ts';

const quiet = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
const agent = makeSession('relay:s-1', ['read', 'edit'], { label: 'Helper' });

interface Placed {
  name: string;
  components: { Transform2D: { position: number[] } };
}

async function shared(autosaveMs = 0) {
  const library = memoryLibrary();
  const { host, entry } = await newHost(library, { autosaveMs });
  await host.call('project.create', { id: 'shared', name: 'Shared', kind: '2d' });
  const made = await host.call('entity.create', { scene: 'main', name: 'Player', components: { Transform2D: { position: [10, 20] } } });
  const as = (method: string, params: JsonObject = {}) => host.dispatcher.execute(method, params, agent);
  const refused = async (method: string, params: JsonObject = {}): Promise<CommandError> => {
    try {
      await as(method, params);
    } catch (e) {
      if (e instanceof CommandError) return e;
    }
    throw new Error(`${method} was not refused`);
  };
  const place = (h: typeof host, name: string): number[] | undefined =>
    (h.project.scenes as unknown as { entities: Placed[] }[])[0]?.entities.find((e) => e.name === name)?.components.Transform2D.position;
  const move = (x: number) => host.call('component.set', { scene: 'main', entity: made.id as number, name: 'Transform2D', value: { position: [x, 20] } });
  return { library, host, entry, as, refused, place, move };
}

test("an agent cannot take back the person's work, nor end their redo", async () => {
  const { library, host, entry, as, refused, place, move } = await shared(20);
  await host.save();
  for (let i = 1; i <= 20; i++) await move(10 + i);
  await quiet(150);
  await host.call('history.undo', {});
  await host.call('history.undo', {});
  assert.deepEqual(place(host, 'Player'), [28, 20]);
  assert.equal(host.state.get().redoLabel !== undefined, true);

  const e = await refused('history.undo', { steps: 20 });
  assert.equal(e.code, 'INVALID_STATE');
  assert.match(e.message, /nothing of yours to undo \(the last change, .* was made by editor\)/);
  assert.equal((await refused('history.redo')).code, 'INVALID_STATE', 'what the person undid is not for the agent to repeat');
  await as('project.update', { name: 'Renamed by the agent' });
  assert.deepEqual(place(host, 'Player'), [28, 20], 'the work of the person is untouched');
  assert.equal((await as('history.list')).undoDepth, 1, "one change is the agent's own");

  // The person can still repeat both, on top of what the agent did.
  await host.call('history.redo', { steps: 2 });
  assert.deepEqual(place(host, 'Player'), [30, 20]);
  assert.equal(host.project.name, 'Renamed by the agent');

  // The agent takes back its own change, which is not the last one any more.
  assert.deepEqual((await as('history.undo', { steps: 50 })).undone, ['change project settings']);
  assert.equal(host.project.name, 'Shared');
  assert.deepEqual(place(host, 'Player'), [30, 20]);

  await host.save();
  const again = openHost(library, entry);
  await again.call('project.open');
  assert.deepEqual(place(again, 'Player'), [30, 20], 'and that is what is stored');
  again.dispose();
  host.dispose();
});

test('an agent cannot take back a change when the person has worked on the same place since', async () => {
  const { host, as, refused, place } = await shared();
  const id = (await as('entity.create', { scene: 'main', name: 'Lamp', components: { Transform2D: { position: [1, 1] } } })).id as number;
  await host.call('component.set', { scene: 'main', entity: id, name: 'Transform2D', value: { position: [5, 5] } });
  const e = await refused('history.undo');
  assert.equal(e.code, 'INVALID_STATE');
  assert.match(e.message, /"create entity .*" cannot be undone: editor worked on the same place afterwards/);
  assert.deepEqual(place(host, 'Lamp'), [5, 5]);
  host.dispose();
});

test('the person can take back everything in the order it was done, and is told whose it was', async () => {
  const { host, as, move } = await shared();
  await move(11);
  await as('project.update', { name: 'Other' });
  await host.call('project.outline'); // the interface looks again after every call of its own
  assert.match(host.state.get().undoLabel ?? '', /\(made by Helper\)$/);
  assert.equal((await host.call('history.list')).undoDepth, 3);
  await host.call('history.undo');
  assert.equal(host.project.name, 'Shared');
  assert.doesNotMatch(host.state.get().undoLabel ?? '', /made by/);
  await host.call('history.redo');
  assert.equal(host.project.name, 'Other');
  const entries = (await host.call('history.list')).entries as { by: string; summary: string }[];
  assert.deepEqual(
    entries.slice(-4).map((x) => x.by),
    ['you', 'Helper (relay:s-1)', 'you', 'you'],
  );
  host.dispose();
});

test('an agent that opens the project again would end the undo of the person, so it has to ask', async () => {
  const { host, refused, move } = await shared();
  await move(11);
  await host.save();
  for (const [method, params] of [
    ['project.open', {}],
    ['project.create', { id: 'mine', name: 'Mine', kind: '2d' }],
  ] as const) {
    const e = await refused(method, params);
    assert.equal(e.code, 'CONFIRMATION_REQUIRED');
    assert.match(e.message, /2 changes made by others can no longer be undone/);
  }
  assert.equal(host.doc.undoDepth, 2);
  host.dispose();
});
