/** Chapters, quests and endings through the commands: added, moved, renamed, removed, what is missing, and a game that begins at one of them. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { beginningAt, type JsonObject } from '@retro32/commands';
import type { ProgressNode } from '@retro32/protocol/progress';
import type { StoryCondition } from '@retro32/protocol/story';
import { player, reader, rig } from './command-rig.ts';
import { IDLE, miniProject, startMini } from './script-test-kit.ts';

const game = async (t: { after(fn: () => void): void }) => {
  const r = rig(t);
  await r.call('project.create', { id: 'gates', name: 'Gates', kind: '2d' });
  await r.call('scene.create', { id: 'garden', name: 'The garden' });
  await r.call('entity.create', { scene: 'garden', name: 'Well', components: { Transform2D: {} } });
  for (const v of [
    { id: 'has_key', type: 'bool' },
    { id: 'coins', type: 'int', start: 0, min: 0 },
    { id: 'trust', type: 'int', start: 0, max: 5 },
  ])
    await r.call('variable.set', v);
  const nodes = () => r.doc.project.progress as unknown as ProgressNode[];
  return { ...r, nodes, ids: () => nodes().map((n) => (n.in === undefined ? n.id : `${n.in}/${n.id}`)) };
};

const chapters = async (r: Awaited<ReturnType<typeof game>>) => {
  await r.call('progress.set', { id: 'gate', kind: 'chapter', label: 'The gate', start: { scene: 'garden', at: 'Well' } });
  await r.call('progress.set', { id: 'bridge', kind: 'chapter', needs: 'gate is done', start: { scene: 'main' } });
  await r.call('progress.set', { id: 'find-key', kind: 'quest', in: 'gate', done: 'has_key' });
  await r.call('progress.set', { id: 'toll', kind: 'quest', in: 'bridge', done: 'coins >= 12', gives: [{ type: 'add', var: 'coins', value: -12 }] });
  await r.call('progress.set', { id: 'good', kind: 'ending', needs: 'bridge is done', done: 'trust >= 3 and not coins > 5' });
};

test('they are added where they belong, and come back in the words of the story', async (t) => {
  const r = await game(t);
  await chapters(r);
  assert.deepEqual(r.ids(), ['gate', 'gate/find-key', 'bridge', 'bridge/toll', 'good']);
  assert.deepEqual(r.nodes()[2]?.needs, { node: 'gate', is: 'done' });
  assert.deepEqual(await r.call('project.validate').then((v) => v.issues), []);
  const list = (await r.call('progress.list', { in: 'bridge' }, reader)) as { nodes: JsonObject[]; setBy: JsonObject };
  assert.deepEqual(list.nodes, [
    { id: 'bridge', kind: 'chapter', needs: 'gate is done', start: { scene: 'main' } },
    { id: 'toll', kind: 'quest', in: 'bridge', done: 'coins >= 12', gives: [{ type: 'add', var: 'coins', value: -12 }] },
  ]);
  assert.deepEqual(list.setBy, { coins: ['the quest "toll"'] });
  // Only what is given changes, and null takes away.
  await r.call('progress.set', { id: 'toll', label: 'The toll', gives: null });
  assert.deepEqual(r.nodes()[3], { id: 'toll', kind: 'quest', in: 'bridge', label: 'The toll', done: { var: 'coins', gte: 12 } });
});

test('one moves with everything that is a part of it', async (t) => {
  const r = await game(t);
  await chapters(r);
  await r.call('progress.set', { id: 'night', kind: 'act' });
  await r.call('progress.set', { id: 'gate', in: 'night' });
  await r.call('progress.set', { id: 'bridge', in: 'night', before: 'gate' });
  assert.deepEqual(r.ids(), ['good', 'night', 'night/bridge', 'bridge/toll', 'night/gate', 'gate/find-key']);
  await r.call('progress.set', { id: 'good', before: null });
  assert.equal(r.ids().at(-1), 'good');
  assert.match((await r.fail('progress.set', { id: 'night', in: 'gate' })).message, /cannot be a part of itself, or of something in it/);
  assert.match((await r.fail('progress.set', { id: 'toll', before: 'gate' })).message, /"gate" is not a part of the same/);
  await r.call('history.undo');
  assert.equal(r.ids()[0], 'good');
});

test('what cannot be is refused with a sentence that helps', async (t) => {
  const r = await game(t);
  await chapters(r);
  for (const [params, message] of [
    [{ id: 'new' }, /there is no "new" yet: say what it is with "kind"/],
    [{ id: 'gate', needs: 'coins >' }, /"needs": what should "coins" be compared with\?/],
    [{ id: 'gate', in: 'brigde' }, /no chapter, quest or ending "brigde": did you mean "bridge"\?/],
    [{ id: 'gate', done: 'coin >= 1' }, /variable "coin" is not declared \(did you mean "coins"\?\)/],
    [{ id: 'gate', done: 'moon is done' }, /progress node "moon" does not exist/],
  ] as const) {
    const e = await r.fail('progress.set', params);
    assert.match(`${e.message} ${JSON.stringify(e.data ?? {})}`, message);
  }
  assert.match(
    (await r.fail('entity.delete', { scene: 'garden', id: 1 })).message,
    /the chapter "The gate" begins at "Well": let it begin somewhere else first/,
  );
  assert.match((await r.fail('variable.delete', { id: 'has_key' })).message, /used by the quest "find-key"/);
  assert.match((await r.fail('progress.delete', { id: 'gate' })).message, /the quest "find-key" is a part of the chapter "The gate"/);
  assert.match((await r.fail('progress.delete', { id: 'gate', parts: true })).message, /asked for by the chapter "bridge"/);
});

test('a name changes everywhere: in conditions, dialogues, scripts, and with the thing where a chapter begins', async (t) => {
  const r = await game(t);
  await chapters(r);
  await r.call('dialogue.write', { id: 'intro', text: '== start\n[if gate is not done]\n  Come back later.\n- [if gate is done] Go on\n' });
  await r.call('script.write', {
    path: 'scripts/door.ts',
    source:
      "import { Behavior, progress } from 'retro32';\nexport default class Door extends Behavior { onUpdate() { if (progress.isDone('gate')) this.entity.destroy(); } }\n",
  });
  assert.equal((await r.call('progress.rename', { id: 'gate', to: 'old-gate' })).updated, 5);
  assert.match(String((await r.call('dialogue.read', { id: 'intro' })).text), /\[if old-gate is not done\][\s\S]*\[if old-gate is done\] Go on/);
  assert.match(String((await r.call('script.read', { path: 'scripts/door.ts' })).source), /progress\.isDone\('old-gate'\)/);
  await r.call('variable.rename', { id: 'coins', to: 'gold' });
  await r.call('entity.update', { scene: 'garden', id: 1, name: 'Old well' });
  assert.deepEqual(r.nodes()[0]?.start, { scene: 'garden', at: 'Old well' });
  assert.deepEqual([r.nodes()[3]?.done, r.nodes()[3]?.gives], [{ var: 'gold', gte: 12 }, [{ type: 'add', var: 'gold', value: -12 }]]);
  const wrong = await r.fail('dialogue.write', { id: 'other', text: '== start\n[if old-gat is done]\n  Hi\n' });
  assert.match(JSON.stringify([wrong.message, wrong.data]), /no chapter, quest or ending \\?"old-gat\\?": did you mean/);
  assert.deepEqual((await r.call('progress.delete', { id: 'good' })).deleted, ['good']);
});

test('the gaps say what nobody can reach, and why', async (t) => {
  const r = await game(t);
  await chapters(r);
  const gaps = async () => ((await r.call('progress.list')).gaps as { message: string }[]).map((g) => g.message);
  assert.deepEqual(await gaps(), [
    'the quest "find-key" can never be done: nothing sets "has_key"',
    'the chapter "bridge" can never begin: the chapter "The gate" can never be done',
    'the ending "good" can never be reached: the chapter "bridge" can never be done',
    'nothing leads to the scene "The garden"',
  ]);
  await r.call('dialogue.write', {
    id: 'intro',
    text: '== start\nTake this.\n[set has_key true]\n[add coins 20]\n[add trust 3]\n[scene garden]\n== later\n# to be written\n',
  });
  assert.deepEqual(await gaps(), ['nothing plays the dialogue "intro"', 'the passage "later" of the dialogue "intro" is still empty']);
  // Two that wait for each other.
  await r.call('progress.set', { id: 'gate', needs: 'bridge is open' });
  assert.deepEqual((await gaps()).slice(0, 2), [
    'the chapter "The gate" can never begin: the chapter "bridge" can never be open',
    'the chapter "bridge" can never begin: the chapter "The gate" can never be done',
  ]);
});

test('a thing whose script is told which variable to set counts as one that sets it, and a tag of the same name does not', async (t) => {
  const r = await game(t);
  await r.call('progress.set', { id: 'find-key', kind: 'quest', done: 'has_key and coins > 0' });
  const script = (path: string, body: string) =>
    r.call('script.write', {
      path,
      asset: `${path.slice(8, -3)}-script`,
      source: `import { Behavior, vars, world } from 'retro32';\nexport default class One extends Behavior<{ gives?: string; needs?: string }> {\n  onStart() {\n    ${body}\n  }\n}\n`,
    });
  await script('scripts/item.ts', "const gives = this.props.gives ?? ''; if (vars.get(this.props.needs ?? '') === true) vars.set(gives, true);");
  await script('scripts/look.ts', "world.withTag('has_key');");
  const setBy = async () => (await r.call('progress.list', {}, reader)).setBy as JsonObject;
  // Nothing better is known yet.
  assert.deepEqual(await setBy(), { has_key: ['scripts/look.ts'], coins: [] });
  await r.call('component.set', {
    scene: 'garden',
    entity: 1,
    name: 'Script',
    value: { script: 'item-script', props: { gives: 'has_key', needs: 'coins' } },
  });
  assert.deepEqual(await setBy(), { has_key: ['entity 1 "Well" of scene "garden"'], coins: [] });
  await r.call('prefab.set', { id: 'coin', name: 'Coin', components: { Transform2D: {}, Script: { script: 'item-script', props: { gives: 'coins' } } } });
  assert.deepEqual((await setBy()).coins, ['prefab "coin"']);
  const { gaps } = (await r.call('progress.list', {}, reader)) as { gaps: { node?: string }[] };
  assert.deepEqual(
    gaps.filter((g) => g.node),
    [],
  );
});

test('a game begins at a chapter as if everything before it were done', async (t) => {
  const r = await game(t);
  await chapters(r);
  const { save, assumed } = await r.call('progress.beginning', { id: 'good' });
  assert.deepEqual((save as { saved: JsonObject }).saved, {
    scene: 'main',
    variables: { coins: 0, trust: 0, has_key: true },
    progress: { gate: 'done', 'find-key': 'done', bridge: 'done', toll: 'done', good: 'open' },
    steps: 0,
  });
  assert.deepEqual(assumed, ['has_key = true']);
  assert.equal((await r.fail('progress.beginning', { id: 'nowhere' })).code, 'NOT_FOUND');
  // And the real game stands there.
  const run = await r.call('runtime.run', { runner: 'trusted', from: 'toll' }, player);
  assert.deepEqual([run.scene, run.warnings], ['main', ['assumed for "toll": has_key = true']]);
  const { passed: ok } = await r.call(
    'runtime.assert',
    {
      conditions: [
        { node: 'toll', is: 'open' },
        { status: 'progress:gate', equals: 'done' },
      ],
    },
    player,
  );
  assert.equal(ok, true);
  assert.equal((await r.fail('runtime.run', { runner: 'trusted', from: 'toll', goOn: true }, player)).code, 'INVALID_PARAMS');
});

/** A small generator of numbers, so that a failure can be repeated. */
function dice(seed: number): (n: number) => number {
  let s = seed >>> 0;
  return (n) => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return Math.floor((s / 2 ** 32) * n);
  };
}

