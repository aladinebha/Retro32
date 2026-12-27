import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { tooBigToRead, unzipProject, zipFileName, zipProject } from './project-zip.ts';
import { readZip, writeZip, ZipError } from './zip.ts';

const root = fileURLToPath(new URL('../../', import.meta.url));
const enc = new TextEncoder();
const dec = new TextDecoder('utf-8', { ignoreBOM: true });

/** The files of `examples/<id>` as the editor keeps a project. */
function files(id: string): Map<string, Uint8Array> {
  const out = new Map<string, Uint8Array>();
  const walk = (dir: string, prefix: string): void => {
    for (const name of readdirSync(dir).sort()) {
      if (statSync(`${dir}/${name}`).isDirectory()) walk(`${dir}/${name}`, `${prefix}${name}/`);
      else out.set(`${prefix}${name}`, new Uint8Array(readFileSync(`${dir}/${name}`)));
    }
  };
  walk(`${root}examples/${id}`, '');
  return out;
}

const zipOf = (entries: Record<string, string>): Promise<Uint8Array> =>
  writeZip(Object.entries(entries).map(([path, text]) => ({ path, bytes: enc.encode(text) })));
const PROJECT = JSON.stringify({ id: 'x', name: 'Seen in a ZIP', kind: '2d' });

test('every sample project goes out as a ZIP file and comes back as the same project, byte for byte', async () => {
  for (const id of ['coin-run', 'star-catcher', 'gem-garden', 'crystal-rush', 'empty-2d', 'empty-3d', 'empty-hybrid']) {
    const before = files(id);
    const zip = await zipProject(before);
    const entries = await readZip(zip);
    assert.equal(entries[0]?.path, 'project.json', `${id}: project.json is first`);
    assert.deepEqual(
      entries.map((e) => e.path),
      ['project.json', ...[...before.keys()].filter((p) => p !== 'project.json').sort()],
      `${id}: the rest are by path`,
    );
    const back = await unzipProject(zip, 'fallback');
    assert.deepEqual([...back.files.keys()].sort(), [...before.keys()].sort(), id);
    for (const [path, bytes] of before) assert.deepEqual(back.files.get(path), bytes, `${id}: ${path}`);
    assert.equal(back.name, (JSON.parse(dec.decode(before.get('project.json'))) as { name: string }).name);
    assert.deepEqual(back.notes, []);
  }
});

test('text that has a byte order mark, CRLF, and characters outside ASCII comes back unchanged', async () => {
  const text = '\uFEFFexport default class Ünïcode {}\r\n// ✓ 日本語\r\n';
  const zip = await zipProject(
    new Map([
      ['project.json', enc.encode(PROJECT)],
      ['scripts/odd.ts', enc.encode(text)],
    ]),
  );
  assert.equal(dec.decode((await unzipProject(zip, 'x')).files.get('scripts/odd.ts')), text);
});

test('the same project is the same file, and the date of the last save is in it', async () => {
  const project = files('coin-run');
  const a = await zipProject(project);
  const b = await zipProject(project);
  assert.deepEqual([...a], [...b]);
  const c = await zipProject(project, new Date(Date.UTC(2026, 11, 21, 12, 0, 0)));
  assert.notDeepEqual([...a], [...c]);
});

test('a project is downloaded under its own name, made safe as a file name', () => {
  assert.equal(zipFileName('Coin Run'), 'coin-run.zip');
  assert.equal(zipFileName('Ünïcode / game: v2?'), 'unicode-game-v2.zip');
  assert.equal(zipFileName('../../etc/passwd'), 'etc-passwd.zip');
  assert.equal(zipFileName('   '), 'project.zip');
  assert.equal(zipFileName('日本語'), 'project.zip');
});

test('a ZIP file from "compress this folder" has the project inside a folder: it is taken out, and the person is told', async () => {
  const zip = await zipOf({ 'my-game/project.json': PROJECT, 'my-game/scripts/a.ts': 'export {};\n' });
  const bundle = await unzipProject(zip, 'x');
  assert.deepEqual([...bundle.files.keys()].sort(), ['project.json', 'scripts/a.ts']);
  assert.match(bundle.notes.join(' '), /"my-game"/);
});

test('files an operating system adds are left out, and the person is told which', async () => {
  const zip = await zipOf({
    'project.json': PROJECT,
    '__MACOSX/._project.json': 'junk',
    '.DS_Store': 'junk',
    'scripts/.DS_Store': 'junk',
    'Thumbs.db': 'junk',
    'scripts/a.ts': 'export {};\n',
  });
  const bundle = await unzipProject(zip, 'x');
  assert.deepEqual([...bundle.files.keys()].sort(), ['project.json', 'scripts/a.ts']);
  assert.match(bundle.notes.join(' '), /Left out 4 files/);
  const both = await zipOf({ 'g/project.json': PROJECT, 'g/.DS_Store': 'junk' });
  assert.equal((await unzipProject(both, 'x')).notes.length, 2, 'junk is left out, and the folder is taken out');
});

