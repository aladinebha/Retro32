import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import type { RObject } from '@retro32/commands';
import type { CameraTrack, Cinematic, Interpolation, MoveKey, MoveTrack, TextTrack, Track } from '@retro32/protocol/cinematic';
import { GameCore } from '@retro32/runtime';
import {
  addedAt,
  along,
  cameraAt,
  castOf,
  curveOf,
  cutAt,
  filmOf,
  lanesOf,
  momentsOf,
  moved,
  newTracks,
  patched,
  placeAt,
  playFilm,
  projectForFilm,
  putCamera,
  putMove,
  spotAt,
  spotOf,
  textOfFilms,
  timeOf,
  trackFor,
  without,
  withTrack,
} from './film-model.ts';
import { sceneOf } from './project-view.ts';

const root = new URL('../../', import.meta.url).pathname;
const wasm = readFileSync(`${root}dist/wasm/retro32_ffi.wasm`);
/** The recorded game with every kind of item in its cinematics. */
const crossing = JSON.parse(readFileSync(`${root}tests/games/the-crossing/project.json`, 'utf8')) as RObject;

const film = (...tracks: Track[]): Cinematic => ({ id: 'f', scene: 'main', seconds: 10, tracks });
const camera = (...shots: CameraTrack['shots']): CameraTrack => ({ id: 'c', type: 'camera', shots });
const words = (...items: [number, number][]): TextTrack => ({
  id: 't',
  type: 'text',
  entity: 2,
  items: items.map(([time, seconds]) => ({ time, seconds, text: `at ${time}` })),
});
const move = (keys: MoveKey[], interpolation?: Interpolation): MoveTrack => ({
  id: 'm',
  type: 'move',
  entity: 1,
  ...(interpolation ? { interpolation } : {}),
  keys,
});

const small = (tracks: Track[], more: object = {}): RObject =>
  ({
    schemaVersion: 2,
    engineVersion: '0.1.0',
    id: 'small',
    name: 'Small',
    kind: '2d',
    settings: {
      simulation: { fixedStepHz: 60, seed: 1 },
      render2d: { virtualWidth: 320, virtualHeight: 180, displayAspect: [16, 9], pixelSnap: true, scaling: 'integer' },
      input: { actions: {} },
    },
    assets: [],
    entryScene: 'main',
    scenes: [
      {
        id: 'main',
        name: 'Main',
        entities: [
          { id: 1, name: 'Fox', components: { Transform2D: { position: [5, 6] } } },
          { id: 2, name: 'Says', components: { Transform2D: { position: [0, 0] } } },
        ],
      },
    ],
    cinematics: [{ ...film(...tracks), ...more }],
  }) as unknown as RObject;

test('between two keys the studio has a thing where the engine has it, for each way to go from key to key', async () => {
  const core = await GameCore.fromBytes(wasm);
  const keys: MoveKey[] = [
    { time: 0.5, position: [0, 0], rotation: 0 },
    { time: 1.25, position: [40, -10] },
    { time: 4, position: [40, 90], rotation: 1.5 },
    { time: 9, position: [-60, 100], rotation: 0.25 },
  ];
  for (const how of ['smooth', 'linear', 'step'] as const) {
    const track = move(keys, how);
    core.load(JSON.stringify(small([track])));
    for (const t of [0, 0.5, 0.9, 1.25, 2, 3.3, 4, 6.7, 8.95, 9, 10]) {
      core.showCinematic(0, t);
      const reply = JSON.parse(core.scriptCall(JSON.stringify({ op: 'inspect', fields: ['Transform2D'], ids: [1] })));
      const { position, rotation } = reply.entities[0].components.Transform2D as { position: number[]; rotation: number };
      const mine = placeAt(track, undefined, t);
      for (const [a, b] of [
        [mine.position?.[0], position[0]],
        [mine.position?.[1], position[1]],
        [mine.rotation, rotation],
      ] as [number, number][])
        assert.ok(Math.abs(a - b) < 1e-3, `${how} at ${t}: the studio has ${JSON.stringify(mine)}, the engine ${JSON.stringify({ position, rotation })}`);
    }
  }
});

test('a curve only knows the keys that say something about it', () => {
  const keys = [{ time: 0, zoom: 1 }, { time: 1 }, { time: 2, zoom: 3 }];
  assert.deepEqual(curveOf(keys, 'zoom'), [
    [0, [1]],
    [2, [3]],
  ]);
  assert.deepEqual(along(curveOf(keys, 'zoom'), 1, 'linear'), [2]);
  assert.equal(along(curveOf(keys, 'centre'), 1), undefined);
});

test('the picture of every cinematic of the recorded game loads in the engine on its own, also with a changed track', async () => {
  const core = await GameCore.fromBytes(wasm);
  for (const id of ['crossing', 'the-hall']) {
    const c = filmOf(crossing, id) as Cinematic;
    const alone = projectForFilm(crossing, c);
    core.load(JSON.stringify(alone));
    core.showCinematic(0, c.seconds / 2);
    assert.deepEqual(
      (alone.scenes as { id: string }[]).map((s) => s.id),
      [c.scene],
    );
    const [track] = c.tracks as [CameraTrack];
    const changed = putCamera(track, 0.77, cameraAt(track.shots[0] as CameraTrack['shots'][number], 0.77)).track;
    core.load(JSON.stringify(projectForFilm(crossing, c, changed)));
  }
});

