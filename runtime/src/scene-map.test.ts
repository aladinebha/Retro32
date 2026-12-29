import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ProjectFile } from './project.ts';
import { SceneMap } from './scene-map.ts';

const sheet = (id: string) => ({ id, kind: 'atlas', source: `assets/${id}.png` });
const draws = (atlas: string) => ({ components: { SpriteRenderer: { atlas } } });

const project = {
  entryScene: 'village',
  assets: [
    ...['hero', 'house', 'bat', 'mia-sheet', 'sky', 'king-sheet', 'spark', 'castle', 'nobody'].map(sheet),
    { id: 'song', kind: 'sound', source: 'assets/song.ogg' },
    { id: 'door', kind: 'script', source: 'scripts/door.ts' },
  ],
  prefabs: [{ id: 'bat-prefab', ...draws('bat') }],
  story: {
    characters: [
      { id: 'mia', atlas: 'mia-sheet' },
      { id: 'king', atlas: 'king-sheet' },
    ],
    dialogues: [
      {
        id: 'hello',
        passages: [
          {
            steps: [
              { type: 'background', asset: 'sky' },
              { type: 'say', who: 'mia', text: 'the castle' },
              { type: 'scene', to: 'wood' },
            ],
          },
        ],
      },
      { id: 'throne', passages: [{ steps: [{ type: 'say', who: 'king', text: 'Hm.' }] }] },
    ],
  },
  cinematics: [{ id: 'sparks', scene: 'wood', tracks: [{ asset: 'spark' }] }],
  scenes: [
    { id: 'village', sound: { music: 'song' }, entities: [draws('hero'), draws('house'), { components: { DialoguePlayer: { dialogue: 'hello' } } }] },
    { id: 'wood', entities: [draws('hero'), { components: { Script: { asset: 'door' } } }, { components: { Tilemap2D: { chunks: [{ tiles: [1, 2, 3] }] } } }] },
    { id: 'castle-hall', entities: [draws('castle'), { components: { DialoguePlayer: { dialogue: 'throne' } } }] },
    { id: 'island', entities: [draws('hero')] },
  ],
} as unknown as ProjectFile;

const script = `class Door{open(){spawn("bat-prefab");world.loadScene('castle-hall');say(\`it's\`)}}`;

test('a scene needs what it names: itself, and through its prefabs, dialogues, characters, cinematics and scripts', () => {
  const map = new SceneMap(project, new Map([['door', script]]));
  // A line that is exactly the name of something counts too; one that has it among other words does not.
  assert.deepEqual([...map.needs('village')], ['song', 'hero', 'house', 'sky', 'mia-sheet']);
  assert.deepEqual([...map.needs('wood')], ['hero', 'bat', 'spark']);
  assert.deepEqual([...map.needs('castle-hall')], ['castle', 'king-sheet']);
  assert.deepEqual([...map.needs('nowhere')], []);
  assert.deepEqual([map.next('village'), map.next('wood'), map.next('castle-hall')], [['wood'], ['castle-hall'], []]);
});

test('what comes later is in the order of the way there, and what nobody names is last', () => {
  const map = new SceneMap(project, new Map([['door', script]]));
  assert.deepEqual(map.after('village'), ['bat', 'spark', 'castle', 'king-sheet', 'nobody']);
  assert.deepEqual(map.after('castle-hall'), ['song', 'hero', 'house', 'sky', 'mia-sheet', 'bat', 'spark', 'nobody']);
  // Without the scripts nothing leads to the castle, which comes after what can be reached.
  assert.deepEqual(new SceneMap(project).after('village'), ['spark', 'castle', 'king-sheet', 'bat', 'nobody']);
});

test('with a texture comes the one that is laid over it', () => {
  const texture = (id: string, over?: string) => ({ id, kind: 'texture', source: `assets/${id}.png`, ...(over && { detail: { texture: over, size: 1 } }) });
  const p = {
    assets: [texture('sand', 'grain'), texture('grain'), texture('wall', 'sand'), texture('sky')],
    scenes: [
      { id: 'yard', entities: [{ components: { MeshRenderer: { mesh: 'cube', texture: 'wall' } } }] },
      { id: 'hill', entities: [{ components: { MeshRenderer: { mesh: 'cube', texture: 'sky' } } }] },
    ],
  } as unknown as ProjectFile;
  const map = new SceneMap(p);
  assert.deepEqual([...map.needs('yard')].sort(), ['grain', 'sand', 'wall']);
  assert.deepEqual([...map.needs('hill')], ['sky']);
});

test('scenes that lead to each other, and dialogues that name each other, are read once', () => {
  const p = {
    assets: [sheet('a'), sheet('b')],
    story: { dialogues: ['one', 'two'].map((id, i) => ({ id, go: i === 0 ? 'two' : 'one', art: i === 0 ? 'a' : 'b' })) },
    scenes: [
      { id: 'x', talk: 'one', to: 'y' },
      { id: 'y', to: ['x', 'y'] },
    ],
  } as unknown as ProjectFile;
  const map = new SceneMap(p);
  assert.deepEqual([[...map.needs('x')], map.next('x'), map.next('y'), map.after('y')], [['b', 'a'], ['y'], ['x'], ['b', 'a']]);
});
