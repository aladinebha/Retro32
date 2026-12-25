import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { EXAMPLE_INFO } from '../../editor/src/examples.ts';
import { settingsIn } from '../../editor/src/script-settings.ts';
import { decodePng } from '../../runtime/src/png.ts';
import { root } from './runtime-build.ts';

interface Entity {
  name: string;
  prefab?: string;
  components?: { [name: string]: Record<string, unknown> };
}
interface Project {
  entryScene: string;
  assets?: { id: string; kind: string; source?: string }[];
  progress?: { id: string }[];
  story?: { characters?: { id: string }[]; dialogues?: { id: string }[] };
  scenes: { id: string; entities: Entity[] }[];
}

const { $defs } = JSON.parse(readFileSync(join(root, 'protocol/project-schema/project.schema.json'), 'utf8')) as {
  $defs: { components: { properties: { [component: string]: { properties?: Record<string, unknown> } } } };
};

for (const { id, title, steps } of EXAMPLE_INFO) {
  test(`${title}: every first step leads to something that is there`, () => {
    const folder = join(root, 'examples', id);
    const project = JSON.parse(readFileSync(join(folder, 'project.json'), 'utf8')) as Project;
    const entity = (name: string, scene = project.entryScene): NonNullable<Entity['components']> => {
      const found = project.scenes.find((s) => s.id === scene)?.entities.filter((e) => e.name === name) ?? [];
      assert.equal(found.length, 1, `"${name}" in the scene ${scene}`);
      return found[0]?.components ?? {};
    };
    for (const { title: step, go } of steps) {
      if ('sheet' in go)
        assert.ok(
          project.assets?.find((a) => a.id === go.sheet && a.kind === 'atlas'),
          `${step}: the sheet ${go.sheet}`,
        );
      else if ('dialogue' in go)
        assert.ok(
          project.story?.dialogues?.some((d) => d.id === go.dialogue),
          `${step}: the dialogue ${go.dialogue}`,
        );
      else if ('part' in go)
        assert.ok(
          project.progress?.some((n) => n.id === go.part),
          `${step}: the part ${go.part}`,
        );
      else if ('character' in go)
        assert.ok(
          project.story?.characters?.some((c) => c.id === go.character),
          `${step}: the character ${go.character}`,
        );
      else if ('paint' in go) assert.ok(entity(go.paint).Tilemap2D, `${step}: a tile map`);
      else if ('show' in go) assert.ok(entity(go.show, go.scene), `${step}: the entity ${go.show}`);
      else if ('pose' in go)
        assert.ok(go.clip in ((entity(go.pose, go.scene).AnimationPlayer?.clips as object | undefined) ?? {}), `${step}: the movement ${go.clip}`);
      else {
        const [component = '', ...path] = go.field.split('.');
        const has = entity(go.entity, go.scene)[component];
        assert.ok(has, `${step}: ${go.entity} has a ${component}`);
        if (component === 'Script') {
          const source = project.assets?.find((a) => a.id === has.script)?.source ?? '';
          assert.ok(settingsIn(readFileSync(join(folder, source), 'utf8'))[path[1] ?? ''], `${step}: ${source} has the setting ${path[1]}`);
        } else assert.ok($defs.components.properties[component]?.properties?.[path[0] ?? ''], `${step}: a ${component} has a ${path[0]}`);
      }
    }
  });

  test(`${title} has a picture for the gallery`, async () => {
    const picture = await decodePng(new Uint8Array(readFileSync(join(root, 'editor/gallery', `${id}.png`))));
    assert.deepEqual([picture.width, picture.height], [512, 384]);
    assert.ok(new Set(new Uint32Array(picture.data.slice().buffer)).size > 8, 'it shows something');
  });
}
