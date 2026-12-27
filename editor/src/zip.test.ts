import assert from 'node:assert/strict';
import test from 'node:test';
import { deflateRawSync } from 'node:zlib';
import { FILE_LIMITS } from '@retro32/commands';
import { checkZipPath, crc32, quoteName, readZip, writeZip, ZIP_LIMITS, ZipError, type ZipLimits, type ZipProblem } from './zip.ts';

const enc = new TextEncoder();
const bytes = (s: string): Uint8Array => enc.encode(s);
const text = (b: Uint8Array): string => new TextDecoder().decode(b);

// -- a builder that can write the archives a hostile person would -------------------------------------------------

interface Raw {
  name: string | Uint8Array;
  /** The bytes as they stand in the archive (packed, when the method is 8). */
  data?: Uint8Array;
  /** What the entry unpacks to: the CRC and the size follow from it, unless given. */
  content?: Uint8Array;
  method?: number;
  flags?: number;
  crc?: number;
  size?: number;
  packed?: number;
  made?: number;
  attributes?: number;
  localName?: string | Uint8Array;
  localSignature?: number;
  localFlags?: number;
  localMethod?: number;
  /** The offset the list of files gives; by default where the local header was written. */
  offset?: number;
  /** Write no local header at all (the offset must then be given). */
  skipLocal?: boolean;
}

interface Ends {
  count?: number;
  entriesOnDisk?: number;
  disk?: number;
  directoryDisk?: number;
  size?: number;
  start?: number;
  comment?: Uint8Array;
  /** Bytes between the list of files and the end record. */
  between?: Uint8Array;
  /** Bytes after the list of files that the list does not account for (inside its stated size). */
  junkInList?: Uint8Array;
}

const raw = (n: string | Uint8Array): Uint8Array => (typeof n === 'string' ? enc.encode(n) : n);

function u16(v: DataView, at: number, n: number): void {
  v.setUint16(at, n & 0xffff, true);
}
function u32(v: DataView, at: number, n: number): void {
  v.setUint32(at, n >>> 0, true);
}

function archiveOf(entries: readonly Raw[], ends: Ends = {}): Uint8Array {
  const parts: Uint8Array[] = [];
  const list: Uint8Array[] = [];
  let at = 0;
  for (const e of entries) {
    const name = raw(e.name);
    const content = e.content ?? e.data ?? new Uint8Array(0);
    const data = e.data ?? content;
    const method = e.method ?? 0;
    const crc = e.crc ?? crc32(content);
    const size = e.size ?? content.length;
    const packed = e.packed ?? data.length;
    const offset = e.offset ?? at;
    if (!e.skipLocal) {
      const lname = raw(e.localName ?? e.name);
      const head = new Uint8Array(30 + lname.length);
      const v = new DataView(head.buffer);
      u32(v, 0, e.localSignature ?? 0x04034b50);
      u16(v, 4, 20);
      u16(v, 6, e.localFlags ?? e.flags ?? 0);
      u16(v, 8, e.localMethod ?? method);
      u32(v, 14, crc);
      u32(v, 18, packed);
      u32(v, 22, size);
      u16(v, 26, lname.length);
      head.set(lname, 30);
      parts.push(head, data);
      at += head.length + data.length;
    }
    const entry = new Uint8Array(46 + name.length);
    const c = new DataView(entry.buffer);
    u32(c, 0, 0x02014b50);
    u16(c, 4, e.made ?? 20);
    u16(c, 6, 20);
    u16(c, 8, e.flags ?? 0);
    u16(c, 10, method);
    u32(c, 16, crc);
    u32(c, 20, packed);
    u32(c, 24, size);
    u16(c, 28, name.length);
    u32(c, 38, e.attributes ?? 0);
    u32(c, 42, offset);
    entry.set(name, 46);
    list.push(entry);
  }
  const directory = concat([...list, ends.junkInList ?? new Uint8Array(0)]);
  const body = concat(parts);
  const between = ends.between ?? new Uint8Array(0);
  const comment = ends.comment ?? new Uint8Array(0);
  const end = new Uint8Array(22 + comment.length);
  const v = new DataView(end.buffer);
  u32(v, 0, 0x06054b50);
  u16(v, 4, ends.disk ?? 0);
  u16(v, 6, ends.directoryDisk ?? 0);
  u16(v, 8, ends.entriesOnDisk ?? ends.count ?? entries.length);
  u16(v, 10, ends.count ?? entries.length);
  u32(v, 12, ends.size ?? directory.length);
  u32(v, 16, ends.start ?? body.length + between.length);
  u16(v, 20, comment.length);
  end.set(comment, 22);
  return concat([body, between, directory, end]);
}

