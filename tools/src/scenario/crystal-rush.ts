/**
 * Crystal Rush, the 3D game the exit scenario has an agent build: collect five crystals in an arena in 25 seconds
 * while a sentinel patrols across it. Touching the sentinel sends the player back to the start and costs two seconds.
 * The scripts are in examples/crystal-rush/scripts (what the agent wrote); this file holds what the agent did with the commands.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Command, GameDef, PlayResult, SessionContext } from './session.ts';
import { filesOf } from './session.ts';
import type { Agent, JsonObject } from './stack.ts';

type Vec3 = [number, number, number];

const entity = (name: string, components: JsonObject, parent?: number): Command => ({
  method: 'entity.create',
  params: { scene: 'main', name, components, ...(parent === undefined ? {} : { parent }) },
});

const screen = (name: string, x: number, y: number, atlas: string, frame: number, extra: JsonObject = {}): Command =>
  entity(name, {
    Transform2D: { position: [x, y] },
    SpriteRenderer: { atlas, frame, space: 'screen', layer: 10, pivot: [0, 0], ...extra },
  });

const PLAYER = 3;
const PLAYER_HEAD = 5;

function build(): Command[] {
  const c: Command[] = [];
  for (const [id, kind, extra] of [
    ['cube', 'mesh', {}],
    ['plane', 'mesh', {}],
    ['gem', 'mesh', {}],
    ['crate', 'texture', {}],
    ['checker', 'texture', { repeat: true }],
    ['font', 'atlas', {}],
    ['banner', 'atlas', {}],
  ] as [string, string, JsonObject][])
    c.push({ method: 'asset.add', params: { id, kind, source: `builtin:${id}`, ...extra } });
  c.push({ method: 'scene.update', params: { id: 'main', environment: { clearColor: '#1d2b4f', fogColor: '#1d2b4f', fogNear: 14, fogFar: 34 } } });

  // The player is created first, so it gets the next id (3) and the camera can follow it.
  c.push(
    entity('Player', {
      Transform3D: { position: [0, 0, 7] },
      Collider3D: { shape: 'box', size: [0.7, 1.3, 0.7], offset: [0, 0.65, 0] },
      CharacterController3D: { speed: 5.5, acceleration: 40, jumpSpeed: 8, gravity: 20, maxFallSpeed: 25, turnSpeed: 14, coyoteTime: 0.1 },
      Tags: ['player'],
      Script: { script: 'runner' },
    }),
    entity('Player body', { Transform3D: { position: [0, 0.45, 0], scale: [0.6, 0.8, 0.6] }, MeshRenderer: { mesh: 'cube', tint: '#2f8fff' } }, PLAYER),
    entity('Player head', { Transform3D: { position: [0, 1.05, 0], scale: [0.45, 0.45, 0.45] }, MeshRenderer: { mesh: 'cube', tint: '#ffd9b0' } }, PLAYER),
    entity(
      'Player visor',
      { Transform3D: { position: [0, 0.05, -0.5], scale: [0.8, 0.25, 0.1] }, MeshRenderer: { mesh: 'cube', tint: '#232a66' } },
      PLAYER_HEAD,
    ),
  );
  c.push(
    {
      method: 'component.set',
      params: {
        scene: 'main',
        entity: 1,
        name: 'Camera3D',
        value: { follow: PLAYER, offset: [0, 7, 9], lookOffset: [0, 0.5, 0], fovY: 58, near: 0.1, far: 60 },
      },
    },
    { method: 'component.set', params: { scene: 'main', entity: 1, name: 'Transform3D', value: { position: [0, 8, 16] } } },
    {
      method: 'component.set',
      params: { scene: 'main', entity: 2, name: 'Light', value: { direction: [-0.5, -1, -0.35], color: '#fff1d6', ambient: '#5a5f80' } },
    },
  );

  // The arena: a floor, four low walls, crates and a pillar.
  c.push(
    entity('Floor', {
      Transform3D: { scale: [18, 1, 18] },
      MeshRenderer: { mesh: 'plane', texture: 'checker' },
      Collider3D: { shape: 'box', size: [18, 1, 18], offset: [0, -0.5, 0] },
    }),
  );
  const walls: [string, Vec3, Vec3][] = [
    ['Wall north', [0, 0.4, -9.25], [18.5, 0.8, 0.5]],
    ['Wall south', [0, 0.4, 9.25], [18.5, 0.8, 0.5]],
    ['Wall west', [-9.25, 0.4, 0], [0.5, 0.8, 18]],
    ['Wall east', [9.25, 0.4, 0], [0.5, 0.8, 18]],
  ];
  for (const [name, position, size] of walls)
    c.push(entity(name, { Transform3D: { position, scale: size }, MeshRenderer: { mesh: 'cube', tint: '#8a7f6a' }, Collider3D: { shape: 'box', size } }));
  const crates: [string, Vec3][] = [
    ['Crate 1', [-3, 0.5, 4]],
    ['Crate 2', [3, 0.5, 4.5]],
    ['Crate 3', [-3.5, 0.5, -2.5]],
    ['Crate 4', [3.5, 0.5, -3]],
  ];
  for (const [name, position] of crates)
    c.push(entity(name, { Transform3D: { position }, MeshRenderer: { mesh: 'cube', texture: 'crate' }, Collider3D: { shape: 'box', size: [1, 1, 1] } }));
  c.push(
    entity('Pillar', {
      Transform3D: { position: [0, 1.5, -3.5], scale: [0.8, 3, 0.8] },
      MeshRenderer: { mesh: 'cube', tint: '#b0a890' },
      Collider3D: { shape: 'box', size: [0.8, 3, 0.8] },
    }),
  );

  // Five crystals that spin and bob (a keyframe clip, no script) and are collected by touching them.
  const spin = {
    clip: 'spin',
    startTime: 'random',
    clips: {
      spin: {
        duration: 2,
        tracks: [
          {
            property: 'yaw',
            keys: [
              [0, 0],
              [2, 6.2831853],
            ],
          },
          {
            property: 'position.y',
            keys: [
              [0, 0],
              [1, 0.15],
              [2, 0],
            ],
          },
        ],
      },
    },
  };
  const crystals: [Vec3, string][] = [
    [[-6.5, 0.9, 3.5], '#ff4060'],
    [[6.5, 0.9, 3.5], '#40a0ff'],
    [[-5.5, 0.9, -5], '#50e070'],
    [[5.5, 0.9, -5.5], '#ffd040'],
    [[0, 0.9, -7.5], '#c060ff'],
  ];
  for (const [i, [position, tint]] of crystals.entries()) {
    c.push(
      entity(`Crystal ${i + 1}`, {
        Transform3D: { position, scale: [0.6, 0.6, 0.6] },
        MeshRenderer: { mesh: 'gem', tint },
        Collider3D: { shape: 'sphere', radius: 0.7, trigger: true },
        Tags: ['crystal'],
        AnimationPlayer: spin,
      }),
    );
  }

  // The sentinel, the rules and the screen.
  c.push(
    entity('Sentinel', {
      Transform3D: { position: [0, 0.5, 0.5] },
      MeshRenderer: { mesh: 'cube', tint: '#e03030' },
      Collider3D: { shape: 'box', size: [1.2, 1.2, 1.2], trigger: true },
      Tags: ['sentinel'],
      Script: { script: 'sentinel', props: { range: 7, period: 300 } },
    }),
    entity('Director', { Transform3D: { position: [0, 0, 0] }, Script: { script: 'director', props: { seconds: 25 } } }),
    screen('HUD label', 8, 8, 'banner', 2),
    screen('HUD collected', 48, 8, 'font', 0),
    screen('HUD slash', 56, 8, 'font', 10),
    screen('HUD total', 64, 8, 'font', 5),
    screen('HUD tens', 280, 8, 'font', 2),
    screen('HUD ones', 288, 8, 'font', 5),
    screen('HUD clear', 160, 100, 'banner', 0, { pivot: [48, 8], visible: false }),
    screen('HUD press', 160, 124, 'banner', 1, { pivot: [44, 4], visible: false }),
  );
  // "LOSE", letter by letter: the font atlas has the digits, a few signs and then A to Z from frame 15.
  const lose: [string, number][] = [
    ['L', 26],
    ['O', 29],
    ['S', 33],
    ['E', 19],
  ];
  for (const [i, [letter, frame]] of lose.entries()) {
    c.push(
      entity(`HUD lose ${letter}`, {
        Transform2D: { position: [128 + 16 * i, 100], scale: [2, 2] },
        SpriteRenderer: { atlas: 'font', frame, space: 'screen', layer: 10, pivot: [0, 0], visible: false },
        Tags: ['lose-letter'],
      }),
    );
  }
  // Enter starts a new game once this one is over.
  c.push({ method: 'project.update', params: { settings: { input: { actions: { confirm: { keys: ['Enter'] } } } } } });
  for (const id of ['coin', 'hit', 'battle', 'victory', 'defeat']) c.push({ method: 'sound.make', params: { id, preset: id } });
  c.push({ method: 'scene.update', params: { id: 'main', sound: { music: 'battle' } } });
  return c;
}

interface Seen {
  id: number;
  components: { Transform3D: { position: Vec3 } };
}

/**
 * Walks the route that collects the crystals one after the other: the two near the start, along the lane in front of the
 * crates, across the sentinel's row once (waiting until the sentinel is far away), then the three at the back.
 */
