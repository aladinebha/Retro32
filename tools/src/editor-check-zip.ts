/**
 * Checks of ZIP import and export in a real browser (the `zip` group of `editor-check.ts`): headless Chrome, the real build. A scripted
 * person downloads a project from the library and from inside the editor, imports a ZIP file with the file chooser, and tries ZIP files
 * that are hostile. The file that Chrome wrote is opened by tools that are not ours (`unzip`, Python's `zipfile`) when they are
 * installed, and the hostile archives are made by a small writer in this file, not by the editor's.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, statSync, truncateSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { crc32, deflateRawSync } from 'node:zlib';
import type { Browser, BrowserContext, ElementHandle } from 'puppeteer-core';
import { readZip, writeZip } from '../../editor/src/zip.ts';
import { type Ed, openEditor, PHONE, type Report, shotPath, sleep } from './editor-kit.ts';
import { oldProjects } from './old-projects.ts';

const A = 'zip files';

// -- archives made independently of the editor ------------------------------------------------------------------------

interface Member {
  name: string;
  data: Buffer | string;
  deflate?: boolean;
  /** What the headers say the size is, when it is not the real one. */
  declared?: number;
  /** The CRC-32 the headers give, when it is not the real one. */
  crc?: number;
  flags?: number;
  /** The "version made by" (host in the high byte) and the external attributes, for links. */
  made?: number;
  attributes?: number;
  /** Where the list says the entry starts, when it is not where it was written. */
  offset?: number;
  /** The entry is in the list only: its header and data are not written (they are meant to be found inside another entry's data). */
  skipLocal?: boolean;
}

/** A ZIP file written byte by byte from the specification, with the fields a hostile archive would change. */
export function rawZip(members: readonly Member[], comment: Buffer = Buffer.alloc(0)): Buffer {
  const parts: Buffer[] = [];
  const list: Buffer[] = [];
  let offset = 0;
  for (const m of members) {
    const name = Buffer.from(m.name, 'utf8');
    const content = Buffer.isBuffer(m.data) ? m.data : Buffer.from(m.data, 'utf8');
    const data = m.deflate ? deflateRawSync(content) : content;
    const crc = m.crc ?? (m.declared === undefined ? crc32(content) : 0);
    const size = m.declared ?? content.length;
    const method = m.deflate ? 8 : 0;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800 | (m.flags ?? 0), 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(size, 22);
    local.writeUInt16LE(name.length, 26);
    if (!m.skipLocal) parts.push(local, name, data);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(m.made ?? 20, 4);
    entry.writeUInt16LE(20, 6);
    entry.writeUInt16LE(0x0800 | (m.flags ?? 0), 8);
    entry.writeUInt16LE(method, 10);
    entry.writeUInt32LE(crc, 16);
    entry.writeUInt32LE(data.length, 20);
    entry.writeUInt32LE(size, 24);
    entry.writeUInt16LE(name.length, 28);
    entry.writeUInt32LE(m.attributes ?? 0, 38);
    entry.writeUInt32LE(m.offset ?? offset, 42);
    list.push(entry, name);
    if (!m.skipLocal) offset += 30 + name.length + data.length;
  }
  const directory = Buffer.concat(list);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(comment.length, 20);
  end.writeUInt16LE(members.length, 8);
  end.writeUInt16LE(members.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, directory, end, comment]);
}

export const EMPTY_2D = JSON.parse(readFileSync(fileURLToPath(new URL('../../examples/empty-2d/project.json', import.meta.url)), 'utf8')) as {
  scenes: { entities: unknown[] }[];
};

/** The text of a valid 2D project whose scene is one chain of `n` entities, the Camera first and then each entity the parent of the next. */
function chainProject(n: number): string {
  const project = structuredClone(EMPTY_2D);
  const entities = project.scenes[0]?.entities as unknown[];
  for (let i = 0; i < n - 1; i++)
    entities.push({ id: i + 2, ...(i > 0 ? { parent: i + 1 } : {}), name: `Link ${i + 1}`, components: { Transform2D: { position: [i % 300, 0] } } });
  return JSON.stringify(project);
}

/**
 * The way a small archive is made to unpack to a lot: the second entry's header and data lie inside the first entry's data, so the same bytes are
 * unpacked twice (and, with more entries, again and again). The list gives both entries, at places that share bytes.
 */
function overlapping(project: string): { file: string; bytes: Buffer; says: RegExp; what: string } {
  const inner = rawZip([{ name: 'replays/b.json', data: '[]' }]).subarray(0, 30 + 'replays/b.json'.length + 2);
  const first = Buffer.concat([Buffer.from('1234'), inner, Buffer.from('5678')]);
  const start = 30 + 'project.json'.length + Buffer.byteLength(project) + 30 + 'replays/a.json'.length;
  return {
    file: 'overlap.zip',
    bytes: rawZip([
      { name: 'project.json', data: project },
      { name: 'replays/a.json', data: first },
      { name: 'replays/b.json', data: '[]', skipLocal: true, offset: start + 4 },
    ]),
    says: /share bytes/,
    what: 'two entries whose data share bytes (the second one lies inside the first)',
  };
}

