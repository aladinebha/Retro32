/**
 * Star Catcher, the 2D game the exit scenario has an agent build: stars fall from the top of the screen, the player
 * walks along the ground to catch five of them, and three that reach the ground lose the game.
 * The scripts are in examples/star-catcher/scripts (what the agent wrote); this file holds what the agent did with the commands.
 */

import type { Command, GameDef, PlayResult } from './session.ts';
import type { Agent, JsonObject } from './stack.ts';

const hud = (name: string, x: number, y: number, frame: number): Command => ({
  method: 'entity.create',
  params: {
    scene: 'main',
    name,
    components: {
      Transform2D: { position: [x, y], scale: [2, 2] },
      SpriteRenderer: { atlas: 'font', frame, space: 'screen', layer: 10, pivot: [0, 0] },
    },
  },
});

function build(): Command[] {
  const commands: Command[] = [];
  for (const id of ['hero', 'coin', 'font', 'banner', 'level']) commands.push({ method: 'asset.add', params: { id, kind: 'atlas', source: `builtin:${id}` } });
  commands.push({ method: 'scene.update', params: { id: 'main', environment: { clearColor: '#16213e' } } });
  commands.push({
    method: 'prefab.set',
    params: {
      id: 'star',
      name: 'Star',
      components: {
        Transform2D: {},
        SpriteRenderer: { atlas: 'coin', frame: 0, layer: 3, pivot: [8, 8] },
        SpriteAnimator: { clip: 'spin', clips: { spin: { frames: [0, 1, 2, 3, 2, 1], fps: 8 } } },
        Collider2D: { shape: 'circle', radius: 6, trigger: true },
        Tags: ['star'],
        Script: { script: 'faller-script', props: { speed: 70 } },
      },
    },
  });
  commands.push({
    method: 'entity.create',
    params: {
      scene: 'main',
      name: 'Player',
      components: {
        Transform2D: { position: [160, 192] },
        SpriteRenderer: { atlas: 'hero', frame: 0, layer: 3 },
        SpriteAnimator: { clip: 'idle', clips: { idle: { frames: [0], fps: 1 }, walk: { frames: [0, 1, 2, 3], fps: 10 } } },
        Collider2D: { shape: 'rect', size: [20, 28], offset: [0, -14] },
        Script: { script: 'catcher-script', props: { speed: 140 } },
      },
    },
  });
  commands.push({
    method: 'entity.create',
    params: {
      scene: 'main',
      name: 'Director',
      components: { Transform2D: { position: [0, 0] }, Script: { script: 'director-script', props: { interval: 45 } } },
    },
  });
  // The screen: stars caught, a slash, the goal, and a cross with the misses.
  commands.push(hud('HUD caught', 8, 8, 0), hud('HUD slash', 24, 8, 10), hud('HUD goal', 40, 8, 5), hud('HUD x', 264, 8, 38), hud('HUD misses', 280, 8, 0));
  commands.push({
    method: 'entity.create',
    params: {
      scene: 'main',
      name: 'Clear banner',
      components: {
        Transform2D: { position: [112, 96] },
        SpriteRenderer: { atlas: 'banner', frame: 0, space: 'screen', layer: 10, pivot: [0, 0], visible: false },
      },
    },
  });
  for (let i = 0; i < 10; i++) {
    commands.push({
      method: 'entity.create',
      params: {
        scene: 'main',
        name: `Ground ${i + 1}`,
        components: { Transform2D: { position: [16 + 32 * i, 224] }, SpriteRenderer: { atlas: 'level', frame: 0, layer: 1 } },
      },
    });
  }
  // `coin` is the picture of the star already, so the sound has a name of its own.
  for (const [id, preset] of Object.entries({ 'coin-sound': 'coin', lose: 'lose', calm: 'calm', victory: 'victory', defeat: 'defeat' }))
    commands.push({ method: 'sound.make', params: { id, preset } });
  commands.push({ method: 'scene.update', params: { id: 'main', sound: { music: 'calm' } } });
  return commands;
}

interface StateEntity {
  name: string;
  components: { Transform2D: { position: [number, number] } };
}

/** Looks at where the stars are, walks under the lowest one, and does it again every six steps. */
async function play(agent: Agent): Promise<PlayResult> {
  let decisions = 0;
  for (; decisions < 200; ) {
    const state = await agent.must('runtime.state', { has: 'Collider2D', fields: ['Transform2D'], limit: 25 });
    decisions++;
    const status = state.status as JsonObject;
    if (status.won === true || status.lost === true) break;
    const entities = state.entities as unknown as StateEntity[];
    const player = entities.find((e) => e.name === 'Player');
    const stars = entities.filter((e) => e.name === 'Star').map((e) => e.components.Transform2D.position);
    let move = 0;
    if (player && stars.length) {
      const target = stars.reduce((a, b) => (b[1] > a[1] ? b : a));
      move = Math.max(-127, Math.min(127, Math.round((target[0] - player.components.Transform2D.position[0]) * 8)));
    }
    await agent.must('runtime.step', { ticks: 6, move: [move, 0] });
  }
  const end = await agent.must('runtime.status', {});
  const status = end.status as JsonObject;
  return {
    status,
    decisions,
    summary: `${decisions} looks at the game, ${String(end.tick)} ticks, caught ${String(status.caught)} stars and missed ${String(status.misses)}`,
  };
}

export const starCatcher: GameDef = {
  id: 'star-catcher',
  name: 'Star Catcher',
  kind: '2d',
  winDescription: 'The agent catches five stars before three reach the ground, and the game says it is won.',
  variables: { caught: 'int', misses: 'int', won: 'bool', lost: 'bool' },
  scripts: [
    { file: 'catcher.ts', asset: 'catcher-script' },
    { file: 'faller.ts', asset: 'faller-script' },
    { file: 'director.ts', asset: 'director-script' },
  ],
  build,
  play,
  tests: (replay) => [
    {
      name: 'win-by-catching-five',
      test: {
        description: 'The recorded playthrough catches five stars before three get past, and the game says it is won.',
        steps: [
          {
            name: 'play the recorded run',
            sequence: replay.sequence,
            assert: [
              { var: 'won', equals: true },
              { var: 'caught', gte: 5 },
              { var: 'lost', equals: false },
              { status: 'won', equals: true },
            ],
          },
        ],
      },
    },
    {
      name: 'lose-when-idle',
      test: {
        description: 'A player who does nothing lets three stars reach the ground and loses.',
        steps: [
          {
            name: 'wait for the third miss',
            ticks: 900,
            until: [{ var: 'lost', equals: true }],
            assert: [
              { var: 'lost', equals: true },
              { var: 'misses', equals: 3 },
              { var: 'won', equals: false },
              { var: 'caught', equals: 0 },
              { event: { kind: 'sound', b: 'lose' } },
              { event: { kind: 'sound', b: 'defeat' } },
            ],
          },
        ],
      },
    },
    {
      name: 'stars-keep-coming',
      test: {
        description: 'A star appears at the start and another every 45 ticks.',
        steps: [
          { name: 'the first star', ticks: 1, assert: [{ count: { tag: 'star' }, equals: 1 }] },
          { name: 'the second star', ticks: 45, assert: [{ count: { tag: 'star' }, equals: 2 }, { tick: { gte: 46 } }] },
        ],
      },
    },
  ],
  bug: { script: 'director.ts', from: 'const WIN_AT = 5;', to: 'const WIN_AT = 6;', failing: 'win-by-catching-five' },
};