test('a ZIP file that is not a project says why: no project.json, other files, text that is not UTF-8, JSON that is not a project, no kind', async () => {
  await assert.rejects(unzipProject(await zipOf({ 'readme.txt': 'hello' }), 'x'), /no project\.json at its top/);
  await assert.rejects(unzipProject(await zipOf({ 'a/project.json': PROJECT, 'b/other.txt': 'x' }), 'x'), /no project\.json at its top/);
  await assert.rejects(
    unzipProject(await zipOf({ 'project.json': PROJECT, 'README.md': '#', 'assets/hero.gif': 'x', 'scripts/Bad Name.ts': 'x' }), 'x'),
    /cannot hold README\.md, assets\/hero\.gif, scripts\/Bad Name\.ts/,
  );
  await assert.rejects(
    unzipProject(await zipOf({ 'project.json': PROJECT, 'a.ts': 'x', 'b.ts': 'x', 'c.ts': 'x', 'd.ts': 'x', 'e.ts': 'x', 'f.ts': 'x' }), 'x'),
    /and 2 more/,
  );
  const notUtf8 = await writeZip([
    { path: 'project.json', bytes: enc.encode(PROJECT) },
    { path: 'scripts/latin.ts', bytes: new Uint8Array([0x63, 0x61, 0x66, 0xe9]) },
  ]);
  await assert.rejects(unzipProject(notUtf8, 'x'), /scripts\/latin\.ts is not valid UTF-8 text/);
  await assert.rejects(unzipProject(await zipOf({ 'project.json': '{"name": ' }), 'x'), /not valid JSON/);
  await assert.rejects(unzipProject(await zipOf({ 'project.json': '[1,2,3]' }), 'x'), /must hold a JSON object/);
  await assert.rejects(unzipProject(await zipOf({ 'project.json': '"text"' }), 'x'), /must hold a JSON object/);
  await assert.rejects(unzipProject(await zipOf({ 'project.json': '{"name":"x"}' }), 'x'), /2D, 3D or both/);
  await assert.rejects(unzipProject(await zipOf({ 'project.json': '{"name":"x","kind":"4d"}' }), 'x'), /2D, 3D or both/);
});

test('a project with no name in its project.json takes the name of the ZIP file, and a long name is cut', async () => {
  assert.equal((await unzipProject(await zipOf({ 'project.json': '{"kind":"3d"}' }), 'From the file name')).name, 'From the file name');
  assert.equal((await unzipProject(await zipOf({ 'project.json': '{"name":"  ","kind":"3d"}' }), 'Blank')).name, 'Blank');
  const long = (await unzipProject(await zipOf({ 'project.json': JSON.stringify({ name: 'n'.repeat(500), kind: '2d' }) }), 'x')).name;
  assert.equal(long.length, 128);
});

test('an archive that is hostile as a ZIP file is refused before it is looked at as a project', async () => {
  await assert.rejects(
    unzipProject(enc.encode('this is not a zip file at all, only some text in a file'), 'x'),
    (e: unknown) => e instanceof ZipError && e.problem === 'not-zip',
  );
  const zip = await zipOf({ 'project.json': PROJECT });
  await assert.rejects(unzipProject(zip, 'x', { archiveBytes: 20 }), (e: unknown) => e instanceof ZipError && e.problem === 'too-big');
});

test('a file too big to read is said so before it is read', () => {
  assert.equal(tooBigToRead('a.zip', 100), undefined);
  assert.match(tooBigToRead('huge.zip', 400 * 1024 * 1024) ?? '', /huge\.zip is 400\.0 MiB, and the editor opens ZIP files up to 320\.0 MiB/);
});

/** Text that is not one repeated letter, which the ZIP reader would refuse for how well it packs. */
function noise(chars: number, seed = 1): string {
  let x = seed * 2_654_435_761;
  let out = '';
  for (let i = 0; i < chars; i++) {
    x = (Math.imul(x, 1_103_515_245) + 12_345) >>> 0;
    out += String.fromCharCode(97 + ((x >>> 16) % 26));
  }
  return out;
}

test('a ZIP file that holds more than a project may is refused with the number that is too big, before anything is written', async () => {
  const many: Record<string, string> = { 'project.json': PROJECT };
  for (let i = 0; i < 4097; i++) many[`scripts/s${i}.ts`] = 'x';
  await assert.rejects(unzipProject(await zipOf(many), 'f'), /the project has 4097 files; the limit is 4096/);
  const long = noise(1_048_577);
  await assert.rejects(
    unzipProject(await zipOf({ 'project.json': PROJECT, 'scripts/long.ts': long }), 'f'),
    /scripts\/long\.ts: 1048577 characters; the limit is 1048576/,
  );
  // Nine files of 1,000,000 characters: each is allowed, and together they are more than a project may hold (8,388,608).
  const wide: Record<string, string> = { 'project.json': PROJECT };
  for (let i = 0; i < 9; i++) wide[`scripts/w${i}.ts`] = noise(1_000_000, i + 1);
  await assert.rejects(unzipProject(await zipOf(wide), 'f'), /the text files hold 9000\d+ characters; the limit is 8388608/);
  const big = JSON.stringify({ id: 'x', name: 'Big', kind: '2d', note: noise(18 * 1024 * 1024 + 1) });
  await assert.rejects(
    unzipProject(await zipOf({ 'project.json': big }), 'f'),
    /project\.json.*is \d+ bytes when unpacked, and the editor opens files up to 18874368 bytes/,
  );
});

test('a project with sound files goes out and comes in; one that cannot be played is told, and the rest comes in', async () => {
  const mp3 = new Uint8Array(readFileSync(`${root}tests/fixtures/sounds/beep.mp3`));
  const project = JSON.stringify({
    ...JSON.parse(PROJECT),
    assets: ['good', 'bad'].map((id) => ({ id, kind: 'sound', source: `assets/${id}.mp3`, seconds: 0.25 })),
  });
  const zip = await zipProject(
    new Map([
      ['project.json', enc.encode(project)],
      ['assets/good.mp3', mp3],
      ['assets/bad.mp3', enc.encode('no sound')],
    ]),
  );
  const back = await unzipProject(zip, 'x');
  assert.deepEqual(back.files.get('assets/good.mp3'), mp3);
  assert.equal(back.notes.length, 1);
  assert.match(back.notes[0] as string, /^assets\/bad\.mp3 cannot be played: /);
});