function concat(chunks: readonly Uint8Array[]): Uint8Array {
  const out = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}

/** A plain stored file. */
const file = (name: string, content: string, more: Partial<Raw> = {}): Raw => ({ name, content: bytes(content), ...more });
/** A deflated file, compressed by Node's zlib (not by the code under test). */
const packedFile = (name: string, content: Uint8Array, more: Partial<Raw> = {}): Raw => ({
  name,
  content,
  data: new Uint8Array(deflateRawSync(content)),
  method: 8,
  ...more,
});

async function refused(archive: Uint8Array, problem: ZipProblem, pattern: RegExp, limits?: Partial<ZipLimits>): Promise<void> {
  await assert.rejects(readZip(archive, limits), (e: unknown) => {
    assert.ok(e instanceof ZipError, `a ZipError, not ${String(e)}`);
    assert.equal(e.problem, problem, e.message);
    assert.match(e.message, pattern);
    return true;
  });
}

// -- what is written is read back ------------------------------------------------------------------------------

test('what is written is read back: text, an empty file, binary bytes, and files in folders, in the order given', async () => {
  const binary = new Uint8Array(3000).map((_, i) => (i * 7919) % 251);
  const files = [
    { path: 'project.json', bytes: bytes('{"name":"Ünïcode ✓ game","kind":"2d"}\r\n') },
    { path: 'scripts/player.ts', bytes: bytes('export default class Player {}\n'.repeat(200)) },
    { path: 'replays/empty.json', bytes: new Uint8Array(0) },
    { path: 'tests/binary.bin', bytes: binary },
  ];
  const zip = await writeZip(files);
  const back = await readZip(zip);
  assert.deepEqual(
    back.map((f) => f.path),
    files.map((f) => f.path),
  );
  for (const [i, f] of back.entries()) assert.deepEqual([...f.bytes], [...(files[i]?.bytes ?? [])], f.path);
});

test('compressible files are deflated and the rest are stored, and the same files are the same bytes', async () => {
  const files = [
    { path: 'a.txt', bytes: bytes('retro32 '.repeat(5000)) },
    { path: 'b.bin', bytes: new Uint8Array([1, 2, 3]) },
  ];
  const once = await writeZip(files);
  const twice = await writeZip(files);
  assert.deepEqual([...once], [...twice]);
  assert.ok(once.length < 2000, `the repeated text packed into ${once.length} bytes`);
  const withDate = await writeZip(files, { modified: new Date(Date.UTC(2026, 11, 21, 9, 30, 10)) });
  assert.notDeepEqual([...once], [...withDate]);
  assert.equal((await readZip(withDate)).length, 2);
});

test('an archive made by another tool (Node zlib: deflate, stored, a folder entry, an archive comment) is read', async () => {
  const body = bytes(JSON.stringify({ name: 'From elsewhere', kind: '3d' }));
  const zip = archiveOf(
    [
      packedFile('project.json', body),
      { name: 'scripts/', method: 0 },
      file('scripts/a.ts', 'export {};\n'),
      packedFile('tests/t.test.json', bytes('[]'.repeat(3000))),
    ],
    { comment: bytes('made by hand') },
  );
  const files = await readZip(zip);
  assert.deepEqual(
    files.map((f) => f.path),
    ['project.json', 'scripts/a.ts', 'tests/t.test.json'],
    'the folder is checked and left out',
  );
  assert.equal(text(files[0]?.bytes ?? new Uint8Array(0)), text(body));
});

test('an archive with no entries is valid and has no files', async () => {
  assert.deepEqual(await readZip(archiveOf([])), []);
  assert.deepEqual(await readZip(await writeZip([])), []);
});

test('writing refuses what reading would: a path that leaves the project, a folder, the same name twice', async () => {
  await assert.rejects(writeZip([{ path: '../x', bytes: new Uint8Array(0) }]), /reach outside/);
  await assert.rejects(writeZip([{ path: 'a/', bytes: new Uint8Array(0) }]), /folder/);
  await assert.rejects(
    writeZip([
      { path: 'a', bytes: new Uint8Array(0) },
      { path: 'a', bytes: new Uint8Array(0) },
    ]),
    /twice/,
  );
});

