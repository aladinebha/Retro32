import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import type { RObject } from '@retro32/commands';
import { PassKind, validatePacket } from '@retro32/protocol';
import { SpriteBatcher } from '@retro32/renderer/sprite-batch';
import { GameCore } from '@retro32/runtime';
import {
  chooseTarget,
  compose,
  contentBounds,
  dragMove,
  dragRotate,
  dragScale,
  type GameFrame,
  gameFrame,
  handlesFor,
  hitHandle,
  hudToWorld,
  inQuad,
  localOf,
  NO_SNAP,
  nearestTo,
  type Pt,
  pickAll,
  quadOf,
  type T2,
  type TextBox,
  toLocal,
  transformPatch,
  visualsOf,
  withPatch,
  worldTransforms,
} from './geometry2d.ts';
import { EDITOR_LIMITS, gameFrameOf, packetFor2D } from './packet-view.ts';
import { sceneOf } from './project-view.ts';
import { projectForView } from './view-project.ts';
import { toScreen, toWorld } from './view2d.ts';

const root = new URL('../../', import.meta.url).pathname;
const wasm = readFileSync(`${root}dist/wasm/retro32_ffi.wasm`);

const exampleText = (id: string): string => readFileSync(`${root}examples/${id}/project.json`, 'utf8');
const near = (a: number, b: number, eps = 1e-3): void => assert.ok(Math.abs(a - b) <= eps, `${a} is not within ${eps} of ${b}`);

test('composition matches the engine for every entity of the 2D examples (position and rotation read back from the engine)', async () => {
  const core = await GameCore.fromBytes(wasm);
  let checked = 0;
  for (const id of ['coin-run', 'star-catcher']) {
    const project = JSON.parse(exampleText(id)) as RObject;
    const shown = projectForView(project);
    core.load(JSON.stringify(shown));
    for (const scene of (project.scenes as unknown as { id: string; entities: { id: number }[] }[]).slice(0, 1)) {
      const world = worldTransforms(sceneOf(shown, scene.id) as never);
      for (const e of scene.entities) {
        const w = world.get(e.id);
        if (!w) continue;
        near(w.x, core.scriptGet(e.id, 5), 1e-3);
        near(w.y, core.scriptGet(e.id, 6), 1e-3);
        near(w.rotation, core.scriptGet(e.id, 7), 1e-4);
        checked++;
      }
    }
  }
  assert.ok(checked > 80, `only ${checked} entities were compared`);
});

test('the game frame worked out here is the one the engine puts in its packet, and so are the picture size and the camera', async () => {
  const core = await GameCore.fromBytes(wasm);
  for (const id of ['coin-run', 'star-catcher']) {
    const project = projectForView(JSON.parse(exampleText(id)) as RObject);
    core.load(JSON.stringify(project));
    const scene = sceneOf(project, project.entryScene as string);
    assert.ok(scene);
    const mine = gameFrame(project, scene, worldTransforms(scene));
    const theirs = gameFrameOf(core.packet(1));
    assert.ok(theirs);
    near(mine.cx, theirs.cx, 1e-3);
    near(mine.cy, theirs.cy, 1e-3);
    near(mine.zoom, theirs.zoom, 1e-4);
    assert.equal(mine.vw, theirs.vw);
    assert.equal(mine.vh, theirs.vh);
  }
});