async function play(agent: Agent): Promise<PlayResult> {
  const idOf = async (name: string): Promise<number> => {
    const r = await agent.must('runtime.state', { name, fields: [], status: false, vars: false });
    const first = (r.entities as unknown as { id: number }[])[0];
    if (!first) throw new Error(`there is no entity named ${name} in the running game`);
    return first.id;
  };
  const player = await idOf('Player');
  const sentinel = await idOf('Sentinel');
  const route: { name: string; p: [number, number]; r: number; gate?: boolean }[] = [
    { name: 'crystal 1', p: [-6.5, 3.5], r: 0.8 },
    { name: 'west lane', p: [-5.5, 2.4], r: 0.4 },
    { name: 'east lane', p: [5.5, 2.4], r: 0.4 },
    { name: 'crystal 2', p: [6.5, 3.5], r: 0.8 },
    { name: 'cross', p: [6.2, -2.8], r: 0.4, gate: true },
    { name: 'crystal 4', p: [5.5, -5.5], r: 0.8 },
    { name: 'crystal 5', p: [0, -7.5], r: 0.8 },
    { name: 'crystal 3', p: [-5.5, -5], r: 0.8 },
  ];
  let leg = 0;
  let waited = 0;
  let decisions = 0;
  for (; decisions < 400; ) {
    const state = await agent.must('runtime.state', { ids: [player, sentinel], fields: ['Transform3D'] });
    decisions++;
    const status = state.status as JsonObject;
    if (status.won === true || status.lost === true) break;
    const seen = state.entities as unknown as Seen[];
    const at = seen.find((e) => e.id === player)?.components.Transform3D.position;
    const guard = seen.find((e) => e.id === sentinel)?.components.Transform3D.position;
    if (!at || !guard) throw new Error('the player or the sentinel is not in the game any more');
    const next = route[leg];
    if (!next) {
      await agent.must('runtime.step', { ticks: 6 });
      continue;
    }
    const dx = next.p[0] - at[0];
    const dz = next.p[1] - at[2];
    const distance = Math.hypot(dx, dz);
    if (distance < next.r) {
      leg++;
      continue;
    }
    // The sentinel's row is crossed only when it is far enough away to the side.
    if (next.gate && at[2] > 1.9 && Math.abs(guard[0] - at[0]) < 6.5) {
      waited += 6;
      await agent.must('runtime.step', { ticks: 6 });
      continue;
    }
    const slow = Math.min(1, distance / 0.8);
    await agent.must('runtime.step', {
      ticks: distance < 1.5 ? 3 : 6,
      move: [Math.round((dx / distance) * 127 * slow), Math.round((-dz / distance) * 127 * slow)],
    });
  }
  const end = await agent.must('runtime.status', {});
  const status = end.status as JsonObject;
  return {
    status,
    decisions,
    summary: `${decisions} looks at the game, ${String(end.tick)} ticks, collected ${String(status.collected)} of ${String(status.total)} crystals, ${String(status.hits)} hits, waited ${waited} ticks for the sentinel`,
  };
}

