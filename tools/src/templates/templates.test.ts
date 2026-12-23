import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { EXAMPLE_INFO } from '../../../editor/src/examples.ts';
import { settingsIn } from '../../../editor/src/script-settings.ts';
import { root } from '../runtime-build.ts';
import { TEMPLATES } from './index.ts';
import { buildTemplate, madeFiles } from './kit.ts';

for (const template of TEMPLATES) {
  test(`${template.name} is what its maker builds: every picture is drawn by the code in this repository`, async () => {
    const kept = madeFiles(join(root, 'examples', template.id));
    const built = madeFiles(await buildTemplate(template));
    assert.deepEqual([...kept.keys()], [...built.keys()]);
    for (const [path, bytes] of built)
      assert.ok(kept.get(path)?.equals(bytes), `examples/${template.id}/${path} is not what tools/src/make-templates.ts makes`);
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

test('every template can be chosen in the editor', () => {
  const ids = EXAMPLE_INFO.map((e) => e.id);
  for (const { id } of TEMPLATES) assert.ok(ids.includes(id), id);
});