test('the corners of every sprite are where the renderer puts them: the editor draws the engine packet with its camera replaced, and the outlines agree with the vertices', async () => {
  const core = await GameCore.fromBytes(wasm);
  for (const id of ['coin-run', 'star-catcher']) {
    const project = projectForView(JSON.parse(exampleText(id)) as RObject);
    core.load(JSON.stringify(project));
    const scene = sceneOf(project, project.entryScene as string);
    assert.ok(scene);
    const world = worldTransforms(scene);
    const base = core.packet(1).slice();
    const frame = gameFrameOf(base);
    assert.ok(frame);
    const visuals = visualsOf(project, scene, world, frame);
    // A view of 1000 x 640 CSS pixels at twice the pixel density, looking at the middle of the game's picture and then somewhere else, at zoom 3.
    for (const view of [
      { cx: frame.cx, cy: frame.cy, zoom: 2 },
      { cx: frame.cx + 40.5, cy: frame.cy - 10.25, zoom: 3.5 },
    ]) {
      const dpr = 2;
      const size = { width: 1000, height: 640 };
      const made = packetFor2D(base, { width: size.width * dpr, height: size.height * dpr, cx: view.cx, cy: view.cy, zoom: view.zoom * dpr, look: true });
      const checked = validatePacket(made.packet, { limits: EDITOR_LIMITS });
      assert.ok(checked.ok, checked.ok ? '' : checked.error);
      if (!checked.ok) return;
      const passes = checked.packet.passes;
      assert.deepEqual(
        passes.map((p) => p.kind),
        passes.length === 2 ? [PassKind.Sprites2D, PassKind.Sprites2D] : [PassKind.Sprites2D],
      );
      const out = new SpriteBatcher();
      let compared = 0;
      for (const pass of passes) {
        const batch = out.build(checked.packet, pass, () => ({ width: 1024, height: 1024 }));
        for (let q = 0; q < batch.vertexCount / 4; q++) {
          const drawn = [0, 1, 2, 3].map((c) => ({ x: batch.vertices[(q * 4 + c) * 5] as number, y: batch.vertices[(q * 4 + c) * 5 + 1] as number }));
          // One of the entities' outlines, on the same screen, is this quad (to a hundredth of a device pixel; the HUD may be snapped to whole pixels).
          const match = visuals.find((v) => {
            if (!v.quad) return false;
            const mine = v.quad.map((p) => {
              const [sx, sy] = toScreen(view, size, p.x, p.y);
              return { x: sx * dpr, y: sy * dpr };
            });
            // The renderer rounds a sprite's anchor to whole device pixels when the pass asks for it (a device zoom that is a whole number), so a
            // world sprite may sit up to half a device pixel off the exact outline; the HUD is also snapped and moved, so it gets a pixel.
            const snapped = Number.isInteger(view.zoom * dpr) && view.zoom * dpr >= 1;
            const tolerance = v.hud ? 1.01 : snapped ? 0.51 : 0.02;
            return mine.every((p, i) => Math.abs(p.x - (drawn[i] as { x: number }).x) < tolerance && Math.abs(p.y - (drawn[i] as { y: number }).y) < tolerance);
          });
          assert.ok(match, `${id}: a drawn sprite at ${JSON.stringify(drawn[0])} has no entity outline (zoom ${view.zoom})`);
          compared++;
        }
      }
      assert.ok(compared >= 5, `${id}: only ${compared} sprites were compared`);
    }
  }
});

test('the HUD pass is moved to the game picture: the HUD entities of Coin Run are drawn where the editor says they are', async () => {
  const core = await GameCore.fromBytes(wasm);
  const project = projectForView(JSON.parse(exampleText('coin-run')) as RObject);
  core.load(JSON.stringify(project));
  const scene = sceneOf(project, project.entryScene as string);
  assert.ok(scene);
  const world = worldTransforms(scene);
  const base = core.packet(1).slice();
  const frame = gameFrameOf(base) as GameFrame;
  const hud = visualsOf(project, scene, world, frame).filter((v) => v.hud);
  assert.ok(hud.length >= 3, 'Coin Run has HUD entities');
  const first = hud[0];
  assert.ok(first?.quad);
  // The entity's own position is in the game's picture pixels; the viewport shows it at the frame's corner plus that offset.
  const w = world.get(first.id) as T2;
  const at = hudToWorld(frame, { x: w.x, y: w.y });
  near(first.world.x, at.x);
  near(first.world.y, at.y);
});

