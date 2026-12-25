/**
 * A project as large as the milestone asks for, made up by rule: 60 scenes with 200 things each, 50 dialogues and 20 cinematics. It is a valid project that
 * the engine loads, with sheets, tile maps, characters, scripts' settings, movements and a story that names the scenes.
 */
import type { Json, JsonObject } from '@retro32/commands';
import { nameStory } from '@retro32/project';
import { SCHEMA_VERSION } from '@retro32/protocol/project-validate';
import type { StoryDialogue } from '@retro32/protocol/story';

export interface GiantOptions {
  scenes?: number;
  things?: number;
  dialogues?: number;
  /** Cinematics of a minute, each with six tracks. */
  cinematics?: number;
  /** Lines of a dialogue. */
  lines?: number;
  /** Declared variables. */
  variables?: number;
}

const WORDS = 'the old road goes down to the harbour where nobody has seen a lamp since the storm took the bridge and the baker left'.split(' ');

export function giant({ scenes = 60, things = 200, dialogues = 50, cinematics = 20, lines = 120, variables = 1000 }: GiantOptions = {}): JsonObject {
  let seed = 3;
  const random = (n: number): number => {
    seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff;
    return (seed >> 8) % n;
  };
  const sentence = (): string => [...Array(6 + random(12))].map(() => WORDS[random(WORDS.length)]).join(' ');

  const thing = (id: number): JsonObject => {
    const at: Json = { position: [random(4000), random(2000)] };
    if (id === 1) return { id, name: 'Camera', components: { Transform2D: at, Camera2D: { follow: 2, bounds: [0, 0, 4000, 2000] } } };
    if (id === 2)
      return {
        id,
        name: 'Player',
        components: {
          Transform2D: at,
          SpriteRenderer: { atlas: 'hero' },
          SpriteAnimator: { clip: 'idle' },
          Collider2D: { shape: 'rect', size: [12, 20] },
          CharacterController2D: { speed: 90, jumpSpeed: 300, gravity: 900 },
          Tags: ['player'],
        },
      };
    if (id === 3)
      return {
        id,
        name: 'Ground',
        components: {
          Transform2D: { position: [0, 0] },
          Tilemap2D: { atlas: 'hero', chunks: [0, 1, 2].map((x) => ({ at: [x, 0], tiles: [...Array(256)].map(() => random(5) - 1) })) },
        },
      };
    if (id === 4) return { id, name: 'Talk', components: { Transform2D: at, DialoguePlayer: { dialogue: `talk-${random(dialogues)}`, autoplay: false } } };
    const sprite = { atlas: random(2) === 0 ? 'hero' : 'items', layer: random(5) };
    const components: JsonObject = { Transform2D: at, SpriteRenderer: sprite };
    if (id % 3 === 0) components.Collider2D = { shape: 'rect', size: [8 + random(16), 8 + random(16)], trigger: true };
    if (id % 7 === 0) components.Tags = ['collectible', `group-${random(8)}`];
    if (id % 10 === 0)
      components.AnimationPlayer = {
        clip: 'bob',
        clips: { bob: { duration: 1, loop: true, tracks: [{ property: 'position.y', keys: [0, 0.25, 0.5, 0.75, 1].map((t) => [t, random(5)]) }] } },
      };
    return { id, name: `Thing ${id}`, ...(id % 25 === 0 ? { parent: id - 1 } : {}), components };
  };

  const talk = (n: number): JsonObject => {
    const passages = [...Array(6)].map((_, p) => ({
      id: p === 0 ? 'start' : `part-${p}`,
      steps: [
        ...[...Array(Math.floor(lines / 6))].map(() => ({ type: 'say', who: random(2) === 0 ? 'mia' : 'ben', text: sentence() })),
        { type: 'add', var: `met_${n % 40}`, value: 1 },
        {
          type: 'choose',
          choices: [
            { text: 'Go on', when: { var: `met_${n % 40}`, gte: 1 }, go: `part-${Math.min(5, p + 1)}` },
            { text: 'Leave', steps: [{ type: 'scene', to: `scene-${random(scenes)}` }] },
          ],
        },
      ] as Json[],
    }));
    return { id: `talk-${n}`, passages };
  };

  /** A minute in which something happens every second. */
  const film = (n: number): JsonObject => {
    const every = (seconds: number, make: (time: number) => JsonObject): Json[] => [...Array(Math.floor(60 / seconds))].map((_, i) => make(i * seconds));
    const place = (): Json => [random(4000), random(2000)];
    return {
      id: `film-${n}`,
      name: `Cinematic ${n}`,
      scene: `scene-${n % scenes}`,
      seconds: 60,
      tracks: [
        {
          id: 'camera',
          type: 'camera',
          shots: every(5, (time) => ({ time, keys: [0, 2, 4].map((t) => ({ time: t, centre: place(), zoom: 1 + random(2) })) })),
        },
        ...[6, 7, 8].map((entity) => ({ id: `move-${entity}`, type: 'move', entity, keys: every(1, (time) => ({ time, position: place() })) })),
        { id: 'show', type: 'show', entity: 9, items: every(2, (time) => ({ time, visible: time % 4 === 0 })) },
        { id: 'look', type: 'look', keys: every(2, (time) => ({ time, fade: random(10) / 10 })) },
      ],
    };
  };

  const project: JsonObject = {
    schemaVersion: SCHEMA_VERSION,
    engineVersion: '0.1.0',
    id: 'giant',
    name: 'Giant',
    kind: '2d',
    settings: { simulation: { fixedStepHz: 60, seed: 1 }, render2d: { virtualWidth: 320, virtualHeight: 180, displayAspect: 'square' } },
    assets: [
      {
        id: 'hero',
        kind: 'atlas',
        source: 'builtin:hero',
        grid: { cell: [32, 32], columns: 4, frames: 4 },
        clips: { idle: { frames: [0, 1], fps: 4 }, walk: { frames: [0, 1, 2, 3], fps: 8 } },
      },
      { id: 'items', kind: 'atlas', source: 'builtin:hero', grid: { cell: [32, 32], columns: 4, frames: 4 } },
    ],
    story: {
      characters: [
        { id: 'mia', name: 'Mia', atlas: 'hero' },
        { id: 'ben', name: 'Ben' },
      ],
      dialogues: [...Array(dialogues)].map((_, n) => talk(n)),
    },
    scenes: [...Array(scenes)].map((_, n) => ({ id: `scene-${n}`, name: `Scene ${n}`, entities: [...Array(things)].map((_, i) => thing(i + 1)) })),
    cinematics: [...Array(cinematics)].map((_, n) => film(n)),
    entryScene: 'scene-0',
    variables: [...Array(variables)].map((_, n) => ({ id: n < 40 ? `met_${n}` : `fact_${n}`, type: 'number', start: 0 })),
  };
  nameStory((project.story as unknown as { dialogues: StoryDialogue[] }).dialogues);
  return project;
}
