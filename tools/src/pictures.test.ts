/** A project's own pictures through the commands: brought in, drawn, cut, replaced, removed, written to a folder and read again. */
import assert from 'node:assert/strict';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { deflateSync } from 'node:zlib';
import type { JsonObject } from '@retro32/commands';
import { base64OfBytes, bytesOfBase64, decodePng, encodePng, type ImageData8, type Sheet } from '@retro32/runtime';
import { largePicture } from '../../importers/src/samples.ts';
import { reader, rig } from './command-rig.ts';
import { createHost } from './headless/host.ts';

/** A picture with solid blocks `[x, y, width, height]` on a clear ground, each of its own colour. */
function blocks(width: number, height: number, list: readonly (readonly [number, number, number, number])[]): ImageData8 {
  const data = new Uint8Array(width * height * 4);
  list.forEach(([x, y, w, h], i) => {
    for (let py = y; py < y + h; py++) for (let px = x; px < x + w; px++) data.set([40 + i * 30, 200 - i * 20, 90, 255], (py * width + px) * 4);
  });
  return { width, height, data };
}
const text = (p: ImageData8): string => base64OfBytes(encodePng(p));
const strip = blocks(64, 16, [
  [2, 1, 12, 15],
  [18, 1, 12, 15],
  [34, 1, 12, 15],
  [50, 1, 12, 15],
]);

const game = async (t: { after(fn: () => void): void }) => {
  const r = rig(t);
  await r.call('project.create', { id: 'pics', name: 'Pictures', kind: '2d' });
  return r;
};
const asset = (r: Awaited<ReturnType<typeof game>>, id: string) =>
  (r.doc.project.assets as unknown as (Sheet & JsonObject)[]).find((a) => a.id === id) as Sheet & JsonObject;

