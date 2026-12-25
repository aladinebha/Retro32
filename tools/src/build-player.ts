/**
 * Builds the parts of the page of a published game into `dist/player/`: what `player/src/pack.ts` puts a game together with, in the editor and on
 * the command line.
 *
 *   player.js, player.css   the page
 *   worker.js               the script Worker, the same as everywhere, as a plain script: Chrome starts no module from a text in a page that was
 *                           opened from a folder
 *   core.wasm               the core
 *   LICENSES.txt            the licences of what is in these files
 *
 * No source maps: they are for making games.
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { build, transform } from 'esbuild';
import type { PageParts } from '../../player/src/pack.ts';
import { writeNotices } from './notices.ts';

const root = fileURLToPath(new URL('../../', import.meta.url));
export const PLAYER_DIR = `${root}dist/player`;

/** The parts that were built last. */
export function pageParts(dir = PLAYER_DIR): PageParts {
  if (!existsSync(`${dir}/player.js`)) throw new Error(`${dir} is missing; run \`pnpm build\` first`);
  const text = (name: string): string => readFileSync(`${dir}/${name}`, 'utf8');
  return {
    script: text('player.js'),
    style: text('player.css'),
    worker: text('worker.js'),
    core: new Uint8Array(readFileSync(`${dir}/core.wasm`)),
    licences: text('LICENSES.txt'),
  };
}

export async function buildPlayer(out = PLAYER_DIR): Promise<Record<string, number>> {
  const wasm = `${root}dist/wasm/retro32_ffi.wasm`;
  if (!existsSync(wasm)) throw new Error('dist/wasm/retro32_ffi.wasm is missing; run `pnpm build:wasm` first');
  mkdirSync(out, { recursive: true });
  const sizes: Record<string, number> = {};
  const built = [];
  for (const [name, entry] of Object.entries({ player: 'player/src/main.ts', worker: 'scripting/src/worker.ts' })) {
    const result = await build({
      entryPoints: [`${root}${entry}`],
      bundle: true,
      format: 'iife',
      target: 'es2022',
      minify: true,
      legalComments: 'none',
      loader: { '.wgsl': 'text', '.vert': 'text', '.frag': 'text' },
      metafile: true,
      write: false,
      logLevel: 'warning',
      define: { R32_TEST_NO_LOCKDOWN: 'false' },
    });
    const text = result.outputFiles[0]?.text ?? '';
    // In a game that is one page, this text stands inside a script element.
    if (/<\/script|<!--/i.test(text)) throw new Error(`${entry} has a text in it that would end the script element of a page`);
    writeFileSync(`${out}/${name}.js`, text);
    sizes[`${name}.js`] = Buffer.byteLength(text);
    built.push(result.metafile);
  }
  const { code } = await transform(readFileSync(`${root}player/src/page.css`, 'utf8'), { loader: 'css', minify: true, target: 'es2022' });
  if (/<\/style/i.test(code)) throw new Error('the styles of the page have a text in them that would end their element');
  writeFileSync(`${out}/player.css`, code);
  sizes['player.css'] = Buffer.byteLength(code);
  copyFileSync(wasm, `${out}/core.wasm`);
  writeNotices(out, built);
  return sizes;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const sizes = await buildPlayer();
  console.log(
    `player: ${PLAYER_DIR} (${Object.entries(sizes)
      .map(([name, size]) => `${name} ${size} bytes`)
      .join(', ')})`,
  );
}