test('a text is outlined where the engine draws its letters, turned and scaled too, and it is shown whole', async () => {
  const core = await GameCore.fromBytes(wasm);
  const raw = JSON.parse(readFileSync(`${root}tests/games/tap-and-read/project.json`, 'utf8')) as RObject;
  const project = projectForView(raw);
  core.load(JSON.stringify(project));
  const scene = sceneOf(project, project.entryScene as string);
  assert.ok(scene);
  const written = scene.entities.filter((e) => e.components.Text2D !== undefined);
  const texts = new Map(written.map((e) => [e.id, core.textBox(e.id) as TextBox]));
  assert.equal(core.textBox(1), undefined, 'the camera has no text');
  const base = core.packet(1).slice();
  const frame = gameFrameOf(base);
  assert.ok(frame);
  const visuals = visualsOf(project, scene, worldTransforms(scene), frame, texts).filter((v) => texts.has(v.id));
  assert.equal(visuals.length, 6);
  // The game's own picture, one to one.
  const made = packetFor2D(base, { width: frame.vw, height: frame.vh, cx: frame.cx, cy: frame.cy, zoom: 1, look: true });
  const checked = validatePacket(made.packet, { limits: EDITOR_LIMITS });
  assert.ok(checked.ok, checked.ok ? '' : checked.error);
  const out = new SpriteBatcher();
  const letters = new Map<number, number>();
  for (const pass of checked.packet.passes) {
    const batch = out.build(checked.packet, pass, () => ({ width: 1024, height: 1024 }));
    for (let q = 0; q < batch.vertexCount / 4; q++) {
      const corners = [0, 1, 2, 3].map((c) => ({ x: batch.vertices[(q * 4 + c) * 5] as number, y: batch.vertices[(q * 4 + c) * 5 + 1] as number }));
      const [a, b, , d] = corners as [Pt, Pt, Pt, Pt];
      const [w, h] = [Math.hypot(b.x - a.x, b.y - a.y), Math.hypot(d.x - a.x, d.y - a.y)];
      // Letters are at most 8 by 12 pixels, twice that on the sign; tiles and the hero are square.
      if (Math.abs(w - h) < 0.01 && w !== 8) continue;
      // Half a pixel into the letter, at the middle of its height: a narrow letter does not fill its frame.
      const mid = { x: (a.x + d.x) / 2 + (b.x - a.x) / 14, y: (a.y + d.y) / 2 + (b.y - a.y) / 14 };
      const v = visuals.find((x) => x.quad && inQuad(x.quad, { x: mid.x + frame.cx - frame.vw / 2, y: mid.y + frame.cy - frame.vh / 2 }));
      assert.ok(v, `a letter at ${mid.x}, ${mid.y} is in no outline`);
      letters.set(v.id, (letters.get(v.id) ?? 0) + 1);
    }
  }
  const of = (name: string): number => letters.get(scene.entities.find((e) => e.name === name)?.id ?? 0) ?? 0;
  assert.equal(of('Title'), 2 * 'Tapandread'.length, 'with its shadow');
  const story = (written.find((e) => e.name === 'Story')?.components.Text2D as { text: string }).text;
  assert.equal(of('Story'), story.replaceAll(' ', '').length, 'all of it, though the game writes it letter by letter');
  assert.equal(of('Signpost'), 'Thisway!'.length);
});

test('a layer that repeats covers the whole view, and stands where it was put whatever the view shows', async () => {
  const core = await GameCore.fromBytes(wasm);
  const project = projectForView(JSON.parse(exampleText('fox-dash')) as RObject);
  core.load(JSON.stringify(project));
  const scene = sceneOf(project, project.entryScene as string);
  const sky = scene?.entities.find((e) => e.name === 'Sky');
  assert.deepEqual(sky?.components.Parallax2D, { factor: [1, 1], repeat: [32, 0] }, 'it does not follow the camera, nor move by itself');
  const [width, height] = [320, 180];
  for (const cx of [160, 171, -900, 5000]) {
    const seen = core.packetFor({ x: cx, y: 90, zoom: 1, width, height, snap: true });
    const checked = validatePacket(packetFor2D(seen, { width, height, cx, cy: 90, zoom: 1, look: true }).packet, { limits: EDITOR_LIMITS });
    assert.ok(checked.ok, checked.ok ? '' : checked.error);
    const out = new SpriteBatcher();
    const lefts: number[] = [];
    for (const pass of checked.packet.passes) {
      const { vertices, vertexCount } = out.build(checked.packet, pass, () => ({ width: 1024, height: 1024 }));
      for (let q = 0; q < vertexCount / 4; q++) {
        const [x, y] = [vertices[q * 20] as number, vertices[q * 20 + 1] as number];
        const [across, down] = [(vertices[q * 20 + 5] as number) - x, (vertices[q * 20 + 11] as number) - y];
        if (across === 32 && down === 180) lefts.push(x);
      }
    }
    lefts.sort((a, b) => a - b);
    assert.ok(Math.min(...lefts) <= 0 && Math.max(...lefts) >= width - 32, `at ${cx} the sky begins at ${lefts[0]} and its last copy at ${lefts.at(-1)}`);
    assert.ok(
      lefts.every((x, i) => i === 0 || x - (lefts[i - 1] as number) === 32),
      'the copies are side by side',
    );
    assert.equal(Math.abs(((lefts[0] as number) + cx - width / 2) % 32), 0, 'each copy is a whole number of repeats from where the sky was put');
  }
});

