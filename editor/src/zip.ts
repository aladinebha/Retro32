/**
 * ZIP files, written and read by the editor itself (ADR 0018). A project goes out as a ZIP file the person downloads, and a ZIP file
 * from anywhere may come back in, so the reader treats every byte of it as hostile: it never trusts a size, an offset or a name
 * until it has checked it against the rest, and it unpacks into memory only what the limits allow.
 *
 * What it writes: stored or deflated entries (deflate through the browser's `CompressionStream`, when it has one), UTF-8 names,
 * CRC-32, no ZIP64, no encryption, no extra fields. What it reads is the same and no more: anything else (ZIP64, encryption, a
 * method other than stored or deflate, several disks, links) is refused with a sentence that says so.
 *
 * What it refuses, so that nothing it returns can reach outside a project or use up the page:
 * - a path that is absolute, has a drive letter, a backslash, a colon, a `.` or `..` part, an empty part, a part that ends in a dot
 *   or a space, control or direction characters, is not valid UTF-8, is too long or too deep;
 * - two entries with the same name, or names that differ only in letter case or in Unicode form (on a file system that ignores
 *   the difference one would overwrite the other);
 * - an archive, an entry count, a file or a total over the limits, and a file far bigger than the bytes it was packed in;
 * - an entry whose bytes overlap another's (the way small archives are made to unpack to gigabytes), whose local header disagrees
 *   with the list at the end of the archive, whose data lies outside the archive, or that is a link or a special file;
 * - a file that unpacks to more or fewer bytes than the archive says, or whose CRC-32 is not the one the archive gives.
 * A name or size is checked before anything is unpacked; the unpacking itself stops as soon as a file passes the size it declared.
 */

/** Files that are packed already: packing them again takes time and saves nothing. */
const PACKED = /\.(png|mp3|ogg)$/;

export interface ZipLimits {
  /** The biggest archive that is read at all, in bytes. */
  archiveBytes: number;
  /** Entries (files and folders) in one archive. */
  entries: number;
  /** One file after unpacking, in bytes. */
  fileBytes: number;
  /** All files after unpacking, in bytes. */
  totalBytes: number;
  /** One path, in UTF-8 bytes. */
  pathBytes: number;
  /** Parts of a path (folders and the file name). */
  depth: number;
  /** How many times bigger than its packed bytes a file of `ratioFrom` bytes or more may be. */
  ratio: number;
  ratioFrom: number;
}

const MiB = 1024 * 1024;

/** What a project may hold (`FILE_LIMITS` of the command layer), with some room for the ZIP file around it. */
export const ZIP_LIMITS: ZipLimits = {
  archiveBytes: 320 * MiB,
  entries: 6000,
  fileBytes: 18 * MiB,
  totalBytes: 320 * MiB,
  pathBytes: 200,
  depth: 8,
  ratio: 500,
  ratioFrom: 1 * MiB,
};

export type ZipProblem =
  /** Over a limit: the archive, the number of entries, a file, the total, or a file that is far bigger than its packed form. */
  | 'too-big'
  /** Not a ZIP file at all. */
  | 'not-zip'
  /** A ZIP file that is cut short, inconsistent or damaged. */
  | 'damaged'
  /** A kind of ZIP file this reader does not read (encryption, ZIP64, several disks, another method, links). */
  | 'unsupported'
  /** A name that must not be unpacked. */
  | 'bad-name'
  /** A file whose unpacked size or CRC is not what the archive says. */
  | 'mismatch';

export class ZipError extends Error {
  readonly problem: ZipProblem;
  constructor(problem: ZipProblem, message: string) {
    super(message);
    this.name = 'ZipError';
    this.problem = problem;
  }
}

const SIG_LOCAL = 0x04034b50;
const SIG_CENTRAL = 0x02014b50;
const SIG_END = 0x06054b50;
const SIG_ZIP64_LOCATOR = 0x07064b50;

// -- checksums and names -----------------------------------------------------------------------------

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

