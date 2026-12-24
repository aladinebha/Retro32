/**
 * What every storage of the editor has to do. The same cases run over the memory storage in Node (`contract.test.ts`) and
 * over the real OPFS and IndexedDB of headless Chrome (a bundle of this file is loaded into a page there). It uses only
 * its own project ids, and removes them when it is done, so it can run in a browser profile that holds other projects.
 */
import { type Folder, FolderStore, type JsonObject, newProject } from '@retro32/commands';
import type { LibraryEntry, ProjectStorage } from './backend.ts';

export interface ContractResult {
  name: string;
  ok: boolean;
  detail: string;
}

const encoder = new TextEncoder();
const utf8 = (files: Record<string, string>): Map<string, Uint8Array> => new Map(Object.entries(files).map(([path, text]) => [path, encoder.encode(text)]));

/** Everything in a folder. */
async function contentOf(folder: Folder, below?: string): Promise<Map<string, Uint8Array>> {
  const out = new Map<string, Uint8Array>();
  for (const path of (await folder.list(below)).keys()) out.set(path, await folder.read(below === undefined ? path : `${below}/${path}`));
  return out;
}

const same = (a: ReadonlyMap<string, Uint8Array>, b: ReadonlyMap<string, Uint8Array>): boolean =>
  a.size === b.size && [...b].every(([path, bytes]) => a.get(path)?.length === bytes.length && bytes.every((x, i) => a.get(path)?.[i] === x));

const names = (files: ReadonlyMap<string, unknown>): string => [...files.keys()].sort().join(',');

const entry = (id: string, name = id): LibraryEntry => ({ id, name, kind: '2d', updatedAt: 1000, bytes: 10 });

type Case = [name: string, run: (s: ProjectStorage, id: (n: string) => string) => Promise<string>];