/** The agent changes its mind about a draft script: taking a file off the disk needs a person to approve it. */
async function approval(ctx: SessionContext): Promise<void> {
  const { report, agent, stack, folder, section } = ctx;
  const draft = 'scripts/notes-draft.ts';
  await agent.must('script.write', {
    path: draft,
    source:
      '/** A draft for a bonus room that never made it into the game. */\nimport { Behavior } from "retro32";\n\nexport default class BonusRoom extends Behavior {\n  onStart(): void {}\n}\n',
  });
  const first = await agent.must('project.save', {});
  report.check(
    section,
    'the first save of a new folder needs no approval',
    first.saved === true && first.removed === 0,
    `${String(first.files)} files written`,
  );
  await agent.must('script.delete', { path: draft });
  const asked = await agent.call('project.save', {});
  const confirmation = (asked.error?.data as { confirmation?: { id: string; state: string; summary: string } } | undefined)?.confirmation;
  report.check(
    section,
    'deleting a file from disk asks for a person: project.save answers CONFIRMATION_REQUIRED and changes nothing',
    asked.error?.code === 'CONFIRMATION_REQUIRED' && confirmation?.state === 'pending' && filesOf(folder).includes(draft),
    confirmation ? `request ${confirmation.id}: ${confirmation.summary}` : (asked.error?.message ?? 'it was not refused'),
  );
  if (!confirmation) return;
  const early = await agent.call('project.save', { confirmation: confirmation.id });
  report.check(
    section,
    'repeating the call before anyone approved still changes nothing',
    early.error?.code === 'CONFIRMATION_REQUIRED' && filesOf(folder).includes(draft),
    early.error?.code ?? 'it went through',
  );
  const prompt = stack.host.out.slice(stack.host.out.lastIndexOf('APPROVAL NEEDED'));
  report.check(
    section,
    'the host console shows the person what is asked and by whom',
    prompt.startsWith(`APPROVAL NEEDED [${confirmation.id}]: project.save, asked by session relay:s-`) &&
      prompt.includes(draft) &&
      /\n {2}call: \{\}\n/.test(prompt),
    prompt.split('\n').slice(0, 3).join(' | '),
  );
  await stack.answer('y');
  const done = await agent.call('project.save', { confirmation: confirmation.id });
  report.check(
    section,
    'after the person typed y (typed by this script, standing in for the person) the same call deletes the file',
    done.ok && done.value.removed === 1 && !filesOf(folder).includes(draft),
    done.ok ? `removed ${String(done.value.removed)} file, ${String(done.value.files)} files remain` : (done.error?.message ?? 'refused'),
  );

  // Losing work asks too: the agent takes the sentinel out of the scene and saves; the host asks; the person says no; the disk is as it was.
  const projectFile = join(folder, 'scenes/main.json');
  const before = readFileSync(projectFile, 'utf8');
  const found = await agent.must('entity.list', { scene: 'main', name: 'Sentinel' });
  const sentinelId = (found.entities as { id: number }[])[0]?.id;
  if (sentinelId === undefined) {
    report.check(section, 'the scene has a Sentinel to take out', false, 'entity.list found none');
    return;
  }
  await agent.must('entity.delete', { scene: 'main', id: sentinelId });
  const lossy = await agent.call('project.save', {});
  const loss = (lossy.error?.data as { confirmation?: { id: string; state: string; summary: string } } | undefined)?.confirmation;
  report.check(
    section,
    'a save that would lose an entity asks a person and names it: project.save answers CONFIRMATION_REQUIRED and changes nothing',
    lossy.error?.code === 'CONFIRMATION_REQUIRED' &&
      loss?.state === 'pending' &&
      /removes 1 entity \(.*Sentinel.*\) from scene "main"/.test(loss.summary) &&
      readFileSync(projectFile, 'utf8') === before,
    loss ? `request ${loss.id}: ${loss.summary}` : (lossy.error?.message ?? 'it was not refused'),
  );
  if (!loss) return;
  await stack.answer('n');
  const refused = await agent.call('project.save', { confirmation: loss.id });
  report.check(
    section,
    'after the person typed n (typed by this script, standing in for the person) the same call does not go through and the file on disk is as it was',
    !refused.ok && readFileSync(projectFile, 'utf8') === before,
    refused.error ? `${refused.error.code}: ${refused.error.message.slice(0, 110)}` : 'it went through',
  );
  await agent.must('history.undo', {});
}