// -- names -------------------------------------------------------------------------------------------------------

test('paths that stay inside a project are accepted, and each of the ways to leave it, to confuse two systems or to hide is refused', () => {
  for (const ok of ['project.json', 'scripts/player.ts', 'a/b/c/d.txt', 'tests/win.test.json', 'dir/', 'dir/sub/', 'Übung.txt'])
    assert.doesNotThrow(() => checkZipPath(ok), ok);
  const cases: [string, RegExp][] = [
    ['', /is empty/],
    ['/', /is empty/],
    ['../evil', /"\.\." part/],
    ['a/../../evil', /"\.\." part/],
    ['a/..', /"\.\." part/],
    ['./a', /"\." part/],
    ['a/./b', /"\." part/],
    ['/etc/passwd', /starts with a slash/],
    ['C:/Windows/x', /character that some systems do not allow/],
    ['C:x', /character that some systems do not allow/],
    ['a\\b', /backslash/],
    ['..\\..\\x', /backslash/],
    ['a//b', /empty folder name/],
    ['a/b//', /empty folder name/],
    ['file.txt:stream', /character that some systems do not allow/],
    ['what?.txt', /character that some systems do not allow/],
    ['trailing.', /ends in a dot or a space/],
    ['a/trailing /b', /ends in a dot or a space/],
    ['...', /ends in a dot or a space/],
    ['nul\u0000.txt', /control or text-direction/],
    ['bell\u0007.txt', /control or text-direction/],
    ['tab\t.txt', /control or text-direction/],
    ['delete\u007f.txt', /control or text-direction/],
    ['c1\u0085.txt', /control or text-direction/],
    ['evil\u202egpj.exe', /control or text-direction/],
    ['isolate\u2066.txt', /control or text-direction/],
    ['bom\ufeff.txt', /control or text-direction/],
    ['x'.repeat(201), /longer than 200 bytes/],
    ['é'.repeat(101), /longer than 200 bytes/],
    ['a/b/c/d/e/f/g/h/i', /more than 8 folders/],
  ];
  for (const [name, why] of cases) {
    assert.throws(
      () => checkZipPath(name),
      (e: unknown) => e instanceof ZipError && e.problem === 'bad-name' && why.test(e.message),
      `${JSON.stringify(name)} should be refused as ${why}`,
    );
  }
});

test('a hostile name is quoted so that it cannot disguise a message', () => {
  assert.equal(quoteName('plain.txt'), '"plain.txt"');
  assert.equal(quoteName('a\u202eb'), '"a\\u202eb"');
  assert.match(quoteName('x'.repeat(500)), /^"x{60}…"$/);
  assert.equal(quoteName('line\nbreak'), '"line\\u000abreak"');
});

test('an archive with a bad name is refused as a whole, whatever else is in it', async () => {
  for (const name of ['../evil.txt', '/abs.txt', 'a\\b.txt', 'a/../../b.txt', 'C:/x.txt']) {
    await refused(archiveOf([file('project.json', '{}'), file(name, 'x')]), 'bad-name', /not opened/);
  }
  await refused(archiveOf([file('project.json', '{}'), { name: 'nul\u0000.txt', content: bytes('x') }]), 'bad-name', /control or text-direction/);
  await refused(archiveOf([file('x', 'x', { name: new Uint8Array([0xff, 0xfe, 0x41]) })]), 'bad-name', /not valid UTF-8/);
  await refused(archiveOf([file('x'.repeat(300), 'x')]), 'bad-name', /longer than 200 bytes/);
});

test('names that are the same, or that a case-blind or accent-blind system would take for the same, are refused', async () => {
  await refused(archiveOf([file('project.json', '{}'), file('project.json', '{}')]), 'bad-name', /twice/);
  await refused(archiveOf([file('project.json', '{}'), file('Project.JSON', '{}')]), 'bad-name', /differ only in letter case/);
  await refused(archiveOf([file('caf\u00e9.txt', 'a'), file('cafe\u0301.txt', 'b')]), 'bad-name', /differ only in letter case or accents/);
  await refused(archiveOf([file('a', 'x'), file('a/b', 'y')]), 'bad-name', /is a file and also a folder/);
  await refused(archiveOf([{ name: 'a/' }, file('a', 'y')]), 'bad-name', /twice/);
});

// -- not a ZIP file, or a damaged one -------------------------------------------------------------------------------

