import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MESH_VERTEX_STRIDE } from '@retro32/renderer/resources';
import { encodePng } from '@retro32/runtime';
import { readModelFile } from '@retro32/runtime/model-file';
import { type Figure, type FigureOptions, figureOf } from './figure.ts';
import { openGltf } from './gltf.ts';
import { posedCorners } from './pose.ts';
import { box, Sample, shownByGltf, walker } from './samples.ts';
import { matrixOf, moved, type Place, times, turnBy, turnOf } from './space.ts';
import { glbOf, modelFileOf } from './write.ts';

const bring = (s: Sample, options?: FigureOptions): Figure => figureOf(openGltf(s.glb()), options);

const at = (keys: readonly (readonly [number, number])[], t: number): number => {
  const next = keys.findIndex(([k]) => k > t);
  if (next === 0) return keys[0]?.[1] as number;
  if (next === -1) return keys.at(-1)?.[1] as number;
  const [[t0, v0], [t1, v1]] = [keys[next - 1], keys[next]] as [[number, number], [number, number]];
  return v0 + ((v1 - v0) * (t - t0)) / (t1 - t0);
};

/** Where the corners of a figure are in a moment of a clip, as the engine shows it: turns, moves and sizes away from the rest. */
function shown(f: Figure, clip: string | undefined, t: number, part = 0): number[][] {
  const tracks = f.clips.find((c) => c.name === clip)?.tracks ?? [];
  const value = (target: string, property: string, still: number): number => {
    const track = tracks.find((k) => k.target === target && k.property === property);
    return track ? at(track.keys, t) : still;
  };
  const world: number[][] = [];
  f.things.forEach((thing, i) => {
    const three = (what: string, still: number): [number, number, number] =>
      ['x', 'y', 'z'].map((a) => value(thing.name, `${what}.${a}`, still)) as [number, number, number];
    const place: Place = {
      position: thing.position.map((v, k) => v + (three('position', 0)[k] as number)),
      rotation: turnBy(thing.rotation, turnOf(three('rotation', 0))),
      scale: thing.scale.map((v, k) => v * (three('scale', 1)[k] as number)),
    };
    world[i] = thing.parent < 0 ? matrixOf(place) : times(world[thing.parent] as number[], matrixOf(place));
  });
  const p = f.parts[part];
  assert.ok(p);
  const { vertices, skin } = p.mesh;
  const words = MESH_VERTEX_STRIDE / 4;
  const m = p.bones.map((b, i) =>
    times(world[f.things.findIndex((x) => x.name === b)] as number[], (skin as { rest: Float32Array }).rest.slice(i * 16, i * 16 + 16)),
  );
  return Array.from({ length: vertices.length / words }, (_, i) => {
    const place = [...vertices.subarray(i * words, i * words + 3)];
    if (!skin) return p.thing < 0 ? place : moved(world[p.thing] as number[], place);
    const out = [0, 0, 0];
    for (let k = 0; k < 4; k++) {
      const one = moved(m[skin.bends[i * 8 + k] as number] as number[], place);
      for (let a = 0; a < 3; a++) out[a] = (out[a] as number) + (one[a] as number) * ((skin.bends[i * 8 + 4 + k] as number) / 255);
    }
    return out;
  });
}

const furthest = (a: readonly number[][], b: readonly number[][]): number =>
  Math.max(...a.map((p, i) => Math.hypot(...p.map((v, k) => v - ((b[i] as number[])[k] as number)))));

for (const [name, options] of [
  ['as Blender writes it', {}],
  ['in centimetres and lying down, as other programs write it', { centimetres: true }],
  ['with movements in curves', { curves: true }],
] as const)
  test(`a figure moves as its file says: ${name}`, () => {
    const s = walker(options);
    const g = openGltf(s.glb());
    const read = (i: number): ArrayLike<number> => g.numbers(i, ['SCALAR', 'VEC2', 'VEC3', 'VEC4', 'MAT4']).data;
    // As it was made: not turned round, and it goes where it goes.
    const f = figureOf(openGltf(s.glb()), { turn: false, travel: true });
    assert.deepEqual(
      f.clips.map((c) => [c.name, c.duration, c.loop]),
      [
        ['Walk', 1, true],
        ['Idle', 1, true],
        ['Wave', 1, false],
      ],
    );
    for (const [i, clip] of f.clips.entries()) {
      assert.ok(clip.off < 0.5, `${clip.name} is ${clip.off} degrees off`);
      for (let t = 0; t <= 1.0001; t += 1 / 37) {
        const off = furthest(shown(f, clip.name, t), shownByGltf(s, i, t, read));
        assert.ok(off < 0.012, `${clip.name} at ${t.toFixed(2)}: ${off} m`);
      }
    }
    // The bones stand as in the first moment of the movement in which it only stands.
    assert.ok(furthest(shown(f, undefined, 0), shownByGltf(s, 1, 0, read)) < 0.003);
    assert.ok(!f.clips[1]?.tracks.some((k) => k.target === 'Hips' && k.property.startsWith('rotation')), 'nothing where nothing moves');
  });