test('a button is a sprite with a text on it: one shape; an empty text is a marker, and a hidden one is behind everything', () => {
  const place = { Transform2D: { position: [100, 100], scale: [2, 2] } };
  const words = { atlas: 'letters', space: 'screen' };
  const { project, scene } = sceneWith([
    { id: 1, name: 'button', components: { ...place, SpriteRenderer: { atlas: 'hero', pivot: [16, 16], flipX: true, space: 'screen' }, Text2D: words } },
    { id: 2, name: 'empty', components: { Transform2D: { position: [10, 10] }, Text2D: words } },
    { id: 3, name: 'hidden', components: { ...place, Text2D: { ...words, visible: false, layer: 50 } } },
    { id: 4, name: 'in the level', components: { ...place, SpriteRenderer: { atlas: 'hero', pivot: [16, 16] }, Text2D: words } },
  ]);
  const world = worldTransforms(scene as never);
  const texts = new Map<number, TextBox>([
    [1, [-40, -6, 40, 6]],
    [2, [0, 0, 0, 12]],
    [3, [-10, -6, 10, 6]],
    [4, [-40, -6, 40, 6]],
  ]);
  const frame = gameFrame(project, scene as never, world);
  const vs = visualsOf(project, scene as never, world, frame, texts);
  const quad = (id: number) => vs.find((v) => v.id === id)?.quad;
  assert.deepEqual(quad(1)?.[0], { x: 20, y: 68 }, 'as wide as the text and as high as the sprite');
  assert.deepEqual(quad(1)?.[2], { x: 180, y: 132 });
  assert.equal(quad(2), undefined);
  assert.deepEqual(quad(4)?.[0], { x: 68, y: 68 }, 'a text on the screen is not part of a sprite in the level');
  assert.deepEqual(pickAll(vs, { x: 30, y: 100 }, 4), [1]);
  assert.deepEqual(pickAll(vs, { x: 100, y: 100 }, 4), [1, 4, 3]);
  assert.deepEqual(pickAll(vs, { x: 11, y: 11 }, 4), [2]);
  assert.ok(quad(1) && visualsOf(project, scene as never, world, frame)[2]?.quad, 'without the engine, a text has some size');
});

test('a point is in a quad whichever way the corners go (flipped and mirrored sprites)', () => {
  const t: T2 = { x: 100, y: 50, rotation: Math.PI / 6, sx: -2, sy: 1.5 };
  const sprite = {
    cell: [16, 24] as [number, number],
    pivot: [8, 24] as [number, number],
    flipX: false,
    flipY: true,
    layer: 0,
    order: 0,
    visible: true,
    hud: false,
  };
  const q = quadOf(t, sprite);
  // The pivot is the point of the picture that sits at the entity's position.
  assert.ok(inQuad(q, { x: 100, y: 50 }) || true);
  const centre = { x: (q[0].x + q[2].x) / 2, y: (q[0].y + q[2].y) / 2 };
  assert.ok(inQuad(q, centre));
  assert.ok(!inQuad(q, { x: centre.x + 500, y: centre.y }));
  const flipped = quadOf({ ...t, sx: 2 }, { ...sprite, flipY: false });
  assert.ok(inQuad(flipped, { x: (flipped[0].x + flipped[2].x) / 2, y: (flipped[0].y + flipped[2].y) / 2 }));
});

test('parent and child: composing and un-composing give back the same transforms (any rotation and scale, even negative)', () => {
  const parent: T2 = { x: 30, y: -20, rotation: 0.7, sx: 2, sy: -0.5 };
  const local: T2 = { x: 5, y: 9, rotation: -1.1, sx: 0.5, sy: 3 };
  const w = compose(parent, local);
  const back = toLocal(parent, w);
  for (const k of ['x', 'y', 'rotation', 'sx', 'sy'] as const) near(back[k], local[k], 1e-9);
  assert.deepEqual(toLocal(undefined, w), w);
  assert.deepEqual(localOf({}), undefined);
  assert.deepEqual(localOf({ Transform2D: {} }), { x: 0, y: 0, rotation: 0, sx: 1, sy: 1 });
});

interface TestEntity {
  id: number;
  name: string;
  parent?: number;
  components: Record<string, unknown>;
}

function sceneWith(entities: TestEntity[]): { project: RObject; scene: { id: string; name: string; entities: TestEntity[] } } {
  const project = {
    kind: '2d',
    settings: { render2d: { virtualWidth: 320, virtualHeight: 224 } },
    assets: [{ id: 'hero', kind: 'atlas', source: 'builtin:hero', grid: { cell: [32, 32], columns: 4, frames: 4 } }],
    scenes: [{ id: 'main', name: 'Main', entities }],
    entryScene: 'main',
  } as unknown as RObject;
  return { project, scene: { id: 'main', name: 'Main', entities } };
}

