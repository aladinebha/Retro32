import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { EXAMPLE_INFO } from '../../../editor/src/examples.ts';
import { settingsIn } from '../../../editor/src/script-settings.ts';
import { root } from '../runtime-build.ts';
import { TEMPLATES } from './index.ts';
import { buildTemplate } from './kit.ts';
import { Player } from './player.ts';

for (const template of TEMPLATES) {
  test(`${template.name} is what its maker builds: every picture is drawn by the code in this repository`, async () => {
    const folder = join(root, 'examples', template.id);
    const built = await buildTemplate(template);
    assert.deepEqual(
      [...built.keys()],
      [
        'project.json',
        ...readdirSync(join(folder, 'assets'))
          .sort()
          .map((name) => `assets/${name}`),
      ],
    );
    for (const [path, bytes] of built)
      assert.ok(readFileSync(join(folder, path)).equals(bytes), `examples/${template.id}/${path} is not what tools/src/make-templates.ts makes`);
  });

  test(`${template.name}: every setting in the scene is one that its script explains`, () => {
    const project = JSON.parse(readFileSync(join(root, 'examples', template.id, 'project.json'), 'utf8')) as {
      assets: { id: string; source: string }[];
      prefabs?: { name: string; components: Components }[];
      scenes: { entities: { name: string; components: Components }[] }[];
    };
    interface Components {
      Script?: { script: string; props?: Record<string, unknown> };
    }
    const things = [...(project.prefabs ?? []), ...project.scenes.flatMap((s) => s.entities)];
    for (const { name, components } of things) {
      const { script, props = {} } = components.Script ?? {};
      if (!script) continue;
      const file = project.assets.find((a) => a.id === script)?.source ?? '';
      const known = settingsIn(readFileSync(join(root, 'examples', template.id, file), 'utf8'));
      for (const key of Object.keys(props)) assert.ok(known[key]?.description, `${name}: the setting "${key}" has no explanation in ${file}`);
      // Whoever opens the Inspector should see what there is to change.
      for (const key of Object.keys(known)) assert.ok(key in props, `${name}: the setting "${key}" of ${file} is not in the scene`);
    }
  });
}

test('Tin Garden: a gate that needs more flowers than there are says how many are missing, and stays shut', async () => {
  const change = (project: { scenes?: unknown }): void => {
    const scenes = project.scenes as { id: string; entities: { name: string; components: Record<string, { props?: Record<string, unknown> }> }[] }[];
    const gate = scenes.find((s) => s.id === 'main')?.entities.find((e) => e.name === 'Gate');
    Object.assign(gate?.components.Script?.props ?? {}, { needs: 14 });
  };
  const player = await Player.open('tin-garden', true, { change });
  player.play({}, 60);
  while (player.vars().gate === '' && player.steps < 3000) {
    const [x = 0, jump = 0] = (player.vars().bot ?? []) as number[];
    player.play({ ...(x === 0 ? {} : { move: [x * 127, 0] }), ...(jump === 0 ? {} : { buttons: ['jump'] }) });
  }
  player.play({}, 120);
  const { gate, state, scene, flowers } = player.vars();
  player.close();
  assert.deepEqual({ gate, state, scene, flowers }, { gate: '1 more flower', state: 'play', scene: 'main', flowers: 13 });
});

test('every template can be chosen in the editor', () => {
  const ids = EXAMPLE_INFO.map((e) => e.id);
  for (const { id } of TEMPLATES) assert.ok(ids.includes(id), id);
});