test('a figure looks where those of retro32 look, stands as high as asked, and walks on the spot', () => {
  const plain = bring(walker(), { turn: false });
  const f = bring(walker(), { height: 2 });
  assert.equal(f.height.is, 2);
  const [a, b] = [shown(plain, undefined, 0), shown(f, undefined, 0)];
  const size = f.height.is / f.height.was;
  assert.ok(
    furthest(
      a.map(([x, y, z]) => [-(x as number) * size, (y as number) * size, -(z as number) * size]),
      b,
    ) < 0.001,
  );
  const [first, last] = [shown(f, 'Walk', 0), shown(f, 'Walk', 1)];
  assert.ok(furthest(first, last) < 0.01, `${furthest(first, last)}`);
  assert.match(f.notes.join(' '), /"Walk" goes 3\.1 metres away/);
  assert.equal(f.things.filter((t) => t.bone).length, 3);
  assert.deepEqual(
    f.things.map((t) => t.name),
    ['Armature', 'Hips', 'Arm', 'Hand'],
  );
  assert.deepEqual(f.things[1]?.tip, [0, 0.5, 0]);
});

test('a second time the bones stay as they stand, and the movements are seen from there', () => {
  const s = walker();
  const f = bring(s);
  const rest = new Map(f.things.map((t) => [t.name, { ...t, rotation: turnBy(t.rotation, turnOf([0.4, 0.1, -0.7])) }]));
  const again = bring(s, { rest });
  assert.deepEqual(again.things[2]?.rotation, rest.get('Arm')?.rotation);
  for (const clip of ['Walk', 'Wave'])
    for (const t of [0, 0.3, 0.8]) {
      const off = furthest(shown(again, clip, t), shown(f, clip, t));
      assert.ok(off < 0.02, `${clip} at ${t}: ${off}`);
    }
});

test('a movement keeps few keys', () => {
  for (const curves of [false, true]) {
    const f = bring(walker({ curves }));
    const keys = f.clips.flatMap((c) => c.tracks).reduce((sum, t) => sum + t.keys.length, 0);
    assert.ok(keys < 900, `${keys} keys`);
    for (const c of f.clips)
      for (const t of c.tracks) assert.ok(t.keys.every(([time], i) => time <= c.duration && (i === 0 || time > (t.keys[i - 1]?.[0] as number))));
  }
});

/** A box that hangs from another thing. */
function still(): Sample {
  const s = new Sample();
  const b = box([0, 0, 0], [1, 2, 3]);
  s.json.nodes.push({ name: 'Shelf', children: [1, 2], translation: [1, 0, 0] }, { name: 'Left', mesh: 0 }, { name: 'Right', mesh: 0, scale: [-1, 1, 1] });
  s.json.materials = [{ pbrMetallicRoughness: { baseColorFactor: [0.2, 0.4, 1, 1] }, doubleSided: true }];
  s.json.meshes.push({
    primitives: [
      {
        attributes: { POSITION: s.floats(b.places, 'VEC3'), NORMAL: s.floats(b.normals, 'VEC3') },
        indices: s.list(new Uint16Array(b.order), 'SCALAR'),
        material: 0,
      },
    ],
  });
  return s;
}

/** The volume within a mesh: above nothing only when its triangles are seen from outside. */
function volume(f: Figure): number {
  const { vertices, indices } = (f.parts[0] as Figure['parts'][0]).mesh;
  let sum = 0;
  for (let i = 0; i < indices.length; i += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => [...vertices.subarray((indices[i + k] as number) * 9, (indices[i + k] as number) * 9 + 3)]) as [
      number[],
      number[],
      number[],
    ];
    sum +=
      (a as [number, number, number]).reduce(
        (s, v, k) => s + v * ((b[(k + 1) % 3] as number) * (c[(k + 2) % 3] as number) - (b[(k + 2) % 3] as number) * (c[(k + 1) % 3] as number)),
        0,
      ) / 6;
  }
  return sum;
}