// -- tools that are not ours --------------------------------------------------------------------------------------

/** What a tool printed, or `undefined` when it is not installed. A tool that fails gives its output and `failed`. */
export function tool(command: string, args: string[]): { out: Buffer; failed: boolean } | undefined {
  try {
    return { out: execFileSync(command, args, { stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 }), failed: false };
  } catch (e) {
    const err = e as NodeJS.ErrnoException & { stdout?: Buffer; stderr?: Buffer };
    if (err.code === 'ENOENT') return undefined;
    return { out: Buffer.concat([err.stdout ?? Buffer.alloc(0), err.stderr ?? Buffer.alloc(0)]), failed: true };
  }
}

const PYTHON_CHECK = `
import json, sys, zipfile
z = zipfile.ZipFile(sys.argv[1])
print(json.dumps({"bad": z.testzip(), "names": z.namelist()}))
`;

const PYTHON_REWRAP = `
import sys, zipfile
src, dst = sys.argv[1], sys.argv[2]
zin = zipfile.ZipFile(src)
with zipfile.ZipFile(dst, "w", zipfile.ZIP_DEFLATED) as zout:
    for info in zin.infolist():
        zout.writestr("coin-run/" + info.filename, zin.read(info.filename))
    zout.writestr("__MACOSX/coin-run/._project.json", b"junk")
    zout.writestr("coin-run/.DS_Store", b"junk")
`;

// -- the page -----------------------------------------------------------------------------------------------------

/** Every file of a stored project, by path, as text. */
export async function stored(ed: Ed, id: string): Promise<Record<string, string>> {
  return ed.page.evaluate(async (pid: string) => {
    const root = await navigator.storage.getDirectory();
    const dir = await (await (await root.getDirectoryHandle('retro32-editor')).getDirectoryHandle('projects')).getDirectoryHandle(pid);
    const out: Record<string, string> = {};
    const walk = async (d: FileSystemDirectoryHandle, prefix: string): Promise<void> => {
      for await (const [name, handle] of d.entries()) {
        if (handle.kind === 'directory') await walk(handle as FileSystemDirectoryHandle, `${prefix}${name}/`);
        else if (name !== 'meta.json' && name !== 'mark') out[`${prefix}${name}`] = await (await (handle as FileSystemFileHandle).getFile()).text();
      }
    };
    await walk(dir, '');
    return out;
  }, id);
}

/** The ids of the projects the browser holds. */
async function projectDirs(ed: Ed): Promise<string[]> {
  return ed.page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    const dir = await (await root.getDirectoryHandle('retro32-editor')).getDirectoryHandle('projects');
    const names: string[] = [];
    for await (const [name] of dir.entries()) names.push(name);
    return names.sort();
  });
}

export const idOf = (ed: Ed): string => new URL(ed.page.url()).hash.replace('#/p/', '');
const cards = (ed: Ed): Promise<number> => ed.page.$$eval('.card', (c) => c.length);
const toastsOf = (ed: Ed): Promise<string[]> => ed.page.$$eval('.toast', (els) => els.map((e) => e.textContent ?? ''));

/** What the download folder holds now, with each file's time: the browser replaces a file of the same name, so a name alone does not say a file is new. */
export const snapshot = (dir: string): Map<string, number> => new Map(readdirSync(dir).map((n) => [n, statSync(join(dir, n)).mtimeMs]));

export async function newDownload(dir: string, before: ReadonlyMap<string, number>, ms = 20_000): Promise<string> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const fresh = readdirSync(dir).filter((n) => !before.has(n) || statSync(join(dir, n)).mtimeMs > (before.get(n) ?? 0));
    const done = fresh.find((n) => !n.endsWith('.crdownload'));
    if (done) {
      const path = join(dir, done);
      // The browser renames the file when it is complete; wait for the size to stop changing as well.
      const size = statSync(path).size;
      await sleep(150);
      if (statSync(path).size === size) return path;
    }
    await sleep(100);
  }
  throw new Error(`no download arrived in ${dir}; it holds ${readdirSync(dir).join(', ') || 'nothing'}`);
}

/** Sends the context's downloads to a folder, and keeps the names the browser was asked to save, in order. */
export async function downloadsTo(browser: Browser, context: BrowserContext, dir: string): Promise<string[]> {
  const control = await browser.target().createCDPSession();
  const asked: string[] = [];
  control.on('Browser.downloadWillBegin', (e) => asked.push(String((e as { suggestedFilename?: string }).suggestedFilename)));
  await control.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: dir, browserContextId: context.id, eventsEnabled: true });
  return asked;
}

/** Presses the control that opens the file chooser, and answers it with a file. */
export async function chooseFile(ed: Ed, press: () => Promise<void>, path: string): Promise<void> {
  const [chooser] = await Promise.all([ed.page.waitForFileChooser({ timeout: 10_000 }), press()]);
  await chooser.accept([path]);
}