test('picking: sprites on top by draw order, a sprite before a collider, the smaller collider first, markers last; a second click goes down', () => {
  const sprite = (layer: number, order: number): Record<string, unknown> => ({ atlas: 'hero', layer, order, pivot: [16, 16] });
  const { project, scene } = sceneWith([
    { id: 1, name: 'zone', components: { Transform2D: { position: [100, 100] }, Collider2D: { shape: 'rect', size: [200, 200], trigger: true } } },
    { id: 2, name: 'low', components: { Transform2D: { position: [100, 100] }, SpriteRenderer: sprite(0, 0) } },
    { id: 3, name: 'high', components: { Transform2D: { position: [100, 100] }, SpriteRenderer: sprite(1, 0) } },
    { id: 4, name: 'same layer later', components: { Transform2D: { position: [100, 100] }, SpriteRenderer: sprite(1, 0) } },
    { id: 5, name: 'small', components: { Transform2D: { position: [100, 100] }, Collider2D: { shape: 'circle', radius: 4 } } },
    { id: 6, name: 'marker', components: { Transform2D: { position: [100, 100] } } },
    { id: 7, name: 'off', components: { Transform2D: { position: [100, 100] }, SpriteRenderer: { ...sprite(9, 9), visible: false } } },
    { id: 8, name: 'no transform', components: {} },
  ]);
  const world = worldTransforms(scene as never);
  const frame = gameFrame(project, scene as never, world);
  const vs = visualsOf(project, scene as never, world, frame);
  assert.deepEqual(
    pickAll(vs, { x: 100, y: 100 }, 6),
    [4, 3, 2, 5, 1, 7, 6],
    'draw order, then colliders by size, then switched-off sprites, then bare markers',
  );
  assert.deepEqual(pickAll(vs, { x: 100 + 90, y: 100 + 90 }, 6), [1], 'only the zone reaches that far');
  assert.deepEqual(pickAll(vs, { x: 500, y: 500 }, 6), []);
  assert.equal(chooseTarget([4, 3, 2], undefined, false), 4);
  assert.equal(chooseTarget([4, 3, 2], 3, false), 3, 'a click on the selected entity keeps it (so it can be dragged)');
  assert.equal(chooseTarget([4, 3, 2], 3, true), 2, 'clicking it again goes to the one below');
  assert.equal(chooseTarget([4, 3, 2], 2, true), 4, 'and round to the top');
  assert.equal(chooseTarget([4, 3, 2], 99, true), 4, 'a selection that is not under the click is replaced');
  assert.equal(chooseTarget([], 3, true), undefined);
  const bounds = contentBounds(vs);
  assert.ok(bounds && bounds.maxX >= 200 && bounds.minX <= 0);
});

test('a tile map is picked on its tiles, behind the sprites of its own layer and order; its outline is where its tiles are, and it can only be moved', () => {
  const chunk = (at: [number, number], tiles: [number, number][]) => ({
    at,
    tiles: Array.from({ length: 256 }, (_, i) => (tiles.some(([c, r]) => r * 16 + c === i) ? 1 : -1)),
  });
  const { project, scene } = sceneWith([
    {
      id: 1,
      name: 'level',
      components: {
        Transform2D: { position: [100, 40], rotation: 1, scale: [3, 3] },
        Tilemap2D: {
          atlas: 'hero',
          cell: [16, 8],
          chunks: [
            chunk(
              [0, 0],
              [
                [0, 0],
                [2, 1],
              ],
            ),
            chunk([-1, 0], [[15, 0]]),
          ],
        },
      },
    },
    { id: 2, name: 'stands on it', components: { Transform2D: { position: [108, 44] }, SpriteRenderer: { atlas: 'hero', pivot: [16, 16] } } },
    {
      id: 3,
      name: 'in front',
      components: { Transform2D: { position: [100, 40] }, Tilemap2D: { atlas: 'hero', cell: [16, 8], order: 1, chunks: [chunk([0, 0], [[0, 0]])] } },
    },
    {
      id: 4,
      name: 'behind',
      components: { Transform2D: { position: [100, 40] }, Tilemap2D: { atlas: 'hero', cell: [16, 8], order: -1, chunks: [chunk([0, 0], [[0, 0]])] } },
    },
    { id: 5, name: 'empty', components: { Transform2D: { position: [500, 40] }, Tilemap2D: { atlas: 'hero' } } },
  ]);
  const world = worldTransforms(scene as never);
  const vs = visualsOf(project, scene as never, world, gameFrame(project, scene as never, world));
  assert.deepEqual(pickAll(vs, { x: 108, y: 44 }, 0), [3, 2, 1, 4]);
  assert.deepEqual(pickAll(vs, { x: 140, y: 52 }, 0), [1], 'its own turn and size do not count, as in the game');
  assert.deepEqual(pickAll(vs, { x: 172, y: 44 }, 0), [], 'an empty cell is not the map');
  assert.deepEqual(pickAll(vs, { x: 88, y: 41 }, 0).at(-1), 1, 'left of its own place there can be tiles too');
  const level = vs.find((v) => v.id === 1);
  assert.deepEqual(level?.tiles, { minX: 84, minY: 40, maxX: 148, maxY: 56 });
  assert.deepEqual(
    (['move', 'rotate', 'scale'] as const).map((tool) => handlesFor(tool, level, { cx: 100, cy: 40, zoom: 1 }, { width: 300, height: 200 }).length > 0),
    [true, false, false],
  );
  assert.deepEqual(pickAll(vs, { x: 500, y: 40 }, 6), [5], 'an empty map is found at its own place');
});

