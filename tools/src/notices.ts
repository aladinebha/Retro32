/**
 * The licence texts that go with what is given away. MIT, BSD, ISC and Apache-2.0 all allow retro32 to contain a program and ask for one thing: that
 * its licence and the names of its authors come with it. Which packages a build contains is read from the bundler's own list of what it put in
 * (its metafile), so a new dependency cannot be forgotten, and a build with a package whose licence is not on the project's list, or that has no
 * licence text, stops.
 *
 * Every folder that is served has the result as `LICENSES.txt`.
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Metafile } from 'esbuild';

const root = fileURLToPath(new URL('../../', import.meta.url));

/** The licences that `docs/MASTER_PROMPT.md` allows. */
const ALLOWED: readonly string[] = ['MIT', 'Apache-2.0', 'BSD-2-Clause', 'BSD-3-Clause', 'ISC', 'Zlib', 'MIT OR Apache-2.0'];

export interface Package {
  name: string;
  version: string;
  license: string;
  /** Its licence and what else it asks to pass on, such as the licences of what it contains itself. */
  texts: string[];
}

/** The folder of the package that a file is in: the last `node_modules/<name>` or `node_modules/@<owner>/<name>` of its path. */
export function packageFolder(file: string): string | undefined {
  const m = /^(.*(?:^|\/)node_modules\/(?:@[^/]+\/)?[^/]+)\/(?!.*node_modules\/)/.exec(file);
  return m?.[1];
}

const isNotice = (file: string): boolean => /^(licen[cs]e|copying|notice|thirdpartynotice)[^/]*$/i.test(file) && !/\.(js|ts|json)$/i.test(file);

function readPackage(folder: string): Package {
  const {
    name = folder,
    version = '',
    license,
  } = JSON.parse(readFileSync(`${folder}/package.json`, 'utf8')) as { name?: string; version?: string; license?: string };
  if (license === undefined || !ALLOWED.includes(license))
    throw new Error(`${name} has the licence "${license}", which is not one that this project may ship (${ALLOWED.join(', ')})`);
  const texts = readdirSync(folder)
    .filter(isNotice)
    .sort()
    .map((f) => readFileSync(`${folder}/${f}`, 'utf8').replaceAll('\r\n', '\n').trim());
  if (texts.length === 0) throw new Error(`${name} ${version} ships with this build and has no licence text`);
  return { name, version, license, texts };
}

/** The packages that a build contains, by name. `also` names packages whose files a build takes in by itself and not through the bundler. */
export function packagesIn(built: readonly Pick<Metafile, 'inputs'>[], also: readonly string[] = []): Package[] {
  const folders = new Set(also);
  for (const { inputs } of built)
    for (const file of Object.keys(inputs)) {
      const folder = packageFolder(file);
      if (folder !== undefined) folders.add(folder.startsWith('/') ? folder : `${process.cwd()}/${folder}`);
    }
  const byName = new Map<string, Package>();
  for (const folder of folders) {
    const p = readPackage(folder);
    byName.set(`${p.name} ${p.version}`, p);
  }
  return [...byName.values()].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

const RULE = '='.repeat(100);

/** The text of `LICENSES.txt`: retro32's own licences, what the engine contains, and the packages. */
export function noticesText(packages: readonly Package[]): string {
  const own = readFileSync(`${root}LICENSE-MIT`, 'utf8').trim();
  const parts = [
    `retro32\nLicence: MIT OR Apache-2.0. You may choose. This is the MIT licence; the other one is at https://www.apache.org/licenses/LICENSE-2.0\n\n${own}`,
    readFileSync(`${root}tools/notices/engine.txt`, 'utf8').trim(),
    ...packages.map((p) => `${p.name} ${p.version}\nLicence: ${p.license}\n\n${p.texts.join('\n\n')}`),
  ];
  const names = ['retro32', 'the Rust standard library and dlmalloc (in the engine)', ...packages.map((p) => `${p.name} ${p.version}`)];
  return `The programs in this folder, and their licences\n\n${names.map((n) => `  ${n}`).join('\n')}\n\nThe games and pictures that you make with retro32 are yours.\n\n${parts.map((p) => `${RULE}\n${p}\n`).join('\n')}`;
}

/** Writes `LICENSES.txt` into a folder that is served. */
export function writeNotices(out: string, built: readonly Pick<Metafile, 'inputs'>[], also: readonly string[] = []): Package[] {
  const packages = packagesIn(built, also);
  writeFileSync(`${out}/LICENSES.txt`, noticesText(packages));
  return packages;
}

/** The folder of an installed package, for `also`. */
export function installed(entry: string): string {
  let dir = dirname(fileURLToPath(import.meta.resolve(entry)));
  while (!existsSync(`${dir}/package.json`) || (JSON.parse(readFileSync(`${dir}/package.json`, 'utf8')) as { name?: string }).name === undefined)
    dir = dirname(dir);
  return dir;
}
