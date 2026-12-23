/**
 * What every storage must do, written once. The Node tests run it over memory storage, and `pnpm editor:check` runs it
 * over the real OPFS and IndexedDB of headless Chrome (a bundle of this file is loaded into a page there). It uses only
 * its own project ids, and removes them when it is done, so it can run in a browser profile that holds other projects.
 */
import { type FileBackend, type LibraryEntry, PROJECT_FILE, type ProjectStorage, writeOrder } from './backend.ts';

export interface ContractResult {
  name: string;
  ok: boolean;
  detail: string;
}

const entry = (id: string, name = 'Contract test'): LibraryEntry => ({ id, name, kind: '2d', updatedAt: 1_700_000_000_000, bytes: 123 });
const same = (a: ReadonlyMap<string, string> | undefined, b: ReadonlyMap<string, string>): boolean =>
  a !== undefined && a.size === b.size && [...b].every(([k, v]) => a.get(k) === v);
const text = (n: number): string => `{"filler":"${'é—'.repeat(n)}"}`;

type Case = [name: string, run: (s: ProjectStorage, id: (n: string) => string) => Promise<string>];

const cases: Case[] = [
  [
    'a project with no files reads as nothing',
    async (s, id) => {
      const r = await s.backend(id('a')).readAll();
      if (r !== undefined) throw new Error('expected undefined');
      return 'undefined';
    },
  ],
  [
    'files come back exactly as written: unicode, a byte order mark, CRLF, an empty file, nested folders, pictures',
    async (s, id) => {
      const b = s.backend(id('b'));
      const files = new Map([
        [PROJECT_FILE, '{"name":"héllo — 日本語 🎮"}\n'],
        ['scripts/player.ts', '\uFEFFexport default class P {}\r\n'],
        ['scripts/ai/deep/er/boss.ts', ''],
        ['assets/hero.png', 'iVBORw0KGgoAAAAN'],
        ['assets/ui/icons/heart.png', 'iVBORw0KGgo='],
        ['replays/win.json', '[1,2,3]'],
        ['tests/win.test.json', '{}'],
      ]);
      await b.commit(files, []);
      const back = await b.readAll();
      if (!same(back, files)) throw new Error(`differs: ${JSON.stringify([...(back ?? [])].map(([k, v]) => [k, v.length]))}`);
      return `${files.size} files`;
    },
  ],
  [
    'a large file (about 1.5 MB) round-trips, and a shorter version replaces it completely',
    async (s, id) => {
      const b = s.backend(id('c'));
      const big = text(250_000);
      await b.commit(new Map([[PROJECT_FILE, big]]), []);
      if ((await b.readAll())?.get(PROJECT_FILE) !== big) throw new Error('large file differs');
      await b.commit(new Map([[PROJECT_FILE, '{}']]), []);
      const small = (await b.readAll())?.get(PROJECT_FILE);
      if (small !== '{}') throw new Error(`the shorter file kept old content: ${small?.length} characters`);
      return `${big.length} characters`;
    },
  ],
  [
    'a commit removes exactly the files it names, and removing a file that is not there is not an error',
    async (s, id) => {
      const b = s.backend(id('d'));
      await b.commit(
        new Map([
          [PROJECT_FILE, '{}'],
          ['scripts/a.ts', 'a'],
          ['scripts/b.ts', 'b'],
        ]),
        [],
      );
      await b.commit(new Map([[PROJECT_FILE, '{"v":2}']]), ['scripts/a.ts', 'scripts/never-existed.ts', 'replays/none.json']);
      const back = await b.readAll();
      const names = [...(back?.keys() ?? [])].sort().join(',');
      if (names !== `${PROJECT_FILE},scripts/b.ts`) throw new Error(`files left: ${names}`);
      if (back?.get(PROJECT_FILE) !== '{"v":2}') throw new Error('project file not replaced');
      return names;
    },
  ],
  [
    'two projects do not see each other, and files committed at the same time to both stay apart',
    async (s, id) => {
      const x = s.backend(id('x'));
      const y = s.backend(id('y'));
      await Promise.all([
        x.commit(
          new Map([
            [PROJECT_FILE, '"x"'],
            ['scripts/s.ts', 'x'],
          ]),
          [],
        ),
        y.commit(
          new Map([
            [PROJECT_FILE, '"y"'],
            ['scripts/s.ts', 'y'],
          ]),
          [],
        ),
      ]);
      const [rx, ry] = await Promise.all([x.readAll(), y.readAll()]);
      if (rx?.get('scripts/s.ts') !== 'x' || ry?.get('scripts/s.ts') !== 'y' || rx.get(PROJECT_FILE) !== '"x"' || ry.get(PROJECT_FILE) !== '"y"')
        throw new Error('mixed up');
      return 'separate';
    },
  ],
  [
    'the library keeps entries (names with quotes and accents included), updates them, and deletes a project with all its files',
    async (s, id) => {
      const e1 = entry(id('e1'), 'Ça "va" <bien> 日本');
      const e2 = entry(id('e2'));
      await s.put(e1);
      await s.put(e2);
      await s.backend(e1.id).commit(
        new Map([
          [PROJECT_FILE, '{}'],
          ['scripts/z.ts', 'z'],
        ]),
        [],
      );
      await s.put({ ...e2, name: 'Renamed', bytes: 999 });
      const listed = (await s.list()).filter((x) => x.id === e1.id || x.id === e2.id).sort((a, b) => a.id.localeCompare(b.id));
      if (JSON.stringify(listed) !== JSON.stringify([e1, { ...e2, name: 'Renamed', bytes: 999 }].sort((a, b) => a.id.localeCompare(b.id))))
        throw new Error(`listed: ${JSON.stringify(listed)}`);
      await s.remove(e1.id);
      if ((await s.list()).some((x) => x.id === e1.id)) throw new Error('entry still listed');
      if ((await s.backend(e1.id).readAll()) !== undefined) throw new Error('files still there');
      await s.remove(e1.id); // removing again is fine
      return 'ok';
    },
  ],
  [
    'project.json is written last',
    async () => {
      const order = writeOrder(
        new Map([
          [PROJECT_FILE, '{}'],
          ['tests/t.test.json', ''],
          ['scripts/a.ts', ''],
        ]),
      ).map(([p]) => p);
      if (order.at(-1) !== PROJECT_FILE || order[0] !== 'scripts/a.ts') throw new Error(order.join(','));
      return order.join(' → ');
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
  for (const [name, fn] of cases) {
    try {
      results.push({ name, ok: true, detail: await fn(s, id) });
    } catch (e) {
      results.push({ name, ok: false, detail: e instanceof Error ? e.message : String(e) });
    }
  }
  // A second handle on the same storage sees what the first one stored.
  try {
    const keep = id('persist');
    await s.put(entry(keep));
    await s.backend(keep).commit(new Map([[PROJECT_FILE, '{"kept":true}']]), []);
    const again = await open();
    const seen = (await again.list()).some((x) => x.id === keep) && (await again.backend(keep).readAll())?.get(PROJECT_FILE) === '{"kept":true}';
    results.push({ name: 'a second handle on the same storage sees what the first stored', ok: seen, detail: seen ? 'ok' : 'not found' });
  } catch (e) {
    results.push({ name: 'a second handle on the same storage sees what the first stored', ok: false, detail: e instanceof Error ? e.message : String(e) });
  }
  for (const v of made) await s.remove(v).catch(() => undefined);
  return results;
}

export type { FileBackend };