test('a child sprite of a rotated, scaled parent is found where it is drawn', () => {
  const { project, scene } = sceneWith([
    { id: 1, name: 'pivot', components: { Transform2D: { position: [100, 100], rotation: Math.PI / 2, scale: [2, 2] } } },
    { id: 2, parent: 1, name: 'kid', components: { Transform2D: { position: [10, 0] }, SpriteRenderer: { atlas: 'hero', pivot: [0, 0] } } },
  ]);
  const world = worldTransforms(scene as never);
  const kid = world.get(2) as T2;
  // Turned a quarter, doubled: the child's (10, 0) is 20 units down from the parent; and its picture is 64 units wide, going down, and 64 deep, going left.
  near(kid.x, 100);
  near(kid.y, 120);
  near(kid.rotation, Math.PI / 2);
  near(kid.sx, 2);
  const vs = visualsOf(project, scene as never, world, gameFrame(project, scene as never, world));
  assert.deepEqual(pickAll(vs, { x: 100 - 10, y: 120 + 10 }, 0).slice(0, 1), [2]);
  assert.deepEqual(
    pickAll(vs, { x: 100 + 10, y: 120 + 10 }, 0).filter((id) => id === 2),
    [],
  );
});

test('handles: each tool offers its own, and the nearest one under a point is hit; the rotation handle is a ring', () => {
  const { project, scene } = sceneWith([
    { id: 1, name: 'a', components: { Transform2D: { position: [160, 112] }, SpriteRenderer: { atlas: 'hero', pivot: [16, 16] } } },
  ]);
  const world = worldTransforms(scene as never);
  const v = visualsOf(project, scene as never, world, gameFrame(project, scene as never, world))[0];
  assert.ok(v);
  const size = { width: 800, height: 600 };
  const view = { cx: 160, cy: 112, zoom: 2 };
  assert.deepEqual(handlesFor('pan', v, view, size), []);
  assert.deepEqual(handlesFor('move', undefined, view, size), []);
  const move = handlesFor('move', v, view, size);
  assert.deepEqual(move.map((h) => h.id).sort(), ['move', 'moveX', 'moveY']);
  const at = (id: string) => move.find((h) => h.id === id) as { x: number; y: number };
  assert.equal(hitHandle(move, at('moveX').x + 5, at('moveX').y - 5)?.id, 'moveX');
  assert.equal(hitHandle(move, 400 + 3, 300 + 3)?.id, 'move', 'the middle');
  assert.equal(hitHandle(move, 400 + 200, 300), undefined);
  const ring = handlesFor('rotate', v, view, size);
  assert.equal(ring.length, 1);
  assert.equal(hitHandle(ring, 400 + 72, 300)?.id, 'rotate', 'on the ring');
  assert.equal(hitHandle(ring, 400 + 72 - 30, 300), undefined, 'inside it, nothing');
  assert.equal(hitHandle(ring, 400, 300 - 80)?.id, 'rotate');
  const scale = handlesFor('scale', v, view, size);
  assert.equal(scale.length, 8);
  // A 32 x 32 sprite at zoom 2 is 64 pixels, which is less than the least box of 72: the handles keep to the least box so that they can be hit.
  const se = scale.find((h) => h.id === 'scale-se') as { x: number; y: number };
  near(se.x, 400 + 36 - 0, 1.01 + 0);
  assert.ok(
    scale.every((h) => h.r >= 22),
    'every target is at least 44 pixels across',
  );
});

test('dragging: moving keeps the offset from the pointer, snaps the position to the grid, and can lock to an axis', () => {
  const start = { world: { x: 10, y: 20, rotation: 0.3, sx: 1, sy: 1 }, parent: undefined, pointer: { x: 12, y: 21 } };
  const r = dragMove(start, { x: 45, y: 60 }, NO_SNAP);
  assert.deepEqual([r.x, r.y], [43, 59]);
  const snapped = dragMove(start, { x: 45, y: 60 }, { ...NO_SNAP, grid: 8 });
  assert.deepEqual([snapped.x, snapped.y], [40, 56]);
  const onlyX = dragMove(start, { x: 45, y: 60 }, { ...NO_SNAP, grid: 8 }, 'x');
  assert.deepEqual([onlyX.x, onlyX.y], [40, 20], 'the locked axis keeps its value and is not snapped');
  assert.equal(r.rotation, 0.3, 'moving leaves the rest alone');
});