export function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = (CRC_TABLE[(c ^ (bytes[i] as number)) & 0xff] as number) ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** A name as a sentence shows it: quoted, cut short, with anything unprintable written out. */
export function quoteName(name: string): string {
  let out = '';
  for (const ch of name) {
    const c = ch.codePointAt(0) as number;
    out +=
      c < 0x20 || c === 0x7f || (c >= 0x80 && c <= 0x9f) || (c >= 0x202a && c <= 0x202e) || (c >= 0x2066 && c <= 0x2069)
        ? `\\u${c.toString(16).padStart(4, '0')}`
        : ch;
    if (out.length > 60) return `"${out.slice(0, 60)}…"`;
  }
  return `"${out}"`;
}

const utf8Length = (s: string): number => new TextEncoder().encode(s).length;

/**
 * Checks the name of an entry and returns the path it stands for (a folder's trailing slash is dropped). It throws for a name that
 * could reach outside the place the files are put, or that two systems would read differently.
 */
export function checkZipPath(name: string, limits: ZipLimits = ZIP_LIMITS): string {
  const bad = (why: string): ZipError => new ZipError('bad-name', `The name ${quoteName(name)} ${why}, so this ZIP file is not opened.`);
  const path = name.endsWith('/') ? name.slice(0, -1) : name;
  if (path === '') throw bad('is empty');
  if (utf8Length(path) > limits.pathBytes) throw bad(`is longer than ${limits.pathBytes} bytes`);
  for (const ch of path) {
    const c = ch.codePointAt(0) as number;
    if (
      c < 0x20 ||
      c === 0x7f ||
      (c >= 0x80 && c <= 0x9f) ||
      (c >= 0x202a && c <= 0x202e) ||
      (c >= 0x2066 && c <= 0x2069) ||
      c === 0x200e ||
      c === 0x200f ||
      c === 0xfeff
    )
      throw bad('has control or text-direction characters in it');
  }
  if (path.includes('\\')) throw bad('has a backslash in it (a ZIP file separates folders with /)');
  if (path.startsWith('/')) throw bad('starts with a slash, which would put the file outside the project');
  if (/[<>:"|?*]/.test(path)) throw bad('has a character that some systems do not allow in a file name (< > : " | ? *)');
  const parts = path.split('/');
  if (parts.length > limits.depth) throw bad(`has more than ${limits.depth} folders in it`);
  for (const part of parts) {
    if (part === '') throw bad('has an empty folder name in it (two slashes)');
    if (part === '.' || part === '..') throw bad(`has a "${part}" part, which would reach outside the project`);
    if (part.endsWith('.') || part.endsWith(' ')) throw bad('has a part that ends in a dot or a space');
  }
  return path;
}

// -- raw deflate ---------------------------------------------------------------------------------------

async function collect(readable: ReadableStream<Uint8Array>): Promise<Uint8Array> {
  const reader = readable.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    total += value.length;
  }
  return join(chunks, total);
}

function join(chunks: readonly Uint8Array[], total = chunks.reduce((n, c) => n + c.length, 0)): Uint8Array {
  const out = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}

/** Raw deflate of `bytes`, or `undefined` when this browser cannot (the entry is stored instead). */
async function deflateRaw(bytes: Uint8Array): Promise<Uint8Array | undefined> {
  if (typeof CompressionStream === 'undefined') return undefined;
  let stream: CompressionStream;
  try {
    stream = new CompressionStream('deflate-raw');
  } catch {
    return undefined;
  }
  const writer = stream.writable.getWriter();
  const writing = writer.write(bytes as Uint8Array<ArrayBuffer>).then(() => writer.close());
  const packed = await collect(stream.readable as ReadableStream<Uint8Array>);
  await writing;
  return packed;
}

/**
 * Unpacks raw deflate into a buffer of exactly `size` bytes, and stops with an error as soon as the data would be longer than that
 * (a file that lies about its size can not take more memory than it said) or ends before it.
 */