test('whatever the conditions are, the engine finds the chapter open where the game begins at it', async () => {
  const variables = Array.from({ length: 200 }, (_, i) => ({
    id: `v${i}`,
    type: ['int', 'number', 'bool', 'any'][i % 4],
    ...(i % 3 === 0 ? { start: i % 4 === 2 ? true : 2 } : {}),
  }));
  for (let seed = 1; seed <= 60; seed++) {
    const roll = dice(seed);
    let next = 0;
    const compare = (): StoryCondition => {
      const i = next++;
      const v = { var: `v${i}` };
      if (i % 4 === 2)
        return [
          { ...v, equals: true },
          { ...v, equals: false },
          { ...v, notEquals: true },
        ][roll(3)] as StoryCondition;
      const how = ['equals', 'notEquals', 'gt', 'gte', 'lt', 'lte'][roll(6)] as string;
      return { ...v, [how]: roll(9) - 4 + (i % 4 === 0 ? 0 : 0.5) };
    };
    const nodes: ProgressNode[] = [];
    // Only what is certain to be possible: every variable in one comparison, and nodes that can be done.
    const condition = (nested: number): StoryCondition => {
      const other = nodes[roll(nodes.length + 1)];
      const kind = roll(nested > 1 ? 3 : 6);
      if (kind === 0 && other) return { node: other.id, is: 'done' };
      if (kind < 3) return compare();
      if (kind === 3) return { not: compare() };
      return { [kind === 4 ? 'all' : 'any']: [condition(nested + 1), condition(nested + 1)] };
    };
    for (let i = 0; i < 12; i++) {
      const parent = roll(2) === 0 ? nodes[roll(nodes.length)] : undefined;
      const needs = roll(3) > 0 ? condition(0) : undefined;
      nodes.push({ id: `n${i}`, kind: 'quest', ...(parent ? { in: parent.id } : {}), ...(needs ? { needs } : {}), done: condition(0) });
    }
    const last = nodes.at(-1) as ProgressNode;
    last.start = { scene: 'main' };
    const project = { variables, progress: nodes as unknown as Record<string, unknown>[] };
    const { record } = beginningAt(JSON.parse(miniProject(project)), last.id);
    // The states are left out, so that the engine has to find them by itself from the values of the variables.
    delete (record.saved as JsonObject).progress;
    const hero =
      "import { Behavior, log, progress } from 'retro32';\nexport default class A extends Behavior { onStart() { log.info(progress.state('n11')); } onUpdate() { log.info(progress.state('n11')); } }";
    const g = await startMini(
      { hero },
      { ...project, entities: [{ id: 1, name: 'Hero', components: { Transform2D: {}, Script: { script: 'hero' } } }] },
      undefined,
      undefined,
      { record: JSON.stringify(record), begin: 'saved' },
    );
    let state = '';
    for (let k = 0; k < 15; k++) state = g.sim.frame([IDLE], undefined).logs.at(-1)?.text ?? '';
    // Its own condition can hold at once: then it is done already, and it was open.
    assert.match(state, /^(open|done)$/, `seed ${seed}: ${JSON.stringify(nodes)}`);
    g.cleanup();
  }
});