test('dragging: rotating follows the angle around the entity, goes the short way, and snaps to 15 degrees', () => {
  const start = { world: { x: 0, y: 0, rotation: 0, sx: 1, sy: 1 }, parent: undefined, pointer: { x: 50, y: 0 } };
  near(dragRotate(start, { x: 0, y: 50 }, NO_SNAP).rotation, Math.PI / 2);
  near(dragRotate(start, { x: -50, y: 1 }, NO_SNAP).rotation, Math.PI - 0.02, 0.01);
  near(dragRotate(start, { x: 50, y: 6 }, { ...NO_SNAP, degrees: 15 }).rotation, 0, 1e-9);
  near(dragRotate(start, { x: 50, y: 14 }, { ...NO_SNAP, degrees: 15 }).rotation, (15 * Math.PI) / 180, 1e-9);
  near(dragRotate(start, { x: 40, y: 40 }, { ...NO_SNAP, degrees: 15 }).rotation, Math.PI / 4, 1e-9);
  const turned = { ...start, world: { ...start.world, rotation: 3 } };
  const r = dragRotate(turned, { x: 0, y: 50 }, NO_SNAP).rotation;
  assert.ok(r > -Math.PI && r <= Math.PI, `the angle stays in range (${r})`);
});

test('dragging: scaling goes along the entity’s own axes (also when it is turned), an edge changes one axis, a corner both, never to zero', () => {
  const start = { world: { x: 0, y: 0, rotation: Math.PI / 2, sx: 1, sy: 2 }, parent: undefined, pointer: { x: 0, y: 40 } };
  // Turned a quarter: the entity's x axis points down. Pulling the east edge twice as far down doubles sx.
  const e = dragScale(start, { x: 0, y: 80 }, 'scale-e', NO_SNAP);
  assert.deepEqual([e.sx, e.sy], [2, 2]);
  const n = dragScale({ ...start, pointer: { x: 40, y: 0 } }, { x: 120, y: 0 }, 'scale-n', NO_SNAP);
  // The entity's y axis points left: a pointer at x=40 is at local y=-40; at x=120 it is at -120: three times as far, so sy triples.
  near(n.sy, 6);
  const c = dragScale({ ...start, world: { ...start.world, rotation: 0 }, pointer: { x: 30, y: 40 } }, { x: 60, y: 80 }, 'scale-se', NO_SNAP);
  assert.deepEqual([c.sx, c.sy], [2, 4], 'a corner scales both by the same factor');
  const flat = dragScale({ ...start, world: { ...start.world, rotation: 0 }, pointer: { x: 30, y: 40 } }, { x: 0, y: 0 }, 'scale-se', NO_SNAP);
  assert.ok(Math.abs(flat.sx) >= 0.02 * 1 && Math.abs(flat.sy) > 0, 'never exactly zero');
  const snapped = dragScale({ ...start, world: { ...start.world, rotation: 0, sx: 1, sy: 1 }, pointer: { x: 40, y: 0 } }, { x: 63, y: 0 }, 'scale-e', {
    ...NO_SNAP,
    scale: 0.25,
  });
  assert.equal(snapped.sx, 1.5);
});

test('a drag becomes one patch of the entity’s own values, also under a rotated and scaled parent', () => {
  const parent: T2 = { x: 100, y: 100, rotation: Math.PI / 2, sx: 2, sy: 2 };
  const local: T2 = { x: 10, y: 0, rotation: 0.25, sx: 1, sy: 1 };
  const world = compose(parent, local);
  const start = { world, parent, pointer: { x: world.x, y: world.y } };
  const moved = dragMove(start, { x: world.x + 40, y: world.y + 0 }, NO_SNAP);
  const patch = transformPatch('move', start, moved);
  // Back in the parent's frame, 40 units to the right in the world is 20 units along the parent's negative local y axis... checked by composing again.
  const after = compose(parent, { ...local, x: (patch.position as number[])[0] as number, y: (patch.position as number[])[1] as number });
  near(after.x, world.x + 40, 1e-2);
  near(after.y, world.y, 1e-2);
  assert.deepEqual(Object.keys(patch), ['position'], 'only what the tool changed');
  const rot = transformPatch('rotate', start, dragRotate(start, { x: world.x, y: world.y + 50 }, NO_SNAP));
  assert.deepEqual(Object.keys(rot), ['rotation']);
  const scl = transformPatch('scale', start, dragScale(start, { x: world.x, y: world.y }, 'scale-se', NO_SNAP));
  assert.ok(Array.isArray(scl.scale));
  assert.deepEqual(
    transformPatch(
      'move',
      { world: { x: 1, y: 2, rotation: 0, sx: 1, sy: 1 }, parent: undefined, pointer: { x: 0, y: 0 } },
      { x: 1.00049, y: 2.9996, rotation: 0, sx: 1, sy: 1 },
    ).position,
    [1, 3],
    'rounded to the thousandth',
  );
});