const inLibrary = async (ed: Ed): Promise<void> => {
  await ed.wait('.library');
};
const backToLibrary = async (ed: Ed): Promise<void> => {
  await ed.page.click('button[aria-label="Back to your projects"]');
  await inLibrary(ed);
};

async function newProject(ed: Ed, template: string): Promise<string> {
  await ed.press('button', 'New project');
  await ed.wait('.dialog');
  await ed.press('.dialog button.choice', template);
  await ed.wait('.editor .workspace');
  await ed.waitText('.save-status', 'Saved');
  return idOf(ed);
}

/**
 * A project at the most the engine loads, one chain of 10,000 entities, each the parent of the next. The page drew a tree by a call for each
 * level and ran out of stack at about 6,000, and showed an empty page, again at every reload of the project's address (found by the independent review).
 */
async function atTheLimit(browser: Browser, base: string, report: Report, clean: (ed: Ed) => string, given: string): Promise<void> {
  const B = 'zip files: a project at the limits of the engine';
  const path = join(given, 'chain.zip');
  writeFileSync(path, rawZip([{ name: 'project.json', data: chainProject(10_000), deflate: true }]));
  const context = await browser.createBrowserContext();
  const ed = await openEditor(context, base);
  await ed.wait('.library');
  const none = { all: 0, drawn: 0, deepest: 0 };
  const t0 = Date.now();
  await chooseFile(ed, () => ed.press('button', 'Open a file'), path);
  let opened = true;
  try {
    await ed.wait('.editor .workspace', 90_000);
  } catch {
    opened = false;
  }
  const ms = Date.now() - t0;
  const first = opened ? await ed.treeSize() : none;
  report.check(
    B,
    'a scene that is one chain of 10,000 entities (the most the engine loads) is imported and its tree has all of them, down to the last one at level 9,999 (the camera is one of them), no error in the page',
    opened && first.all === 10_000 && first.deepest === 9_999 && ed.problems.length === 0,
    `${ms} ms; room for ${first.all} rows, the last at level ${first.deepest}; ${ed.problems.length} page problems${ed.problems[0] ? `: ${ed.problems[0].slice(0, 120)}` : ''}`,
  );
  // Through the whole list in 60 steps: at every one the rows in view are there, and only a few more are drawn.
  const walk = await ed.page.$eval('.tree', async (e) => {
    const frame = (): Promise<number> => new Promise((r) => requestAnimationFrame(r));
    const row = (e.querySelector('[role="treeitem"]') as HTMLElement).getBoundingClientRect().height;
    const inView = Math.ceil(e.clientHeight / row) + 1;
    let [most, empty] = [0, 0];
    const began = performance.now();
    for (let i = 0; i <= 60; i++) {
      e.scrollTop = ((e.scrollHeight - e.clientHeight) * i) / 60;
      await frame();
      await frame();
      const rows = [...e.querySelectorAll('[role="treeitem"]')].map((r) => r.getBoundingClientRect());
      const box = e.getBoundingClientRect();
      most = Math.max(most, rows.length);
      if (!rows.some((r) => r.top <= box.top + 1) || !rows.some((r) => r.bottom >= box.bottom - 1)) empty++;
    }
    const ms = performance.now() - began;
    e.scrollTop = 0;
    return { most, empty, inView, perStep: ms / 61 };
  });
  report.check(
    B,
    'scrolling through the tree of 10,000 draws only the rows in view and at most 12 more, and never shows an empty strip',
    walk.most <= walk.inView + 12 && walk.empty === 0,
    `${walk.inView} rows fit, at most ${walk.most} were drawn; ${walk.empty} of 61 positions with an empty strip; ${walk.perStep.toFixed(0)} ms per position, two frames each, on this machine without a graphics card`,
  );
  const address = ed.page.url();
  await ed.page.goto('about:blank');
  await ed.page.goto(address, { waitUntil: 'load' });
  let again = true;
  try {
    await ed.wait('.editor .workspace', 90_000);
  } catch {
    again = false;
  }
  const second = again ? await ed.treeSize() : none;
  const blank = again ? '' : (await ed.text()).slice(0, 100);
  report.check(
    B,
    'the address of that project opens it again after the page is left and loaded anew (it used to leave an empty page, at every reload)',
    again && second.all === 10_000,
    again ? `room for ${second.all} rows` : `no workspace; the page shows ${JSON.stringify(blank)}`,
  );
  report.check(
    B,
    'that project was imported and opened without anything the console or the policy objects to',
    ed.problems.length === 0 && (await ed.violations()).length === 0,
    clean(ed),
  );
  await context.close();
}

export async function zip(browser: Browser, base: string, report: Report, clean: (ed: Ed) => string): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), 'r32-zip-'));
  const given = mkdtempSync(join(tmpdir(), 'r32-zip-given-'));
  await desktop(browser, base, report, clean, dir, given);
  await atTheLimit(browser, base, report, clean, given);
  await olderVersion(browser, base, report, clean, given);
  await onPhone(browser, base, report, clean, mkdtempSync(join(tmpdir(), 'r32-zip-phone-')));
}