async function inflateRaw(packed: Uint8Array, size: number, name: string): Promise<Uint8Array> {
  if (typeof DecompressionStream === 'undefined')
    throw new ZipError('unsupported', `This browser cannot unpack compressed ZIP files, and ${quoteName(name)} is compressed.`);
  let stream: DecompressionStream;
  try {
    stream = new DecompressionStream('deflate-raw');
  } catch {
    throw new ZipError('unsupported', `This browser cannot unpack compressed ZIP files, and ${quoteName(name)} is compressed.`);
  }
  const writer = stream.writable.getWriter();
  // The writing side fails when the reading side gives up; that is not a second problem.
  const writing = writer
    .write(packed as Uint8Array<ArrayBuffer>)
    .then(() => writer.close())
    .catch(() => undefined);
  const reader = (stream.readable as ReadableStream<Uint8Array>).getReader();
  const out = new Uint8Array(size);
  let n = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (n + value.length > size) {
        await reader.cancel().catch(() => undefined);
        throw new ZipError('mismatch', `${quoteName(name)} unpacks to more than the ${size} bytes the ZIP file says it is, so it is not opened.`);
      }
      out.set(value, n);
      n += value.length;
    }
  } catch (e) {
    if (e instanceof ZipError) throw e;
    throw new ZipError('damaged', `The compressed bytes of ${quoteName(name)} are damaged.`);
  }
  await writing;
  if (n !== size) throw new ZipError('mismatch', `${quoteName(name)} unpacks to ${n} bytes, and the ZIP file says ${size}, so it is not opened.`);
  return out;
}

// -- writing ------------------------------------------------------------------------------------------------

export interface ZipInput {
  path: string;
  bytes: Uint8Array;
}

function dosStamp(at: Date): { time: number; date: number } {
  const year = Math.min(2107, Math.max(1980, at.getUTCFullYear()));
  return {
    time: (at.getUTCHours() << 11) | (at.getUTCMinutes() << 5) | (at.getUTCSeconds() >> 1),
    date: ((year - 1980) << 9) | ((at.getUTCMonth() + 1) << 5) | at.getUTCDate(),
  };
}

/**
 * A ZIP file of `files`, in the order given. Every path is checked like one that is read; an entry is deflated when that makes it
 * smaller and stored otherwise. A PNG file is packed already, so it is stored as it is. The bytes depend only on the files and `modified`, so the same project is the same file.
 */
export async function writeZip(files: readonly ZipInput[], options: { modified?: Date; limits?: ZipLimits } = {}): Promise<Uint8Array> {
  const limits = options.limits ?? ZIP_LIMITS;
  const { time, date } = dosStamp(options.modified ?? new Date(Date.UTC(1980, 0, 1)));
  if (files.length > 0xfffe) throw new ZipError('too-big', 'There are too many files for a ZIP file.');
  const encoder = new TextEncoder();
  const seen = new Set<string>();
  const parts: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const file of files) {
    const path = checkZipPath(file.path, limits);
    if (file.path.endsWith('/')) throw new ZipError('bad-name', `${quoteName(file.path)} is a folder, and only files are written.`);
    if (seen.has(path)) throw new ZipError('bad-name', `The name ${quoteName(path)} is used twice.`);
    seen.add(path);
    if (file.bytes.length >= 0xffffffff) throw new ZipError('too-big', `${quoteName(path)} is too big for a ZIP file.`);
    const name = encoder.encode(path);
    const crc = crc32(file.bytes);
    const packed = file.bytes.length === 0 || PACKED.test(path) ? undefined : await deflateRaw(file.bytes);
    const deflated = packed !== undefined && packed.length < file.bytes.length;
    const data = deflated ? packed : file.bytes;
    const method = deflated ? 8 : 0;
    const version = deflated ? 20 : 10;
    const local = new Uint8Array(30 + name.length);
    const l = new DataView(local.buffer);
    l.setUint32(0, SIG_LOCAL, true);
    l.setUint16(4, version, true);
    l.setUint16(6, 0x0800, true); // names are UTF-8
    l.setUint16(8, method, true);
    l.setUint16(10, time, true);
    l.setUint16(12, date, true);
    l.setUint32(14, crc, true);
    l.setUint32(18, data.length, true);
    l.setUint32(22, file.bytes.length, true);
    l.setUint16(26, name.length, true);
    l.setUint16(28, 0, true);
    local.set(name, 30);
    const entry = new Uint8Array(46 + name.length);
    const c = new DataView(entry.buffer);
    c.setUint32(0, SIG_CENTRAL, true);
    c.setUint16(4, (3 << 8) | 20, true); // made on Unix, so the permissions below mean something
    c.setUint16(6, version, true);
    c.setUint16(8, 0x0800, true);
    c.setUint16(10, method, true);
    c.setUint16(12, time, true);
    c.setUint16(14, date, true);
    c.setUint32(16, crc, true);
    c.setUint32(20, data.length, true);
    c.setUint32(24, file.bytes.length, true);
    c.setUint16(28, name.length, true);
    c.setUint32(38, (0o100644 << 16) >>> 0, true); // a plain file, rw-r--r--
    c.setUint32(42, offset, true);
    entry.set(name, 46);
    parts.push(local, data);
    central.push(entry);
    offset += local.length + data.length;
    if (offset >= 0xffffffff) throw new ZipError('too-big', 'The project is too big for a ZIP file.');
  }
  const directory = join(central);
  const end = new Uint8Array(22);
  const e = new DataView(end.buffer);
  e.setUint32(0, SIG_END, true);
  e.setUint16(8, files.length, true);
  e.setUint16(10, files.length, true);
  e.setUint32(12, directory.length, true);
  e.setUint32(16, offset, true);
  return join([...parts, directory, end]);
}