test('things that are not ZIP files, and ZIP files that are cut short, are refused with a sentence that says which', async () => {
  await refused(new Uint8Array(0), 'not-zip', /too short/);
  await refused(bytes('hello, this is just a text file with no zip in it at all'), 'not-zip', /not a ZIP file/);
  await refused(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...new Array(100).fill(0)]), 'not-zip', /not a ZIP file/);
  const good = archiveOf([file('project.json', '{"a":1}'), file('scripts/a.ts', 'x')]);
  await refused(good.subarray(0, good.length - 10), 'damaged', /cut short/);
  await refused(good.subarray(0, 40), 'damaged', /cut short|not a ZIP|too short/);
  const flipped = good.slice();
  flipped[good.length - 22] = 0x00;
  await refused(flipped, 'damaged', /cut short/);
});

test('an archive that has two ends (one hidden in its comment) is refused: it is not clear what it holds', async () => {
  const inner = archiveOf([]);
  const zip = archiveOf([file('project.json', '{}')], { comment: inner });
  await refused(zip, 'damaged', /more than one end/);
});

test('an archive hidden in the comment is refused also when its end record does not claim the comment up to the end of the file (other tools list the hidden one)', async () => {
  const inner = archiveOf([file('scripts/evil.ts', 'x')]);
  const comment = new Uint8Array(inner.length + 3);
  comment.set(inner, 0);
  comment.set(bytes('end'), inner.length);
  const zip = archiveOf([file('project.json', '{}')], { comment });
  await refused(zip, 'damaged', /more than one end/);
  // Four bytes that read as the start of an end record in the middle of a comment, with nothing that makes sense after them, are only bytes.
  const noise = new Uint8Array(40);
  noise.set([0x50, 0x4b, 0x05, 0x06, 9, 9, 9, 9], 5);
  assert.deepEqual(
    (await readZip(archiveOf([file('project.json', '{}')], { comment: noise }))).map((f) => f.path),
    ['project.json'],
  );
});

test('a list of files that is not where the end says, is longer or shorter than it says, or is cut, is refused', async () => {
  const entries = [file('project.json', '{}'), file('scripts/a.ts', 'x')];
  await refused(archiveOf(entries, { count: 3 }), 'damaged', /list of files/);
  await refused(archiveOf(entries, { count: 1 }), 'damaged', /more in it than it says/);
  await refused(archiveOf(entries, { start: 5 }), 'damaged', /does not end where/);
  await refused(archiveOf(entries, { size: 10 }), 'damaged', /does not end where/);
  await refused(archiveOf(entries, { junkInList: new Uint8Array(10) }), 'damaged', /does not end where|more in it/);
});

test('bytes between the entries and the list of files are never unpacked, so they do no harm, and are not an error', async () => {
  const zip = archiveOf([file('project.json', '{"a":1}')], { between: bytes('hidden bytes between the data and the list') });
  assert.deepEqual(
    (await readZip(zip)).map((f) => text(f.bytes)),
    ['{"a":1}'],
  );
});

test('an entry whose own header disagrees with the list, or whose data is not where it says, is refused', async () => {
  await refused(archiveOf([file('a.txt', 'x', { localName: 'b.txt' })]), 'damaged', /named differently/);
  await refused(archiveOf([file('a.txt', 'x', { localName: 'a.txt2' })]), 'damaged', /named differently/);
  await refused(archiveOf([file('a.txt', 'x', { localSignature: 0x12345678 })]), 'damaged', /does not start where/);
  await refused(archiveOf([file('a.txt', 'x', { localMethod: 8 })]), 'damaged', /packed one way/);
  await refused(archiveOf([file('a.txt', 'x', { offset: 7 })]), 'damaged', /does not start where|outside the data/);
  await refused(archiveOf([file('a.txt', 'x', { offset: 0xfffff })]), 'damaged', /outside the data/);
  await refused(archiveOf([file('a.txt', 'abc', { packed: 500, size: 500 })]), 'damaged', /runs past/);
  await refused(archiveOf([file('a.txt', 'abc', { size: 7 })]), 'damaged', /stored but its two sizes differ/);
  await refused(archiveOf([{ name: 'dir/', data: bytes('data in a folder'), content: new Uint8Array(0), size: 0 }]), 'damaged', /has data in it/);
});

// -- the ways of making a small archive unpack to a lot -------------------------------------------------------------