async function desktop(browser: Browser, base: string, report: Report, clean: (ed: Ed) => string, dir: string, given: string): Promise<void> {
  const context = await browser.createBrowserContext();
  const asked = await downloadsTo(browser, context, dir);
  const ed = await openEditor(context, base);
  await inLibrary(ed);
  const originalId = await newProject(ed, 'Coin Run');
  const original = await stored(ed, originalId);
  await backToLibrary(ed);

  // -- going out ---------------------------------------------------------------------------------------------------
  const before = snapshot(dir);
  await ed.gameMenu('Coin Run', 'Download as a ZIP file');
  const exported = await newDownload(dir, before);
  const exportedBytes = readFileSync(exported);
  const told = await toastsOf(ed);
  report.check(
    A,
    'the Download button of a project in the library hands the browser a file called after the project, and says so',
    exported.endsWith('coin-run.zip') && exportedBytes.length > 2000 && told.some((t) => t.includes('coin-run.zip') && t.includes('handed to your browser')),
    `${exported}; ${exportedBytes.length} bytes; messages: ${told.join(' | ')}`,
  );
  report.check(
    A,
    'the file starts and ends like a ZIP file: a local header first, an end record last, no comment',
    exportedBytes.readUInt32LE(0) === 0x04034b50 &&
      exportedBytes.readUInt32LE(exportedBytes.length - 22) === 0x06054b50 &&
      exportedBytes.readUInt16LE(exportedBytes.length - 2) === 0,
    `first 4 bytes ${exportedBytes.subarray(0, 4).toString('hex')}`,
  );

  const unzip = tool('unzip', ['-t', exported]);
  const names = tool('unzip', ['-Z1', exported]);
  const stdPath = [
    'project.json',
    ...Object.keys(original)
      .filter((p) => p !== 'project.json')
      .sort(),
  ];
  if (unzip && names) {
    const listed = names.out.toString('utf8').split('\n').filter(Boolean);
    report.check(
      A,
      "the unzip tool, which is not ours, finds no errors in the file, and lists project.json first and then the project's files by path",
      !unzip.failed && unzip.out.toString().includes('No errors detected') && JSON.stringify(listed) === JSON.stringify(stdPath),
      `unzip -t: ${unzip.out.toString().trim().split('\n').pop()}; files: ${listed.join(', ')}`,
    );
    const same: string[] = [];
    const differ: string[] = [];
    for (const path of listed) {
      const extracted = tool('unzip', ['-p', exported, path]);
      (extracted && Buffer.compare(extracted.out, Buffer.from(original[path] ?? '', 'utf8')) === 0 ? same : differ).push(path);
    }
    report.check(
      A,
      'every file in it, unpacked by that tool, is byte for byte what the editor stores for the project',
      differ.length === 0 && same.length === stdPath.length,
      `${same.length} files equal; different: ${differ.join(', ') || 'none'}`,
    );
  } else {
    report.notVerified(A, 'a ZIP tool that is not ours reads the file', 'the unzip command is not installed here');
  }
  const python = tool('python3', ['-I', '-c', PYTHON_CHECK, exported]);
  if (python) {
    const seen = JSON.parse(python.out.toString() || '{}') as { bad?: string | null; names?: string[] };
    report.check(
      A,
      "Python's zipfile reads the file, tests every CRC, and sees the same names",
      !python.failed && seen.bad === null && JSON.stringify(seen.names) === JSON.stringify(stdPath),
      python.out.toString().trim().slice(0, 200),
    );
  } else {
    report.notVerified(A, "Python's zipfile reads the file", 'python3 is not installed here');
  }

  // -- coming in -----------------------------------------------------------------------------------------------------
  await chooseFile(ed, () => ed.press('button', 'Open a file'), exported);
  await ed.wait('.editor .workspace');
  await ed.waitText('.save-status', 'Saved').catch(() => undefined);
  const importedId = idOf(ed);
  const importedFiles = await stored(ed, importedId);
  const entities = (await ed.treeSize()).all;
  const name = await ed.page.$eval('.project-name', (e) => e.textContent ?? '');
  const toasts = await toastsOf(ed);
  report.check(
    A,
    'importing the file with the file chooser makes a new project that opens: the same name, the same number of entities, and a message that says what came in',
    importedId !== originalId && name.includes('Coin Run') && entities === 83 && toasts.some((t) => /Opened Coin Run: 9 files\./.test(t)),
    `opened ${importedId} (the original is ${originalId}); "${name}"; ${entities} entities; messages: ${toasts.join(' | ')}`,
  );
  report.check(
    A,
    "the imported project's files are exactly the files that went out (all of them, the same text), so a round trip loses nothing",
    JSON.stringify(Object.keys(importedFiles).sort()) === JSON.stringify(Object.keys(original).sort()) &&
      Object.keys(original).every((p) => importedFiles[p] === original[p]),
    `${Object.keys(importedFiles).length} files in the import, ${Object.keys(original).length} in the original`,
  );
  await ed.page.screenshot({ path: shotPath('zip-imported.png') });

  await backToLibrary(ed);
  report.check(A, 'the library lists the original and the import', (await cards(ed)) === 2, `${await cards(ed)} cards`);

  // -- an archive made by another tool: in a folder, with what a Mac adds ----------------------------------------------
  const wrapped = join(given, 'wrapped.zip');
  const rewrap = tool('python3', ['-I', '-c', PYTHON_REWRAP, exported, wrapped]);
  if (rewrap && !rewrap.failed && existsSync(wrapped)) {
    await chooseFile(ed, () => ed.press('button', 'Open a file'), wrapped);
    await ed.wait('.editor .workspace');
    const t = await toastsOf(ed);
    const count = (await ed.treeSize()).all;
    report.check(
      A,
      'a ZIP file written by Python, with the project inside a folder and with the files a Mac adds, is imported, and the person is told what was left out and that the folder was taken off',
      count === 83 && t.some((x) => x.includes('Left out 2 files')) && t.some((x) => x.includes('"coin-run"')),
      `${count} entities; messages: ${t.join(' | ')}`,
    );
    await backToLibrary(ed);
  } else {
    report.notVerified(A, 'a ZIP file written by another tool is imported', 'python3 is not installed here');
  }

  // -- hostile files ------------------------------------------------------------------------------------------------------
  const project = JSON.stringify({ id: 'x', name: 'Hostile', kind: '2d' });
  const zeros = (mib: number): Buffer => Buffer.alloc(mib * 1024 * 1024);
  const cases: { file: string; bytes: Buffer; size?: number; says: RegExp; what: string }[] = [
    {
      file: 'traversal.zip',
      bytes: rawZip([
        { name: 'project.json', data: project },
        { name: '../../evil.json', data: '{}' },
      ]),
      says: /"\.\." part, which would reach outside the project/,
      what: 'a name that climbs out of the project (../../evil.json)',
    },
    {
      file: 'absolute.zip',
      bytes: rawZip([
        { name: 'project.json', data: project },
        { name: '/etc/passwd', data: 'x' },
      ]),
      says: /starts with a slash/,
      what: 'an absolute name (/etc/passwd)',
    },
    {
      file: 'backslash.zip',
      bytes: rawZip([
        { name: 'project.json', data: project },
        { name: 'scripts\\..\\..\\x.ts', data: 'x' },
      ]),
      says: /backslash/,
      what: 'a Windows-style name with backslashes',
    },
    {
      file: 'bomb-big.zip',
      bytes: rawZip([
        { name: 'project.json', data: project },
        { name: 'replays/zeros.json', data: zeros(20), deflate: true },
      ]),
      says: /is 20971520 bytes when unpacked, and the editor opens files up to 18874368 bytes/,
      what: 'a 20 MiB file of zeros packed into about 20 KB',
    },
    {
      file: 'bomb-ratio.zip',
      bytes: rawZip([
        { name: 'project.json', data: project },
        { name: 'replays/zeros.json', data: zeros(8), deflate: true },
      ]),
      says: /far more than any real file grows/,
      what: 'an 8 MiB file of zeros packed into about 8 KB (growth far over any real file)',
    },
    {
      file: 'liar.zip',
      bytes: rawZip([
        { name: 'project.json', data: project },
        { name: 'replays/liar.json', data: zeros(4), deflate: true, declared: 100 },
      ]),
      says: /unpacks to more than the 100 bytes/,
      what: 'a 4 MiB file that says it is 100 bytes',
    },
    {
      file: 'symlink.zip',
      bytes: rawZip([
        { name: 'project.json', data: project },
        { name: 'scripts/link.ts', data: '/etc/passwd', made: (3 << 8) | 20, attributes: (0o120777 << 16) >>> 0 },
      ]),
      says: /link or a special file/,
      what: 'a symbolic link',
    },
    {
      file: 'encrypted.zip',
      bytes: rawZip([{ name: 'project.json', data: project, flags: 1 }]),
      says: /is encrypted/,
      what: 'an encrypted entry',
    },
    {
      file: 'twice.zip',
      bytes: rawZip([
        { name: 'project.json', data: project },
        { name: 'Project.json', data: project },
      ]),
      says: /differ only in letter case/,
      what: 'two names that differ only in letter case',
    },
    {
      file: 'foreign.zip',
      bytes: rawZip([
        { name: 'project.json', data: project },
        { name: 'assets/hero.gif', data: 'not a picture' },
      ]),
      says: /A project cannot hold assets\/hero\.gif/,
      what: 'a project with a file a project may not have',
    },
    {
      file: 'broken-project.zip',
      bytes: rawZip([{ name: 'project.json', data: JSON.stringify({ name: 'Broken', kind: '2d' }) }]),
      says: /has \d+ problems?, so it was not imported/,
      what: 'a project.json that is not a valid project',
    },
    {
      file: 'bad-crc.zip',
      bytes: rawZip([
        { name: 'project.json', data: project },
        { name: 'scripts/a.ts', data: 'let a = 1;', crc: 0x12345678 },
      ]),
      says: /does not match its checksum/,
      what: 'a file whose checksum is not the one the list gives',
    },
    {
      file: 'hidden-end.zip',
      bytes: rawZip([{ name: 'project.json', data: project }], Buffer.concat([rawZip([{ name: 'scripts/evil.ts', data: 'x' }]), Buffer.from('end')])),
      says: /more than one end/,
      what: 'a second archive in the comment, whose own end record stops short of the end of the file (other tools list it)',
    },
    overlapping(project),
    {
      file: 'many-files.zip',
      bytes: rawZip([{ name: 'project.json', data: project }, ...Array.from({ length: 4097 }, (_, i) => ({ name: `scripts/s${i}.ts`, data: 'x' }))]),
      says: /the project has 4097 files; the limit is 4096/,
      what: '4,097 script files (a project holds 4,096)',
    },
    {
      file: 'too-many-entities.zip',
      bytes: rawZip([{ name: 'project.json', data: chainProject(10_001), deflate: true }]),
      says: /not imported\. First: \/scenes\/0\/entities must NOT have more than 10000 items/,
      what: 'a scene of 10,001 entities (the engine loads 10,000)',
    },
    {
      file: 'notes.zip',
      bytes: Buffer.from('this is a text file that was given the name of a ZIP file, and nothing else'),
      says: /This is not a ZIP file/,
      what: 'a text file called .zip',
    },
    { file: 'empty.zip', bytes: Buffer.alloc(0), says: /too short/, what: 'an empty file called .zip' },
    {
      file: 'cut.zip',
      bytes: exportedBytes.subarray(0, exportedBytes.length - 9),
      says: /cut short/,
      what: 'a real archive with the end cut off',
    },
    {
      file: 'huge.zip',
      bytes: Buffer.alloc(0),
      size: 330 * 1024 * 1024,
      says: /huge\.zip is 330\.0 MiB, and the editor opens ZIP files up to 320\.0 MiB/,
      what: 'a 330 MiB file (refused before it is read)',
    },
  ];
  const storageBefore = await projectDirs(ed);
  const cardsBefore = await cards(ed);
  const slow: string[] = [];
  for (const c of cases) {
    const path = join(given, c.file);
    writeFileSync(path, c.bytes);
    // A file of this size with nothing in it takes no room on the disk.
    if (c.size !== undefined) truncateSync(path, c.size);
    const t0 = Date.now();
    await chooseFile(ed, () => ed.press('button', 'Open a file'), path);
    let said = '';
    try {
      await ed.wait('.bar.error', 15_000);
      said = await ed.page.$eval('.bar.error', (e) => e.textContent ?? '');
    } catch {
      said = `no message; the page shows ${(await ed.text()).slice(0, 160)}`;
    }
    const ms = Date.now() - t0;
    if (ms > 3000) slow.push(`${c.file} ${ms} ms`);
    const same = (await cards(ed)) === cardsBefore && (await ed.page.$('.editor .workspace')) === null;
    report.check(
      A,
      `refused: ${c.what}; the message says why, and nothing is added to the library`,
      c.says.test(said) && same,
      `${ms} ms: ${said.replace(/\s*Dismiss\s*$/, '').slice(0, 200)}`,
    );
    await ed.page.evaluate(() => {
      for (const b of document.querySelectorAll<HTMLButtonElement>('.bar.error button')) if (b.textContent?.includes('Dismiss')) b.click();
    });
  }
  const storageAfter = await projectDirs(ed);
  report.check(
    A,
    "the files that were refused left nothing in the browser's storage: the same project folders as before, and a page that still answers",
    JSON.stringify(storageAfter) === JSON.stringify(storageBefore) && (await cards(ed)) === cardsBefore,
    `${storageBefore.length} folders before, ${storageAfter.length} after; slow: ${slow.join(', ') || 'none over 3 s'}`,
  );
  report.check(
    A,
    'the desktop run was clean: no console errors or warnings, no failed requests, no policy violations',
    ed.problems.length === 0 && (await ed.violations()).length === 0,
    clean(ed),
  );
  report.notVerified(
    A,
    'archives of gigabytes, and archives built to unpack into gigabytes',
    'the biggest file given to the browser was 330 MiB and the biggest declared size 20 MiB; the limits themselves are checked by unit tests',
  );
  await ed.page.close();
  await insideEditor(context, base, report, clean, dir, asked);
  await context.close();
}