export const crystalRush: GameDef = {
  id: 'crystal-rush',
  name: 'Crystal Rush',
  kind: '3d',
  winDescription: "The agent collects the five crystals, crossing the sentinel's row once, and wins with the clock still running.",
  variables: { collected: 'int', total: 'int', hits: 'int', stepsLeft: 'int', won: 'bool', lost: 'bool', spawn: 'list' },
  scripts: [
    { file: 'runner.ts', asset: 'runner' },
    { file: 'sentinel.ts', asset: 'sentinel' },
    { file: 'director.ts', asset: 'director' },
  ],
  build,
  play,
  tests: (replay) => {
    const sentinel = { name: 'Sentinel' };
    const x = (approx: number, tolerance: number): JsonObject => ({ entity: sentinel, component: 'Transform3D', path: '/position/0', approx, tolerance });
    const player = (path: string, approx: number, tolerance: number): JsonObject => ({
      entity: { name: 'Player' },
      component: 'Transform3D',
      path,
      approx,
      tolerance,
    });
    return [
      {
        name: 'collect-all-crystals',
        test: {
          description: 'The recorded playthrough collects all five crystals without touching the sentinel, with time left, and the game says it is won.',
          steps: [
            {
              name: 'play the recorded run',
              sequence: replay.sequence,
              assert: [
                { var: 'won', equals: true },
                { var: 'collected', equals: 5 },
                { var: 'total', equals: 5 },
                { var: 'hits', equals: 0 },
                { var: 'lost', equals: false },
                { var: 'stepsLeft', gt: 900 },
                { status: 'won', equals: true },
                { count: { tag: 'crystal' }, equals: 0 },
                player('/position/1', 0, 0.2),
              ],
            },
          ],
        },
      },
      {
        name: 'time-runs-out',
        test: {
          description: 'A player who does nothing runs out of the 25 seconds and loses; no crystal is collected.',
          steps: [
            {
              name: 'wait for the end',
              ticks: 1600,
              until: [{ var: 'lost', equals: true }],
              every: 10,
              assert: [
                { var: 'lost', equals: true },
                { var: 'stepsLeft', equals: 0 },
                { var: 'collected', equals: 0 },
                { var: 'hits', equals: 0 },
                { var: 'won', equals: false },
                { count: { tag: 'crystal' }, equals: 5 },
                { event: { kind: 'sound', b: 'defeat' } },
              ],
            },
          ],
        },
      },
      {
        name: 'sentinel-patrols',
        test: {
          description: 'The sentinel walks 7 metres to the east, back to the middle and 7 metres to the west, one round trip every 300 steps.',
          steps: [
            { name: 'a quarter of the way: east end', ticks: 75, assert: [x(7, 0.05)] },
            { name: 'half way: back in the middle', ticks: 75, assert: [x(0, 0.3)] },
            { name: 'three quarters: west end', ticks: 75, assert: [x(-7, 0.05)] },
            {
              name: 'the sentinel stays on its row',
              assert: [{ entity: sentinel, component: 'Transform3D', path: '/position/2', approx: 0.5, tolerance: 0.001 }],
            },
          ],
        },
      },
      {
        name: 'sentinel-sends-the-player-home',
        test: {
          description: 'Walking into the sentinel sends the player back to the start and takes two seconds off the clock.',
          steps: [
            { name: 'wait until the sentinel is near the middle', ticks: 80 },
            {
              name: 'walk north across its row',
              ticks: 300,
              move: [0, 127],
              until: [{ var: 'hits', gte: 1 }],
              every: 1,
              assert: [
                { var: 'hits', equals: 1 },
                { var: 'collected', equals: 0 },
                { var: 'lost', equals: false },
                player('/position/2', 7, 0.5),
                player('/position/0', 0, 0.2),
                { var: 'stepsLeft', lt: 1380 },
                { event: { kind: 'sound', b: 'hit' } },
              ],
            },
          ],
        },
      },
      {
        name: 'restart-after-the-end',
        test: {
          description: 'After the clock ran out, Enter starts a fresh game: the clock is full again, all five crystals are back and the game is not lost.',
          steps: [
            { name: 'let the time run out', ticks: 1600, until: [{ var: 'lost', equals: true }], assert: [{ var: 'lost', equals: true }] },
            {
              name: 'press Enter',
              ticks: 3,
              buttons: ['confirm'],
              assert: [
                { var: 'lost', equals: false },
                { var: 'stepsLeft', gte: 1490 },
                { var: 'collected', equals: 0 },
                { count: { tag: 'crystal' }, equals: 5 },
              ],
            },
          ],
        },
      },
    ];
  },
  bug: { script: 'director.ts', from: 'STEPS_PER_SECOND = 60', to: 'STEPS_PER_SECOND = 30', failing: 'collect-all-crystals' },
  extra: approval,
};
