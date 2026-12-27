import assert from 'node:assert/strict';
import test from 'node:test';
import type { ScriptService } from '@retro32/commands';
import { Edits } from './edit.ts';
import { ScriptBuffer } from './script-buffer.ts';
import { scriptEntries, scriptTemplate, sharedTemplate } from './script-model.ts';
import { memoryLibrary, newHost } from './test-kit.ts';
import { toasts } from './toasts.ts';
import { EditorUi } from './ui-state.ts';
import { variableName } from './variable-name.ts';

const quiet: ScriptService = { check: async () => [] };

async function rig() {
  toasts.set([]);
  const { host } = await newHost(memoryLibrary(), { scripts: quiet });
  await host.call('project.create', { id: 'edit-scripts', name: 'Edit scripts', kind: '2d' });
  const ui = new EditorUi(host);
  const buffer = new ScriptBuffer(host, { debounceMs: 10_000 });
  const edits = new Edits(host, ui, buffer);
  const messages = () => toasts.get().map((t) => `${t.kind}: ${t.text}`);
  return { host, ui, buffer, edits, messages };
}

test('a new script is a file, an asset and a template, made in one change, and it opens in the buffer', async () => {
  const { host, buffer, edits } = await rig();
  const depth = host.doc.undoDepth;
  const path = await edits.newScript('  Enemy Slime ');
  assert.equal(path, 'scripts/enemy-slime.ts');
  assert.equal(host.doc.undoDepth, depth + 1, 'the file and the asset are one change');
  assert.equal(host.files.get('scripts/enemy-slime.ts'), scriptTemplate('EnemySlime'));
  assert.deepEqual(
    (host.project.assets as { id: string; kind: string; source: string }[]).filter((a) => a.kind === 'script'),
    [{ id: 'enemy-slime-script', kind: 'script', source: 'scripts/enemy-slime.ts' }],
  );
  assert.equal(buffer.path, 'scripts/enemy-slime.ts');
  assert.equal(buffer.state.get().text, scriptTemplate('EnemySlime'));
  // the same name again is a new script with a number
  assert.equal(await edits.newScript('Enemy Slime'), 'scripts/enemy-slime-2.ts');
  assert.equal(await edits.newScript('   '), undefined);
  assert.equal(scriptEntries(host.project, host.files).length, 2);
});

test('what is typed is sent before an undo, a redo or a save', async () => {
  const { host, buffer, edits } = await rig();
  await edits.newScript('Hero');
  buffer.type('// typed\n');
  assert.equal(host.files.get('scripts/hero.ts'), scriptTemplate('Hero'), 'nothing is sent while the person pauses less than the delay');
  await edits.save();
  assert.equal(host.files.get('scripts/hero.ts'), '// typed\n', 'saving sends it first');
  assert.equal(host.doc.dirty, false);
  buffer.type('// typed again\n');
  assert.equal(await edits.undo(), true);
  // the typing was sent (one change), and then undone: the script is what it was before that burst
  assert.equal(host.files.get('scripts/hero.ts'), '// typed\n');
  assert.equal(buffer.state.get().text, '// typed\n');
  assert.equal(await edits.redo(), true);
  assert.equal(host.files.get('scripts/hero.ts'), '// typed again\n');
  assert.equal(buffer.state.get().text, '// typed again\n');
});

test('a script that an entity uses is not deleted, and the message names who uses it', async () => {
  const { host, ui, edits, messages } = await rig();
  await edits.newScript('Hero');
  const scene = ui.scene;
  await host.call('entity.create', { scene, name: 'Player', components: { Transform2D: {}, Script: { script: 'hero-script' } } });
  await host.call('entity.create', { scene, name: 'Buddy', components: { Transform2D: {}, Script: { script: 'hero-script' } } });
  assert.equal(await edits.deleteScript('scripts/hero.ts'), false);
  assert.match(messages().at(-1) ?? '', /error: Player, Buddy use hero\. Remove the Script component first/);
  assert.equal(host.files.has('scripts/hero.ts'), true);
});

test('code for several scripts is a file without an asset, and stays while a script imports from it', async () => {
  const { host, ui, buffer, edits, messages } = await rig();
  const depth = host.doc.undoDepth;
  assert.equal(await edits.newScript('Fight rules', true), 'scripts/fight-rules.ts');
  assert.equal(host.doc.undoDepth, depth + 1);
  assert.equal(host.files.get('scripts/fight-rules.ts'), sharedTemplate('fight-rules'));
  assert.deepEqual(host.project.assets ?? [], [], 'nothing of the game can run it, so it is not offered there');
  assert.equal(buffer.path, 'scripts/fight-rules.ts');
  await host.call('script.write', { path: 'scripts/hero.ts', source: `import { NEAR } from './fight-rules';\n${scriptTemplate('Hero')}` });
  await host.call('script.write', { path: 'scripts/foes/boss.ts', source: `import { NEAR } from '../fight-rules';\n${scriptTemplate('Boss')}` });
  const entry = scriptEntries(host.project, host.files).find((s) => s.name === 'fight-rules');
  assert.deepEqual([entry?.shared, entry?.importers, entry?.asset], [true, ['foes/boss', 'hero'], undefined]);
  assert.equal(await edits.deleteScript('scripts/fight-rules.ts'), false);
  assert.match(messages().at(-1) ?? '', /error: foes\/boss, hero use code of fight-rules\. Change that first/);
  await host.call('script.delete', { path: 'scripts/hero.ts' });
  await host.call('script.delete', { path: 'scripts/foes/boss.ts' });
  assert.equal(await edits.deleteScript('scripts/fight-rules.ts'), true);
  assert.equal(ui.asking.get(), undefined);
});