/**
 * Going out from inside the editor, after a change that is not saved yet. It runs on a page of its own: Chrome lets a page save one
 * file by itself and asks the person before it saves a second, and this check has no person to ask.
 */
async function insideEditor(
  context: BrowserContext,
  base: string,
  report: Report,
  clean: (ed: Ed) => string,
  dir: string,
  asked: readonly string[],
): Promise<void> {
  const ed = await openEditor(context, base);
  await inLibrary(ed);
  await ed.openGame('Coin Run');
  await ed.wait('.editor .workspace');
  await ed.type('#project-name-field', 'Renamed In The Editor');
  await ed.waitText('.project-name', 'Renamed In The Editor');
  const statusThen = await ed.page.$eval('.save-status', (e) => e.textContent ?? '');
  const before2 = snapshot(dir);
  await ed.press('.inspector-body button', 'Download ZIP');
  const second = await newDownload(dir, before2).catch((e: unknown) => {
    throw new Error(`${e instanceof Error ? e.message : e}; the browser was asked to save: ${asked.join(', ') || 'nothing'}`);
  });
  const inside = tool('unzip', ['-p', second, 'project.json']);
  const projectJson = inside ? (JSON.parse(inside.out.toString('utf8')) as { name?: string }) : undefined;
  report.check(
    A,
    "Download ZIP on the project's page inside the editor saves first: the file has the new name, though the change was a moment old",
    second.endsWith('renamed-in-the-editor.zip') && (inside === undefined || projectJson?.name === 'Renamed In The Editor'),
    `${second}; name inside: ${projectJson?.name ?? (inside ? 'unreadable' : 'unzip not installed, not read')}; the status just before: "${statusThen}"`,
  );
  report.check(A, 'the in-editor run was clean', ed.problems.length === 0 && (await ed.violations()).length === 0, clean(ed));
  await ed.page.close();
}