test('"In the game" begins with the cinematic, whatever else opens the scene, and leaves the project as it is', async () => {
  const before = JSON.stringify(crossing);
  const copy = playFilm(crossing, 'the-hall') as RObject;
  assert.equal(JSON.stringify(crossing), before);
  assert.equal(copy.entryScene, 'hall');
  assert.equal(filmOf(copy, 'the-hall')?.opens, true);
  (await GameCore.fromBytes(wasm)).load(JSON.stringify(copy));
  assert.equal(playFilm(crossing, 'nothing'), undefined);
});

test('a camera has a lane for its shots and one for its keys, and a key that is never seen is not on it', () => {
  const c = film(
    camera({ time: 0, keys: [{ time: 0, centre: [0, 0] }, { time: 2 }, { time: 5, zoom: 2 }] }, { time: 4, name: 'Near', keys: [{ time: 0, centre: [9, 9] }] }),
  );
  const [shots, keys] = lanesOf(c, undefined, { track: 'c', item: 0, key: 1 }, () => undefined);
  assert.deepEqual(
    shots?.marks.map((m) => [m.label, m.time, m.seconds, m.on]),
    [
      ['Shot 1', 0, 4, false],
      ['Near', 4, 6, false],
    ],
  );
  assert.deepEqual(
    keys?.marks.map((m) => [m.id, m.time, m.on]),
    [
      ['0.0', 0, false],
      ['0.1', 2, true],
      ['1.0', 4, false],
    ],
  );
  assert.deepEqual(spotOf(keys?.id ?? '', '0.1'), { track: 'c', item: 0, key: 1 });
  assert.equal(timeOf(c, { track: 'c', item: 1, key: 0 }), 4);
});

test('every mark of the recorded game stands where its spot says it is', () => {
  for (const id of ['crossing', 'the-hall']) {
    const c = filmOf(crossing, id) as Cinematic;
    for (const lane of lanesOf(c, sceneOf(crossing, c.scene), {}, castOf(crossing))) {
      assert.ok(lane.id.endsWith('/keys') || lane.label !== '', lane.id);
      for (const mark of lane.marks) assert.equal(timeOf(c, spotOf(lane.id, mark.id)), mark.time, `${lane.id} ${mark.id}`);
    }
  }
});

test('what is at a moment: the shot or the clip that goes on, a line only while it is seen, an event only when it happens', () => {
  const c = film(camera({ time: 0, keys: [{ time: 0, centre: [0, 0] }, { time: 3 }] }), words([1, 2]), {
    id: 'e',
    type: 'event',
    items: [{ time: 5, type: 'event', name: 'x' }],
  } as Track);
  const at = (i: number, t: number) => spotAt(c, c.tracks[i] as Track, t);
  assert.deepEqual(at(0, 3), { track: 'c', item: 0, key: 1 });
  assert.deepEqual(at(0, 7), { track: 'c', item: 0 });
  assert.deepEqual(at(1, 2), { track: 't', item: 0 });
  assert.deepEqual(at(1, 3.5), { track: 't' });
  assert.deepEqual(at(2, 5), { track: 'e', item: 0 });
  assert.deepEqual(at(2, 5.5), { track: 'e' });
  assert.deepEqual(momentsOf(c), [0, 1, 3, 5]);
  assert.deepEqual(momentsOf(c, 't'), [1, 3]);
});

test('a line is put where there is room for it, as near as possible to where the hand let go', () => {
  const c = film(words([0, 2], [2, 2], [7, 3]));
  const to = (item: number, time: number, seconds?: number) => {
    const m = moved(c, { track: 't', item }, { time, ...(seconds === undefined ? {} : { seconds }) });
    return (m?.track as TextTrack | undefined)?.items.map((x) => [x.time, x.seconds]);
  };
  assert.deepEqual(to(0, 3.2), [
    [2, 2],
    [4, 2],
    [7, 3],
  ]);
  assert.deepEqual(to(1, 6.5)?.[1], [5, 2], 'it stops at the line after it');
  assert.equal(to(2, 1, 9), undefined, 'there is no gap for so long a line');
});

test('two keys never come to stand on one moment, and the first key of a shot keeps saying where the camera is', () => {
  const c = film(
    move([
      { time: 1, position: [0, 0] },
      { time: 2, position: [1, 1] },
    ]),
    camera({
      time: 1,
      keys: [
        { time: 0, centre: [3, 4] },
        { time: 2, zoom: 2 },
      ],
    }),
  );
  const m = moved(c, { track: 'm', item: 0 }, { time: 2 })?.track as MoveTrack;
  assert.deepEqual(
    m.keys.map((k) => k.time),
    [2, 2.05],
  );
  // The key without a place goes before the one that has it.
  const shot = (moved(c, { track: 'c', item: 0, key: 0 }, { time: 5 })?.track as CameraTrack).shots[0];
  assert.deepEqual(shot?.keys, [
    { time: 2, zoom: 2, centre: [3, 4] },
    { time: 4, centre: [3, 4] },
  ]);
});

