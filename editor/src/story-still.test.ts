import assert from 'node:assert/strict';
import test from 'node:test';
import type { RObject } from '@retro32/commands';
import { type EntityView, type SceneView, sceneOf } from './project-view.ts';
import { playFrom } from './story-model.ts';
import { stageBefore, stillOf, stillScene } from './story-still.ts';
import { memoryLibrary, newHost } from './test-kit.ts';
import { projectForView } from './view-project.ts';

const TEXT = `[background garden rain]
[show mia]
[show tom happy left]
Mia (sad): It rains {days}.
- Go in -> inside
- Stay

== inside
[show mia normal right]
Tom: Come in.
`;

async function story() {
  const { host } = await newHost(memoryLibrary());
  await host.call('project.create', { id: 'talk', name: 'Talk', kind: '2d' });
  await host.call('variable.set', { id: 'days', type: 'int' });
  await host.call('dialogue.write', { id: 'intro', text: TEXT, fillIn: ['pictures'] });
  await host.call('dialogue.setCharacter', { id: 'mia', color: '#ff8800' });
  const made = await host.call('dialogue.createPlayer', { scene: 'main', dialogue: 'intro' });
  return { host, player: made.id as number, parts: made.children as { [name: string]: number } };
}

const partOf = (scene: SceneView, id: number | undefined): EntityView => scene.entities.find((e) => e.id === id) as EntityView;
type Sprite = { visible?: boolean; atlas?: string; frame?: number };
type Words = { visible?: boolean; text?: string; tint?: string; speed?: number };

test('a dialogue stands still at its first line: who is there, with which face, what is behind, and what is said', async () => {
  const { host } = await story();
  const still = stillOf(host.project, 'intro');
  assert.deepEqual(still.stage, [{ who: 'tom', face: 'happy' }, { who: 'mia', face: 'sad' }, undefined]);
  assert.deepEqual(still.background, { atlas: 'garden', clip: 'rain' });
  assert.deepEqual(still.line, { who: 'mia', face: 'sad', text: 'It rains {days}.' });
  assert.deepEqual(still.choices, ['Go in', 'Stay']);
  // From another passage; and a dialogue that says nothing has words to look at.
  assert.deepEqual(stillOf(host.project, 'intro', 'inside').stage, [undefined, undefined, { who: 'mia', face: 'normal' }]);
  assert.deepEqual([stillOf(host.project, 'gone').line.who, stillOf({} as RObject, undefined).line.text], ['mia', 'What is said stands here.']);
});

test('the scene view shows the parts as the engine would, and what is only seen when it is selected', async () => {
  const { host, player, parts } = await story();
  const own = sceneOf(host.project, 'main') as SceneView;
  const scene = stillScene(host.project, own);
  const sprite = (name: string, s = scene) => partOf(s, parts[name]).components.SpriteRenderer as Sprite;
  const text = (name: string, s = scene) => partOf(s, parts[name]).components.Text2D as Words;
  assert.equal(partOf(scene, player).components.DialoguePlayer, undefined, 'the engine would hide its parts');
  assert.deepEqual([sprite('Left').atlas, sprite('Left').visible, sprite('Middle').atlas, sprite('Right').visible], ['tom', true, 'mia', false]);
  assert.deepEqual([sprite('Background').atlas, sprite('Background').visible], ['garden', true]);
  assert.deepEqual([text('Name').text, text('Name').tint, text('Line').text, text('Line').speed], ['Mia', '#ff8800', 'It rains {days}.', 0]);
  assert.deepEqual([sprite('Choice 1').visible, text('Choice 1').visible], [false, false]);
  const chosen = stillScene(host.project, own, parts['Choice 2']);
  assert.deepEqual(
    [1, 2, 3].map((n) => text(`Choice ${n}`, chosen).text),
    ['Go in', 'Stay', 'Choice 3'],
  );
  assert.equal(sprite('Choice 1', chosen).visible, true);
  assert.deepEqual([sprite('Right', stillScene(host.project, own, parts.Right)).visible, sprite('Right', chosen).visible], [true, false]);
  // The picture is made from the same scene, and the project itself is as it was.
  const shown = projectForView(host.project, undefined, 'main', parts['Choice 2']).scenes as unknown as SceneView[];
  assert.equal(text('Choice 1', shown[0]).text, 'Go in');
  assert.equal(sceneOf(host.project, 'main'), own);
});

test('a background fills the picture wherever the player stands; a scene without a dialogue is left alone', async () => {
  const { host, player, parts } = await story();
  await host.call('component.set', { scene: 'main', entity: player, name: 'Transform2D', value: { position: [20, 10], scale: [2, 2] } });
  const own = sceneOf(host.project, 'main') as SceneView;
  const place = partOf(stillScene(host.project, own), parts.Background).components.Transform2D as { position: number[]; scale: number[] };
  const [vw, vh] = [320, 224];
  assert.deepEqual([20 + 2 * (place.position[0] as number), 10 + 2 * (place.position[1] as number)], [vw / 2, vh / 2]);
  assert.equal((place.scale[0] as number) * 2, 1, 'the plain picture has the size of the screen');
  const plain: SceneView = { ...own, entities: own.entities.filter((e) => e.components.DialoguePlayer === undefined) };
  assert.equal(stillScene(host.project, plain), plain);
});

test('a passage that is played by itself begins as the text above it leaves the place, the people and what is remembered', async () => {
  const { host } = await story();
  const more = TEXT.replace('- Go in', '[set has_key]\n[hide tom]\n- Go in').replace('== inside', '  [add coins 1]\n\n== inside');
  await host.call('dialogue.write', { id: 'intro', text: more, fillIn: ['variables'] });
  const before = [
    { type: 'set', var: 'has_key', value: true },
    { type: 'background', atlas: 'garden', clip: 'rain' },
    { type: 'show', who: 'mia', face: 'sad', at: 'middle' },
  ];
  assert.deepEqual(stageBefore(host.project, 'intro', 'inside'), before, 'coins are added only by who stays');
  assert.deepEqual([stageBefore(host.project, 'intro', 'start'), stageBefore(host.project, 'intro', 'gone')], [[], []]);
  type Story = { story: { dialogues: { passages: { steps: object[] }[] }[] } };
  const part = playFrom(host.project, 'intro', 'inside') as unknown as Story;
  assert.deepEqual(part.story.dialogues[0]?.passages[1]?.steps.slice(0, 3), before);
  assert.equal((host.project as unknown as Story).story.dialogues[0]?.passages[1]?.steps.length, 2, 'the project itself is as it was');
  await host.call('project.validate', {});
});