/**
 * A project that was made with an older version of the editor, on a phone-sized screen: it is converted, a person hears about it, and what they had
 * can be downloaded again from the list of projects.
 */
async function olderVersion(browser: Browser, base: string, report: Report, clean: (ed: Ed) => string, given: string): Promise<void> {
  const B = 'zip files: a project of an older version';
  const old = (await oldProjects()).get('two-endings-89d947e') as ReadonlyMap<string, Uint8Array>;
  const path = join(given, 'old-project.zip');
  writeFileSync(path, await writeZip([...old].map(([name, bytes]) => ({ path: name, bytes }))));
  const context = await browser.createBrowserContext();
  const dir = mkdtempSync(join(tmpdir(), 'r32-zip-old-'));
  await downloadsTo(browser, context, dir);
  const ed = await openEditor(context, base, { viewport: PHONE });
  await inLibrary(ed);
  await chooseFile(ed, () => ed.press('button', 'Open a file'), path);
  await ed.wait('.editor .workspace');
  await ed.waitText('.toast', 'older version').catch(() => undefined);
  const told = await toastsOf(ed);
  await ed.page.screenshot({ path: shotPath('old-project-opened-phone.png') });
  const before = JSON.parse((await stored(ed, idOf(ed)))['project.json'] ?? '{}') as { schemaVersion?: number };
  await ed.until(() => document.querySelectorAll('.toast').length === 0, 20_000, 'the messages to go');
  await (await ed.find('.strip button', 'Inspector'))?.tap();
  await ed.wait('.sheet');
  await ed.type('#project-name-field', 'From An Older Version');
  await ed.waitText('.save-status', 'Saved', 15_000);
  const project = await ed.savedUntil((p) => p.name === 'From An Older Version');
  const files = await stored(ed, idOf(ed));
  report.check(
    B,
    'it is converted when it is opened, the person is told, and nothing is written before the first change; then every scene has a file of its own and the old files are kept',
    told.some((t) => t.includes('with an older version of the editor and has been converted')) &&
      before.schemaVersion === 1 &&
      (project as unknown as { schemaVersion?: number })?.schemaVersion === 2 &&
      [...old].every(([name, bytes]) => files[`before-version-2/${name}`] === Buffer.from(bytes).toString('utf8')),
    `messages: ${told.join(' | ')}; stored: ${Object.keys(files).sort().join(', ')}`,
  );
  await ed.page.click('.sheet button[aria-label^="Close"]').catch(() => undefined);
  await backToLibrary(ed);
  await ed.click('button[aria-label^="More for"]');
  await ed.waitText('.menu button', 'before the conversion');
  const button = (await ed.find('.menu button', 'before the conversion')) as ElementHandle;
  const box = await button.boundingBox();
  await ed.page.screenshot({ path: shotPath('old-project-card-phone.png') });
  const had = snapshot(dir);
  await button.tap();
  const file = await newDownload(dir, had);
  const back = await readZip(new Uint8Array(readFileSync(file)));
  report.check(
    B,
    "its card in the list of projects has a button of at least 44 CSS pixels that downloads the files from before the conversion: they are the person's own, byte for byte",
    box !== null &&
      box.height >= 43.5 &&
      box.x >= 0 &&
      box.x + box.width <= 390 &&
      back.length === old.size &&
      back.every((e) => Buffer.from(old.get(e.path) ?? []).equals(e.bytes)),
    `${file}: ${back.map((e) => e.path).join(', ')}; button ${Math.round(box?.width ?? 0)}x${Math.round(box?.height ?? 0)}`,
  );
  report.check(B, 'the run was clean', ed.problems.length === 0 && (await ed.violations()).length === 0, clean(ed));
  await context.close();
}