// -- reading --------------------------------------------------------------------------------------------------

export interface ZipFile {
  path: string;
  bytes: Uint8Array;
}

interface Listed {
  name: string;
  raw: Uint8Array;
  method: number;
  crc: number;
  packed: number;
  size: number;
  offset: number;
}

/** Whether the four bytes at `at` that read as an end record hold the fields of one: one disk, the same number of entries on it as in all, a list of files that ends before it. */
function looksLikeEnd(view: DataView, at: number): boolean {
  const disk = view.getUint16(at + 4, true);
  const directoryDisk = view.getUint16(at + 6, true);
  const onDisk = view.getUint16(at + 8, true);
  const count = view.getUint16(at + 10, true);
  const size = view.getUint32(at + 12, true);
  const start = view.getUint32(at + 16, true);
  return disk === 0 && directoryDisk === 0 && onDisk === count && start + size <= at;
}

function findEnd(view: DataView): number {
  const length = view.byteLength;
  if (length < 22) throw new ZipError('not-zip', 'This is not a ZIP file (it is too short to be one).');
  const found: number[] = [];
  const lookalikes: number[] = [];
  for (let i = length - 22; i >= Math.max(0, length - 22 - 0xffff); i--) {
    if (view.getUint32(i, true) !== SIG_END) continue;
    if (i + 22 + view.getUint16(i + 20, true) === length) found.push(i);
    // An end record whose comment does not reach the end of the file is the end of another archive hidden in this one's comment: a
    // tool that accepts it lists other files than this reader does. Four bytes alike are not enough to be one: its fields must make sense.
    else if (looksLikeEnd(view, i)) lookalikes.push(i);
  }
  if (found.length === 0) {
    if (view.getUint32(0, true) === SIG_LOCAL)
      throw new ZipError('damaged', 'This ZIP file is cut short: the end of it, where the list of files is, is missing.');
    throw new ZipError('not-zip', 'This is not a ZIP file.');
  }
  if (found.length > 1 || lookalikes.length > 0)
    throw new ZipError('damaged', 'This ZIP file has more than one end in it, so it is not clear what it holds, and it is not opened.');
  return found[0] as number;
}

const damaged = (why: string): ZipError => new ZipError('damaged', `This ZIP file is damaged: ${why}.`);

function strictName(raw: Uint8Array): string {
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(raw);
  } catch {
    throw new ZipError('bad-name', 'A name in this ZIP file is not valid UTF-8 text, so the ZIP file is not opened.');
  }
}

/** What a platform's file mode says about an entry: only plain files and folders are unpacked. */
function refuseLinks(made: number, attributes: number, name: string): void {
  if (made >>> 8 !== 3) return;
  const type = (attributes >>> 16) & 0o170000;
  if (type !== 0 && type !== 0o100000 && type !== 0o040000)
    throw new ZipError('unsupported', `${quoteName(name)} is a link or a special file, not a plain file, so this ZIP file is not opened.`);
}

/**
 * The files of an archive, after the checks in the header of this file. Folders are checked and left out; the result is in the order
 * of the archive's list. Any problem throws a `ZipError` with a sentence for the person, and nothing partial is returned.
 */