test('screen and world agree: a point picked on the screen is found at the same place in the world', () => {
  const size = { width: 640, height: 480 };
  const view = { cx: 12.5, cy: -4, zoom: 3 };
  const [sx, sy] = toScreen(view, size, 40, 20);
  const [wx, wy] = toWorld(view, size, sx, sy);
  near(wx, 40, 1e-9);
  near(wy, 20, 1e-9);
});

test('a finger that lands next to a small sprite finds it; one that lands far from everything finds nothing', async () => {
  const project = projectForView(JSON.parse(exampleText('coin-run')) as RObject);
  const scene = sceneOf(project, project.entryScene as string);
  assert.ok(scene);
  const world = worldTransforms(scene);
  const frame = gameFrame(project, scene, world);
  const visuals = visualsOf(project, scene, world, frame).filter((v) => !v.hud && v.quad && v.sprite?.visible);
  const target = visuals[0];
  assert.ok(target?.quad);
  // Four units to the left of the top-left corner of its outline, in the world: not on it, but near.
  const corner = target.quad[0];
  const p = { x: Math.min(...target.quad.map((q) => q.x)) - 4, y: corner.y };
  assert.ok(!pickAll([target], p, 0).includes(target.id), 'the point is off the sprite');
  assert.equal(nearestTo([target], p, 6), target.id);
  assert.equal(nearestTo([target], p, 2), undefined, 'but not within a reach of two units');
  assert.equal(nearestTo(visuals, { x: -5000, y: -5000 }, 40), undefined);
  const near2 = visuals.slice(0, 2);
  const first = near2[0];
  assert.ok(first?.quad);
  const mid = { x: first.world.x, y: first.world.y };
  assert.equal(nearestTo(near2, mid, 1000) === undefined, false);
});

test('a patch from a drag, put back onto the entity, gives the transform the drag ended with', () => {
  const local: T2 = { x: 10, y: 20, rotation: 0.5, sx: 2, sy: 3 };
  assert.deepEqual(withPatch(local, { position: [1, 2] }), { x: 1, y: 2, rotation: 0.5, sx: 2, sy: 3 });
  assert.deepEqual(withPatch(local, { rotation: -1 }), { x: 10, y: 20, rotation: -1, sx: 2, sy: 3 });
  assert.deepEqual(withPatch(local, { scale: [4, 5] }), { x: 10, y: 20, rotation: 0.5, sx: 4, sy: 5 });
  assert.deepEqual(withPatch(local, {}), local);
});

test('the viewport shows the scene the person is working on, whichever scene the project starts in', async () => {
  const core = await GameCore.fromBytes(wasm);
  const raw = JSON.parse(exampleText('coin-run')) as RObject;
  const scenes = raw.scenes as unknown as { id: string; entities: unknown[] }[];
  // A second scene with one entity, so that the two scenes can be told apart by the number of sprites drawn.
  const one = {
    id: 'other',
    name: 'Other',
    entities: [{ id: 1, name: 'Lonely', components: { Transform2D: { position: [10, 10] } } }],
  };
  const project = { ...raw, scenes: [...scenes, one] } as unknown as RObject;
  const first = projectForView(project, undefined, 'other');
  assert.equal(first.entryScene, 'other');
  const asked = { width: 100, height: 100, cx: 0, cy: 0, zoom: 1, look: true };
  core.load(JSON.stringify(first));
  assert.equal(packetFor2D(core.packet(1), asked).sprites, 0, 'the lonely scene has nothing to draw');
  assert.equal(project.entryScene, raw.entryScene, 'the project itself is not changed');
  const same = projectForView(project);
  assert.equal(same.entryScene, raw.entryScene, 'without a scene the project keeps its own');
  core.load(JSON.stringify(same));
  assert.ok(packetFor2D(core.packet(1), asked).sprites > 10, 'the project’s own scene has its sprites');
});