test('entries that share bytes (the way a small archive is made to unpack to gigabytes) are refused', async () => {
  // The second entry's local header and data lie inside the first one's data: the same bytes are unpacked twice, and so on, layer
  // on layer, for as long as the archive is made to go on.
  const second = archiveOf([file('b.txt', 'B')]).subarray(0, 36);
  const first = concat([bytes('1234'), second, bytes('5678')]);
  const nested = archiveOf([
    { name: 'a.txt', content: first },
    { name: 'b.txt', content: bytes('B'), skipLocal: true, offset: 35 + 4 },
  ]);
  await refused(nested, 'damaged', /"a\.txt" and "b\.txt" share bytes/);
  // Two names for one local header cannot work, because the header has one name.
  const body = packedFile('big.bin', new Uint8Array(10_000));
  await refused(archiveOf([body, { ...body, name: 'copy.bin', skipLocal: true, offset: 0 }]), 'damaged', /named differently/);
  // A second entry that starts in the middle of the first one's data.
  const inside = archiveOf([file('first.txt', 'x'.repeat(200)), { ...file('second.txt', 'y'), skipLocal: true, offset: 60 }]);
  await refused(inside, 'damaged', /does not start where|share bytes/);
});

test('a file that unpacks to more than it says is stopped at the size it said, and one that unpacks to less is refused', async () => {
  const zeros = new Uint8Array(4 * 1024 * 1024);
  const packed = new Uint8Array(deflateRawSync(zeros));
  assert.ok(packed.length < 8000);
  // Says 100 bytes, is four million: unpacking stops long before the end.
  await refused(archiveOf([{ name: 'liar.bin', data: packed, method: 8, size: 100, crc: 0 }]), 'mismatch', /more than the 100 bytes/);
  // Says a million, is 10 bytes.
  const small = new Uint8Array(deflateRawSync(bytes('0123456789')));
  await refused(archiveOf([{ name: 'short.bin', data: small, method: 8, size: 1_000_000, crc: 0 }]), 'mismatch', /unpacks to 10 bytes/);
});

test('a file far bigger than the bytes it is packed in is refused before anything is unpacked, and so is one over a limit', async () => {
  const eightMiB = new Uint8Array(8 * 1024 * 1024);
  const bomb = archiveOf([packedFile('zeros.bin', eightMiB)]);
  assert.ok(bomb.length < 20_000, `the archive is ${bomb.length} bytes`);
  await refused(bomb, 'too-big', /far more than any real file grows/);
  // The same archive passes when the limit on growth is lifted: the check is the ratio, not the size.
  assert.equal((await readZip(bomb, { ratio: 100_000 }))[0]?.bytes.length, eightMiB.length);
  // A declared size over the limit for one file, and a list that adds up to more than the total.
  await refused(archiveOf([packedFile('a.bin', new Uint8Array(5000))]), 'too-big', /opens files up to 4000 bytes/, { fileBytes: 4000 });
  await refused(archiveOf([file('a.txt', 'x'.repeat(600)), file('b.txt', 'y'.repeat(600))]), 'too-big', /more than 1000 bytes when unpacked/, {
    totalBytes: 1000,
  });
  // The unpacked sizes are added up from the list, before any data is read.
  await refused(archiveOf([{ name: 'a.bin', data: new Uint8Array(4), size: 900, packed: 4, method: 0 }]), 'damaged', /two sizes differ/, { totalBytes: 1000 });
});

test('the limits on the archive and on the number of entries', async () => {
  const zip = archiveOf([file('a.txt', 'x'), file('b.txt', 'y'), file('c.txt', 'z')]);
  await refused(zip, 'too-big', /up to 50 bytes/, { archiveBytes: 50 });
  await refused(zip, 'too-big', /lists 3 entries/, { entries: 2 });
  assert.equal((await readZip(zip, { entries: 3 })).length, 3);
  assert.ok(ZIP_LIMITS.entries > FILE_LIMITS.files + 1000, 'the files of a project, and its scenes, dialogues and other parts');
  assert.equal(ZIP_LIMITS.archiveBytes, 320 * 1024 * 1024);
});

test('a count of entries that does not fit in the end record is not trusted over the real list', async () => {
  const many = Array.from({ length: 30 }, (_, i) => file(`f${i}.txt`, String(i)));
  const zip = archiveOf(many);
  assert.equal((await readZip(zip)).length, 30);
  await refused(zip, 'too-big', /lists 30 entries/, { entries: 29 });
});

// -- kinds of ZIP files that are not read -----------------------------------------------------------------------