export async function readZip(archive: Uint8Array, given: Partial<ZipLimits> = {}): Promise<ZipFile[]> {
  const limits: ZipLimits = { ...ZIP_LIMITS, ...given };
  if (archive.length > limits.archiveBytes)
    throw new ZipError('too-big', `This ZIP file is ${archive.length} bytes, and the editor opens ZIP files up to ${limits.archiveBytes} bytes.`);
  const view = new DataView(archive.buffer, archive.byteOffset, archive.byteLength);
  const end = findEnd(view);
  const disk = view.getUint16(end + 4, true);
  const directoryDisk = view.getUint16(end + 6, true);
  const onDisk = view.getUint16(end + 8, true);
  const count = view.getUint16(end + 10, true);
  const size = view.getUint32(end + 12, true);
  const start = view.getUint32(end + 16, true);
  if (disk !== 0 || directoryDisk !== 0 || onDisk !== count)
    throw new ZipError('unsupported', 'This ZIP file is split over several files, which is not supported.');
  if (count === 0xffff || size === 0xffffffff || start === 0xffffffff || (end >= 20 && view.getUint32(end - 20, true) === SIG_ZIP64_LOCATOR))
    throw new ZipError('unsupported', 'This ZIP file uses ZIP64, for archives over 4 GB, which is not supported.');
  if (count > limits.entries)
    throw new ZipError('too-big', `This ZIP file lists ${count} entries, and the editor opens ZIP files with up to ${limits.entries}.`);
  if (start + size !== end) throw damaged('its list of files does not end where the end of the archive starts');

  // The list of files: every entry is checked against the limits and the rules for names before any data is touched.
  const listed: Listed[] = [];
  const names = new Map<string, string>();
  let total = 0;
  let at = start;
  for (let i = 0; i < count; i++) {
    if (at + 46 > end) throw damaged('its list of files is cut short');
    if (view.getUint32(at, true) !== SIG_CENTRAL) throw damaged('its list of files is not in order');
    const made = view.getUint16(at + 4, true);
    const flags = view.getUint16(at + 8, true);
    const method = view.getUint16(at + 10, true);
    const crc = view.getUint32(at + 16, true);
    const packed = view.getUint32(at + 20, true);
    const length = view.getUint32(at + 24, true);
    const nameLength = view.getUint16(at + 28, true);
    const extraLength = view.getUint16(at + 30, true);
    const commentLength = view.getUint16(at + 32, true);
    const startsOnDisk = view.getUint16(at + 34, true);
    const attributes = view.getUint32(at + 38, true);
    const offset = view.getUint32(at + 42, true);
    const next = at + 46 + nameLength + extraLength + commentLength;
    if (next > end) throw damaged('its list of files is cut short');
    const raw = new Uint8Array(archive.subarray(at + 46, at + 46 + nameLength));
    const name = strictName(raw);
    const path = checkZipPath(name, limits);
    const folder = name.endsWith('/');
    if (flags & 0x1 || flags & 0x40) throw new ZipError('unsupported', `${quoteName(name)} is encrypted, which is not supported.`);
    if (flags & 0x20 || flags & 0x2000) throw new ZipError('unsupported', `${quoteName(name)} uses a feature of ZIP files that is not supported.`);
    if (method !== 0 && method !== 8)
      throw new ZipError('unsupported', `${quoteName(name)} is packed with method ${method}; only stored and deflate are supported.`);
    if (startsOnDisk !== 0) throw new ZipError('unsupported', 'This ZIP file is split over several files, which is not supported.');
    if (packed === 0xffffffff || length === 0xffffffff || offset === 0xffffffff)
      throw new ZipError('unsupported', 'This ZIP file uses ZIP64, which is not supported.');
    refuseLinks(made, attributes, name);
    const key = path.normalize('NFC').toLowerCase();
    const earlier = names.get(key);
    if (earlier !== undefined)
      throw new ZipError(
        'bad-name',
        earlier === path
          ? `The name ${quoteName(path)} is in this ZIP file twice, so it is not opened.`
          : `The names ${quoteName(earlier)} and ${quoteName(path)} differ only in letter case or accents, so on some systems one would replace the other, and the ZIP file is not opened.`,
      );
    names.set(key, path);
    if (folder) {
      if (packed !== 0 || length !== 0) throw damaged(`the folder ${quoteName(name)} has data in it`);
    } else {
      if (method === 0 && packed !== length) throw damaged(`${quoteName(name)} is stored but its two sizes differ`);
      if (length > limits.fileBytes)
        throw new ZipError('too-big', `${quoteName(path)} is ${length} bytes when unpacked, and the editor opens files up to ${limits.fileBytes} bytes.`);
      if (length >= limits.ratioFrom && length > packed * limits.ratio)
        throw new ZipError(
          'too-big',
          `${quoteName(path)} is ${packed} bytes packed and ${length} bytes unpacked, which is far more than any real file grows, so it is not opened.`,
        );
      total += length;
      if (total > limits.totalBytes)
        throw new ZipError(
          'too-big',
          `The files in this ZIP file are more than ${limits.totalBytes} bytes when unpacked, which is more than the editor opens.`,
        );
      listed.push({ name: path, raw, method, crc, packed, size: length, offset });
    }
    at = next;
  }
  if (at !== end) throw damaged('its list of files has more in it than it says');
  // A name that is a file and also the folder of another file could not be unpacked anywhere.
  const filePaths = new Set(listed.map((f) => f.name));
  for (const f of listed) {
    const parts = f.name.split('/');
    for (let k = 1; k < parts.length; k++) {
      const folder = parts.slice(0, k).join('/');
      if (filePaths.has(folder)) throw new ZipError('bad-name', `${quoteName(folder)} is a file and also a folder in this ZIP file, so it is not opened.`);
    }
  }

  // Where each file's data is, and that no two files share bytes.
  const spans: { from: number; to: number; of: Listed; data: number }[] = [];
  for (const item of listed) {
    const h = item.offset;
    if (h + 30 > start) throw damaged(`${quoteName(item.name)} starts outside the data of the archive`);
    if (view.getUint32(h, true) !== SIG_LOCAL) throw damaged(`${quoteName(item.name)} does not start where the list of files says it does`);
    const flags = view.getUint16(h + 6, true);
    const method = view.getUint16(h + 8, true);
    const nameLength = view.getUint16(h + 26, true);
    const extraLength = view.getUint16(h + 28, true);
    if (flags & 0x1) throw new ZipError('unsupported', `${quoteName(item.name)} is encrypted, which is not supported.`);
    if (method !== item.method) throw damaged(`${quoteName(item.name)} is packed one way in its own header and another in the list of files`);
    if (nameLength !== item.raw.length) throw damaged(`${quoteName(item.name)} is named differently in its own header and in the list of files`);
    for (let k = 0; k < nameLength; k++)
      if (view.getUint8(h + 30 + k) !== item.raw[k]) throw damaged(`${quoteName(item.name)} is named differently in its own header and in the list of files`);
    const data = h + 30 + nameLength + extraLength;
    const to = data + item.packed;
    if (to > start) throw damaged(`the data of ${quoteName(item.name)} runs past the data of the archive`);
    spans.push({ from: h, to, of: item, data });
  }
  spans.sort((a, b) => a.from - b.from || a.to - b.to);
  for (let i = 1; i < spans.length; i++) {
    const before = spans[i - 1] as (typeof spans)[number];
    const now = spans[i] as (typeof spans)[number];
    if (now.from < before.to) throw damaged(`${quoteName(before.of.name)} and ${quoteName(now.of.name)} share bytes`);
  }

  // Unpacking, in the order of the list. Each file is held to the size and the CRC the archive gave.
  const byOffset = new Map(spans.map((s) => [s.of, s.data]));
  const files: ZipFile[] = [];
  for (const item of listed) {
    const data = byOffset.get(item) as number;
    const packed = archive.subarray(data, data + item.packed);
    const bytes = item.method === 0 ? new Uint8Array(packed) : await inflateRaw(packed, item.size, item.name);
    if (crc32(bytes) !== item.crc)
      throw new ZipError('mismatch', `${quoteName(item.name)} does not match its checksum, so the ZIP file is damaged, and it is not opened.`);
    files.push({ path: item.name, bytes });
  }
  return files;
}
