import assert from 'node:assert/strict';
import { afterEach, beforeEach, mock, test } from 'node:test';
import type { Renderer } from '@retro32/renderer';
import { encodePng } from './png-write.ts';
import type { ProjectFile } from './project.ts';
import { SceneArt, type SceneArtOptions } from './scene-art.ts';
import { SceneMap } from './scene-map.ts';

const KB = 1024;
/** A picture of 64 KB, which is a file of a few bytes. */
const picture = encodePng({ width: 128, height: 128, data: new Uint8Array(128 * 128 * 4).fill(255) });
const EACH = 64 * KB + picture.length;

/** Scenes in a row, each with two sheets of its own and one that all of them have. */
function row(scenes: number): ProjectFile {
  const names = [...Array(scenes)].map((_, i) => i);
  const grid = { cell: [64, 64], columns: 2, frames: 4 };
  return {
    entryScene: 's0',
    settings: {},
    assets: ['all', ...names.flatMap((i) => [`a${i}`, `b${i}`])].map((id) => ({ id, kind: 'atlas', source: `assets/${id}.png`, grid })),
    scenes: names.map((i) => ({ id: `s${i}`, uses: ['all', `a${i}`, `b${i}`], ...(i + 1 < scenes ? { to: `s${i + 1}` } : {}) })),
  } as unknown as ProjectFile;
}

/** Counts what is in it and how long ago it was drawn, and draws nothing. */
class FakeRenderer {
  fit = true;
  readonly has = new Map<number, number>();
  now = 0;
  private put(id: number): void {
    assert.ok(!this.has.has(id), `${id} is made twice`);
    this.has.set(id, this.now);
  }
  createAtlas = (id: number): void => this.put(id);
  createTexture = (id: number): void => this.put(id);
  createMesh = (id: number): void => this.put(id);
  letGo(_: string, id: number): void {
    assert.ok(this.has.delete(id), `${id} is not there`);
  }
  idle(_: string, id: number): number {
    return this.now - (this.has.get(id) ?? this.now);
  }
  draw(...ids: number[]): void {
    this.now += 10_000;
    for (const id of ids) this.has.set(id, this.now);
  }
}

const settle = async (): Promise<void> => {
  for (let i = 0; i < 400; i++) await new Promise((ok) => setImmediate(ok));
};

function rig(project: ProjectFile, opts: Partial<SceneArtOptions> = {}, scene = 's0') {
  const read: string[] = [];
  const renderer = new FakeRenderer();
  const problems: string[] = [];
  const art = new SceneArt(project, new SceneMap(project), scene, {
    read: async (path) => {
      read.push(path);
      return picture;
    },
    onProblem: (m) => problems.push(m),
    ...opts,
  });
  return { art, read, renderer, problems, into: () => art.into(renderer as unknown as Renderer) };
}

beforeEach(() => mock.timers.enable({ apis: ['setTimeout'] }));
afterEach(() => mock.timers.reset());

test('the scene is there first, and a small game as a whole soon after', async () => {
  const r = rig(row(4));
  await r.into();
  assert.deepEqual(r.art.held, ['all', 'a0', 'b0']);
  assert.equal(r.renderer.fit, false);
  await settle();
  assert.deepEqual(r.art.held, ['all', 'a0', 'b0', 'a1', 'b1', 'a2', 'b2', 'a3', 'b3']);
  assert.deepEqual([r.read.length, r.problems], [9, []]);
  assert.equal(r.art.bytes, 9 * EACH);
  assert.deepEqual(SceneArt.filesOf(row(4), new SceneMap(row(4)), 's2'), ['assets/all.png', 'assets/a2.png', 'assets/b2.png']);
});

test('an effect is no picture itself, but the scene that names it has its pictures from the start', async () => {
  const p = row(2) as unknown as { assets: object[]; scenes: { uses: string[] }[] };
  p.assets.push({ id: 'dust', kind: 'effect', source: 'builtin:effect', effect: { file: '', pictures: { 'dot.png': 'b1' } } });
  p.scenes[0]?.uses.push('dust');
  const project = p as unknown as ProjectFile;
  const r = rig(project);
  await r.into();
  assert.deepEqual([r.art.held, r.problems], [['all', 'a0', 'b0', 'b1'], []]);
  assert.deepEqual(SceneArt.filesOf(project, new SceneMap(project), 's0'), ['assets/all.png', 'assets/a0.png', 'assets/b0.png', 'assets/b1.png']);
  await settle();
  assert.deepEqual([r.art.held, r.problems], [['all', 'a0', 'b0', 'b1', 'a1'], []]);
});

