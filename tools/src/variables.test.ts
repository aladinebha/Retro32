/** Game variables through the commands: declared, used by stories, texts and scripts, renamed and deleted, and a thousand of them in a game. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { JsonObject } from '@retro32/commands';
import type { StoryDialogue } from '@retro32/protocol/story';
import { player, type Rig, reader, rig } from './command-rig.ts';
import { compileOrThrow, startScriptedGame } from './script-runner.ts';
import { IDLE } from './script-test-kit.ts';

async function game(t: { after(fn: () => void): void }): Promise<Rig> {
  const r = rig(t);
  await r.call('project.create', { id: 'shop', name: 'Shop', kind: '2d' });
  return r;
}
const variables = (r: Rig): unknown => r.doc.project.variables;
type Problem = { line: number; message: string; variable?: unknown };

const SCRIPT = `import { Behavior, vars } from 'retro32';
export default class Till extends Behavior {
  onUpdate() {
    if (vars.get('coins') === undefined) vars.set("coins", 3);
    // coins are gold
    const label = 'coins';
    vars.set(\`door_\${label}\`, true);
  }
}
`;

/** A project with a dialogue, a text and a script that all use the variable "coins". */
async function shop(t: { after(fn: () => void): void }): Promise<Rig> {
  const r = await game(t);
  await r.call('variable.set', { id: 'coins', type: 'int', min: 0, label: 'Coins', group: 'Shop' });
  await r.call('variable.set', { begins: 'door_', type: 'bool' });
  await r.call('asset.add', { id: 'letters', kind: 'atlas', source: 'builtin:letters' });
  await r.call('dialogue.write', { id: 'talk', text: 'Mia: You have {coins} coins.\n- [if coins >= 3] Buy a {coins:3}\n  [add coins -3]\n- Go' });
  await r.call('entity.create', { scene: 'main', name: 'Hud', components: { Transform2D: {}, Text2D: { atlas: 'letters', text: '{coins:3} {{coins}}' } } });
  await r.call('script.write', { path: 'scripts/till.ts', asset: 'till', source: SCRIPT });
  return r;
}

test('a variable is declared, changed and listed with the places that use it', async (t) => {
  const r = await shop(t);
  const { variables: all, total } = await r.call('variable.list', {}, reader);
  assert.equal(total, 2);
  const [coins, doors] = all as JsonObject[];
  assert.deepEqual(coins, {
    id: 'coins',
    type: 'int',
    min: 0,
    group: 'Shop',
    label: 'Coins',
    uses: 8,
    places: ['"start" of dialogue "talk"', '"Hud" in the scene "main"', 'scripts/till.ts'],
  });
  assert.deepEqual(doors, { begins: 'door_', type: 'bool', uses: 0, places: [] });
  assert.equal((await r.call('variable.list', { find: 'SHOP' })).total, 1);

  assert.deepEqual(await r.call('variable.set', { id: 'coins', start: 5, min: null, group: null }).then((x) => [x.created, x.type]), [false, 'int']);
  assert.deepEqual((variables(r) as JsonObject[])[0], { id: 'coins', type: 'int', start: 5, label: 'Coins' });
  const { revision } = r.doc;
  await r.call('variable.set', { id: 'coins', start: 5 });
  await r.call('variable.set', { id: 'coins', keep: 'saved' });
  assert.equal(r.doc.revision, revision, 'the same again is no change, and neither is what holds without being said');
  await r.call('variable.set', { id: 'coins', keep: 'always' });
  await r.call('variable.set', { begins: 'door_', keep: 'never' });
  assert.deepEqual(
    ((await r.call('variable.list', {}, reader)).variables as JsonObject[]).map((v) => v.keep),
    ['always', 'never'],
  );
  await r.call('variable.set', { id: 'coins', keep: null });
  assert.deepEqual((variables(r) as JsonObject[])[0], { id: 'coins', type: 'int', start: 5, label: 'Coins' });
  // The type comes from the start and from what is done with it, when nobody says one.
  for (const [params, type] of [
    [{ id: 'a', start: 1.5 }, 'number'],
    [{ id: 'b', start: true }, 'bool'],
    [{ id: 'c', start: [1, 2] }, 'list'],
    [{ id: 'd' }, 'any'],
  ] as const)
    assert.equal((await r.call('variable.set', params)).type, type);
});