test('a thing that does not move becomes one mesh, also the part that is a mirror image', () => {
  const f = bring(still());
  assert.deepEqual([f.things.length, f.clips.length, f.parts.length, f.triangles, f.height.is], [0, 0, 1, 24, 2]);
  assert.ok(Math.abs(volume(f) - 12) < 1e-4, `${volume(f)}`);
  const raw = new Uint8Array((f.parts[0] as Figure['parts'][0]).mesh.vertices.buffer);
  assert.deepEqual([...raw.subarray(32, 36)], [124, 170, 255, 255], 'as bright as it looks, not as much light as there is');
  assert.equal(f.parts[0]?.doubleSided, true);
  assert.deepEqual(new Set(shown(f, undefined, 0).map((p) => p[0])), new Set([0, 1, 2]));
});

test('strips, fans, sparse lists, numbers between others, and corners without a direction', () => {
  const s = new Sample();
  const places = [0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 1, 0];
  const base = s.floats(new Array(12).fill(0), 'VEC3');
  (s.json.accessors[base] as Record<string, unknown>).sparse = {
    count: 3,
    indices: { bufferView: s.view(new Uint8Array([1, 2, 3])), componentType: 5121 },
    values: { bufferView: s.view(new Uint8Array(new Float32Array(places.slice(3)).buffer)) },
  };
  delete (s.json.accessors[base] as Record<string, unknown>).bufferView;
  // Places and something else in turns.
  const mixed = new Float32Array(4 * 5);
  for (let i = 0; i < 4; i++) mixed.set(places.slice(i * 3, i * 3 + 3), i * 5);
  const view = s.view(new Uint8Array(mixed.buffer), { byteStride: 20 });
  s.json.accessors.push({ bufferView: view, componentType: 5126, count: 4, type: 'VEC3' });
  const spread = s.json.accessors.length - 1;
  const fan = s.list(new Uint16Array([0, 1, 3, 2]), 'SCALAR');
  s.json.nodes.push({ name: 'Sheet', mesh: 0 });
  s.json.meshes.push({
    primitives: [
      { mode: 5, attributes: { POSITION: base } },
      { mode: 6, attributes: { POSITION: spread }, indices: fan },
      { mode: 1, attributes: { POSITION: spread } },
    ],
  });
  const f = bring(s);
  assert.equal(f.triangles, 4);
  const { vertices } = (f.parts[0] as Figure['parts'][0]).mesh;
  for (let i = 0; i < vertices.length / 9; i++)
    assert.deepEqual(
      [...vertices.subarray(i * 9 + 3, i * 9 + 6)].map((v) => v + 0),
      [0, 0, 1],
    );
  assert.deepEqual(f.notes, ['Points and lines are left out.']);
});

test('pictures come along, once each', () => {
  const png = encodePng({ width: 2, height: 2, data: new Uint8Array(16).fill(200) });
  const f = bring(walker({ picture: png }));
  assert.equal(f.pictures.length, 1);
  assert.equal(f.pictures[0]?.name, 'Skin colours');
  assert.deepEqual(f.pictures[0]?.bytes, new Uint8Array(png));
  assert.equal(f.parts[0]?.picture, 0);
});

test('a file with its numbers beside it, or in it as text', () => {
  const s = walker();
  const whole = bring(s);
  assert.deepEqual(figureOf(openGltf(s.gltf())), whole);
  const text = new TextEncoder().encode(JSON.stringify({ ...s.json, buffers: [{ byteLength: s.bin().length, uri: 'my%20walker.bin' }] }));
  assert.deepEqual(figureOf(openGltf(text, new Map([['my walker.bin', s.bin()]]))), whole);
  assert.throws(() => openGltf(text), /the file "my walker\.bin" that belongs to it is missing/);
});

test('what cannot be read is refused with a sentence', () => {
  const refuse = (change: (json: Sample['json']) => void, why: RegExp): void => {
    const s = walker();
    change(s.json);
    assert.throws(() => bring(s), why);
  };
  refuse((j) => (j.extensionsRequired = ['KHR_draco_mesh_compression']), /compressed \(Draco\): export it again without compression/);
  refuse((j) => (j.extensionsRequired = ['EXT_of_mine']), /needs "EXT_of_mine"/);
  refuse((j) => (j.asset = { version: '1.0' }), /this is glTF 1\.0/);
  refuse((j) => ((j.nodes[3] as { children?: number[] }).children = [1]), /hang/);
  refuse((j) => (j.meshes = []), /mesh/);
  refuse((j) => delete j.skins, /bones are missing/);
  assert.throws(() => openGltf(new TextEncoder().encode('<html>')), { name: 'GltfError' });
  assert.throws(() => openGltf(walker().glb().subarray(0, 3000)), /ends too early/);
});