test('a long game takes the same memory in every scene, and has the next one ready', async () => {
  const r = rig(row(30), { ahead: 5 * EACH });
  await r.into();
  await settle();
  assert.deepEqual(r.art.held, ['all', 'a0', 'b0', 'a1', 'b1', 'a2', 'b2', 'a3']);
  const bytes: number[] = [];
  for (let i = 1; i < 30; i++) {
    const before = new Set(r.art.held);
    for (const id of ['all', `a${i}`, `b${i}`]) assert.ok(before.has(id), `${id} is there before scene ${i} begins`);
    r.art.enter(`s${i}`);
    await settle();
    // The old scene was drawn a moment ago. When it is not any more, it goes.
    r.renderer.draw(1, 2 * i + 2, 2 * i + 3);
    mock.timers.tick(6000);
    await settle();
    bytes.push(r.art.bytes);
  }
  assert.deepEqual([...new Set(bytes)], [8 * EACH]);
});

test('what a picture asks for comes at once, and stays while it is drawn', async () => {
  const p = row(30);
  const r = rig(p, { ahead: 2 * EACH });
  await r.into();
  await settle();
  // Asset 41 is a20: far away, and only a script knew that it is needed.
  await r.art.fetch({ kind: 'atlas', id: 42 });
  assert.ok(r.art.held.includes('a20'));
  r.renderer.draw(1, 2, 3, 42);
  r.art.enter('s1');
  await settle();
  assert.ok(r.art.held.includes('a20'));
  r.renderer.draw(1, 4, 5);
  mock.timers.tick(6000);
  await settle();
  assert.deepEqual(r.art.held.sort(), ['a1', 'a2', 'all', 'b1', 'b2']);
  await assert.rejects(r.art.fetch({ kind: 'atlas', id: 999 }), /atlas 999, which is no asset/);
});

test('a scene that names more than there is room for begins all the same, and gets the rest when a picture asks for it', async () => {
  const p = row(1);
  // Sixteen megabytes each: twelve of them are the most that is kept ready for one scene.
  const names = [...Array(20)].map((_, i) => `big${i}`);
  Object.assign(p, {
    assets: names.map((id) => ({ id, kind: 'atlas', source: `assets/${id}.png`, grid: { cell: [64, 64], columns: 2, frames: 4 } })),
    scenes: [{ id: 's0', uses: names }],
  });
  const big = { width: 2048, height: 2048, data: new Uint8Array(2048 * 2048 * 4) };
  const r = rig(p, { unpack: () => ({ width: 2048, height: 2048, picture: async () => big }) });
  await r.into();
  assert.ok(r.art.held.length >= 11 && r.art.held.length < 20, `${r.art.held.length}`);
  for (let id = 1; id <= 20; id++) if (!r.renderer.has.has(id)) await r.art.fetch({ kind: 'atlas', id });
  assert.equal(r.art.held.length, 20);
});

test('a file that does not come: the scene says so and can try again, and one for later is tried again when it is needed', async () => {
  let online = false;
  const r = rig(row(3), {
    read: async (path) => {
      if (!online && !/all|a0|b0/.test(path)) throw new Error(`no ${path}`);
      return picture;
    },
  });
  await r.into();
  await settle();
  assert.deepEqual([r.art.held, r.problems.length], [['all', 'a0', 'b0'], 4]);
  await assert.rejects(r.art.fetch({ kind: 'atlas', id: 4 }), /no assets\/a1\.png/);
  online = true;
  await r.art.fetch({ kind: 'atlas', id: 4 });
  r.art.enter('s1');
  await settle();
  assert.deepEqual(r.art.held.length, 7);
});

test('a damaged file is named with its asset or its path', async () => {
  const r = rig(row(1), { read: async (path) => (path.endsWith('b0.png') ? picture.slice(0, 60) : picture) });
  await assert.rejects(r.into(), /assets\/b0\.png: The picture file ends too early/);
});

test('a new renderer gets the scene from the files that are here, without asking for them again', async () => {
  const r = rig(row(3));
  await r.into();
  await settle();
  const files = r.read.length;
  r.renderer.has.clear();
  await r.into();
  await settle();
  assert.deepEqual([r.art.held.length, r.read.length], [7, files]);
  r.art.close();
  assert.deepEqual([r.art.held, r.art.bytes], [[], 0]);
});
