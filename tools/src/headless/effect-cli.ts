/** `retro32 effect`: takes a file that Effekseer has written (.efk) into a project folder, with the pictures that it asks for. */

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { isPng, pngSize } from '@retro32/runtime';
import { Effects, type EffekseerModule } from '@retro32/scripting/effects';
import { effekseerForNode } from '../effekseer-build.ts';
import { type CliIo, UsageError } from './cli-util.ts';

interface Asset {
  id: string;
  kind: string;
  [more: string]: unknown;
}

const idOf = (name: string): string =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60) || 'effect';

export async function cmdEffect(io: CliIo, folder: string, file: string | undefined): Promise<number> {
  if (!file) throw new UsageError('which file? retro32 effect <folder> <file.efk>');
  if (!/\.efk$/i.test(file)) throw new UsageError(`${basename(file)} is not an .efk file; export one from Effekseer`);
  const place = join(folder, 'project.json');
  if (!existsSync(place)) throw new UsageError(`${folder} has no project.json`);
  if (!existsSync(file)) throw new UsageError(`there is no ${file}`);
  const project = JSON.parse(readFileSync(place, 'utf8')) as { assets: Asset[]; files?: Record<string, string> };
  const bytes = readFileSync(file).toString('base64');
  const names = await Effects.picturesOf((await import(await effekseerForNode())) as EffekseerModule, bytes);
  const beside = resolve(dirname(file));
  const id = idOf(basename(file).replace(/\.efk$/i, ''));
  const put = (asset: Asset): void => {
    const at = project.assets.findIndex((a) => a.id === asset.id);
    if (at < 0) project.assets.push(asset);
    else if (project.assets[at]?.kind === asset.kind) project.assets[at] = asset;
    else throw new UsageError(`the project already has "${asset.id}", which is not an ${asset.kind}; give the file another name`);
  };
  const pictures: Record<string, string> = {};
  const copies: [string, Buffer][] = [];
  project.files ??= {};
  for (const name of names) {
    const from = resolve(beside, name);
    if (!from.startsWith(beside + sep) || !existsSync(from)) throw new UsageError(`the effect asks for the picture ${name}, which is not beside the file`);
    const picture = readFileSync(from);
    if (!isPng(picture)) throw new UsageError(`${name} is not a PNG`);
    const size = pngSize(picture);
    if (size.width > 2048 || size.height > 2048) throw new UsageError(`${name} is larger than 2048 × 2048 pixels`);
    const atlas = idOf(`effect-${name.replace(/\.png$/i, '')}`);
    const hash = createHash('sha256').update(picture).digest('hex').slice(0, 32);
    put({ id: atlas, kind: 'atlas', source: `assets/${atlas}.png`, grid: { cell: [size.width, size.height], columns: 1, frames: 1 } });
    project.files[`assets/${atlas}.png`] = hash;
    copies.push([join(folder, 'assets', `${hash}.png`), picture]);
    pictures[name] = atlas;
  }
  put({ id, kind: 'effect', source: 'builtin:effect', effect: { file: bytes, pictures } });
  mkdirSync(join(folder, 'assets'), { recursive: true });
  for (const [to, picture] of copies) if (!existsSync(to)) writeFileSync(to, picture);
  writeFileSync(`${place}.new`, `${JSON.stringify(project, null, 2)}\n`);
  renameSync(`${place}.new`, place);
  io.stdout(`effect "${id}": ${names.length} picture${names.length === 1 ? '' : 's'}. A script plays it with world.effect('${id}', { x, y, z })\n`);
  return 0;
}