const cases: Case[] = [
  [
    'a picture for the start page is kept beside the files and is none of them; it goes with the project, and a project that is not there gets none',
    async (s, id) => {
      const [here, gone] = [id('cover'), id('no-cover')];
      const picture = new Blob([new Uint8Array([1, 2, 3])], { type: 'image/webp' });
      await s.setCover(gone, picture);
      if ((await s.list()).some((e) => e.id === gone) || (await s.cover(gone))) throw new Error('a picture made a project');
      await s.put(entry(here));
      await s.folder(here).write(utf8({ 'project.json': '{}' }), []);
      const mark = await s.folder(here).mark?.();
      if (await s.cover(here)) throw new Error('there is one already');
      await s.setCover(here, picture);
      const back = await s.cover(here);
      if (!back || [...new Uint8Array(await back.arrayBuffer())].join() !== '1,2,3') throw new Error('it did not come back');
      if (names(await s.folder(here).list()) !== 'project.json') throw new Error('it is among the files');
      if ((await s.folder(here).mark?.()) !== mark) throw new Error('the files look changed');
      await s.remove(here);
      if (await s.cover(here)) throw new Error('it was left behind');
      return 'ok';
    },
  ],
  [
    'a project with no files has none, and no mark',
    async (s, id) => {
      const folder = s.folder(id('a'));
      if ((await folder.list()).size !== 0 || (await folder.mark?.()) !== undefined) throw new Error('something is there');
      return 'nothing';
    },
  ],
  [
    'files come back exactly as written: unicode, a byte order mark, CRLF, an empty file, nested folders, bytes that are no text; what is no project file is refused',
    async (s, id) => {
      const folder = s.folder(id('b'));
      const files = utf8({
        'project.json': '{"name":"héllo — 日本語 🎮"}\n',
        'scenes/main.json': '{"id":"main"}',
        'dialogues/hello.json': '{}',
        'prefabs/coin.json': '{}',
        'scripts/player.ts': '\uFEFFexport default class P {}\r\n',
        'scripts/ai/deep/er/boss.ts': '',
        'replays/win.json': '[1,2,3]',
      });
      files.set(
        'assets/hero.png',
        new Uint8Array(1000).map((_, i) => (i * 151) & 255),
      );
      files.set('assets/ui/icons/heart.png', new Uint8Array([0x89, 0x50, 0, 255, 254, 0xc3, 0x28]));
      await folder.write(files, []);
      if (!same(await contentOf(folder), files)) throw new Error('something differs');
      const refused = await folder.write(utf8({ '../outside.json': 'x' }), []).then(
        () => false,
        () => true,
      );
      if (!refused) throw new Error('a path outside was taken');
      return `${files.size} files`;
    },
  ],
  [
    'a large file (3 MB) comes back, a shorter one replaces it completely, and its size and its stamp or the mark tell so',
    async (s, id) => {
      const folder = s.folder(id('c'));
      const big = new Uint8Array(3_000_000).map((_, i) => (i * 7919) & 255);
      await folder.write(new Map([['assets/big.png', big]]), []);
      const was = JSON.stringify([...(await folder.list())]) + String(await folder.mark?.());
      if (!same(await contentOf(folder), new Map([['assets/big.png', big]]))) throw new Error('the large file differs');
      await folder.write(utf8({ 'assets/big.png': '{}' }), []);
      const small = await folder.read('assets/big.png');
      if (small.length !== 2 || (await folder.list()).get('assets/big.png')?.size !== 2)
        throw new Error(`the shorter file kept old content: ${small.length} bytes`);
      if (JSON.stringify([...(await folder.list())]) + String(await folder.mark?.()) === was) throw new Error('nothing tells that it has changed');
      return `${big.length} bytes`;
    },
  ],
  [
    'a write removes exactly the files it names, and removing a file that is not there is no error',
    async (s, id) => {
      const folder = s.folder(id('d'));
      await folder.write(utf8({ 'project.json': '{}', 'scripts/a.ts': 'a', 'scripts/b.ts': 'b' }), []);
      await folder.write(utf8({ 'project.json': '{"v":2}' }), ['scripts/a.ts', 'scripts/never-existed.ts', 'replays/none.json']);
      const back = await contentOf(folder);
      if (names(back) !== 'project.json,scripts/b.ts') throw new Error(`files left: ${names(back)}`);
      if (back.get('project.json')?.length !== 7) throw new Error('project file not replaced');
      return names(back);
    },
  ],
  [
    'two projects do not see each other, and files written at the same time to both stay apart',
    async (s, id) => {
      const [x, y] = [s.folder(id('x')), s.folder(id('y'))];
      const [fx, fy] = [utf8({ 'project.json': '"x"', 'scripts/s.ts': 'x' }), utf8({ 'project.json': '"y"', 'scripts/s.ts': 'y' })];
      await Promise.all([x.write(fx, []), y.write(fy, [])]);
      if (!same(await contentOf(x), fx) || !same(await contentOf(y), fy)) throw new Error('mixed up');
      return 'separate';
    },
  ],
  [
    'the copy of a project from before it was converted lies beside it and is not part of it',
    async (s, id) => {
      const folder = s.folder(id('k'));
      await folder.write(utf8({ 'project.json': '{}', 'before-version-2/project.json': '{"old":1}', 'before-version-2/scripts/a.ts': 'old' }), []);
      const [now, old] = [await contentOf(folder), await contentOf(folder, 'before-version-2')];
      if (names(now) !== 'project.json' || names(old) !== 'project.json,scripts/a.ts') throw new Error(`${names(now)} / ${names(old)}`);
      return `${names(now)} and ${names(old)}`;
    },
  ],
  [
    'a project is saved and read again, a small change writes one file, and somebody else sees that it has changed',
    async (s, id) => {
      const mine = new FolderStore(s.folder(id('p')));
      const other = new FolderStore(s.folder(id('p')));
      const project = newProject('2d', 'contract', 'Contract');
      await mine.write(project, new Map([['scripts/a.ts', 'a']]));
      const read = await other.read();
      if (!read || JSON.stringify(read.project) !== JSON.stringify(project) || read.files.get('scripts/a.ts') !== 'a')
        throw new Error('it comes back different');
      const next = structuredClone(project) as JsonObject & { scenes: { name: string }[] };
      (next.scenes[0] as { name: string }).name = 'Changed';
      const { written, removed } = await mine.write(next, new Map([['scripts/a.ts', 'a']]));
      if (written !== 1 || removed !== 0) throw new Error(`${written} files were written and ${removed} removed`);
      if ((await other.fingerprint()) === read.fingerprint) throw new Error('the other one does not see it');
      return 'one file';
    },
  ],
  [
    'the library keeps entries (names with quotes and accents included), updates them, and deletes a project with all its files',
    async (s, id) => {
      const e1 = entry(id('e1'), 'Ça "va" <bien> 日本');
      const e2 = entry(id('e2'));
      await s.put(e1);
      await s.put(e2);
      await s.folder(e1.id).write(utf8({ 'project.json': '{}', 'scripts/z.ts': 'z' }), []);
      const renamed = { ...e2, name: 'Renamed', bytes: 999, kept: 'before-version-2' };
      await s.put(renamed);
      const byId = (a: LibraryEntry, b: LibraryEntry): number => a.id.localeCompare(b.id);
      const listed = (await s.list()).filter((x) => x.id === e1.id || x.id === e2.id).sort(byId);
      if (JSON.stringify(listed) !== JSON.stringify([e1, renamed].sort(byId))) throw new Error(`listed: ${JSON.stringify(listed)}`);
      await s.remove(e1.id);
      if ((await s.list()).some((x) => x.id === e1.id)) throw new Error('entry still listed');
      if ((await s.folder(e1.id).list()).size !== 0) throw new Error('files still there');
      await s.remove(e1.id); // removing again is fine
      return 'ok';
    },
  ],
];

/** Runs every case on a storage; `open` makes a fresh handle each time it is called (so a case also sees what an earlier handle wrote). */
export async function runStorageContract(open: () => Promise<ProjectStorage>): Promise<ContractResult[]> {
  const run = `contract-${Math.random().toString(16).slice(2, 10)}`;
  const made = new Set<string>();
  const results: ContractResult[] = [];
  const s = await open();
  const id = (n: string): string => {
    const v = `${run}-${n}`;
    made.add(v);
    return v;
  };
  const check = async (name: string, fn: () => Promise<string>): Promise<void> => {
    try {
      results.push({ name, ok: true, detail: await fn() });
    } catch (e) {
      results.push({ name, ok: false, detail: e instanceof Error ? e.message : String(e) });
    }
  };
  for (const [name, fn] of cases) await check(name, () => fn(s, id));
  await check('a second handle on the same storage sees what the first stored', async () => {
    const keep = id('persist');
    await s.put(entry(keep));
    await s.folder(keep).write(utf8({ 'project.json': '{"kept":true}' }), []);
    const again = await open();
    if (!(await again.list()).some((x) => x.id === keep) || (await again.folder(keep).read('project.json')).length !== 13) throw new Error('not found');
    return 'ok';
  });
  for (const v of made) await s.remove(v).catch(() => undefined);
  return results;
}
