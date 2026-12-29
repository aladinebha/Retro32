/** `retro32 navigation`: bakes the surfaces on which somebody can walk into the scene files of a project folder (`../navigation.ts`). */

import { existsSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { bake, type NavScene, outOfDate } from '../navigation.ts';
import { type CliIo, UsageError } from './cli-util.ts';

interface Values {
  scene?: string[] | undefined;
  radius?: string | undefined;
  height?: string | undefined;
  step?: string | undefined;
  area?: string | undefined;
}

const fileOf = (folder: string, scene: string): string => join(folder, 'scenes', `${scene}.json`);
const read = (file: string): NavScene => JSON.parse(readFileSync(file, 'utf8')) as NavScene;

function ids(folder: string): string[] {
  const at = join(folder, 'scenes');
  if (!existsSync(at)) return [];
  return readdirSync(at)
    .filter((f) => /^[a-z0-9][a-z0-9_-]{0,63}\.json$/.test(f))
    .map((f) => f.slice(0, -5))
    .sort();
}

/** The scenes in which something stands elsewhere than when their surface was made. */
export function staleScenes(folder: string): string[] {
  return ids(folder).filter((id) => {
    try {
      return outOfDate(read(fileOf(folder, id)));
    } catch {
      return false; // Whatever is wrong with the file, `check` has said it already.
    }
  });
}

function number(name: string, text: string | undefined, low: number, high: number): number | undefined {
  if (text === undefined) return undefined;
  const v = Number(text);
  if (text.trim() === '' || !(v >= low && v <= high)) throw new UsageError(`--${name} must be a number of metres from ${low} to ${high}`);
  return v;
}

export async function cmdNavigation(io: CliIo, folder: string, v: Values): Promise<number> {
  const [radius, height, step] = [number('radius', v.radius, 0.05, 10), number('height', v.height, 0.1, 100), number('step', v.step, 0, 10)];
  const area = v.area?.split(',').map(Number);
  if (area && (area.length !== 4 || !area.every(Number.isFinite) || (area[0] as number) >= (area[2] as number) || (area[1] as number) >= (area[3] as number)))
    throw new UsageError('--area must be x,z,x,z, the smaller corner first');
  if (!existsSync(join(folder, 'project.json'))) throw new UsageError(`${folder} has no project.json`);
  const all = ids(folder);
  for (const s of v.scene ?? []) if (!all.includes(s)) throw new UsageError(`there is no scenes/${s}.json in ${folder}`);
  const which = v.scene ?? all.filter((id) => read(fileOf(folder, id)).navigation !== undefined);
  if (which.length === 0) throw new UsageError('no scene has a navigation yet; name one with --scene <id>');
  const want = {
    ...(radius !== undefined ? { radius } : {}),
    ...(height !== undefined ? { height } : {}),
    ...(step !== undefined ? { step } : {}),
    ...(area ? { area } : {}),
  };
  for (const id of which) {
    const scene = read(fileOf(folder, id));
    const navigation = await bake(scene, want);
    const { entities, navigation: _was, ...rest } = scene;
    // Written beside it and then put in its place, so that there is never half a scene.
    const [file, beside] = [fileOf(folder, id), `${fileOf(folder, id)}.new`];
    writeFileSync(beside, `${JSON.stringify({ ...rest, navigation, entities }, null, 2)}\n`);
    renameSync(beside, file);
    io.stdout(`scene "${id}": ${navigation.polygons.length} pieces, ${navigation.vertices.length / 3} corners\n`);
  }
  return 0;
}