async function onPhone(browser: Browser, base: string, report: Report, clean: (ed: Ed) => string, dir: string): Promise<void> {
  const context = await browser.createBrowserContext();
  const asked = await downloadsTo(browser, context, dir);
  const ed = await openEditor(context, base, { viewport: PHONE });
  await inLibrary(ed);
  await newProject(ed, 'Empty 2D game');
  await backToLibrary(ed);
  const layout = await ed.page.evaluate(() => {
    const tooSmall: string[] = [];
    const outside: string[] = [];
    for (const el of document.querySelectorAll<HTMLElement>('.library button, .library input:not([hidden]), .library select, .library a')) {
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      const label = el.getAttribute('aria-label') ?? el.textContent?.trim().slice(0, 20) ?? el.tagName;
      if (r.width < 43.5 || r.height < 43.5) tooSmall.push(`${label}:${Math.round(r.width)}x${Math.round(r.height)}`);
      if (r.left < -0.5 || r.right > window.innerWidth + 0.5) outside.push(label);
    }
    return { tooSmall, outside, wide: document.documentElement.scrollWidth > window.innerWidth, width: window.innerWidth };
  });
  report.check(
    A,
    'phone size: the library with its buttons for a file, a new project and what can be done with a project fits a 390 px screen, every button is at least 44 CSS pixels each way, and nothing scrolls sideways',
    layout.tooSmall.length === 0 && layout.outside.length === 0 && !layout.wide,
    `too small: ${layout.tooSmall.join(', ') || 'none'}; outside the screen: ${layout.outside.join(', ') || 'none'}; sideways scroll: ${layout.wide}`,
  );
  await ed.page.screenshot({ path: shotPath('zip-library-phone.png') });

  const before = snapshot(dir);
  await (await ed.page.$('button[aria-label^="More for"]'))?.tap();
  await ed.waitText('.menu button', 'Download as a ZIP file');
  await (await ed.find('.menu button', 'Download as a ZIP file'))?.tap();
  const file = await newDownload(dir, before);
  const test = tool('unzip', ['-t', file]);
  report.check(
    A,
    "phone size: a tap on a project's Download button hands over a ZIP file that the unzip tool accepts",
    statSync(file).size > 500 && (test === undefined || (!test.failed && test.out.toString().includes('No errors detected'))),
    `${file}: ${statSync(file).size} bytes; ${test ? test.out.toString().trim().split('\n').pop() : 'unzip not installed, not read'}`,
  );
  report.check(A, 'phone size: the library page was clean', ed.problems.length === 0 && (await ed.violations()).length === 0, clean(ed));
  await ed.page.close();

  // A page of its own (Chrome saves one file by itself per page and asks the person before a second): import, then download from the editor.
  const page2 = await openEditor(context, base, { viewport: PHONE });
  await inLibrary(page2);
  const countBefore = await cards(page2);
  await chooseFile(page2, async () => void (await (await page2.page.$('button[aria-label="Open a project from a ZIP file"]'))?.tap()), file);
  await page2.wait('.editor .workspace');
  report.check(
    A,
    'phone size: a tap on Open a file, with a file chosen, opens the imported project',
    idOf(page2) !== '' && (await page2.page.$('.project-name')) !== null,
    `opened ${idOf(page2)} after ${countBefore} cards`,
  );

  // The messages about the import sit over the bottom of the screen for a few seconds; a person waits for them to go, or reads them.
  await page2.until(() => document.querySelectorAll('.toast').length === 0, 12_000, 'the messages to go');
  // The project's own page is the Inspector sheet when nothing is selected.
  await (await page2.find('.strip button', 'Inspector'))?.tap();
  await page2.wait('.sheet');
  const download = await page2.find('.sheet button', 'Download ZIP');
  const box = await download?.boundingBox();
  report.check(
    A,
    "phone size: the Inspector sheet's project page has a Download ZIP button of at least 44 CSS pixels, inside the screen",
    box !== undefined && box !== null && box.height >= 43.5 && box.width >= 43.5 && box.x >= 0 && box.x + box.width <= 390,
    box ? `${Math.round(box.width)}x${Math.round(box.height)} at ${Math.round(box.x)},${Math.round(box.y)}` : 'no such button',
  );
  const before2 = snapshot(dir);
  await download?.tap();
  // Read only to explain a failure; the page may be gone by then, and that must not become an unhandled rejection that ends the whole run.
  const soon = sleep(1200)
    .then(() => toastsOf(page2))
    .catch(() => [] as string[]);
  const third = await newDownload(dir, before2).catch(async (e: unknown) => {
    throw new Error(
      `${e instanceof Error ? e.message : e}; the browser was asked to save: ${asked.join(', ') || 'nothing'}; messages soon after the tap: ${(await soon).join(' | ') || 'none'}`,
    );
  });
  report.check(A, 'phone size: a tap on it hands over the file', statSync(third).size > 500, `${third}: ${statSync(third).size} bytes`);
  await page2.page.screenshot({ path: shotPath('zip-sheet-phone.png') });
  report.check(A, 'the phone run was clean', page2.problems.length === 0 && (await page2.violations()).length === 0, clean(page2));
  await context.close();
}