/** Puts a chunk of notes into a file, after its header. */
function withNote(file: Uint8Array, type: string, note: string): Uint8Array {
  const crc = (b: Uint8Array) => {
    let c = 0xffffffff;
    for (const v of b) {
      c ^= v;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    return (c ^ 0xffffffff) >>> 0;
  };
  const body = Buffer.from(type + note, 'latin1');
  const head = Buffer.alloc(4);
  head.writeUInt32BE(note.length);
  const tail = Buffer.alloc(4);
  tail.writeUInt32BE(crc(body));
  return Buffer.concat([file.subarray(0, 33), head, body, tail, file.subarray(33)]);
}

test('a picture comes in as a file of the project and a sheet: whole, cut into equal frames, by hand, or by itself', async (t) => {
  const r = await game(t);
  const whole = await r.call('sprite.import', { id: 'hero', data: text(strip) });
  assert.deepEqual(whole, {
    id: 'hero',
    source: 'assets/hero.png',
    width: 64,
    height: 16,
    replaced: false,
    frameCount: 1,
    cut: 'grid',
    columns: 1,
    rows: 1,
    revision: 2,
    changed: true,
  });
  assert.deepEqual(asset(r, 'hero'), { id: 'hero', kind: 'atlas', source: 'assets/hero.png', grid: { cell: [64, 16], columns: 1, frames: 1 } });
  const cut = await r.call('sprite.import', { id: 'walk', data: text(strip), cell: [16, 16] });
  assert.deepEqual([cut.frameCount, cut.columns, cut.source], [4, 4, 'assets/walk.png']);
  const found = await r.call('sprite.import', { id: 'parts', data: text(strip), find: {} });
  assert.deepEqual([found.frameCount, found.cut], [4, 'rects']);
  assert.deepEqual(asset(r, 'parts').rects, [
    [2, 1, 12, 15],
    [18, 1, 12, 15],
    [34, 1, 12, 15],
    [50, 1, 12, 15],
  ]);
  await r.call('sprite.slice', { id: 'hero', find: { gap: 8 } });
  assert.deepEqual(asset(r, 'hero').rects, [[2, 1, 60, 15]], 'parts that are near each other are one picture when the gap says so');
  await r.call('sprite.slice', { id: 'hero', find: {} });
  assert.equal(asset(r, 'hero').rects?.length, 4);
  assert.deepEqual((await r.call('picture.list', {}, reader)).pictures, [
    { path: 'assets/hero.png', bytes: encodePng(strip).length, usedBy: ['hero'], width: 64, height: 16 },
    { path: 'assets/parts.png', bytes: encodePng(strip).length, usedBy: ['parts'], width: 64, height: 16 },
    { path: 'assets/walk.png', bytes: encodePng(strip).length, usedBy: ['walk'], width: 64, height: 16 },
  ]);
  assert.equal((await r.call('project.validate')).valid, true);
});

test('a picture whose file has some megabytes comes in', async (t) => {
  const r = await game(t);
  const data = base64OfBytes(largePicture(1200));
  assert.ok(data.length > 3_000_000, `${data.length} characters`);
  await r.call('sprite.import', { id: 'painting', data, cell: [600, 600] });
  assert.equal(asset(r, 'painting').id, 'painting');
});

test('one undo takes the file and the asset away together', async (t) => {
  const r = await game(t);
  await r.call('sprite.import', { id: 'hero', data: text(strip) });
  await r.call('history.undo');
  assert.deepEqual([[...r.doc.files.keys()], r.doc.project.assets ?? []], [[], []]);
  await r.call('history.redo');
  assert.deepEqual([...r.doc.files.keys()], ['assets/hero.png']);
});

test('what cannot be brought in is refused with a reason, and nothing changes', async (t) => {
  const r = await game(t);
  await r.call('sprite.import', { id: 'hero', data: text(strip) });
  const at = r.doc.revision;
  const says = async (params: JsonObject, reason: RegExp, method = 'sprite.import') => assert.match((await r.fail(method, params)).message, reason);
  await says({ id: 'hero', data: text(strip) }, /asset "hero" already exists: give `replace`: true/);
  await says({ id: 'x', data: text(strip), replace: true }, /no asset "x"/);
  await says({ id: 'x', data: 'not base64!' }, /not base64 text/);
  await says({ id: 'x', data: `data:image/png;base64,${text(strip)}` }, /not base64 text/);
  await says({ id: 'x', data: base64OfBytes(new TextEncoder().encode('GIF89a and more bytes')) }, /not a PNG picture/);
  const broken = bytesOfBase64(text(strip)) as Uint8Array;
  broken[broken.length - 20] = (broken[broken.length - 20] as number) ^ 255;
  await says({ id: 'x', data: base64OfBytes(broken) }, /damaged/);
  await says({ id: 'x', data: text(blocks(1100, 8, [[0, 0, 8, 8]])) }, /is 1100x8, and one frame has at most 1024x1024: say how to cut it/);
  await says({ id: 'x', data: text(blocks(2049, 8, [])) }, /2048/);
  await says({ id: 'x', data: text(strip), cell: [16, 16], find: {} }, /give one of `cell`/);
  await says({ id: 'x', data: text(strip), frames: 4 }, /give one of `cell`/);
  await says({ id: 'x', data: text(strip), cell: [65, 16] }, /does not fit in the picture, which is 64x16/);
  await says({ id: 'x', data: text(strip), rects: [[60, 0, 8, 8]] }, /reaches 68x8, and the picture of "x" is 64x16/);
  await says({ id: 'x', data: text(blocks(16, 16, [])), find: {} }, /the picture of "x" is empty/);
  await says({ id: 'x', data: text(blocks(16, 16, [[0, 0, 16, 16]])), find: {} }, /no separate pictures were found in "x": it has no transparent pixels/);
  await says({ id: 'x', kind: 'texture', data: text(strip), cell: [16, 16] }, /a texture is not cut/);
  await says({ id: 'x', data: text(strip), repeat: true }, /`repeat` is for textures/);
  await says({ id: 'x', kind: 'atlas', source: 'assets/none.png' }, /There is no file assets\/none\.png/, 'asset.add');
  await says({ id: 'x', kind: 'mesh', source: 'assets/hero.png' }, /is a picture, and a mesh asset needs a mesh/, 'asset.add');
  await says({ id: 'x', kind: 'atlas', source: 'assets/../hero.png' }, /There is no file assets\/\.\.\/hero\.png in the project/, 'asset.add');
  await says({ id: 'x', kind: 'atlas', source: 'https://example.com/hero.png' }, /not a built-in source, nor a picture or a model of the project/, 'asset.add');
  assert.equal(r.doc.revision, at);
  assert.deepEqual([...r.doc.files.keys()], ['assets/hero.png']);
});

test('a picture in the place of another one: clips, feet and solid parts stay when the frames still fit, and a new cut comes with it when not', async (t) => {
  const r = await game(t);
  await r.call('asset.add', { id: 'hero', kind: 'atlas', source: 'builtin:hero' });
  await r.call('sprite.setFrameMetadata', { id: 'hero', pivot: [16, 31] });
  await r.call('sprite.setFrameMetadata', { id: 'hero', frames: [3], bounds: [4, 4, 20, 28] });
  await r.call('animation2D.create', { id: 'hero', name: 'walk', frames: [0, 1, 2, 3] });
  const own = blocks(128, 32, [[0, 0, 128, 32]]);
  const replaced = await r.call('sprite.import', { id: 'hero', data: text(own), replace: true });
  assert.deepEqual([replaced.source, replaced.replaced, replaced.frameCount], ['assets/hero.png', true, undefined], 'its cut did not change');
  const now = asset(r, 'hero');
  assert.deepEqual(
    [now.source, now.grid?.frames, now.pivot, now.frameData?.length, Object.keys(now.clips ?? {})],
    ['assets/hero.png', 4, [16, 31], 1, ['walk']],
  );

  const small = blocks(64, 32, [[0, 0, 64, 32]]);
  assert.match(
    (await r.fail('sprite.import', { id: 'hero', data: text(small), replace: true })).message,
    /the frames of "hero" do not fit the new picture: .*need 128x32 pixels, and it is 64x32; give a cut with it/,
  );
  assert.match(
    (await r.fail('sprite.import', { id: 'hero', data: text(small), replace: true, cell: [32, 32] })).message,
    /clips\/walk\/frames/,
    'the clip needs 4',
  );
  await r.call('sprite.import', { id: 'hero', data: text(small), replace: true, cell: [16, 32] });
  assert.deepEqual([asset(r, 'hero').grid, [...r.doc.files.keys()]], [{ cell: [16, 32], columns: 4, frames: 4 }, ['assets/hero.png']]);
  assert.equal((await r.call('project.validate')).valid, true);
  assert.match((await r.fail('sprite.import', { id: 'hero', kind: 'texture', data: text(small), replace: true })).message, /"hero" is an atlas, not a texture/);
});

test('a drawing in text becomes a sheet with its frames, and its file has the same pixels', async (t) => {
  const r = await game(t);
  const coin = {
    palette: { o: '#a86810', y: '#f8c830' },
    frames: [
      ['.oo.', 'oyyo', '.oo.'],
      ['.oo.', '.oo.', '.oo.'],
      ['..o.', '..o.', '..o.'],
    ],
  };
  const made = await r.call('sprite.draw', { id: 'coin', ...coin });
  assert.deepEqual([made.width, made.height, made.frameCount, made.columns, made.source], [12, 3, 3, 3, 'assets/coin.png']);
  const p = decodePng(r.doc.files.get('assets/coin.png') as Uint8Array);
  assert.deepEqual([...p.data.slice((12 + 1) * 4, (12 + 1) * 4 + 4)], [0xf8, 0xc8, 0x30, 255]);
  assert.match((await r.fail('sprite.draw', { id: 'two', palette: { r: '#f00' }, frames: [['rq']] })).message, /line 0 has "q"/);
  assert.match((await r.fail('sprite.draw', { id: 'two', kind: 'texture', palette: { r: '#f00' }, frames: [['r'], ['r']] })).message, /one frame/);
  const texture = await r.call('sprite.draw', { id: 'wall', kind: 'texture', palette: { r: '#f00', g: '#0f0' }, frames: [['rg', 'gr']], repeat: true });
  assert.deepEqual([texture.width, texture.frameCount], [2, undefined]);
  assert.deepEqual(asset(r, 'wall'), { id: 'wall', kind: 'texture', source: 'assets/wall.png', repeat: true });
  await r.call('sprite.draw', { id: 'coin', palette: { r: '#f00' }, frames: [['r']], replace: true });
  assert.deepEqual(asset(r, 'coin').grid, { cell: [1, 1], columns: 1, frames: 1 });
});

test('a file goes with the last asset that shows it', async (t) => {
  const r = await game(t);
  await r.call('sprite.import', { id: 'hero', data: text(strip), cell: [16, 16] });
  await r.call('asset.add', { id: 'shade', kind: 'atlas', source: 'assets/hero.png' });
  assert.deepEqual(asset(r, 'shade').grid, { cell: [64, 16], columns: 1, frames: 1 }, 'without a cut the whole picture is one frame');
  assert.match((await r.fail('picture.delete', { path: 'assets/hero.png' })).message, /is the picture of "hero", "shade"/);
  await r.call('asset.remove', { id: 'hero' });
  assert.deepEqual([...r.doc.files.keys()], ['assets/hero.png']);
  await r.call('asset.remove', { id: 'shade' });
  assert.deepEqual([...r.doc.files.keys()], []);
  await r.call('sprite.import', { id: 'hero', data: text(strip) });
  await r.call('sprite.import', { id: 'other', data: text(strip) });
  await r.call('asset.update', { id: 'hero', source: 'assets/other.png' });
  await r.call('sprite.import', { id: 'third', data: text(strip) });
  assert.deepEqual([...r.doc.files.keys()].sort(), ['assets/hero.png', 'assets/other.png', 'assets/third.png'], 'a picture that nothing shows any more stays');
  await r.call('picture.delete', { path: 'assets/hero.png' });
  assert.deepEqual([...r.doc.files.keys()].sort(), ['assets/other.png', 'assets/third.png']);
  assert.equal((await r.fail('picture.delete', { path: 'assets/hero.png' })).code, 'NOT_FOUND');
});

test('only the picture is kept: what else the file says about the person or the place is left out', async (t) => {
  const r = await game(t);
  const noted = withNote(withNote(encodePng(strip), 'tEXt', 'Author\0Somebody'), 'eXIf', 'II*\0 a place on the map');
  assert.ok(Buffer.from(noted).includes('Somebody'));
  await r.call('sprite.import', { id: 'hero', data: base64OfBytes(noted) });
  const kept = Buffer.from(r.doc.files.get('assets/hero.png') as Uint8Array);
  assert.equal(kept.includes('Somebody'), false);
  assert.equal(kept.includes('eXIf'), false);
  assert.deepEqual(kept, Buffer.from(encodePng(strip)), 'without the notes it is the file as it was');
});

test('in the project folder a picture is a real PNG file, and another program can change it', async (t) => {
  const r = await game(t);
  await r.call('sprite.import', { id: 'hero', data: text(strip), cell: [16, 16] });
  await r.call('entity.create', {
    scene: 'main',
    name: 'Hero',
    components: { Transform2D: { position: [9, 9] }, SpriteRenderer: { atlas: 'hero', frame: 3 } },
  });
  await r.call('project.save');
  // It is stored under a name made from what it holds, and `project.json` says which picture that is.
  const [stored = ''] = readdirSync(join(r.dir, 'assets'));
  assert.match(stored, /^[0-9a-f]{32}\.png$/);
  assert.deepEqual(readFileSync(join(r.dir, 'assets', stored)), Buffer.from(encodePng(strip)));
  assert.deepEqual(JSON.parse(readFileSync(join(r.dir, 'project.json'), 'utf8')).files, { 'assets/hero.png': stored.replace('.png', '') });

  const again = createHost({ folder: r.dir, validateResults: true });
  const { editor } = await import('./command-rig.ts');
  await again.dispatcher.execute('project.open', {}, editor);
  assert.deepEqual(again.doc.files.get('assets/hero.png'), encodePng(strip));
  assert.deepEqual(await again.dispatcher.execute('project.validate', {}, editor), { valid: true, total: 0, issues: [], revision: 1 });

  // Somebody puts a smaller picture there under the name it has in the project: the project opens and says what is wrong.
  const file = join(r.dir, 'assets/hero.png');
  writeFileSync(file, encodePng(blocks(48, 16, [[0, 0, 48, 16]])));
  const third = createHost({ folder: r.dir, validateResults: true });
  await third.dispatcher.execute('project.open', {}, editor);
  const checked = (await third.dispatcher.execute('project.validate', {}, editor)) as { valid: boolean; issues: string[] };
  assert.equal(checked.valid, false);
  assert.match(checked.issues.join('\n'), /asset "hero" \(assets\/hero\.png\): .*need 64x16 pixels, and the picture is 48x16/);
  const outline = (await third.dispatcher.execute('project.outline', {}, editor)) as { valid: boolean };
  assert.equal(outline.valid, false);

  // Or puts something else there.
  writeFileSync(file, 'not a picture');
  mkdirSync(join(r.dir, 'assets/Bad Folder'));
  writeFileSync(join(r.dir, 'assets/notes.txt'), 'mine');
  const fourth = createHost({ folder: r.dir, validateResults: true });
  await fourth.dispatcher.execute('project.open', {}, editor);
  assert.match(((await fourth.dispatcher.execute('project.validate', {}, editor)) as { issues: string[] }).issues.join('\n'), /not a PNG picture/);
  assert.deepEqual([...fourth.doc.files.keys()], ['assets/hero.png'], 'files that are not of the project are left alone');
});

test('the pictures of a project have a limit in pixels, counted before one of them is unpacked', async (t) => {
  const r = await game(t);
  const large = text(blocks(2048, 2048, [[0, 0, 4, 4]]));
  for (let i = 0; i < 16; i++) await r.call('sprite.import', { id: `big${i}`, data: large, cell: [1024, 1024] });
  const e = await r.fail('sprite.import', { id: 'one', data: text(strip) });
  assert.deepEqual([e.code, /with this picture the pictures of the project have 67\.1 million pixels together/.test(e.message)], ['LIMIT_EXCEEDED', true]);

  // A folder made elsewhere with files that are small and pictures that are large.
  await r.call('project.save');
  const lines = deflateSync(new Uint8Array((2048 * 4 + 1) * 2048));
  assert.ok(lines.length < 40_000);
  for (let i = 0; i < 40; i++) writeFileSync(join(r.dir, `assets/more${i}.png`), Buffer.from(large, 'base64'));
  const project = JSON.parse(readFileSync(join(r.dir, 'project.json'), 'utf8')) as { assets: JsonObject[] };
  for (let i = 0; i < 40; i++) project.assets.push({ id: `more${i}`, kind: 'texture', source: `assets/more${i}.png` });
  writeFileSync(join(r.dir, 'project.json'), JSON.stringify(project));
  const host = createHost({ folder: r.dir, validateResults: true });
  const { editor } = await import('./command-rig.ts');
  await host.dispatcher.execute('project.open', {}, editor);
  const started = performance.now();
  const checked = (await host.dispatcher.execute('project.validate', {}, editor)) as { issues: string[] };
  assert.deepEqual(checked.issues, ['the pictures of the project have 234.9 million pixels together, and there is room for 67.1 million']);
  assert.ok(performance.now() - started < 1000, 'said without unpacking them');
});

test('a save that puts a much smaller picture over a larger one asks a person first', async (t) => {
  const r = await game(t);
  await r.call('sprite.import', { id: 'hero', data: text(strip) });
  await r.call('project.save');
  await r.call('sprite.import', { id: 'hero', data: text(blocks(64, 15, [[0, 0, 9, 9]])), replace: true, cell: [64, 15] });
  await r.call('project.save');
  await r.call('sprite.import', { id: 'hero', data: text(blocks(8, 8, [[0, 0, 8, 8]])), replace: true, cell: [8, 8] });
  const e = await r.fail('project.save');
  assert.equal(e.code, 'CONFIRMATION_REQUIRED');
  assert.match(e.message, /makes assets\/hero\.png much smaller \(64x15 → 8x8 pixels\)/);
});