test('what does not fit is refused with a sentence', async (t) => {
  const r = await shop(t);
  const refused = async (params: JsonObject, message: RegExp): Promise<void> => assert.match((await r.fail('variable.set', params)).message, message);
  await refused({ id: 'tick' }, /a variable cannot be called "tick"/);
  await refused({}, /give either `id` or `begins`/);
  await refused({ id: 'x', type: 'int', start: 1.5 }, /\/variables\/2\/start does not fit the type of the variable/);
  await refused({ id: 'x', type: 'int', start: 5, max: 3 }, /start must be between "min" and "max"/);
  await refused(
    { id: 'coins', type: 'text', min: null },
    /\/story\/dialogues\/0\/passages\/0\/steps\/1\/choices\/0\/when\/gte does not fit the type of the variable/,
  );
  assert.match((await r.fail('variable.rename', { id: 'coin', to: 'gold' })).message, /does not declare "coin": did you mean "coins"\?/);
  assert.match(
    (await r.fail('variable.delete', { id: 'coins' })).message,
    /"coins" is used by "start" of dialogue "talk", "Hud" in the scene "main", scripts\/till\.ts: change that first/,
  );
  assert.match(
    (await r.fail('entity.create', { scene: 'main', name: 'Sign', components: { Text2D: { atlas: 'letters', text: '{coin}' } } })).message,
    /Text2D\/text variable "coin" is not declared \(did you mean "coins"\?\)/,
  );
});

test('a variable is renamed in dialogues, texts and scripts, in one change', async (t) => {
  const r = await shop(t);
  const before = JSON.stringify(r.doc.project);
  const ids = () => JSON.stringify(r.doc.project).match(/"talk\.[a-z0-9]+"/g);
  const had = ids();
  assert.deepEqual(await r.call('variable.rename', { id: 'coins', to: 'gold' }).then((x) => [x.updated, x.scripts]), [7, ['scripts/till.ts']]);
  assert.equal(
    (await r.call('dialogue.read', { id: 'talk' })).text,
    '== start\nMia: You have {gold} coins.\n- [if gold >= 3] Buy a {gold:3}\n  [add gold -3]\n- Go\n',
  );
  assert.deepEqual(ids(), had, 'the lines are the same lines');
  const { entity } = (await r.call('entity.get', { scene: 'main', id: 2 })) as { entity: { components: { Text2D: { text: string } } } };
  assert.equal(entity.components.Text2D.text, '{gold:3} {{gold}}');
  const text = String(r.doc.files.get('scripts/till.ts'));
  assert.ok(text.includes(`vars.get('gold') === undefined) vars.set("gold", 3)`), text);
  assert.ok(text.includes("const label = 'coins'") && text.includes('// coins are gold'), 'only what is certainly the variable is changed in a script');
  await r.call('history.undo');
  assert.equal(JSON.stringify(r.doc.project), before);
  assert.equal(r.doc.files.get('scripts/till.ts'), SCRIPT);
  // Nothing uses the family, so it can go.
  await r.call('variable.delete', { begins: 'door_' });
  assert.deepEqual(
    (variables(r) as { id: string }[]).map((v) => v.id),
    ['coins'],
  );
});

test('a dialogue that names a variable nobody has declared is refused by line, and what it sets can be declared with it', async (t) => {
  const r = await game(t);
  await r.call('variable.set', { id: 'has_key', type: 'bool' });
  const text =
    '[set has_kay]\n[set coins 3]\n[add coins 1]\n[set half 0.5]\n[if gold > 2]\n  Mia: Rich, {name}!\n[if has_key = "yes"]\n  [end]\n[set has_key 3]\n';
  const e = await r.fail('dialogue.write', { id: 'talk', text });
  assert.deepEqual((e.data as { problems: Problem[] }).problems, [
    { line: 1, message: 'the project declares no variable "has_kay": did you mean "has_key"?', variable: { id: 'has_kay', type: 'bool' } },
    { line: 2, message: 'the project declares no variable "coins"', variable: { id: 'coins', type: 'int' } },
    { line: 4, message: 'the project declares no variable "half"', variable: { id: 'half', type: 'number' } },
    { line: 5, message: 'the project declares no variable "gold"', variable: { id: 'gold', type: 'any' } },
    { line: 6, message: 'the project declares no variable "name"', variable: { id: 'name', type: 'any' } },
    { line: 7, message: 'this is never true: "has_key" holds true or false, and never "yes"' },
    { line: 9, message: '"has_key" holds true or false, and 3 is something else' },
  ]);
  const good = '[set coins 3]\n[add coins 1]\nMia: Rich!\n';
  const done = await r.call('dialogue.write', { id: 'talk', text: good, fillIn: ['variables'] });
  assert.deepEqual(done.newVariables, [{ id: 'coins', type: 'int' }]);
  assert.deepEqual(variables(r), [
    { id: 'has_key', type: 'bool' },
    { id: 'coins', type: 'int' },
  ]);
  // What a text only reads is not made up: it may be a typing mistake.
  assert.match(
    (await r.fail('dialogue.write', { id: 'talk', text: 'Mia: {coinz}', fillIn: ['variables'] })).message,
    /line 1: the project declares no variable "coinz": did you mean "coins"\?/,
  );
});