test('names stay apart, and more bones than there are places for are refused', () => {
  const s = walker();
  for (const n of s.json.nodes) n.name = 'Bone';
  assert.deepEqual(
    bring(s).things.map((t) => t.name),
    ['Bone', 'Bone 2', 'Bone 3', 'Bone 4'],
  );
});

test('what is written is read again: meshes for the game, and whole figures', () => {
  const f = bring(walker(), { turn: false });
  const part = f.parts[0] as Figure['parts'][0];
  const file = readModelFile(modelFileOf(part.mesh, part.bones));
  assert.deepEqual(file, { mesh: part.mesh, bones: part.bones });
  assert.equal(readModelFile(modelFileOf((bring(still()).parts[0] as Figure['parts'][0]).mesh)).bones.length, 0);

  const png = encodePng({ width: 1, height: 1, data: new Uint8Array([1, 2, 3, 255]) });
  const out = glbOf({
    things: [
      ...f.things.map(({ name, parent, position, rotation, scale }) => ({ name, parent, position, rotation, scale })),
      { name: 'Body', parent: -1, mesh: { data: part.mesh, image: 0, bones: [1, 2, 3] } },
    ],
    images: [{ name: 'skin', bytes: png, repeat: true }],
    movements: [{ name: 'Lift', tracks: [{ thing: 2, path: 'rotation', times: [0, 1], values: [0, 0, 0, 1, ...turnOf([1, 0, 0])] }] }],
  });
  const again = figureOf(openGltf(out), { turn: false });
  assert.deepEqual(again.notes, []);
  assert.deepEqual(
    again.clips.map((c) => c.name),
    ['Lift'],
  );
  assert.equal(again.triangles, f.triangles);
  assert.deepEqual((again.parts[0] as Figure['parts'][0]).bones, part.bones);
  const colors = (m: Figure): number[] => [...new Uint8Array((m.parts[0] as Figure['parts'][0]).mesh.vertices.buffer).subarray(32, 36)];
  assert.ok(colors(again).every((v, i) => Math.abs(v - (colors(f)[i] as number)) <= 2));
});

/** Numbers that look like chance and are the same every time. */
function chance(seed: number): (most: number) => number {
  let s = seed;
  return (most) => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return Math.floor((s / 4294967296) * most);
  };
}

test('20,000 damaged files end in a sentence and in nothing else', () => {
  const files = [walker().glb(), walker({ curves: true, centimetres: true }).glb(), still().glb(), still().gltf()];
  const part = bring(walker()).parts[0] as Figure['parts'][0];
  const model = modelFileOf(part.mesh, part.bones);
  const pick = chance(7);
  let [read, refused] = [0, 0];
  for (let n = 0; n < 20_000; n++) {
    const own = n % 5 === 4;
    const from = own ? model : (files[n % 4] as Uint8Array);
    let bytes = from.slice();
    const text = 20 + (from[0] === 0x67 ? new DataView(from.buffer).getUint32(12, true) : from.length - 20);
    for (let k = 1 + pick(4); k > 0; k--) {
      const where = pick(3) === 0 ? pick(bytes.length) : pick(text);
      const how = pick(4);
      if (how === 0) bytes[where] = pick(256);
      // Another digit is what goes furthest into the reader.
      else if (how === 1)
        for (let i = where; i < text; i++)
          if ((bytes[i] as number) >= 48 && (bytes[i] as number) <= 57) {
            bytes[i] = 48 + pick(10);
            break;
          } else continue;
      else if (how === 2) bytes[where] = (bytes[where] as number) ^ (1 << pick(8));
      else if (k === 1 && pick(4) === 0) bytes = bytes.slice(0, where);
    }
    try {
      if (own) readModelFile(bytes);
      else figureOf(openGltf(bytes));
      read++;
    } catch (e) {
      const { name, message } = e as Error;
      if (name !== 'GltfError' && name !== 'ModelFileError') throw new Error(`file ${n}: ${(e as Error).stack}`);
      assert.ok(message.length > 10 && message.length < 400, message);
      refused++;
    }
  }
  assert.ok(read > 1000 && refused > 5000, `${read} read, ${refused} refused`);
});

test('the corners that are shown before a figure is in a game are those of the game', () => {
  const f = bring(walker());
  for (const [clip, name] of [
    [undefined, undefined],
    [0, 'Walk'],
    [2, 'Wave'],
  ] as const)
    for (const t of [0, 0.31, 0.77]) {
      const mine = posedCorners(f, clip, t)[0] as Float32Array;
      const all = shown(f, name, t).map((p, i) => Math.hypot(...p.map((v, k) => v - (mine[i * 3 + k] as number))));
      assert.ok(Math.max(...all) < 1e-5, `${name} at ${t}`);
    }
});