test('a script nothing uses is deleted with its asset, the editor closes it, and Undo brings everything back', async () => {
  const { host, buffer, edits, messages } = await rig();
  await edits.newScript('Hero');
  buffer.type('// my work\n');
  assert.equal(await edits.deleteScript('scripts/hero.ts'), true);
  assert.equal(host.files.has('scripts/hero.ts'), false);
  assert.equal(
    (host.project.assets as { kind: string }[]).some((a) => a.kind === 'script'),
    false,
  );
  assert.equal(buffer.path, undefined, 'the script that was open is closed');
  assert.match(messages().at(-1) ?? '', /info: Deleted hero/);
  toasts.get().at(-1)?.action?.run();
  await new Promise((ok) => setTimeout(ok, 30));
  assert.equal(host.files.get('scripts/hero.ts'), '// my work\n', 'what was typed before deleting is part of what comes back');
  assert.equal(
    (host.project.assets as { id: string }[]).some((a) => a.id === 'hero-script'),
    true,
  );
});

test('opening a script that does not exist says so, and one cannot be left while its text cannot be sent', async () => {
  const { host, buffer, edits, messages } = await rig();
  await edits.newScript('Hero');
  await edits.newScript('Other');
  assert.equal(await edits.openScript('scripts/none.ts'), false);
  assert.match(messages().at(-1) ?? '', /error: There is no script scripts\/none\.ts/);
  // a text the command layer refuses (too long) stays in the editor, and the person is told why the other script did not open
  await edits.openScript('scripts/hero.ts');
  buffer.type('x'.repeat(262_144 + 1));
  assert.equal(await edits.openScript('scripts/other.ts'), false);
  assert.match(messages().at(-1) ?? '', /error: scripts\/hero\.ts could not be saved: .*at most 262144/);
  assert.equal(await edits.closeScript(), false);
  assert.equal(buffer.path, 'scripts/hero.ts');
  assert.equal(host.files.get('scripts/hero.ts'), scriptTemplate('Hero'));
});

test('variables are declared, renamed and deleted by hand, and an open script is looked at again', async () => {
  let asked = 0;
  toasts.set([]);
  const { host } = await newHost(memoryLibrary(), {
    scripts: {
      check: async ([script]) => {
        asked++;
        const unknown = !script?.declared?.names.includes('coins');
        return unknown ? [{ code: 'RETRO32-1009', file: script?.file ?? '', line: 2, column: 10, message: 'not declared', variable: 'coins' }] : [];
      },
    },
  });
  await host.call('project.create', { id: 'vars', name: 'Vars', kind: '2d' });
  const buffer = new ScriptBuffer(host, { debounceMs: 1 });
  const edits = new Edits(host, new EditorUi(host), buffer);
  const settled = async (): Promise<void> => {
    for (let i = 0; i < 100 && (buffer.state.get().checking || buffer.pending); i++) await new Promise((r) => setTimeout(r, 2));
  };
  const last = () => toasts.get().at(-1)?.text ?? '';
  await edits.newScript('Shop');
  const source = "import { vars } from 'retro32';\nvars.set('coins', 3);\nconst name = 'coins';\n";
  buffer.type(source);
  await buffer.flush();
  assert.deepEqual(buffer.state.get().problems, [{ code: 'RETRO32-1009', line: 2, column: 10, message: 'not declared', variable: { id: 'coins' } }]);
  // The type comes from what the script puts into it.
  const before = asked;
  assert.equal(await edits.setVariable({ id: 'coins' }), true);
  await settled();
  assert.deepEqual(host.project.variables, [{ id: 'coins', type: 'int' }]);
  assert.deepEqual([buffer.state.get().problems, asked], [[], before + 1]);

  assert.equal(await edits.deleteVariable({ id: 'coins' }), false);
  assert.match(last(), /"coins" is used by scripts\/shop\.ts: change that first/);
  assert.equal(await edits.renameVariable('coins', 'gold'), true);
  assert.equal(buffer.state.get().text, source.replace("set('coins'", "set('gold'"), 'the open script shows the new name');
  assert.match(last(), /Renamed coins to gold\. shop still has the old name in quotes/);
  await edits.setVariable({ id: 'spare' });
  assert.equal(await edits.deleteVariable({ id: 'spare' }), true);
  assert.equal(variableName('  Has métal key! '), 'Has_metal_key');
  assert.equal(variableName('2 coins'), '_2_coins');
});