test('what is taken away: a key, a shot, and the last shot only with its track', () => {
  const two = camera(
    {
      time: 0,
      keys: [
        { time: 0, centre: [0, 0] },
        { time: 1, zoom: 2 },
      ],
    },
    { time: 5, keys: [{ time: 0, centre: [9, 9] }] },
  );
  assert.equal((without(two, { track: 'c', item: 0, key: 1 })?.track as CameraTrack).shots[0]?.keys.length, 1);
  const one = without(two, { track: 'c', item: 0 })?.track as CameraTrack;
  assert.equal(one.shots.length, 1);
  assert.equal(without(one, { track: 'c', item: 0 }), undefined);
  assert.deepEqual((without(words([1, 1]), { track: 't', item: 0 })?.track as TextTrack).items, []);
});

test('a drag makes a key at the moment or changes the one that is there, and before the first shot it makes a shot', () => {
  const track = camera({ time: 2, keys: [{ time: 0, centre: [0, 0] }] });
  const once = putCamera(track, 4, { centre: [10.12345, 0] });
  assert.deepEqual(once.spot, { track: 'c', item: 0, key: 1 });
  assert.deepEqual((once.track as CameraTrack).shots[0]?.keys[1], { time: 2, centre: [10.123, 0] });
  const twice = putCamera(once.track as CameraTrack, 4, { zoom: 2 });
  assert.deepEqual((twice.track as CameraTrack).shots[0]?.keys[1], { time: 2, centre: [10.123, 0], zoom: 2 });
  assert.equal((putCamera(track, 1, { centre: [1, 1] }).track as CameraTrack).shots.length, 2);
  assert.equal(cutAt(track, 2, { centre: [1, 1] }), undefined, 'a shot begins there already');
  assert.deepEqual(putMove(move([]), 3, { position: [1, 2] }).spot, { track: 'm', item: 0 });
  assert.deepEqual(track.shots[0]?.keys, [{ time: 0, centre: [0, 0] }], 'what it is given stays as it was');
});

test('a value is written into the item or the key, and null takes it away', () => {
  const track = camera({ time: 0, follow: 1, shake: { strength: 2 }, keys: [{ time: 0, centre: [0, 0], zoom: 2 }] } as CameraTrack['shots'][number]);
  const shot = (patch: Record<string, unknown>, key?: number) =>
    (patched(track, { track: 'c', item: 0, key }, patch) as CameraTrack).shots[0] as unknown as Record<string, unknown>;
  assert.deepEqual(shot({ shake: { speed: 4 } }).shake, { strength: 2, speed: 4 });
  assert.equal('follow' in shot({ follow: null }), false);
  assert.deepEqual(shot({ zoom: null }, 0).keys, [{ time: 0, centre: [0, 0] }]);
});

test('each kind of track can be begun and loads in the engine, and a scene without a text gets words too', async () => {
  const core = await GameCore.fromBytes(wasm);
  const c = filmOf(crossing, 'crossing') as Cinematic;
  const bare = { ...c, tracks: [] };
  const project = { ...crossing, cinematics: [bare] } as unknown as RObject;
  const kinds = newTracks(project, bare);
  assert.deepEqual(
    kinds.map((k) => k.type),
    ['camera', 'camera', 'move', 'clip', 'text', 'sound', 'show', 'look', 'event'],
  );
  for (const k of kinds) {
    const made = trackFor(
      project,
      bare,
      k,
      k.things?.[0]?.id,
      1.5,
      k.view === '3d' ? { eye: [0, 2, 5], target: [0, 0, 0], fovY: 60 } : { centre: [0, 0], zoom: 1 },
    );
    assert.ok(!('problem' in made), JSON.stringify(made));
    core.load(JSON.stringify(projectForFilm(project, withTrack(bare, made.track))));
    assert.ok(k.type === 'camera' || timeOf(withTrack(bare, made.track), made.spot) === 1.5, k.type);
  }
  assert.ok(newTracks(small([]), film()).some((k) => k.type === 'text'));
  assert.equal(textOfFilms(small([words([0, 1])]), 'main'), 2);
  assert.equal(textOfFilms(small([]), 'main'), undefined);
});

test('what cannot be added is said, and something that is there already is chosen', () => {
  const project = small([]);
  const refused = addedAt(project, film(words([0, 10])), words([0, 10]), 4, undefined);
  assert.match('problem' in refused ? refused.problem : '', /no room for another line/);
  const sound = addedAt(project, film(), { id: 's', type: 'sound', items: [] } as unknown as Track, 1, undefined);
  assert.match('problem' in sound ? sound.problem : '', /no sound yet/);
  const there = move([{ time: 1, position: [0, 0] }]);
  assert.deepEqual(addedAt(project, film(there), there, 1, undefined), { track: there, spot: { track: 'm', item: 0 } });
});