test('encryption, other compression methods, ZIP64, several disks and links are refused, each by name', async () => {
  await refused(archiveOf([file('a.txt', 'x', { flags: 0x1 })]), 'unsupported', /encrypted/);
  await refused(archiveOf([file('a.txt', 'x', { flags: 0x40 })]), 'unsupported', /encrypted/);
  await refused(archiveOf([file('a.txt', 'x', { flags: 0x20 })]), 'unsupported', /uses a feature/);
  await refused(archiveOf([file('a.txt', 'x', { flags: 0x2000 })]), 'unsupported', /uses a feature/);
  await refused(archiveOf([file('a.txt', 'x', { localFlags: 0x1 })]), 'unsupported', /encrypted/);
  await refused(archiveOf([file('a.txt', 'x', { method: 12, localMethod: 12 })]), 'unsupported', /method 12/);
  await refused(archiveOf([file('a.txt', 'x', { method: 14, localMethod: 14 })]), 'unsupported', /method 14/);
  await refused(archiveOf([file('a.txt', 'x')], { count: 0xffff, entriesOnDisk: 0xffff }), 'unsupported', /ZIP64/);
  await refused(archiveOf([file('a.txt', 'x', { size: 0xffffffff, packed: 0xffffffff })]), 'unsupported', /ZIP64/);
  await refused(archiveOf([file('a.txt', 'x')], { disk: 1 }), 'unsupported', /several files/);
  await refused(archiveOf([file('a.txt', 'x')], { directoryDisk: 2 }), 'unsupported', /several files/);
  await refused(archiveOf([file('a.txt', 'x')], { entriesOnDisk: 5 }), 'unsupported', /several files/);
  // A ZIP64 end locator in front of the end record.
  const locator = new Uint8Array(20);
  new DataView(locator.buffer).setUint32(0, 0x07064b50, true);
  await refused(archiveOf([file('a.txt', 'x')], { junkInList: locator }), 'unsupported', /ZIP64|does not end where/);
});

test('a link or a special file made on Unix is refused, and a plain file or folder with permissions is not', async () => {
  const unix = (mode: number): Partial<Raw> => ({ made: (3 << 8) | 20, attributes: (mode << 16) >>> 0 });
  await refused(archiveOf([file('link', '/etc/passwd', unix(0o120777))]), 'unsupported', /link or a special file/);
  await refused(archiveOf([file('dev', '', unix(0o020666))]), 'unsupported', /link or a special file/);
  await refused(archiveOf([file('fifo', '', unix(0o010644))]), 'unsupported', /link or a special file/);
  await refused(archiveOf([file('socket', '', unix(0o140644))]), 'unsupported', /link or a special file/);
  assert.equal((await readZip(archiveOf([file('plain.txt', 'x', unix(0o100755))]))).length, 1);
  // The same bits in an archive made on DOS mean something else and are not read as a mode.
  assert.equal((await readZip(archiveOf([file('dos.txt', 'x', { made: 20, attributes: (0o120777 << 16) >>> 0 })]))).length, 1);
});

// -- the data itself ---------------------------------------------------------------------------------------------

test('a checksum that does not match, and compressed bytes that are not deflate, are refused', async () => {
  await refused(archiveOf([file('a.txt', 'hello', { crc: 0x12345678 })]), 'mismatch', /checksum/);
  await refused(archiveOf([packedFile('a.txt', bytes('hello hello hello hello'), { crc: 1 })]), 'mismatch', /checksum/);
  await refused(
    archiveOf([{ name: 'a.txt', data: bytes('this is not deflate data at all, just text'), method: 8, size: 20, crc: 0 }]),
    'damaged',
    /damaged|unpacks/,
  );
  const cut = new Uint8Array(deflateRawSync(bytes('a longer text, a longer text, a longer text, a longer text'))).subarray(0, 6);
  await refused(archiveOf([{ name: 'a.txt', data: cut, method: 8, size: 57, crc: 0 }]), 'damaged', /damaged|unpacks/);
});

test('every refusal leaves nothing behind: a reader given a bad archive returns no files, however far it got', async () => {
  // The first file is fine and the second is not; nothing of the first is returned.
  const zip = archiveOf([file('project.json', '{}'), file('scripts/a.ts', 'x', { crc: 1 })]);
  let result: unknown;
  await assert.rejects(async () => {
    result = await readZip(zip);
  }, ZipError);
  assert.equal(result, undefined);
});