test('a line keeps its id when a dialogue is written again as text', async (t) => {
  const r = await game(t);
  const lines = (): Record<string, string> =>
    Object.fromEntries(
      ((r.doc.project.story as unknown as { dialogues: StoryDialogue[] }).dialogues[0]?.passages ?? []).flatMap((p) =>
        p.steps.flatMap((s) => (s.type === 'say' ? [[s.text, s.id ?? '']] : s.type === 'choose' ? s.choices.map((c) => [c.text, c.id ?? '']) : [])),
      ),
    );
  await r.call('dialogue.write', { id: 'talk', text: 'Mia: Good evening, sir.\n- Tea\n- Water\n\n== tea\nMia: Here you are.' });
  const was = lines();
  assert.equal(new Set(Object.values(was)).size, 4);
  const { text } = await r.call('dialogue.read', { id: 'talk' });
  assert.ok(!String(text).includes(was.Tea ?? '?'), 'nobody has to see the ids');
  await r.call('dialogue.write', {
    id: 'talk',
    text: '[background none]\nMia: Good evening, dear sir.\n- Coffee\n- Tea\n- Water\n\n== tea\nMia: Hot!\nMia: Here you are.',
  });
  const is = lines();
  assert.equal(is['Good evening, dear sir.'], was['Good evening, sir.']);
  for (const same of ['Tea', 'Water', 'Here you are.']) assert.equal(is[same], was[same], same);
  await r.call('dialogue.write', { id: 'talk', keepOthers: true, text: '== tea\nMia: Here you are.' });
  assert.equal(lines()['Here you are.'], was['Here you are.']);
  assert.equal(lines()['Good evening, dear sir.'], was['Good evening, sir.']);
});

test('a script that names a variable nobody has declared is told so where it stands, before the game runs and when it makes the name up', async (t) => {
  const r = await game(t);
  await r.call('variable.set', { id: 'coins', type: 'int' });
  await r.call('variable.set', { begins: 'door_', type: 'bool' });
  const source = (line: string): string =>
    `import { Behavior, vars as v } from 'retro32';\nexport default class T extends Behavior {\n  onUpdate() {\n    ${line}\n  }\n}\n`;
  const check = async (line: string): Promise<unknown[]> =>
    ((await r.call('script.write', { path: 'scripts/t.ts', asset: 't', source: source(line) })).diagnostics as JsonObject[]).map((d) => [
      d.code,
      d.line,
      d.column,
      d.message,
    ]);
  assert.deepEqual(await check(`v.set('coins', Number(v.get('door_1')));`), []);
  assert.deepEqual(await check(`v.set('coin', 1);`), [['RETRO32-1009', 4, 11, 'the project declares no variable "coin": did you mean "coins"?']]);
  const refused = await r.fail('runtime.run', { runner: 'trusted' }, player);
  assert.match(refused.message, /scripts\/t\.ts:4:11 RETRO32-1009: the project declares no variable "coin"/);

  await r.call('script.write', { path: 'scripts/t.ts', source: source(`v.set('door_' + 7, true); v.set('gate_' + 7, true);`) });
  await r.call('entity.create', { scene: 'main', name: 'T', components: { Script: { script: 't' } } });
  await r.call('runtime.run', { runner: 'trusted' }, player);
  const step = await r.call('runtime.step', { ticks: 2 }, player);
  const failure = step.failure as JsonObject;
  assert.match(String(failure.message), /vars\.set\("gate_7"\): the project declares no variable of this name/);
  assert.deepEqual([failure.file, failure.line], ['scripts/t.ts', 4]);
});

test('a game holds a thousand variables and more: each has its start, is kept between its limits, and is shown', async (t) => {
  const r = await game(t);
  const many = 1200;
  const commands = Array.from({ length: many }, (_, i) => ({ method: 'variable.set', params: { id: `v${i}`, type: 'int', start: i, max: 2000 } }));
  for (let i = 0; i < many; i += 100) await r.call('commands.batch', { commands: commands.slice(i, i + 100) });
  const source = `import { Behavior, vars } from 'retro32';
export default class Sum extends Behavior {
  onUpdate() {
    let sum = 0;
    for (let i = 0; i < ${many}; i++) sum += vars.get('v' + i) as number;
    for (let i = 0; i < ${many}; i++) vars.set('v' + i, (vars.get('v' + i) as number) + 1000);
    vars.set('v0', sum);
  }
}
`;
  await r.call('variable.set', { begins: 'v', type: 'any' });
  await r.call('variable.set', { id: 'v0', max: null });
  const scripts = await compileOrThrow([{ id: 'sum', file: 'scripts/sum.ts', text: source }]);
  await r.call('script.write', { path: 'scripts/sum.ts', asset: 'sum', source });
  await r.call('entity.create', { scene: 'main', name: 'Sum', components: { Script: { script: 'sum' } } });
  const play = await startScriptedGame({ project: JSON.stringify(r.doc.project), scripts });
  try {
    play.sim.frame([IDLE], undefined);
    const { vars } = JSON.parse(play.sim.inspect({ vars: true }) ?? '{}') as { vars: Record<string, number> };
    assert.equal(Object.keys(vars).length, many);
    assert.equal(vars.v0, (many * (many - 1)) / 2);
    assert.equal(vars.v7, 1007);
    assert.equal(vars.v1100, 2000, 'a number is kept at the end of its range');
  } finally {
    play.cleanup();
  }
});
